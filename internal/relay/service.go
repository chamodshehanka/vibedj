// Package relay lets phones vote through a small service on the internet, such as Cloud Run, when they cannot
// reach the DJ's laptop. The laptop only makes outgoing requests: it opens votes and pulls the counts.
//
// The service holds one vote in memory, so it must run as a single instance.
package relay

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/chamodshehanka/vibedj/internal/checkin"
	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/internal/crowdweb"
	"github.com/chamodshehanka/vibedj/internal/djremote"
	"github.com/chamodshehanka/vibedj/internal/remote"
)

const (
	MaxLogo   = 1 << 20
	maxTheme  = 64 << 10
	MinKeyLen = 24
)

// Look is the theme and logo the laptop sends, so the phone page matches the stage.
type Look struct {
	Theme    json.RawMessage `json:"theme"`
	Logo     []byte          `json:"logo,omitempty"`
	LogoName string          `json:"logoName,omitempty"`
}

// Pull is what the laptop gets about once a second.
type Pull struct {
	// Instance changes when the service restarts, so the laptop knows to send the look again.
	Instance  string      `json:"instance"`
	Poll      crowd.State `json:"poll"`
	Reactions []int       `json:"reactions"`
	// Remote holds the host's button presses since the last pull.
	Remote []remote.Action `json:"remote,omitempty"`
	// DJ holds what the DJ remote sent that the stream has not carried yet.
	DJ *HostMsg `json:"dj,omitempty"`
	// Watching says a DJ page is open, so the laptop should send the decks.
	Watching bool `json:"watching,omitempty"`
	// Checkins are the check-in wall's changes since the laptop's cursor, when the wall is on.
	Checkins *checkin.Feed `json:"checkins,omitempty"`
}

// PullIn is what the laptop sends with each pull.
type PullIn struct {
	// Remote is set while the host's remote is on.
	Remote *RemoteOut `json:"remote,omitempty"`
	// DJ is set while the DJ remote is on. Only the hash is used.
	DJ *RemoteOut `json:"dj,omitempty"`
	// Checkin is the laptop's place in the check-in feed.
	Checkin *Cursor `json:"checkin,omitempty"`
	// Hide takes names off the check-in wall.
	Hide []string `json:"hide,omitempty"`
}

// Cursor is a place in the check-in feed.
type Cursor struct {
	Instance string `json:"instance"`
	Seq      int64  `json:"seq"`
}

// RemoteOut lets the service check the remote's key, by its hash only, and show the laptop's status.
type RemoteOut struct {
	Hash   string          `json:"hash"`
	Status json.RawMessage `json:"status,omitempty"`
}

// Service is the HTTP handler the cloud runs.
type Service struct {
	hub      *crowd.Hub
	phones   *crowdweb.Handler
	key      [32]byte
	instance string

	mu        sync.Mutex
	look      Look
	reactions []int

	remoteOn     bool
	remoteHash   [32]byte
	remoteStatus json.RawMessage
	remoteAt     time.Time
	remoteQueue  []remote.Action
	remoteH      *remote.Handler

	// The DJ remote.
	djOn      bool
	djHash    [32]byte
	djH       *djremote.Handler
	djLive    *djremote.Broadcaster
	djSeen    *remote.Key
	djStream  bool
	streamGen int
	hostQ     HostMsg
	wake      chan struct{}
	calls     map[string]chan Reply
	pulledAt  time.Time
	hostQAt   time.Time // when the oldest thing in hostQ was queued

	// The check-in wall, when CHECKIN_KEYS is set.
	checkins *checkin.Store
	checkinH *checkin.Handler
}

// NewService needs a long random key, shared only with the DJ's laptop.
func NewService(key string) (*Service, error) {
	if len(key) < MinKeyLen {
		return nil, errors.New("CROWD_KEY must be at least 24 characters; make one with: openssl rand -hex 24")
	}
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	s := &Service{key: sha256.Sum256([]byte(key)), instance: hex.EncodeToString(b), reactions: make([]int, len(crowd.Emojis))}
	s.hub = crowd.New(s.collect)
	s.hub.PerIP = crowd.PerIPShared
	s.phones = &crowdweb.Handler{Hub: s.hub, Theme: s.themeJS, Logo: s.logo, IP: clientIP}
	s.remoteH = &remote.Handler{Allow: s.remoteAllow, Do: s.remoteDo, Status: s.remoteState}
	s.wake = make(chan struct{}, 1)
	s.calls = map[string]chan Reply{}
	s.djLive = &djremote.Broadcaster{}
	s.djH = &djremote.Handler{Allow: s.djAllow, Do: s.enqueue, Call: s.call, Live: s.djLive}
	return s, nil
}

