package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/chamodshehanka/vibedj/internal/checkin"
	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/djremote"
	"github.com/chamodshehanka/vibedj/internal/relay"
	"github.com/chamodshehanka/vibedj/internal/remote"
	"github.com/chamodshehanka/vibedj/internal/set"
)

// djState is the DJ remote's part of the server.
type djState struct {
	mu       sync.Mutex
	upstream *relay.Client // the cloud service, when the remote goes through it
	hidden   []string      // names taken off the check-in wall, for the service's next pull
}

// DJKeyFile keeps the DJ remote's key between runs, so an iPad keeps working after VibeDJ restarts.
func DJKeyFile() string { return filepath.Join(config.Dir(), "dj-remote.key") }

var djKeyRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

// LoadDJKey turns the DJ remote on with the saved key, or a new one that is then saved.
func LoadDJKey() (*remote.Key, error) {
	k := &remote.Key{}
	if b, err := os.ReadFile(DJKeyFile()); err == nil && djKeyRe.Match([]byte(strings.TrimSpace(string(b)))) {
		k.Set(strings.TrimSpace(string(b)))
		return k, nil
	}
	return k, saveDJKey(k.New())
}

func saveDJKey(key string) error {
	if err := os.MkdirAll(config.Dir(), 0o700); err != nil {
		return err
	}
	return os.WriteFile(DJKeyFile(), []byte(key+"\n"), 0o600)
}

// Push sends a command to the open console without waiting for an answer, for control moves.
func (s *Server) Push(b map[string]any) {
	msg, _ := json.Marshal(b)
	s.broadcast(msg)
}

// DJDo carries out what the DJ remote sent. Control moves go straight to the console; a press is done once,
// however many times it arrives, and what it did comes back to the DJ pages as an ack.
func (s *Server) DJDo(a djremote.Action) error {
	if s.DJ == nil {
		return errors.New("the DJ remote is off")
	}
	if a.Continuous() {
		s.Push(map[string]any{"t": "dj", "a": a})
		return nil
	}
	if !s.DJ.Fresh(a.Nonce) {
		return djremote.ErrSeen
	}
	if a.Action == "hide" {
		ok := s.Checkins != nil && s.Checkins.Hide(a.Key)
		if ok {
			s.dj.mu.Lock()
			s.dj.hidden = append(s.dj.hidden, a.Key)
			s.dj.mu.Unlock()
			s.pushCheckins(checkin.Change{Removed: []string{a.Key}, Total: -1})
			s.Note("dj", "The DJ remote took a name off the check-in wall.")
		}
		s.djAck(a, ok, map[bool]string{true: "Taken off the wall.", false: "That name is not on the wall."}[ok])
		return nil
	}
	go func() {
		if a.Logged() {
			s.Note("dj", "The DJ remote asked to "+a.Describe()+".")
		}
		ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
		defer cancel()
		msg, err := s.Do(ctx, map[string]any{"t": "dj", "a": a}, 10*time.Second)
		if err != nil {
			if a.Logged() {
				s.Note("dj", "It did not work: "+err.Error())
			}
			s.djAck(a, false, err.Error())
			return
		}
		s.djAck(a, true, msg)
	}()
	return nil
}

func (s *Server) djAck(a djremote.Action, ok bool, msg string) {
	if len(msg) > 400 {
		msg = msg[:400]
	}
	b, _ := json.Marshal(map[string]any{"nonce": a.Nonce, "action": a.Action, "ok": ok, "msg": msg})
	s.DJLive.Publish("", djremote.Frame{Event: "ack", Data: b})
	if up := s.djUp(); up != nil {
		up.QueueLive(relay.LiveIn{Acks: []json.RawMessage{b}})
	}
}

func (s *Server) djUp() *relay.Client {
	s.dj.mu.Lock()
	defer s.dj.mu.Unlock()
	return s.dj.upstream
}

// djWatching says whether a DJ page is open, here or through the service, so the console sends the decks.
func (s *Server) djWatching() bool {
	if s.DJ == nil {
		return false
	}
	if s.DJLive.Watching() {
		return true
	}
	up := s.djUp()
	return up != nil && up.Watching()
}

