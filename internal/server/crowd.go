package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/internal/crowdweb"
	"github.com/chamodshehanka/vibedj/internal/djremote"
	"github.com/chamodshehanka/vibedj/internal/relay"
	"github.com/chamodshehanka/vibedj/internal/remote"
	"github.com/chamodshehanka/vibedj/internal/theme"
)

// crowdEvent sends a vote change or reactions to every open console, with the address for the QR code.
func (s *Server) crowdEvent(e crowd.Event) {
	msg := struct {
		crowd.Event
		URL string `json:"url,omitempty"`
	}{Event: e}
	if len(s.CrowdURLs) > 0 {
		msg.URL = s.CrowdURLs[0]
	}
	b, _ := json.Marshal(msg)
	s.broadcast(b)
}

// EnableCrowd counts votes on this computer. Phones must be able to reach it.
// shared is true when phones come through a tunnel or proxy, so they all look like one network address.
func (s *Server) EnableCrowd(urls []string, shared bool) *crowd.Hub {
	s.CrowdURLs = urls
	hub := crowd.New(s.crowdEvent)
	if shared {
		hub.PerIP = crowd.PerIPShared
	}
	s.Crowd = hub
	return hub
}

// EnableCloudCrowd lets the cloud service count votes. This computer only makes outgoing requests to it.
func (s *Server) EnableCloudCrowd(ctx context.Context, base, key string) error {
	s.CrowdURLs = []string{strings.TrimRight(base, "/") + "/"}
	c := &relay.Client{Base: base, Key: key, Emit: s.crowdEvent, Look: s.look}
	if s.Remote != nil {
		c.Remote = func() *relay.RemoteOut {
			st, _ := s.RemoteStatus()
			return &relay.RemoteOut{Hash: s.Remote.Hash(), Status: st}
		}
		c.OnRemote = func(a remote.Action) { _, _ = s.RemoteDo(a) }
	}
	if s.DJ != nil {
		c.DJ = func() *relay.RemoteOut { return &relay.RemoteOut{Hash: s.DJ.Hash()} }
		c.OnDJ = func(a djremote.Action) { _ = s.DJDo(a) }
		c.OnCall = s.DJCall
	}
	if s.Checkins != nil {
		c.Checkins = s.Checkins
		c.OnCheckins = s.pushCheckins
		c.Hide = s.takeHidden
	}
	if err := c.Connect(ctx); err != nil {
		s.CrowdURLs = nil
		return err
	}
	s.Crowd = c
	if s.DJ != nil {
		s.dj.mu.Lock()
		s.dj.upstream = c
		s.dj.mu.Unlock()
	}
	return nil
}

// look is the chosen theme and its logo, so the phone page matches the stage.
func (s *Server) look() relay.Look {
	s.mu.Lock()
	id := s.Cfg.Theme
	s.mu.Unlock()
	var l relay.Look
	l.Theme, _ = json.Marshal(theme.Load(id))
	if p, ok := theme.Logo(id); ok {
		if b, err := os.ReadFile(p); err == nil && len(b) <= relay.MaxLogo {
			l.Logo, l.LogoName = b, filepath.Base(p)
		}
	}
	return l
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

// CrowdHandler is the only thing phones can reach on this computer. See package crowdweb.
func (s *Server) CrowdHandler(hub *crowd.Hub) http.Handler {
	return &crowdweb.Handler{
		Hub:   hub,
		Theme: func(w http.ResponseWriter, _ *http.Request) { s.themeJS(w) },
		Logo:  s.logo,
	}
}

// StartCrowd listens for phones on every network address of this computer. hub is nil when only the remote is on.
func (s *Server) StartCrowd(hub *crowd.Hub, port int) (*http.Server, error) {
	ln, err := net.Listen("tcp", fmt.Sprintf(":%d", port))
	if err != nil {
		return nil, err
	}
	hs := &http.Server{Handler: s.PhoneHandler(hub), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 20 * time.Second, MaxHeaderBytes: 8 << 10}
	go func() { _ = hs.Serve(ln) }()
	return hs, nil
}

// LANURLs lists addresses phones on the same network can use, best first: Wi-Fi and Ethernet before
// VPNs, virtual machines and containers, and private addresses before others.
func LANURLs(port int) []string {
	type cand struct {
		url  string
		rank int
	}
	var cs []cand
	ifaces, _ := net.Interfaces()
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			n, ok := a.(*net.IPNet)
			if !ok || n.IP.To4() == nil || n.IP.IsLoopback() || n.IP.IsLinkLocalUnicast() {
				continue
			}
			cs = append(cs, cand{fmt.Sprintf("http://%s:%d/", n.IP, port), rankIface(ifc.Name, n.IP)})
		}
	}
	sort.SliceStable(cs, func(i, j int) bool { return cs[i].rank < cs[j].rank })
	out := make([]string, 0, len(cs))
	for _, c := range cs {
		out = append(out, c.url)
	}
	return out
}

// rankIface puts real Wi-Fi and Ethernet first. Lower is better.
func rankIface(name string, ip net.IP) int {
	n := strings.ToLower(name)
	r := 20
	switch {
	case strings.HasPrefix(n, "en"), strings.HasPrefix(n, "eth"), strings.HasPrefix(n, "wl"), strings.HasPrefix(n, "wi-fi"), strings.HasPrefix(n, "ethernet"):
		r = 0
	case strings.HasPrefix(n, "utun"), strings.HasPrefix(n, "tun"), strings.HasPrefix(n, "tap"), strings.HasPrefix(n, "wg"), strings.HasPrefix(n, "ppp"), strings.HasPrefix(n, "ipsec"), strings.Contains(n, "vpn"), strings.HasPrefix(n, "tailscale"), strings.HasPrefix(n, "zt"):
		r = 60 // VPNs: phones in the room are not on them
	case strings.HasPrefix(n, "docker"), strings.HasPrefix(n, "br-"), strings.HasPrefix(n, "veth"), strings.HasPrefix(n, "bridge"), strings.HasPrefix(n, "vmnet"), strings.HasPrefix(n, "vbox"), strings.HasPrefix(n, "virbr"), strings.HasPrefix(n, "vethernet"), strings.Contains(n, "virtual"):
		r = 80 // containers and virtual machines
	}
	if !ip.IsPrivate() {
		r += 5
	}
	return r
}