// Checkins turns on the check-in wall, for the registration desks with these keys.
func (s *Service) Checkins(keys checkin.Keys) {
	s.checkins = checkin.NewStore()
	s.checkinH = &checkin.Handler{Store: s.checkins, Keys: keys, Changed: s.poke}
}

// Close stops the service's background work.
func (s *Service) Close() { s.hub.Close() }

func (s *Service) collect(e crowd.Event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, n := range e.Reactions {
		// Keep only a screenful if the laptop has gone quiet.
		s.reactions[i] = min(s.reactions[i]+n, 60)
	}
}

func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if remote.Routes(r.URL.Path) {
		s.remoteH.ServeHTTP(w, r)
		return
	}
	if djremote.Routes(r.URL.Path) {
		s.djH.ServeHTTP(w, r)
		return
	}
	if checkin.Routes(r.URL.Path) {
		if s.checkinH == nil {
			reply(w, 404, map[string]string{"error": "the check-in wall is off: set CHECKIN_KEYS on the service"})
			return
		}
		s.checkinH.ServeHTTP(w, r)
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/api/host/") {
		s.phones.ServeHTTP(w, r)
		return
	}
	got := sha256.Sum256([]byte(strings.TrimPrefix(r.Header.Get("authorization"), "Bearer ")))
	if subtle.ConstantTimeCompare(got[:], s.key[:]) != 1 {
		reply(w, 401, map[string]string{"error": "wrong key"})
		return
	}
	if r.URL.Path == "/api/host/stream" && r.Method == http.MethodGet {
		s.stream(w, r)
		return
	}
	if r.Method != http.MethodPost {
		reply(w, 405, map[string]string{"error": "use POST"})
		return
	}
	switch r.URL.Path {
	case "/api/host/live":
		s.live(w, r)
	case "/api/host/pull":
		var in PullIn
		if raw, _ := io.ReadAll(io.LimitReader(r.Body, 64<<10+1)); len(raw) > 0 && (len(raw) > 64<<10 || json.Unmarshal(raw, &in) != nil) {
			reply(w, 400, map[string]string{"error": "bad request"})
			return
		}
		s.mu.Lock()
		re := s.reactions
		s.reactions = make([]int, len(crowd.Emojis))
		s.remoteOn = false
		if in.Remote != nil {
			if h, err := hex.DecodeString(in.Remote.Hash); err == nil && len(h) == 32 {
				s.remoteOn = true
				copy(s.remoteHash[:], h)
				s.remoteStatus, s.remoteAt = in.Remote.Status, time.Now()
			}
		}
		acts := s.remoteQueue
		s.remoteQueue = nil
		s.djOn = false
		if in.DJ != nil {
			if h, err := hex.DecodeString(in.DJ.Hash); err == nil && len(h) == 32 {
				s.djOn = true
				copy(s.djHash[:], h)
			}
		}
		s.pulledAt = time.Now()
		var dj *HostMsg
		// The stream normally carries these at once. If it has not, it may be stuck: send them now.
		if !s.hostQ.empty() && (!s.djStream || time.Since(s.hostQAt) > 1500*time.Millisecond) {
			m := s.hostQ
			s.hostQ, s.hostQAt, dj = HostMsg{}, time.Time{}, &m
		} else {
			s.hostQ.Poke = false // this pull is the one it asked for
		}
		s.mu.Unlock()
		out := Pull{Instance: s.instance, Poll: s.hub.State(""), Reactions: re, Remote: acts, DJ: dj, Watching: s.djLive.Watching()}
		if s.checkins != nil {
			for _, id := range in.Hide {
				s.checkins.Hide(id)
			}
			var c Cursor
			if in.Checkin != nil {
				c = *in.Checkin
			}
			f := s.checkins.Since(c.Instance, c.Seq)
			out.Checkins = &f
		}
		reply(w, 200, out)
	case "/api/host/poll":
		var b struct {
			Labels  []string `json:"labels"`
			Seconds int      `json:"seconds"`
		}
		if !body(w, r, 4<<10, &b) {
			return
		}
		st, err := s.hub.Start(b.Labels, b.Seconds)
		if err != nil {
			reply(w, 400, map[string]string{"error": err.Error()})
			return
		}
		reply(w, 200, st)
	case "/api/host/close":
		s.hub.End()
		reply(w, 200, s.hub.State(""))
	case "/api/host/look":
		var l Look
		if !body(w, r, 2*MaxLogo+maxTheme, &l) {
			return
		}
		if len(l.Theme) > maxTheme || len(l.Logo) > MaxLogo {
			reply(w, 400, map[string]string{"error": "theme or logo too big"})
			return
		}
		s.mu.Lock()
		s.look = l
		s.mu.Unlock()
		reply(w, 200, map[string]bool{"ok": true})
	default:
		reply(w, 404, map[string]string{"error": "not found"})
	}
}