// DJCall answers the DJ page's questions.
func (s *Server) DJCall(_ context.Context, method string, params json.RawMessage) (json.RawMessage, error) {
	switch method {
	case "songs":
		var p struct {
			Q     string `json:"q"`
			Limit int    `json:"limit"`
		}
		_ = json.Unmarshal(params, &p)
		if p.Limit <= 0 || p.Limit > 200 {
			p.Limit = 60
		}
		words := strings.Fields(strings.ToLower(p.Q))
		type song struct {
			ID       string   `json:"id"`
			Title    string   `json:"title"`
			Artist   string   `json:"artist"`
			BPM      *float64 `json:"bpm"`
			Duration *float64 `json:"duration"`
			Folder   string   `json:"folder,omitempty"`
		}
		out := []song{}
		total := 0
		for _, x := range s.Lib.List() {
			hay := strings.ToLower(x.Title + " " + x.Artist + " " + x.Folder + " " + x.Rel)
			match := true
			for _, w := range words {
				if !strings.Contains(hay, w) {
					match = false
					break
				}
			}
			if !match {
				continue
			}
			total++
			if len(out) < p.Limit {
				out = append(out, song{x.ID, x.Title, x.Artist, x.BPM, x.Duration, x.Folder})
			}
		}
		return json.Marshal(map[string]any{"songs": out, "total": total})
	case "sets":
		return json.Marshal(map[string]any{"sets": set.List()})
	case "checkins":
		if s.Checkins == nil {
			return json.Marshal(map[string]any{"enabled": false})
		}
		c := s.Checkins.Snapshot()
		if len(c.Added) > 100 {
			c.Added = c.Added[len(c.Added)-100:]
		}
		return json.Marshal(map[string]any{"enabled": true, "people": c.Added, "total": c.Total})
	}
	return nil, errors.New("unknown question")
}

// pushCheckins tells the console, and DJ pages, who came in. A Total below 0 means unchanged.
func (s *Server) pushCheckins(c checkin.Change) {
	if c.Added == nil {
		c.Added = []checkin.Person{}
	}
	if c.Removed == nil {
		c.Removed = []string{}
	}
	if c.Total < 0 && s.Checkins != nil {
		c.Total = s.Checkins.Snapshot().Total
	}
	b, _ := json.Marshal(struct {
		T string `json:"t"`
		checkin.Change
	}{"checkin", c})
	s.broadcast(b)
	s.DJLive.Publish("", djremote.Frame{Event: "checkins", Data: b})
	if up := s.djUp(); up != nil && up.Watching() {
		up.QueueLive(relay.LiveIn{Checkins: b})
	}
}

// takeHidden gives the names taken off the wall since the last pull.
func (s *Server) takeHidden() []string {
	s.dj.mu.Lock()
	defer s.dj.mu.Unlock()
	h := s.dj.hidden
	s.dj.hidden = nil
	return h
}

// djLive takes the console's decks for the DJ pages, here and through the service.
func (s *Server) djLive(w http.ResponseWriter, r *http.Request) {
	var in relay.LiveIn
	if err := readBody(r, 512<<10, &in); err != nil {
		fail(w, 400, "Bad JSON")
		return
	}
	in.Acks, in.Replies, in.Checkins = nil, nil, nil // only the console's own news
	if s.DJ != nil {
		if len(in.Live) > 0 {
			s.DJLive.Publish("live", djremote.Frame{Event: "live", Data: in.Live})
		}
		for d, wv := range in.Waves {
			if d == "a" || d == "b" {
				s.DJLive.Publish("wave:"+d, djremote.Frame{Event: "wave", Data: wv})
			}
		}
		if up := s.djUp(); up != nil && (up.Watching() || len(in.Waves) > 0) {
			up.QueueLive(in)
		}
	}
	writeJSON(w, 200, map[string]bool{"ok": true, "want": s.djWatching()})
}

// djLink gives the console the DJ remote's addresses, key included, for its QR code. Revoke makes a new key
// and saves it, so the old QR code stops working at once.
func (s *Server) djLink(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		fail(w, 405, "Use POST")
		return
	}
	if s.DJ == nil {
		writeJSON(w, 200, map[string]any{"enabled": false})
		return
	}
	if strings.HasSuffix(r.URL.Path, "/revoke") {
		if err := saveDJKey(s.DJ.New()); err != nil {
			s.Note("dj", "The DJ remote got a new key, but it could not be saved: "+err.Error())
		} else {
			s.Note("dj", "The DJ remote got a new key. iPads and phones with the old QR code no longer work.")
		}
	}
	key := s.DJ.Get()
	urls := make([]string, 0, len(s.DJURLs))
	for _, u := range s.DJURLs {
		urls = append(urls, u+"#k="+key)
	}
	writeJSON(w, 200, map[string]any{"enabled": true, "urls": urls, "watching": s.djWatching()})
}

// DJHandler serves the DJ remote on the phone listener, for use on Wi-Fi.
func (s *Server) DJHandler() http.Handler {
	return &djremote.Handler{Allow: s.DJ.Match, Do: s.DJDo, Call: s.DJCall, Live: s.DJLive}
}

// EnableCheckins keeps the check-in wall, which comes through the cloud service.
func (s *Server) EnableCheckins() { s.Checkins = &checkin.Mirror{} }

// checkinsAPI gives a console that has just opened the whole wall.
func (s *Server) checkinsAPI(w http.ResponseWriter) {
	if s.Checkins == nil {
		writeJSON(w, 200, map[string]any{"enabled": false})
		return
	}
	c := s.Checkins.Snapshot()
	writeJSON(w, 200, map[string]any{"enabled": true, "people": c.Added, "total": c.Total})
}

// CloudOn says whether votes, remotes and check-ins go through the cloud service.
func (s *Server) CloudOn() bool {
	_, ok := s.Crowd.(*relay.Client)
	return ok
}
