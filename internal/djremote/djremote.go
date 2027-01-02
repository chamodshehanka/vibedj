// Package djremote is the DJ's own remote: the whole console on an iPad or a phone, for a DJ who is somewhere
// else in the venue. It can mix live (decks, EQ, faders, cues, loading songs) and run autopilot, the stage
// screen and crowd votes.
//
// It is served by the cloud service, which passes presses to the laptop over a stream, and by the laptop's own
// phone listener on Wi-Fi. Every request carries the DJ key in the x-vibedj-dj header. The key is shown only in
// the console's QR code, in the address's fragment, and the cloud service sees only its hash. It is a separate
// key from the host's remote, which can do much less.
package djremote

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/chamodshehanka/vibedj/internal/crowdweb"
)

// Header carries the key.
const Header = "x-vibedj-dj"

// Action is one press or one control move. Control moves (ctl) set a value, so the newest one is all that
// matters; they need no nonce. Every other action has a nonce, so a retried request acts once.
type Action struct {
	Action string  `json:"action"`
	Deck   string  `json:"deck,omitempty"`
	Key    string  `json:"key,omitempty"`
	Value  float64 `json:"value,omitempty"`
	Arg    string  `json:"arg,omitempty"`
	Nonce  string  `json:"nonce,omitempty"`
}

var (
	nonceRe  = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
	nameRe   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9 _.'()&+,-]{0,79}$`)
	songRe   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)
	visualRe = regexp.MustCompile(`^[a-z]{2,16}$`)
	idRe     = regexp.MustCompile(`^[a-f0-9]{1,16}-[0-9]{1,12}$`)
)

// Controls are the knobs and faders, and their ranges.
var Controls = map[string][2]float64{"xf": {0, 1}, "master": {0, 1}}

func init() {
	for _, d := range []string{"a", "b"} {
		for _, c := range []string{"low", "mid", "hi", "filter", "vol", "trim"} {
			Controls[d+"."+c] = [2]float64{0, 1}
		}
		Controls[d+".tempo"] = [2]float64{-8, 8}
	}
}

// Continuous says whether an action is a control move, which may be merged with the next one.
func (a Action) Continuous() bool { return a.Action == "ctl" }

// Merge is the key under which control moves replace each other.
func (a Action) Merge() string { return a.Action + ":" + a.Key }

var deckActions = map[string]bool{"play": true, "cue": true, "sync": true, "loop": true, "loopsize": true, "seek": true, "hot": true, "hotclear": true, "load": true}

var plain = map[string]bool{"automix": true, "go": true, "stop": true, "speech": true, "resume-music": true, "carryon": true}

var pilotSubs = map[string]string{
	"start": "set", "rehearse": "set", "pause": "", "resume": "", "next": "", "stop": "", "takeover": "",
	"section": "section", "skip": "song", "lock": "song", "unlock": "song", "move": "song", "queue": "song",
}

// Check refuses anything the DJ page could not have sent.
func (a Action) Check() error {
	finite := !math.IsNaN(a.Value) && !math.IsInf(a.Value, 0)
	if !finite {
		return errors.New("bad value")
	}
	if a.Action == "ctl" {
		r, ok := Controls[a.Key]
		if !ok {
			return errors.New("unknown control")
		}
		if a.Value < r[0] || a.Value > r[1] {
			return fmt.Errorf("%s goes from %g to %g", a.Key, r[0], r[1])
		}
		if a.Nonce != "" && !nonceRe.MatchString(a.Nonce) {
			return errors.New("bad nonce")
		}
		return nil
	}
	if !nonceRe.MatchString(a.Nonce) {
		return errors.New("bad nonce")
	}
	if deckActions[a.Action] {
		if a.Deck != "a" && a.Deck != "b" {
			return errors.New("use deck a or b")
		}
		switch a.Action {
		case "play", "loop":
			if a.Value != 0 && a.Value != 1 {
				return errors.New("value is 1 for on, 0 for off")
			}
		case "loopsize":
			if a.Value < 0.25 || a.Value > 32 {
				return errors.New("a loop is 0.25 to 32 beats")
			}
		case "seek":
			if a.Value < 0 || a.Value > 1 {
				return errors.New("seek goes from 0 to 1")
			}
		case "hot", "hotclear":
			if a.Value != math.Trunc(a.Value) || a.Value < 1 || a.Value > 8 {
				return errors.New("hot cues are 1 to 8")
			}
		case "load":
			if !songRe.MatchString(a.Key) {
				return errors.New("bad song id")
			}
		}
		return nil
	}
	switch a.Action {
	case "say":
		if t := strings.TrimSpace(a.Arg); t == "" || len([]rune(t)) > 500 {
			return errors.New("a prompt is 1 to 500 characters")
		}
	case "autopilot":
		need, ok := pilotSubs[a.Arg]
		if !ok {
			return errors.New("unknown autopilot action")
		}
		switch need {
		case "set", "section":
			if !nameRe.MatchString(a.Key) {
				return errors.New("bad " + need + " name")
			}
		case "song":
			if !songRe.MatchString(a.Key) {
				return errors.New("bad song id")
			}
		}
		if a.Arg == "move" && (a.Value != math.Trunc(a.Value) || a.Value < 0 || a.Value > 200) {
			return errors.New("bad place in the queue")
		}
	case "stage":
		switch a.Arg {
		case "scene":
			if !visualRe.MatchString(a.Key) {
				return errors.New("bad scene")
			}
		case "auto", "off", "drop":
		case "message":
			if len([]rune(a.Key)) > 280 {
				return errors.New("a message is at most 280 characters")
			}
		case "rail":
			if a.Key != "on" && a.Key != "off" && a.Key != "left" && a.Key != "right" {
				return errors.New("the rail is on, off, left or right")
			}
			if a.Value != 0 && (a.Value < 0.2 || a.Value > 0.4) {
				return errors.New("the rail is 20% to 40% of the screen")
			}
		default:
			return errors.New("unknown stage action")
		}
	case "vote":
		if a.Arg != "open" && a.Arg != "close" {
			return errors.New("a vote can open or close")
		}
		if a.Arg == "open" && (a.Value < 15 || a.Value > 180) {
			return errors.New("a vote lasts 15 to 180 seconds")
		}
	case "hide":
		if !idRe.MatchString(a.Key) {
			return errors.New("bad check-in id")
		}
	default:
		if !plain[a.Action] {
			return errors.New("unknown action")
		}
	}
	return nil
}

