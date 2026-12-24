package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCrowdHandler(t *testing.T) {
	s, _ := setup(t)
	s.EnableCrowd([]string{"http://192.168.1.20:4243/"})
	defer s.Crowd.Close()
	h := s.CrowdHandler()
	req := func(method, path, body, cookie string, hdr bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.RemoteAddr = "192.168.1.50:5555"
		if cookie != "" {
			r.AddCookie(&http.Cookie{Name: "vdj", Value: cookie})
		}
		if hdr {
			r.Header.Set("x-vibedj-crowd", "1")
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	// The vote page hands out an id.
	w := req("GET", "/", "", "", false)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "crowd.js") {
		t.Fatal(w.Code)
	}
	var id string
	for _, c := range w.Result().Cookies() {
		if c.Name == "vdj" {
			id = c.Value
		}
	}
	if len(id) != 32 {
		t.Fatal("no voter id")
	}
	// Phones cannot reach anything of the console.
	for _, p := range []string{"/api/songs", "/api/state", "/api/info", "/index.html", "/app.js", "/api/events", "/stage.html"} {
		if w := req("GET", p, "", id, false); w.Code != 404 {
			t.Errorf("%s reachable from phones: %d", p, w.Code)
		}
	}
	if w := req("POST", "/api/command", `{"t":"stop"}`, id, true); w.Code != 404 {
		t.Fatal("command reachable from phones", w.Code)
	}
	// No poll yet: voting fails; then the console opens one.
	if w := req("POST", "/api/crowd/vote", `{"id":1,"choice":0}`, id, true); w.Code != 429 {
		t.Fatal(w.Code)
	}
	if w := do(s, "POST", "/api/crowd/poll", "localhost:4242", `{"labels":["Hype it up","Keep it chill"],"seconds":30}`, true); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := req("POST", "/api/crowd/vote", `{"id":1,"choice":1}`, id, false); w.Code != 403 {
		t.Fatal("vote without the header accepted", w.Code)
	}
	if w := req("POST", "/api/crowd/vote", `{"id":1,"choice":1}`, "", true); w.Code != 403 {
		t.Fatal("vote without an id accepted", w.Code)
	}
	w = req("POST", "/api/crowd/vote", `{"id":1,"choice":1}`, id, true)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"counts":[0,1]`) || !strings.Contains(w.Body.String(), `"voted":1`) {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := req("POST", "/api/crowd/react", `{"emoji":0}`, id, true); w.Code != 200 {
		t.Fatal(w.Code)
	}
	if w := req("POST", "/api/crowd/react", `{"emoji":0}`+strings.Repeat(" ", 400), id, true); w.Code != 400 {
		t.Fatal("big body accepted", w.Code)
	}
	if !strings.Contains(req("GET", "/", "", id, false).Header().Get("content-security-policy"), "default-src 'self'") {
		t.Fatal("no CSP")
	}
	// The console sees the poll and can close it.
	w = do(s, "GET", "/api/crowd", "localhost:4242", "", false)
	if !strings.Contains(w.Body.String(), `"enabled":true`) || !strings.Contains(w.Body.String(), "192.168.1.20") {
		t.Fatal(w.Body.String())
	}
	w = do(s, "POST", "/api/crowd/close", "localhost:4242", `{}`, true)
	if !strings.Contains(w.Body.String(), `"winner":1`) {
		t.Fatal(w.Body.String())
	}
}

func TestCrowdOff(t *testing.T) {
	s, _ := setup(t)
	if w := do(s, "GET", "/api/crowd", "localhost:4242", "", false); !strings.Contains(w.Body.String(), `"enabled":false`) {
		t.Fatal(w.Body.String())
	}
	if w := do(s, "POST", "/api/crowd/poll", "localhost:4242", `{"labels":["a","b"]}`, true); w.Code != 409 {
		t.Fatal(w.Code)
	}
}
