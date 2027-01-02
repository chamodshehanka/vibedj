// Package server serves the console on localhost, streams songs from the music folder, and relays commands from AI agents.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/chamodshehanka/vibedj/internal/ai"
	"github.com/chamodshehanka/vibedj/internal/checkin"
	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/internal/crowdweb"
	"github.com/chamodshehanka/vibedj/internal/djremote"
	"github.com/chamodshehanka/vibedj/internal/library"
	"github.com/chamodshehanka/vibedj/internal/lyrics"
	"github.com/chamodshehanka/vibedj/internal/remote"
	"github.com/chamodshehanka/vibedj/internal/set"
	"github.com/chamodshehanka/vibedj/internal/theme"
)

var localHost = regexp.MustCompile(`^(localhost|127\.0\.0\.1|\[::1\]):\d+$`)

type Server struct {
	Cfg config.Config
	Lib *library.Library

	mu       sync.Mutex
	screens  map[chan []byte]bool
	waiting  map[int64]chan ack
	seq      int64
	state    json.RawMessage
	stateAt  time.Time
	reports  map[string]json.RawMessage
	director directorBudget // the last preflight check and rehearsal, as the console reports them

	// Crowd is set when phone voting is on. CrowdURLs are the addresses phones can use.
	Crowd     crowd.Host
	CrowdURLs []string
	// Remote is the host's phone remote, when it is on. RemoteURLs are its addresses, without the key.
	Remote     *remote.Key
	RemoteURLs []string
	// DJ is the DJ's remote, the whole console on an iPad, when it is on. DJURLs are its addresses, without
	// the key. DJLive feeds the DJ pages that come over Wi-Fi.
	DJ     *remote.Key
	DJURLs []string
	DJLive *djremote.Broadcaster
	dj     djState
	// Checkins is the check-in wall, when it is on.
	Checkins *checkin.Mirror

	// KeepAwake, when set, keeps the computer awake while autopilot plays.
	KeepAwake *Awake
	awakeOnce sync.Once

	// Lyrics finds timed lyrics for songs, for lyric-match mixes.
	Lyrics *lyrics.Store

	// Version is shown by /api/info. Quit, if set, stops VibeDJ when a newer one takes over.
	Version string
	Quit    func()
}

type ack struct {
	OK  bool   `json:"ok"`
	Msg string `json:"msg"`
}

func New(cfg config.Config, lib *library.Library) *Server {
	return &Server{Cfg: cfg, Lib: lib, Lyrics: lyrics.New(filepath.Join(config.Dir(), "lyrics"), cfg.Lyrics != "off", ""), screens: map[chan []byte]bool{}, waiting: map[int64]chan ack{}, reports: map[string]json.RawMessage{}, DJLive: &djremote.Broadcaster{}}
}