// Logged says whether a press goes to the event log. Control moves would fill it.
func (a Action) Logged() bool { return !a.Continuous() && a.Action != "seek" }

// Describe is a press in words, for the event log.
func (a Action) Describe() string {
	switch a.Action {
	case "play":
		return map[float64]string{1: "play", 0: "pause"}[a.Value] + " deck " + strings.ToUpper(a.Deck)
	case "load":
		return "load a song onto deck " + strings.ToUpper(a.Deck)
	case "hot":
		return fmt.Sprintf("hot cue %d on deck %s", int(a.Value), strings.ToUpper(a.Deck))
	case "say":
		return "send the prompt " + fmt.Sprintf("%q", a.Arg)
	case "autopilot":
		s := "autopilot " + a.Arg
		if a.Key != "" && (a.Arg == "start" || a.Arg == "section" || a.Arg == "rehearse") {
			s += " " + a.Key
		}
		return s
	case "stage":
		if a.Arg == "message" {
			if a.Key == "" {
				return "take the stage message down"
			}
			return "show the message " + fmt.Sprintf("%q", a.Key)
		}
		if a.Arg == "rail" {
			return "set the check-in wall to " + a.Key
		}
		return "stage " + a.Arg + " " + a.Key
	case "vote":
		return a.Arg + " a crowd vote"
	case "hide":
		return "hide a name from the check-in wall"
	}
	if deckActions[a.Action] {
		return a.Action + " deck " + strings.ToUpper(a.Deck)
	}
	return a.Action
}

// Frame is one server-sent event for the DJ page: "live" (the decks, about 10 times a second), "wave" (a
// song's outline), "ack" (what a press did) or "checkins".
type Frame struct {
	Event string
	Data  json.RawMessage
}

// Broadcaster sends frames to every open DJ page, and remembers the last of each kind (and of each deck's
// wave) for pages that open later.
type Broadcaster struct {
	mu   sync.Mutex
	subs map[chan Frame]bool
	last map[string]Frame
	seen time.Time
}

// Publish sends a frame to everyone. key names what it replaces in the memory, such as "wave:a"; "" keeps
// nothing, as for acks.
func (b *Broadcaster) Publish(key string, f Frame) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.last == nil {
		b.last = map[string]Frame{}
	}
	if key != "" {
		b.last[key] = f
	}
	for ch := range b.subs {
		select {
		case ch <- f:
		default: // a slow page misses a frame; the next live frame replaces it anyway
		}
	}
}

// Watching says whether a DJ page is open, or was in the last few seconds.
func (b *Broadcaster) Watching() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.subs) > 0 || time.Since(b.seen) < 5*time.Second
}

// Subscribe opens a feed, starting with the remembered frames. Call the returned func to close it.
func (b *Broadcaster) Subscribe() (<-chan Frame, func()) {
	ch := make(chan Frame, 64)
	b.mu.Lock()
	if b.subs == nil {
		b.subs = map[chan Frame]bool{}
	}
	b.subs[ch] = true
	for _, f := range b.last {
		ch <- f
	}
	b.mu.Unlock()
	return ch, func() {
		b.mu.Lock()
		delete(b.subs, ch)
		b.seen = time.Now()
		b.mu.Unlock()
	}
}

// Handler serves the DJ page and its calls.
type Handler struct {
	// Allow says whether a key is the right one.
	Allow func(key string) bool
	// Do takes a press. It answers at once; what the press did arrives later as an ack frame.
	Do func(Action) error
	// Call answers a question for the page, such as a song search: "songs", "sets" or "checkins".
	Call func(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, error)
	// Live is where the frames come from.
	Live *Broadcaster
}

