package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/internal/crowdweb"
	"github.com/chamodshehanka/vibedj/internal/djremote"
	"github.com/chamodshehanka/vibedj/internal/remote"
)

// RemoteDo carries out a button press from the host's phone, once, however many times it arrives.
func (s *Server) RemoteDo(a remote.Action) (string, error) {
	if s.Remote == nil {
		return "", errors.New("the remote is off")
	}
	if !s.Remote.Fresh(a.Nonce) {
		return "", remote.ErrSeen
	}
	cmd := map[string]any{"t": "autopilot", "action": a.Action}
	what := map[string]string{"speech": "pause for a speech", "resume": "resume", "pause": "pause autopilot", "next": "skip to the next song"}[a.Action]
	switch a.Action {
	case "section":
		cmd["section"] = a.Arg
		what = "start section " + a.Arg
	case "volume":
		cmd = map[string]any{"t": "master", "value": a.Value}
		what = fmt.Sprintf("volume %.0f%%", a.Value*100)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	msg, err := s.Do(ctx, cmd, 8*time.Second)
	if err != nil {
		s.Note("remote", "The host's remote asked to "+what+", and it failed: "+err.Error())
		return "", err
	}
	s.Note("remote", "The host's remote asked to "+what+".")
	return msg, nil
}

// RemoteStatus is what the remote shows: autopilot, the master volume, and how old that news is.
func (s *Server) RemoteStatus() (json.RawMessage, error) {
	st, age, open := s.State()
	if !open || st == nil {
		return nil, errors.New("The console is not open on the laptop.") //nolint:staticcheck // shown to people
	}
	var v struct {
		Autopilot json.RawMessage `json:"autopilot"`
		Master    *float64        `json:"master"`
	}
	_ = json.Unmarshal(st, &v)
	return json.Marshal(map[string]any{"autopilot": v.Autopilot, "master": v.Master, "age": age.Seconds()})
}

// RemoteHandler serves the remote on the phone listener.
func (s *Server) RemoteHandler() http.Handler {
	return &remote.Handler{Allow: s.Remote.Match, Do: s.RemoteDo, Status: s.RemoteStatus}
}

// PhoneHandler is everything phones can reach on this computer: the vote page when voting is on (hub is set),
// and the host's remote when it is on. Nothing else.
func (s *Server) PhoneHandler(hub *crowd.Hub) http.Handler {
	var votes, rem, dj http.Handler
	if hub != nil {
		votes = s.CrowdHandler(hub)
	}
	if s.Remote != nil {
		rem = s.RemoteHandler()
	}
	if s.DJ != nil {
		dj = s.DJHandler()
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		read := r.Method == http.MethodGet || r.Method == http.MethodHead
		switch {
		case remote.Routes(p):
			if rem == nil {
				http.Error(w, "Not found", 404)
				return
			}
			rem.ServeHTTP(w, r)
		case djremote.Routes(p):
			if dj == nil {
				http.Error(w, "Not found", 404)
				return
			}
			dj.ServeHTTP(w, r)
		case votes != nil:
			votes.ServeHTTP(w, r)
		case read && (p == "/favicon.svg" || strings.HasPrefix(p, "/_next/static/")) && !strings.Contains(p, ".."):
			crowdweb.ServeDist(w, r)
		case read && p == "/theme.js":
			s.themeJS(w)
		default:
			http.Error(w, "Not found", 404)
		}
	})
}

// remoteLink gives the console the remote's addresses, key included, for its QR code. Revoke makes a new key,
// so phones holding the old one stop working at once.
func (s *Server) remoteLink(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		fail(w, 405, "Use POST")
		return
	}
	if s.Remote == nil {
		writeJSON(w, 200, map[string]any{"enabled": false})
		return
	}
	if strings.HasSuffix(r.URL.Path, "/revoke") {
		s.Remote.New()
		s.Note("remote", "The host's remote got a new key. Phones with the old QR code no longer work.")
	}
	key := s.Remote.Get()
	urls := make([]string, 0, len(s.RemoteURLs))
	for _, u := range s.RemoteURLs {
		urls = append(urls, u+"#k="+key)
	}
	writeJSON(w, 200, map[string]any{"enabled": true, "urls": urls})
}