// Start listens on 127.0.0.1 only.
func (s *Server) Start() (*http.Server, error) {
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", s.Cfg.Port))
	if err != nil {
		return nil, err
	}
	hs := &http.Server{Handler: s, ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = hs.Serve(ln) }()
	return hs, nil
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.Header().Set("cache-control", "no-store")
	w.Header().Set("x-content-type-options", "nosniff")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func readBody(r *http.Request, limit int64, v any) error {
	b, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		return err
	}
	if int64(len(b)) > limit {
		return errors.New("too large")
	}
	if len(b) == 0 {
		b = []byte("{}")
	}
	return json.Unmarshal(b, v)
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Only this computer may talk to the console, and only through its own address (blocks DNS rebinding).
	if !localHost.MatchString(strings.ToLower(r.Host)) {
		fail(w, 403, "Open VibeDJ at http://localhost")
		return
	}
	// Anything that changes state needs a custom header, which other websites cannot send here.
	if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("x-vibedj") != "1" {
		fail(w, 403, "Missing header")
		return
	}
	p := r.URL.Path
	switch {
	case p == "/theme.js":
		s.themeJS(w)
	case p == "/api/themes":
		writeJSON(w, 200, theme.List())
	case p == "/api/theme" && r.Method == http.MethodPost:
		var b struct {
			ID string `json:"id"`
		}
		if err := readBody(r, 4<<10, &b); err != nil {
			fail(w, 400, "Bad JSON")
			return
		}
		if err := s.SetTheme(b.ID); err != nil {
			fail(w, 400, err.Error())
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
	case p == "/api/theme/logo":
		s.logo(w, r)
	case strings.HasPrefix(p, "/api/theme/symbol/"):
		s.mu.Lock()
		id := s.Cfg.Theme
		s.mu.Unlock()
		n, err := strconv.Atoi(strings.TrimPrefix(p, "/api/theme/symbol/"))
		path, ok := theme.Symbol(id, n)
		serveImage(w, r, path, err == nil && ok)
	case strings.HasPrefix(p, "/api/crowd"):
		s.crowdAPI(w, r)
	case p == "/api/info":
		writeJSON(w, 200, map[string]any{"version": s.Version, "music": s.Lib.Root, "songs": s.Lib.Count(), "ai": ai.Available(s.Cfg)})
	case p == "/api/quit" && r.Method == http.MethodPost:
		if s.Quit == nil {
			fail(w, 409, "This VibeDJ can only be stopped where it was started.")
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
		go func() { time.Sleep(200 * time.Millisecond); s.Quit() }()
	case p == "/api/songs":
		if r.URL.Query().Get("refresh") != "" {
			s.Lib.Scan()
		}
		writeJSON(w, 200, s.Lib.List())
	case strings.HasPrefix(p, "/api/song/"):
		path, ct, ok := s.Lib.File(strings.TrimPrefix(p, "/api/song/"))
		if !ok {
			fail(w, 404, "No such song")
			return
		}
		f, err := os.Open(path)
		if err != nil {
			fail(w, 404, "Could not open the song")
			return
		}
		defer f.Close()
		st, _ := f.Stat()
		w.Header().Set("content-type", ct)
		w.Header().Set("cache-control", "no-store")
		http.ServeContent(w, r, "", st.ModTime(), f) // Handles range requests too.
	case strings.HasPrefix(p, "/api/analysis/"):
		id := strings.TrimPrefix(p, "/api/analysis/")
		if r.Method == http.MethodPost {
			var a library.Analysis
			if err := readBody(r, 4<<20, &a); err != nil {
				fail(w, 400, "Bad analysis")
				return
			}
			writeJSON(w, 200, map[string]bool{"ok": s.Lib.SaveAnalysis(id, a)})
			return
		}
		if a, ok := s.Lib.LoadAnalysis(id); ok {
			writeJSON(w, 200, a)
		} else {
			fail(w, 404, "Not analysed yet")
		}
	case strings.HasPrefix(p, "/api/lyrics/"):
		s.lyricsAPI(w, r, strings.TrimPrefix(p, "/api/lyrics/"))
	case p == "/api/sets":
		writeJSON(w, 200, set.List())
	case strings.HasPrefix(p, "/api/set/"):
		s.setAPI(w, strings.TrimPrefix(p, "/api/set/"))
	case p == "/api/meta" && r.Method == http.MethodPost:
		var b struct {
			ID       string  `json:"id"`
			BPM      float64 `json:"bpm"`
			Duration float64 `json:"duration"`
		}
		if err := readBody(r, 64<<10, &b); err != nil {
			fail(w, 400, "Bad JSON")
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": s.Lib.Remember(b.ID, b.BPM, b.Duration)})
	case p == "/api/plan" && r.Method == http.MethodPost:
		var b ai.Request
		if err := readBody(r, 256<<10, &b); err != nil {
			fail(w, 400, "Bad JSON")
			return
		}
		res, err := ai.Plan(r.Context(), s.Cfg, b)
		if err != nil {
			var e *ai.Error
			if errors.As(err, &e) {
				code := e.Status
				if code < 400 || code > 599 {
					code = 502
				}
				fail(w, code, e.Msg)
			} else {
				fail(w, 500, err.Error())
			}
			log.Printf("AI: %v", err)
			return
		}
		writeJSON(w, 200, res)
	case p == "/api/log" && r.Method == http.MethodPost:
		var b struct {
			Kind string `json:"kind"`
			Text string `json:"text"`
		}
		if err := readBody(r, 4<<10, &b); err != nil {
			fail(w, 400, "Bad JSON")
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": s.Note(b.Kind, b.Text) == nil})
	case p == "/api/direct":
		s.direct(w, r)
	case p == "/api/remote-link" || p == "/api/remote-link/revoke":
		s.remoteLink(w, r)
	case p == "/api/dj-link" || p == "/api/dj-link/revoke":
		s.djLink(w, r)
	case p == "/api/live" && r.Method == http.MethodPost:
		s.djLive(w, r)
	case p == "/api/checkins":
		s.checkinsAPI(w)
	case p == "/api/preflight" || p == "/api/rehearsal":
		// The console's reports on a set, which vibedj set check and vibedj set rehearse wait for.
		if r.Method == http.MethodPost {
			var raw json.RawMessage
			if err := readBody(r, 256<<10, &raw); err != nil {
				fail(w, 400, "Bad JSON")
				return
			}
			s.mu.Lock()
			s.reports[p] = raw
			s.mu.Unlock()
			writeJSON(w, 200, map[string]bool{"ok": true})
			return
		}
		s.mu.Lock()
		c := s.reports[p]
		s.mu.Unlock()
		if c == nil {
			fail(w, 404, "Nothing has run yet")
			return
		}
		writeJSON(w, 200, c)
	case p == "/api/autopilot/progress":
		s.progress(w, r)
	case p == "/api/events":
		s.events(w, r)
	case p == "/api/state":
		if r.Method == http.MethodPost {
			var raw json.RawMessage
			if err := readBody(r, 256<<10, &raw); err != nil {
				fail(w, 400, "Bad JSON")
				return
			}
			s.mu.Lock()
			s.state, s.stateAt = raw, time.Now()
			s.mu.Unlock()
			if s.KeepAwake != nil {
				if st := pilotState(raw); st != "off" {
					s.KeepAwake.Set(true)
					s.awakeOnce.Do(func() { go s.watchAwake() })
				}
			}
			writeJSON(w, 200, map[string]bool{"ok": true})
			return
		}
		s.mu.Lock()
		out := map[string]any{"open": len(s.screens) > 0, "state": s.state, "ageSeconds": nil}
		if s.state != nil {
			out["ageSeconds"] = int(time.Since(s.stateAt).Seconds())
		}
		s.mu.Unlock()
		writeJSON(w, 200, out)
	case p == "/api/ack" && r.Method == http.MethodPost:
		var b struct {
			CID int64  `json:"cid"`
			OK  bool   `json:"ok"`
			Msg string `json:"msg"`
		}
		if err := readBody(r, 16<<10, &b); err == nil {
			s.mu.Lock()
			if c, ok := s.waiting[b.CID]; ok {
				delete(s.waiting, b.CID)
				// Long enough for autopilot's status and queue, which agents read through get_set.
				if len(b.Msg) > 8000 {
					b.Msg = b.Msg[:8000]
				}
				c <- ack{b.OK, b.Msg}
			}
			s.mu.Unlock()
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
	case p == "/api/command" && r.Method == http.MethodPost:
		s.command(w, r)
	case strings.HasPrefix(p, "/api/"):
		fail(w, 404, "Not found")
	default:
		s.static(w, r)
	}
}

func (s *Server) static(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/", "/index.html":
		// The console lives at /app/, as it does on the website. Keep ?theme= and the like.
		u := "/app/"
		if r.URL.RawQuery != "" {
			u += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, u, http.StatusFound)
		return
	case "/stage.html": // the address before 0.4
		u := "/stage/"
		if r.URL.RawQuery != "" {
			u += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, u, http.StatusFound)
		return
	}
	crowdweb.ServeDist(w, r)
}

// events keeps a stream open to each console tab, for commands from agents.
func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		fail(w, 500, "Streaming not supported")
		return
	}
	w.Header().Set("content-type", "text/event-stream")
	w.Header().Set("cache-control", "no-store")
	ch := make(chan []byte, 256) // room for a DJ remote's fader moves
	s.mu.Lock()
	s.screens[ch] = true
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.screens, ch); s.mu.Unlock() }()
	_, _ = io.WriteString(w, ": hi\n\n")
	fl.Flush()
	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			_, _ = io.WriteString(w, ": ping\n\n")
		case m := <-ch:
			_, _ = fmt.Fprintf(w, "data: %s\n\n", m)
		}
		fl.Flush()
	}
}

