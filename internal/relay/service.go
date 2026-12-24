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

	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/internal/crowdweb"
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
	return s, nil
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
	if !strings.HasPrefix(r.URL.Path, "/api/host/") {
		s.phones.ServeHTTP(w, r)
		return
	}
	got := sha256.Sum256([]byte(strings.TrimPrefix(r.Header.Get("authorization"), "Bearer ")))
	if subtle.ConstantTimeCompare(got[:], s.key[:]) != 1 {
		reply(w, 401, map[string]string{"error": "wrong key"})
		return
	}
	if r.Method != http.MethodPost {
		reply(w, 405, map[string]string{"error": "use POST"})
		return
	}
	switch r.URL.Path {
	case "/api/host/pull":
		s.mu.Lock()
		re := s.reactions
		s.reactions = make([]int, len(crowd.Emojis))
		s.mu.Unlock()
		reply(w, 200, Pull{Instance: s.instance, Poll: s.hub.State(""), Reactions: re})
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
