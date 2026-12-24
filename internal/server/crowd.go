package server

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/web"
)

// EnableCrowd turns on phone voting. Events from the hub go to every open console.
func (s *Server) EnableCrowd(urls []string) {
	s.CrowdURLs = urls
	s.Crowd = crowd.New(func(e crowd.Event) {
		if len(urls) > 0 {
			e2 := struct {
				crowd.Event
				URL string `json:"url"`
			}{e, urls[0]}
			b, _ := json.Marshal(e2)
			s.broadcast(b)
			return
		}
		b, _ := json.Marshal(e)
		s.broadcast(b)
	})
}

// broadcast sends one message to every open console tab. A tab that has stopped reading misses it.
func (s *Server) broadcast(msg []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for ch := range s.screens {
		select {
		case ch <- msg:
		default:
		}
	}
}

// crowdAPI handles the console's side of polls, on the localhost server.
func (s *Server) crowdAPI(w http.ResponseWriter, r *http.Request) {
	if s.Crowd == nil {
		if r.URL.Path == "/api/crowd" {
			writeJSON(w, 200, map[string]any{"enabled": false})
			return
		}
		fail(w, 409, "Phone voting is off. Start VibeDJ with --crowd.")
		return
	}
	switch {
	case r.URL.Path == "/api/crowd":
		writeJSON(w, 200, map[string]any{"enabled": true, "urls": s.CrowdURLs, "poll": s.Crowd.State(""), "emojis": crowd.Emojis})
	case r.URL.Path == "/api/crowd/poll" && r.Method == http.MethodPost:
		var b struct {
			Labels  []string `json:"labels"`
			Seconds int      `json:"seconds"`
		}
		if err := readBody(r, 4<<10, &b); err != nil {
			fail(w, 400, "Bad JSON")
			return
		}
		st, err := s.Crowd.Start(b.Labels, b.Seconds)
		if err != nil {
			fail(w, 400, err.Error())
			return
		}
		writeJSON(w, 200, st)
	case r.URL.Path == "/api/crowd/close" && r.Method == http.MethodPost:
		s.Crowd.End()
		writeJSON(w, 200, s.Crowd.State(""))
	default:
		fail(w, 404, "Not found")
	}
}

// CrowdHandler is the only thing phones can reach: the vote page and two small endpoints.
// It never touches the decks, the library, the AI or the settings.
func (s *Server) CrowdHandler() http.Handler {
	dist, _ := fs.Sub(web.Dist, "dist")
	static := map[string]bool{"/crowd.js": true, "/fonts.css": true, "/favicon.svg": true}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("x-content-type-options", "nosniff")
		h.Set("referrer-policy", "no-referrer")
		h.Set("content-security-policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		p := r.URL.Path
		voter := voterID(w, r)
		switch {
		case p == "/" && (r.Method == http.MethodGet || r.Method == http.MethodHead):
			h.Set("cache-control", "no-store")
			http.ServeFileFS(w, r, dist, "crowd.html")
		case static[p] || (strings.HasPrefix(p, "/fonts/") && !strings.Contains(p, "..")):
			http.ServeFileFS(w, r, dist, strings.TrimPrefix(p, "/"))
		case p == "/theme.js":
			s.themeJS(w)
		case p == "/api/theme/logo":
			s.logo(w, r)
		case p == "/api/crowd/state":
			writeJSON(w, 200, map[string]any{"poll": s.Crowd.State(voter), "emojis": crowd.Emojis})
		case (p == "/api/crowd/vote" || p == "/api/crowd/react") && r.Method == http.MethodPost:
			// The custom header means a page on another site cannot vote through someone's phone.
			if r.Header.Get("x-vibedj-crowd") != "1" || voter == "" {
				fail(w, 403, "Open the vote page again")
				return
			}
			var b struct {
				ID     int `json:"id"`
				Choice int `json:"choice"`
				Emoji  int `json:"emoji"`
			}
			if err := readBody(r, 256, &b); err != nil {
				fail(w, 400, "Bad request")
				return
			}
			ip, _, _ := net.SplitHostPort(r.RemoteAddr)
			var err error
			if p == "/api/crowd/vote" {
				err = s.Crowd.Vote(voter, ip, b.ID, b.Choice)
			} else {
				err = s.Crowd.React(voter, b.Emoji)
			}
			if err != nil {
				fail(w, 429, err.Error())
				return
			}
			writeJSON(w, 200, s.Crowd.State(voter))
		default:
			http.Error(w, "Not found", 404)
		}
	})
}

// voterID reads the phone's anonymous id, or gives it one on the vote page.
func voterID(w http.ResponseWriter, r *http.Request) string {
	if c, err := r.Cookie("vdj"); err == nil && len(c.Value) == 32 {
		if _, err := hex.DecodeString(c.Value); err == nil {
			return c.Value
		}
	}
	if r.URL.Path != "/" {
		return ""
	}
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	id := hex.EncodeToString(b)
	http.SetCookie(w, &http.Cookie{Name: "vdj", Value: id, Path: "/", MaxAge: 86400, HttpOnly: true, SameSite: http.SameSiteStrictMode})
	return id
}

// StartCrowd listens for phones on every network address of this computer.
func (s *Server) StartCrowd(port int) (*http.Server, error) {
	ln, err := net.Listen("tcp", fmt.Sprintf(":%d", port))
	if err != nil {
		return nil, err
	}
	hs := &http.Server{Handler: s.CrowdHandler(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 20 * time.Second, MaxHeaderBytes: 8 << 10}
	go func() { _ = hs.Serve(ln) }()
	return hs, nil
}

// LANURLs lists addresses phones on the same network can use, private IPv4 ones first.
func LANURLs(port int) []string {
	var priv, other []string
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		n, ok := a.(*net.IPNet)
		if !ok || n.IP.IsLoopback() || n.IP.To4() == nil || n.IP.IsLinkLocalUnicast() {
			continue
		}
		u := fmt.Sprintf("http://%s:%d/", n.IP, port)
		if n.IP.IsPrivate() {
			priv = append(priv, u)
		} else {
			other = append(other, u)
		}
	}
	return append(priv, other...)
}
