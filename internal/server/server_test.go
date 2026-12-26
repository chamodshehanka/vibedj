package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/library"
)

func setup(t *testing.T) (*Server, string) {
	music, cache := t.TempDir(), t.TempDir()
	os.MkdirAll(filepath.Join(music, "House"), 0o755)
	os.WriteFile(filepath.Join(music, "House", "DJ One - Night Run.mp3"), []byte("ID3fake-audio-bytes"), 0o644)
	os.WriteFile(filepath.Join(music, ".hidden.mp3"), []byte("x"), 0o644)
	os.WriteFile(filepath.Join(music, "notes.txt"), []byte("x"), 0o644)
	lib := library.New(music, cache)
	lib.Scan()
	lib.WaitForTags()
	c := config.Defaults()
	c.OllamaURL = "http://127.0.0.1:1"
	return New(c, lib), library.ID("House/DJ One - Night Run.mp3")
}

func do(s *Server, method, path, host, body string, hdr bool) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Host = host
	if hdr {
		r.Header.Set("x-vibedj", "1")
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}

func TestSafety(t *testing.T) {
	s, _ := setup(t)
	if w := do(s, "GET", "/api/info", "evil.example:4242", "", false); w.Code != 403 {
		t.Fatal("bad host allowed", w.Code)
	}
	if w := do(s, "POST", "/api/meta", "localhost:4242", "{}", false); w.Code != 403 {
		t.Fatal("missing header allowed", w.Code)
	}
	if w := do(s, "GET", "/../../etc/passwd", "localhost:4242", "", false); w.Code == 200 {
		t.Fatal("traversal")
	}
	if w := do(s, "GET", "/app/", "127.0.0.1:4242", "", false); w.Code != 200 || !strings.Contains(w.Body.String(), "<html") {
		t.Fatal("index", w.Code)
	}
}

func TestPages(t *testing.T) {
	s, _ := setup(t)
	if w := do(s, "GET", "/?theme=devfest", "localhost:4242", "", false); w.Code != 302 || w.Header().Get("location") != "/app/?theme=devfest" {
		t.Fatal(w.Code, w.Header())
	}
	page := do(s, "GET", "/app/", "localhost:4242", "", false).Body.String()
	// Every script and style the page names must be embedded. Go leaves out _next unless told otherwise.
	files := regexp.MustCompile(`/_next/static/[^"\\\\]+\.(?:js|css)`).FindAllString(page, -1)
	if len(files) < 5 {
		t.Fatal("found only", files)
	}
	for _, f := range files {
		if w := do(s, "GET", f, "localhost:4242", "", false); w.Code != 200 || !strings.Contains(w.Header().Get("cache-control"), "immutable") && strings.Contains(f, "/chunks/") {
			t.Error(f, w.Code, w.Header())
		}
	}
}