func (s *Service) remoteAllow(key string) bool {
	s.mu.Lock()
	on, h := s.remoteOn, s.remoteHash
	s.mu.Unlock()
	return on && remote.MatchHash(key, h)
}

// remoteDo keeps a button press until the laptop's next pull. The laptop ignores repeats.
func (s *Service) remoteDo(a remote.Action) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.remoteQueue) >= 20 {
		return "", errors.New("the laptop has not collected the last presses; it may be offline")
	}
	s.remoteQueue = append(s.remoteQueue, a)
	return "Sent to the laptop.", nil
}

func (s *Service) remoteState() (json.RawMessage, error) {
	s.mu.Lock()
	raw, at := s.remoteStatus, s.remoteAt
	s.mu.Unlock()
	var v map[string]any
	if at.IsZero() {
		return nil, errors.New("The laptop has not reported yet.") //nolint:staticcheck // shown to people
	}
	if json.Unmarshal(raw, &v) != nil || v == nil {
		return nil, errors.New("The console is not open on the laptop.") //nolint:staticcheck // shown to people
	}
	age, _ := v["age"].(float64)
	v["age"] = age + time.Since(at).Seconds()
	return json.Marshal(v)
}

func (s *Service) themeJS(w http.ResponseWriter, _ *http.Request) {
	s.mu.Lock()
	raw := s.look.Theme
	s.mu.Unlock()
	h := w.Header()
	h.Set("content-type", "text/javascript; charset=utf-8")
	h.Set("cache-control", "no-store")
	var v any
	if len(raw) == 0 || json.Unmarshal(raw, &v) != nil {
		return
	}
	b, _ := json.Marshal(v) // escapes <, > and &
	_, _ = w.Write([]byte("window.__vibedjTheme=" + string(b) + ";\n"))
}

func (s *Service) logo(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	b, name := s.look.Logo, s.look.LogoName
	s.mu.Unlock()
	types := map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml"}
	ct := types[strings.ToLower(filepath.Ext(name))]
	if len(b) == 0 || ct == "" {
		http.Error(w, "Not found", 404)
		return
	}
	w.Header().Set("content-type", ct)
	w.Header().Set("cache-control", "public, max-age=300")
	w.Header().Set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
	_, _ = w.Write(b)
}

// clientIP reads the address Cloud Run's front end saw. It adds that address last, so earlier entries, which a
// phone could make up, are ignored.
func clientIP(r *http.Request) string {
	f := strings.Split(r.Header.Get("x-forwarded-for"), ",")
	if ip := strings.TrimSpace(f[len(f)-1]); net.ParseIP(ip) != nil {
		return ip
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	return ip
}

func body(w http.ResponseWriter, r *http.Request, max int64, v any) bool {
	b, err := io.ReadAll(io.LimitReader(r.Body, max+1))
	if err != nil || int64(len(b)) > max || json.Unmarshal(b, v) != nil {
		reply(w, 400, map[string]string{"error": "bad request"})
		return false
	}
	return true
}

func reply(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.Header().Set("cache-control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

// NewServer wraps the service with timeouts that suit many phones.
func NewServer(addr string, h http.Handler) *http.Server {
	return &http.Server{Addr: addr, Handler: h, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 90 * time.Second, MaxHeaderBytes: 16 << 10}
}
