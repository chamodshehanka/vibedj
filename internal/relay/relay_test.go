package relay

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/chamodshehanka/vibedj/internal/crowd"
)

const key = "0123456789abcdef0123456789abcdef"

func service(t *testing.T) (*Service, *httptest.Server) {
	s, err := NewService(key)
	if err != nil {
		t.Fatal(err)
	}
	h := httptest.NewServer(s)
	t.Cleanup(func() { h.Close(); s.Close() })
	return s, h
}

func TestKey(t *testing.T) {
	if _, err := NewService("short"); err == nil {
		t.Fatal("short key accepted")
	}
	_, h := service(t)
	for _, p := range []string{"pull", "poll", "close", "look"} {
		for _, k := range []string{"", "Bearer ", "Bearer wrong"} {
			r, _ := http.NewRequest("POST", h.URL+"/api/host/"+p, strings.NewReader("{}"))
			r.Header.Set("authorization", k)
			res, err := http.DefaultClient.Do(r)
			if err != nil || res.StatusCode != 401 {
				t.Fatalf("%s with %q: %v %v", p, k, res.StatusCode, err)
			}
		}
	}
	c := &Client{Base: h.URL, Key: "wrong", Emit: func(crowd.Event) {}}
	if err := c.Connect(context.Background()); err == nil || !strings.Contains(err.Error(), "VIBEDJ_CROWD_KEY") {
		t.Fatal(err)
	}
	c = &Client{Base: "http://example.com", Key: key}
	if err := c.Connect(context.Background()); err == nil || !strings.Contains(err.Error(), "https://") {
		t.Fatal("key would be sent without encryption", err)
	}
}

func TestFullVote(t *testing.T) {
	_, h := service(t)
	var mu sync.Mutex
	var events []crowd.Event
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	c := &Client{Base: h.URL + "/", Key: key,
		Emit: func(e crowd.Event) { mu.Lock(); events = append(events, e); mu.Unlock() },
		Look: func() Look {
			return Look{Theme: json.RawMessage(`{"id":"devfest"}`), Logo: []byte("PNG"), LogoName: "l.png"}
		}}
	if err := c.Connect(ctx); err != nil {
		t.Fatal(err)
	}
	st, err := c.Start([]string{"Hype it up", "Drop it!"}, 30)
	if err != nil {
		t.Fatal(err)
	}
	// 150 phones that all share one public address, as on venue Wi-Fi.
	for i := 0; i < 150; i++ {
		jar, _ := cookiejar.New(nil)
		p := &http.Client{Jar: jar}
		res, err := p.Get(h.URL + "/")
		if err != nil || res.StatusCode != 200 || res.Request.URL.Path != "/crowd/" {
			t.Fatal(err, res.Request.URL)
		}
		res.Body.Close()
		do := func(path, body string) int {
			r, _ := http.NewRequest("POST", h.URL+path, strings.NewReader(body))
			r.Header.Set("x-vibedj-crowd", "1")
			r.Header.Set("x-forwarded-for", "1.2.3.4, 203.0.113.9")
			res, err := p.Do(r)
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			return res.StatusCode
		}
		choice := 1
		if i%3 == 0 {
			choice = 0
		}
		if code := do("/api/crowd/vote", fmt.Sprintf(`{"id":%d,"choice":%d}`, st.ID, choice)); code != 200 {
			t.Fatal("phone", i, code)
		}
		if i == 0 {
			do("/api/crowd/react", `{"emoji":4}`)
		}
	}
	for path, want := range map[string]string{"/theme.js": `"id":"devfest"`, "/api/theme/logo": "PNG"} {
		res, _ := http.Get(h.URL + path)
		b := make([]byte, 200)
		n, _ := res.Body.Read(b)
		if !strings.Contains(string(b[:n]), want) {
			t.Fatal(path, string(b[:n]))
		}
	}
	time.Sleep(1500 * time.Millisecond)
	if got := c.State(""); got.Counts[0] != 50 || got.Counts[1] != 100 || !got.Running {
		t.Fatal(got)
	}
	c.End()
	time.Sleep(1200 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	finals, hearts := 0, 0
	for _, e := range events {
		if e.Final {
			finals++
			if e.Poll.Winner != 1 {
				t.Fatal(e.Poll)
			}
		}
		if e.Reactions != nil {
			hearts += e.Reactions[4]
		}
	}
	if finals != 1 || hearts != 1 {
		t.Fatal("finals", finals, "reactions", hearts)
	}
}

func TestRestartDuringVote(t *testing.T) {
	var got crowd.Event
	c := &Client{Emit: func(e crowd.Event) { got = e }}
	c.last = crowd.State{ID: 5, Running: true, Labels: []string{"A", "B"}, Counts: []int{3, 1}}
	c.take(Pull{Poll: crowd.State{Winner: -1}})
	if !got.Final || got.Poll.Winner != -1 || got.Poll.Running {
		t.Fatalf("%+v", got)
	}
}

func TestClientIP(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("x-forwarded-for", "9.9.9.9, 203.0.113.7")
	if ip := clientIP(r); ip != "203.0.113.7" {
		t.Fatal(ip)
	}
}