// Routes says whether a path belongs to the DJ remote.
func Routes(p string) bool {
	return p == "/dj" || strings.HasPrefix(p, "/dj/") || strings.HasPrefix(p, "/api/dj/")
}

// ErrSeen means the press already arrived.
var ErrSeen = errors.New("already done")

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	hd := w.Header()
	hd.Set("x-content-type-options", "nosniff")
	hd.Set("referrer-policy", "no-referrer")
	hd.Set("content-security-policy", crowdweb.Policy("dj"))
	p := r.URL.Path
	read := r.Method == http.MethodGet || r.Method == http.MethodHead
	switch {
	case strings.Contains(p, ".."):
		http.Error(w, "Not found", 404)
	case (p == "/dj" || p == "/dj/") && read:
		hd.Set("cache-control", "no-store")
		r.URL.Path = "/dj/"
		crowdweb.ServeDist(w, r)
	case strings.HasPrefix(p, "/api/dj/"):
		if !h.Allow(r.Header.Get(Header)) {
			reply(w, 403, map[string]string{"error": "This DJ remote's key is wrong or was revoked. Scan the QR code in the DJ console again."})
			return
		}
		switch {
		case p == "/api/dj/live" && r.Method == http.MethodGet:
			h.live(w, r)
		case p == "/api/dj/do" && r.Method == http.MethodPost:
			var acts []Action
			raw, err := io.ReadAll(io.LimitReader(r.Body, 16<<10+1))
			if err != nil || len(raw) > 16<<10 {
				reply(w, 400, map[string]string{"error": "Bad request"})
				return
			}
			// One press, or several control moves sent together.
			if len(raw) > 0 && raw[0] == '[' {
				err = json.Unmarshal(raw, &acts)
			} else {
				var a Action
				err = json.Unmarshal(raw, &a)
				acts = []Action{a}
			}
			if err != nil || len(acts) == 0 || len(acts) > 32 {
				reply(w, 400, map[string]string{"error": "Bad request"})
				return
			}
			for _, a := range acts {
				if err := a.Check(); err != nil {
					reply(w, 400, map[string]string{"error": err.Error()})
					return
				}
			}
			for _, a := range acts {
				if err := h.Do(a); errors.Is(err, ErrSeen) {
					reply(w, 200, map[string]any{"ok": true, "again": true})
					return
				} else if err != nil {
					reply(w, 502, map[string]any{"ok": false, "error": err.Error()})
					return
				}
			}
			reply(w, 200, map[string]any{"ok": true})
		case p == "/api/dj/call" && r.Method == http.MethodPost:
			var c struct {
				Method string          `json:"method"`
				Params json.RawMessage `json:"params"`
			}
			raw, err := io.ReadAll(io.LimitReader(r.Body, 4<<10+1))
			if err != nil || len(raw) > 4<<10 || json.Unmarshal(raw, &c) != nil || !CallMethods[c.Method] {
				reply(w, 400, map[string]string{"error": "Bad request"})
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 9*time.Second)
			defer cancel()
			out, err := h.Call(ctx, c.Method, c.Params)
			if err != nil {
				reply(w, 502, map[string]string{"error": err.Error()})
				return
			}
			w.Header().Set("content-type", "application/json")
			w.Header().Set("cache-control", "no-store")
			_, _ = w.Write(out)
		default:
			reply(w, 404, map[string]string{"error": "Not found"})
		}
	default:
		http.Error(w, "Not found", 404)
	}
}

// CallMethods are the questions the page may ask.
var CallMethods = map[string]bool{"songs": true, "sets": true, "checkins": true}

// live streams frames to one DJ page. The page reads it with fetch, so the key stays in a header.
func (h *Handler) live(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		reply(w, 500, map[string]string{"error": "Streaming not supported"})
		return
	}
	hd := w.Header()
	hd.Set("content-type", "text/event-stream")
	hd.Set("cache-control", "no-store")
	hd.Set("x-accel-buffering", "no")
	// The server's write timeout suits short requests; a stream stays open.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	ch, done := h.Live.Subscribe()
	defer done()
	_, _ = io.WriteString(w, ": hi\n\n")
	fl.Flush()
	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	// A new code ends the streams of the old one, so a revoked iPad stops seeing the decks at once.
	key, check := r.Header.Get(Header), time.NewTicker(time.Second)
	defer check.Stop()
	// Cloud Run ends a request after its timeout; end it first, so the page reconnects cleanly.
	end := time.NewTimer(50 * time.Minute)
	defer end.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-end.C:
			return
		case <-check.C:
			if !h.Allow(key) {
				return
			}
			continue
		case <-ping.C:
			_, _ = io.WriteString(w, ": ping\n\n")
		case f := <-ch:
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", f.Event, f.Data)
		}
		fl.Flush()
	}
}

func reply(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.Header().Set("cache-control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