func TestSongsAndAnalysis(t *testing.T) {
	s, id := setup(t)
	w := do(s, "GET", "/api/songs", "localhost:4242", "", false)
	if !strings.Contains(w.Body.String(), `"artist":"DJ One"`) || strings.Contains(w.Body.String(), "hidden") {
		t.Fatal(w.Body.String())
	}
	w = do(s, "GET", "/api/song/"+id, "localhost:4242", "", false)
	if w.Code != 200 || w.Header().Get("content-type") != "audio/mpeg" {
		t.Fatal("song", w.Code)
	}
	r := httptest.NewRequest("GET", "/api/song/"+id, nil)
	r.Host = "localhost:4242"
	r.Header.Set("range", "bytes=0-2")
	rw := httptest.NewRecorder()
	s.ServeHTTP(rw, r)
	if rw.Code != 206 || rw.Body.String() != "ID3" {
		t.Fatal("range", rw.Code, rw.Body.String())
	}
	if w := do(s, "GET", "/api/analysis/"+id, "localhost:4242", "", false); w.Code != 404 {
		t.Fatal("should be empty")
	}
	w = do(s, "POST", "/api/analysis/"+id, "localhost:4242", `{"bpm":124,"first":0.2,"sure":true,"drops":[64],"map":"AAAA"}`, true)
	if !strings.Contains(w.Body.String(), "true") {
		t.Fatal(w.Body.String())
	}
	do(s, "POST", "/api/meta", "localhost:4242", `{"id":"`+id+`","bpm":125.5}`, true)
	w = do(s, "GET", "/api/analysis/"+id, "localhost:4242", "", false)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"bpm":125.5`) {
		t.Fatal("corrected bpm should win", w.Body.String())
	}
	// Changing the file drops the saved analysis.
	path, _, _ := s.Lib.File(id)
	os.WriteFile(path, []byte("ID3different-and-longer"), 0o644)
	s.Lib.Scan()
	if w := do(s, "GET", "/api/analysis/"+id, "localhost:4242", "", false); w.Code != 404 {
		t.Fatal("stale analysis served")
	}
}

func TestCommandNeedsScreen(t *testing.T) {
	s, _ := setup(t)
	w := do(s, "POST", "/api/command", "localhost:4242", `{"t":"go"}`, true)
	if w.Code != 409 {
		t.Fatal(w.Code)
	}
	if w := do(s, "POST", "/api/command", "localhost:4242", `{"t":"load","id":"nope","deck":"a"}`, true); w.Code != 404 {
		t.Fatal(w.Code)
	}
	if w := do(s, "POST", "/api/plan", "localhost:4242", `{"request":"x"}`, true); w.Code != 503 && w.Code != 200 {
		t.Fatal(w.Code)
	}
}

var _ = http.MethodGet

func TestVersionAndQuit(t *testing.T) {
	s, _ := setup(t)
	if w := do(s, "GET", "/api/info", "localhost:4242", "", false); !strings.Contains(w.Body.String(), `"version":""`) {
		t.Fatal(w.Body.String())
	}
	if w := do(s, "POST", "/api/quit", "localhost:4242", "{}", true); w.Code != 409 {
		t.Fatal("nothing to stop", w.Code)
	}
	done := make(chan bool, 1)
	s.Version, s.Quit = "9.9.9", func() { done <- true }
	if w := do(s, "POST", "/api/quit", "localhost:4242", "{}", false); w.Code != 403 {
		t.Fatal("other websites must not be able to stop VibeDJ", w.Code)
	}
	if w := do(s, "POST", "/api/quit", "localhost:4242", "{}", true); w.Code != 200 {
		t.Fatal(w.Code)
	}
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("did not quit")
	}
}

func TestSets(t *testing.T) {
	t.Setenv("VIBEDJ_HOME", t.TempDir())
	s, id := setup(t)
	os.MkdirAll(filepath.Join(os.Getenv("VIBEDJ_HOME"), "sets"), 0o755)
	os.WriteFile(filepath.Join(os.Getenv("VIBEDJ_HOME"), "sets", "Party.json"), []byte(`{"name":"Party","sections":[{"id":"main","songs":["folder:House"]}]}`), 0o644)
	os.WriteFile(filepath.Join(os.Getenv("VIBEDJ_HOME"), "sets", "Bad.json"), []byte(`{"sections":[{"id":"main","songs":["../x.mp3"]}]}`), 0o644)
	if w := do(s, "GET", "/api/sets", "localhost:4242", "", false); w.Code != 200 || w.Body.String() != "[\"Bad\",\"Party\"]\n" {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := do(s, "GET", "/api/set/Party", "localhost:4242", "", false); w.Code != 200 || !strings.Contains(w.Body.String(), id) || !strings.Contains(w.Body.String(), "backup") {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := do(s, "GET", "/api/set/Bad", "localhost:4242", "", false); w.Code != 422 || !strings.Contains(w.Body.String(), "outside the music folder") {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := do(s, "GET", "/api/set/Nope", "localhost:4242", "", false); w.Code != 404 {
		t.Fatal(w.Code, w.Body.String())
	}
}

func TestEventLog(t *testing.T) {
	t.Setenv("VIBEDJ_HOME", t.TempDir())
	s, _ := setup(t)
	if w := do(s, "POST", "/api/log", "localhost:4242", `{"kind":"error","text":"Silence for 3 seconds:\nplaying the backup music."}`, true); w.Code != 200 {
		t.Fatal(w.Code)
	}
	b, err := os.ReadFile(filepath.Join(LogDir(), time.Now().Format("2006-01-02")+".log"))
	if err != nil || !strings.Contains(string(b), "error  Silence for 3 seconds: playing the backup music.") {
		t.Fatalf("%q %v", b, err)
	}
}

func TestProgress(t *testing.T) {
	t.Setenv("VIBEDJ_HOME", t.TempDir())
	s, _ := setup(t)
	if w := do(s, "GET", "/api/autopilot/progress", "localhost:4242", "", false); w.Code != 404 {
		t.Fatal(w.Code)
	}
	if w := do(s, "POST", "/api/autopilot/progress", "localhost:4242", `{"file":"Party","song":"x","pos":12}`, true); w.Code != 200 {
		t.Fatal(w.Code)
	}
	if w := do(s, "GET", "/api/autopilot/progress", "localhost:4242", "", false); w.Code != 200 || !strings.Contains(w.Body.String(), `"pos":12`) {
		t.Fatal(w.Code, w.Body.String())
	}
	if pilotState([]byte(`{"autopilot":{"state":"paused"}}`)) != "paused" || pilotState([]byte(`{"a":{}}`)) != "off" {
		t.Fatal("pilot state")
	}
}

func TestPreflight(t *testing.T) {
	s, _ := setup(t)
	if w := do(s, "GET", "/api/preflight", "localhost:4242", "", false); w.Code != 404 {
		t.Fatal("a check before any ran", w.Code)
	}
	if w := do(s, "POST", "/api/preflight", "localhost:4242", `{"set":"Party","total":3,"done":3,"running":false,"problems":[]}`, true); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := do(s, "GET", "/api/preflight", "localhost:4242", "", false); w.Code != 200 || !strings.Contains(w.Body.String(), `"Party"`) {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := do(s, "POST", "/api/preflight", "localhost:4242", `{bad`, true); w.Code != 400 {
		t.Fatal("bad JSON accepted", w.Code)
	}
	if w := do(s, "POST", "/api/preflight", "localhost:4242", `{}`, false); w.Code == 200 {
		t.Fatal("a post without the header was accepted")
	}
}

func TestLyrics(t *testing.T) {
	s, id := setup(t)
	s.Lyrics.Dir, s.Lyrics.Online = t.TempDir(), false
	if w := do(s, "GET", "/api/lyrics/nope", "localhost:4242", "", false); w.Code != 404 {
		t.Fatal("unknown song", w.Code)
	}
	w := do(s, "GET", "/api/lyrics/"+id, "localhost:4242", "", false)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"source":"none"`) {
		t.Fatal("no lyrics yet", w.Body.String())
	}
	path, _, _ := s.Lib.File(id)
	os.WriteFile(strings.TrimSuffix(path, ".mp3")+".lrc", []byte("[00:12.00]Come closer"), 0o644)
	w = do(s, "GET", "/api/lyrics/"+id, "localhost:4242", "", false)
	if !strings.Contains(w.Body.String(), `"source":"file"`) || !strings.Contains(w.Body.String(), `"text":"Come closer"`) {
		t.Fatal("lrc file", w.Body.String())
	}
}