// command sends one agent command to the open console and waits for it to say whether it worked.
func (s *Server) command(w http.ResponseWriter, r *http.Request) {
	var b map[string]any
	if err := readBody(r, 256<<10, &b); err != nil {
		fail(w, 400, "Bad JSON")
		return
	}
	msg, err := s.Do(r.Context(), b, 4*time.Second)
	if err != nil {
		code := 409
		if errors.Is(err, errNoSong) {
			code = 404
		}
		fail(w, code, err.Error())
		return
	}
	writeJSON(w, 200, ack{true, msg})
}

var errNoSong = errors.New("No song with that id. Use list_songs first.") //nolint:staticcheck // shown to people

// Do sends a command to the open console and returns what it answered. It gives up waiting, not sending, after wait.
func (s *Server) Do(ctx context.Context, b map[string]any, wait time.Duration) (string, error) {
	if b["t"] == "load" {
		id, _ := b["id"].(string)
		if _, ok := s.Lib.Get(id); !ok {
			return "", errNoSong
		}
	}
	s.mu.Lock()
	if len(s.screens) == 0 {
		s.mu.Unlock()
		return "", fmt.Errorf("The VibeDJ console is not open. Open http://localhost:%d in a browser first.", s.Cfg.Port) //nolint:staticcheck // shown to people
	}
	s.seq++
	cid := s.seq
	b["cid"] = cid
	reply := make(chan ack, 1)
	s.waiting[cid] = reply
	msg, _ := json.Marshal(b)
	for ch := range s.screens {
		select {
		case ch <- msg:
		default: // A tab that has stopped reading misses the command.
		}
	}
	s.mu.Unlock()
	t := time.NewTimer(wait)
	defer t.Stop()
	select {
	case a := <-reply:
		if a.OK {
			return a.Msg, nil
		}
		return "", errors.New(a.Msg)
	case <-t.C:
	case <-ctx.Done():
	}
	s.mu.Lock()
	delete(s.waiting, cid)
	s.mu.Unlock()
	return "Sent.", ctx.Err()
}

