package server

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/chamodshehanka/vibedj/internal/remote"
)

// console is a fake console tab: it listens for commands, records them and says yes to each.
func console(t *testing.T, s *Server) (got func() []map[string]any) {
	t.Helper()
	hs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { r.Host = "localhost:4242"; s.ServeHTTP(w, r) }))
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() { cancel(); hs.Close() })
	req, _ := http.NewRequestWithContext(ctx, "GET", hs.URL+"/api/events", nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var cmds []map[string]any
	go func() {
		defer res.Body.Close()
		sc := bufio.NewScanner(res.Body)
		for sc.Scan() {
			line, ok := strings.CutPrefix(sc.Text(), "data: ")
			if !ok {
				continue
			}
			var c map[string]any
			if json.Unmarshal([]byte(line), &c) != nil || c["cid"] == nil {
				continue
			}
			mu.Lock()
			cmds = append(cmds, c)
			mu.Unlock()
			b, _ := json.Marshal(map[string]any{"cid": c["cid"], "ok": true, "msg": "done"})
			r, _ := http.NewRequest("POST", hs.URL+"/api/ack", strings.NewReader(string(b)))
			r.Header.Set("x-vibedj", "1")
			if res, err := http.DefaultClient.Do(r); err == nil {
				res.Body.Close()
			}
		}
	}()
	st := `{"a":{},"b":{},"autopilot":{"state":"on","set":"Party","speech":false},"master":0.75}`
	if w := do(s, "POST", "/api/state", "localhost:4242", st, true); w.Code != 200 {
		t.Fatal(w.Code)
	}
	return func() []map[string]any { mu.Lock(); defer mu.Unlock(); return append([]map[string]any(nil), cmds...) }
}

func TestRemote(t *testing.T) {
	t.Setenv("VIBEDJ_HOME", t.TempDir())
	s, _ := setup(t)
	s.Remote = &remote.Key{}
	key := s.Remote.New()
	s.RemoteURLs = []string{"http://192.168.1.20:4243/remote/"}
	hub := s.EnableCrowd([]string{"http://192.168.1.20:4243/"}, false)
	defer hub.Close()
	h := s.PhoneHandler(hub)
	got := console(t, s)
	req := func(method, path, body, k string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.RemoteAddr = "192.168.1.50:5555"
		r.Header.Set("x-vibedj-crowd", "1") // what the vote page sends
		r.AddCookie(&http.Cookie{Name: "vdj", Value: strings.Repeat("ab", 16)})
		if k != "" {
			r.Header.Set(remote.Header, k)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	// The page itself loads for anyone, holding nothing secret. Votes still work beside it.
	if w := req("GET", "/remote/", "", ""); w.Code != 200 {
		t.Fatal("remote page", w.Code)
	}
	if w := req("GET", "/crowd/", "", ""); w.Code != 200 {
		t.Fatal("vote page gone", w.Code)
	}
	// A voter's phone, or a wrong or old key, can do nothing.
	press := `{"action":"speech","nonce":"n0000001"}`
	for _, k := range []string{"", "1", strings.Repeat("0", 64), key[:63]} {
		for _, p := range []string{"/api/remote/state", "/api/remote/do"} {
			m := "GET"
			if strings.HasSuffix(p, "/do") {
				m = "POST"
			}
			if w := req(m, p, press, k); w.Code != 403 {
				t.Errorf("key %q reached %s: %d", k, p, w.Code)
			}
		}
	}
	if len(got()) != 0 {
		t.Fatal("a command got through without the key")
	}
	// With the key: state, then a press that arrives twice acts once.
	if w := req("GET", "/api/remote/state", "", key); w.Code != 200 || !strings.Contains(w.Body.String(), `"Party"`) || !strings.Contains(w.Body.String(), `"master":0.75`) {
		t.Fatal(w.Code, w.Body.String())
	}
	for range 2 {
		if w := req("POST", "/api/remote/do", press, key); w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	if c := got(); len(c) != 1 || c[0]["t"] != "autopilot" || c[0]["action"] != "speech" {
		t.Fatal("want one speech command", c)
	}
	if w := req("POST", "/api/remote/do", `{"action":"volume","value":0.5,"nonce":"n0000002"}`, key); w.Code != 200 {
		t.Fatal(w.Code)
	}
	if c := got(); len(c) != 2 || c[1]["t"] != "master" || c[1]["value"] != 0.5 {
		t.Fatal("want a master volume command", c)
	}
	// Anything else is refused before it reaches the console.
	for _, b := range []string{`{"action":"load","arg":"x","nonce":"n0000003"}`, `{"action":"volume","value":4,"nonce":"n0000004"}`, `{"action":"section","arg":"../x","nonce":"n0000005"}`, `{"action":"next","nonce":"x"}`, `{bad`} {
		if w := req("POST", "/api/remote/do", b, key); w.Code != 400 {
			t.Errorf("%s accepted: %d", b, w.Code)
		}
	}
	if len(got()) != 2 {
		t.Fatal("a bad press reached the console")
	}
	// The console gets the key for its QR code; revoking makes the old key useless.
	w := do(s, "POST", "/api/remote-link", "localhost:4242", "{}", true)
	if !strings.Contains(w.Body.String(), "/remote/#k="+key) {
		t.Fatal(w.Body.String())
	}
	if w := do(s, "POST", "/api/remote-link", "192.168.1.20:4242", "{}", true); w.Code == 200 {
		t.Fatal("the key is reachable from outside localhost")
	}
	do(s, "POST", "/api/remote-link/revoke", "localhost:4242", "{}", true)
	if w := req("GET", "/api/remote/state", "", key); w.Code != 403 {
		t.Fatal("a revoked key still works", w.Code)
	}
}

func TestRemoteOff(t *testing.T) {
	s, _ := setup(t)
	hub := s.EnableCrowd([]string{"http://192.168.1.20:4243/"}, false)
	defer hub.Close()
	h := s.PhoneHandler(hub)
	for _, p := range []string{"/remote/", "/api/remote/state"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", p, nil))
		if w.Code != 404 {
			t.Errorf("%s with the remote off: %d", p, w.Code)
		}
	}
	// With only the remote on, the vote page is not there.
	s2, _ := setup(t)
	s2.Remote = &remote.Key{}
	s2.Remote.New()
	h2 := s2.PhoneHandler(nil)
	for p, want := range map[string]int{"/crowd/": 404, "/api/crowd/state": 404, "/api/songs": 404, "/remote/": 200} {
		w := httptest.NewRecorder()
		h2.ServeHTTP(w, httptest.NewRequest("GET", p, nil))
		if w.Code != want {
			t.Errorf("%s: %d, want %d", p, w.Code, want)
		}
	}
}