// State is the decks as the console last reported them, how long ago, and whether a console is open.
func (s *Server) State() (state json.RawMessage, age time.Duration, open bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state, time.Since(s.stateAt), len(s.screens) > 0
}

// Theme is the name of the chosen theme.
func (s *Server) Theme() string { s.mu.Lock(); defer s.mu.Unlock(); return s.Cfg.Theme }

// SetTheme changes the theme and saves it. Open pages pick it up when they reload.
func (s *Server) SetTheme(id string) error {
	if !theme.Exists(id) {
		return errors.New("No theme with that name") //nolint:staticcheck // shown to people
	}
	if _, err := config.Set("theme", id); err != nil {
		return err
	}
	s.mu.Lock()
	s.Cfg.Theme = id
	s.mu.Unlock()
	return nil
}

// Running reports whether a VibeDJ console already answers on this port, and its version ("" before 0.5).
func Running(port int) (version string, ok bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", fmt.Sprintf("http://localhost:%d/api/info", port), nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", false
	}
	defer res.Body.Close()
	var b struct {
		Version string  `json:"version"`
		Music   *string `json:"music"`
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&b) != nil || b.Music == nil {
		return "", false
	}
	return b.Version, true
}

// Stop asks the VibeDJ on this port to quit, and waits until the port is free.
func Stop(port int) error {
	req, _ := http.NewRequest("POST", fmt.Sprintf("http://localhost:%d/api/quit", port), strings.NewReader("{}"))
	req.Header.Set("x-vibedj", "1")
	c := http.Client{Timeout: 3 * time.Second}
	res, err := c.Do(req)
	if err != nil {
		return err
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		return errors.New("it did not agree to stop")
	}
	for i := 0; i < 40; i++ {
		ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			return ln.Close()
		}
		time.Sleep(100 * time.Millisecond)
	}
	return errors.New("it is still using the port")
}

// themeJS answers /theme.js with the chosen theme, read by every page before it draws anything.
func (s *Server) themeJS(w http.ResponseWriter) {
	s.mu.Lock()
	id := s.Cfg.Theme
	s.mu.Unlock()
	b, _ := json.Marshal(theme.Load(id)) // json.Marshal escapes <, > and &, so this is safe inside a script.
	w.Header().Set("content-type", "text/javascript; charset=utf-8")
	w.Header().Set("cache-control", "no-store")
	w.Header().Set("x-content-type-options", "nosniff")
	_, _ = w.Write([]byte("window.__vibedjTheme=" + string(b) + ";\n"))
}

// logo serves the chosen theme's logo image.
func (s *Server) logo(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	id := s.Cfg.Theme
	s.mu.Unlock()
	path, ok := theme.Logo(id)
	serveImage(w, r, path, ok)
}

// serveImage sends one of the theme's images. The policy stops an SVG from running anything.
func serveImage(w http.ResponseWriter, r *http.Request, path string, ok bool) {
	if !ok {
		fail(w, 404, "This theme has no such image")
		return
	}
	f, err := os.Open(path)
	if err != nil {
		fail(w, 404, "Could not open the image")
		return
	}
	defer f.Close()
	st, _ := f.Stat()
	w.Header().Set("cache-control", "no-store")
	w.Header().Set("x-content-type-options", "nosniff")
	w.Header().Set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
	http.ServeContent(w, r, filepath.Base(path), st.ModTime(), f)
}

// setAPI answers a set by name, with its songs found in the music folder and anything to look at before the event.
func (s *Server) setAPI(w http.ResponseWriter, name string) {
	problems := func(err error) {
		ps, ok := errors.AsType[set.Problems](err)
		if !ok {
			ps = set.Problems{{Msg: err.Error()}}
		}
		writeJSON(w, 422, map[string]any{"error": "The set has problems", "problems": []set.Problem(ps)})
	}
	f, err := set.Load(name)
	if errors.Is(err, set.ErrNoSet) {
		fail(w, 404, err.Error())
		return
	}
	if err != nil {
		problems(err)
		return
	}
	r, err := set.Resolve(f, s.Lib)
	if err != nil {
		problems(err)
		return
	}
	writeJSON(w, 200, map[string]any{"set": r, "warnings": set.Check(r)})
}

// lyricsAPI answers with a library song's timed lyrics. It can take a few seconds the first time, when it looks them up.
func (s *Server) lyricsAPI(w http.ResponseWriter, r *http.Request, id string) {
	song, ok := s.Lib.Get(id)
	path, _, ok2 := s.Lib.File(id)
	if !ok || !ok2 {
		fail(w, 404, "No such song")
		return
	}
	// The console sends the length it decoded, which the library may not know yet, to pick the right version.
	d, _ := strconv.ParseFloat(r.URL.Query().Get("d"), 64)
	if (d <= 0 || d > 7200) && song.Duration != nil {
		d = *song.Duration
	}
	l, _ := s.Lyrics.Get(r.Context(), lyrics.Song{ID: id, Artist: song.Artist, Title: song.Title, Duration: d, Path: path})
	writeJSON(w, 200, l)
}
