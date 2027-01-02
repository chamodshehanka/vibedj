package relay

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/chamodshehanka/vibedj/internal/checkin"
	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/internal/djremote"
	"github.com/chamodshehanka/vibedj/internal/remote"
)

const desk = "dddddddddddddddddddddddddddd"

func TestDJThroughService(t *testing.T) {
	s, h := service(t)
	keys, _ := checkin.ParseKeys("desk1:" + desk)
	s.Checkins(keys)
	var dk remote.Key
	djKey := dk.New()
	var mu sync.Mutex
	var got []djremote.Action
	var changes []checkin.Change
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	mirror := &checkin.Mirror{}
	c := &Client{Base: h.URL, Key: key, Emit: func(crowd.Event) {},
		DJ:   func() *RemoteOut { return &RemoteOut{Hash: dk.Hash()} },
		OnDJ: func(a djremote.Action) { mu.Lock(); got = append(got, a); mu.Unlock() },
		OnCall: func(_ context.Context, m string, p json.RawMessage) (json.RawMessage, error) {
			return json.RawMessage(`{"songs":[{"id":"abc","title":"` + m + `"}]}`), nil
		},
		Checkins: mirror, OnCheckins: func(ch checkin.Change) { mu.Lock(); changes = append(changes, ch); mu.Unlock() }}
	if err := c.Connect(ctx); err != nil {
		t.Fatal(err)
	}
	call := func(method, path, hdr, k, body string) *http.Response {
		req, _ := http.NewRequest(method, h.URL+path, strings.NewReader(body))
		if k != "" {
			req.Header.Set(hdr, k)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	// Each key opens only its own routes.
	for _, k := range []string{"", key, desk, "Bearer " + desk, strings.Repeat("a", 64)} {
		if r := call("POST", "/api/dj/do", djremote.Header, k, `{"action":"ctl","key":"xf","value":0.5}`); r.StatusCode != 403 {
			t.Errorf("key %q reached the DJ remote: %d", k, r.StatusCode)
		}
	}
	for _, k := range []string{"Bearer " + djKey, "Bearer " + desk} {
		if r := call("POST", "/api/host/pull", "authorization", k, `{}`); r.StatusCode != 401 {
			t.Errorf("key %q reached the laptop's routes: %d", k, r.StatusCode)
		}
		if r := call("GET", "/api/host/stream", "authorization", k, ``); r.StatusCode != 401 {
			t.Errorf("key %q reached the laptop's stream: %d", k, r.StatusCode)
		}
	}
	for _, k := range []string{"Bearer " + djKey, "Bearer " + key} {
		if r := call("POST", "/api/checkin", "authorization", k, `{"name":"X"}`); r.StatusCode != 401 {
			t.Errorf("key %q reached the check-in desk: %d", k, r.StatusCode)
		}
	}
	if r := call("POST", "/api/dj/do", djremote.Header, djKey, `{"action":"ctl","key":"xf","value":9}`); r.StatusCode != 400 {
		t.Fatal("a value out of range got through", r.StatusCode)
	}

	// Live frames reach an open DJ page, and the laptop hears that one is open.
	req, _ := http.NewRequestWithContext(ctx, "GET", h.URL+"/api/dj/live", nil)
	req.Header.Set(djremote.Header, djKey)
	live, err := http.DefaultClient.Do(req)
	if err != nil || live.StatusCode != 200 {
		t.Fatal(err, live.StatusCode)
	}
	defer live.Body.Close()
	frames := make(chan string, 20)
	go func() {
		sc := bufio.NewScanner(live.Body)
		ev := ""
		for sc.Scan() {
			l := sc.Text()
			if strings.HasPrefix(l, "event: ") {
				ev = l[7:]
			}
			if strings.HasPrefix(l, "data: ") {
				frames <- ev + " " + l[6:]
			}
		}
	}()
	if w, err := c.SendLive(ctx, LiveIn{Live: json.RawMessage(`{"xf":0.25}`)}); err != nil || !w {
		t.Fatal("watching", w, err)
	}
	select {
	case f := <-frames:
		if f != `live {"xf":0.25}` {
			t.Fatal(f)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no live frame")
	}

	// Presses reach the laptop over the stream, well before the next pull.
	time.Sleep(300 * time.Millisecond) // let the stream connect
	t0 := time.Now()
	if r := call("POST", "/api/dj/do", djremote.Header, djKey, `[{"action":"ctl","key":"a.low","value":0.1},{"action":"ctl","key":"xf","value":1}]`); r.StatusCode != 200 {
		t.Fatal(r.StatusCode)
	}
	if r := call("POST", "/api/dj/do", djremote.Header, djKey, `{"action":"play","deck":"b","value":1,"nonce":"n1234567"}`); r.StatusCode != 200 {
		t.Fatal(r.StatusCode)
	}
	// A retried press acts once.
	call("POST", "/api/dj/do", djremote.Header, djKey, `{"action":"play","deck":"b","value":1,"nonce":"n1234567"}`)
	for {
		mu.Lock()
		n := len(got)
		mu.Unlock()
		if n >= 3 {
			break
		}
		if time.Since(t0) > 3*time.Second {
			t.Fatal("presses never arrived", got)
		}
		time.Sleep(5 * time.Millisecond)
	}
	if d := time.Since(t0); d > 700*time.Millisecond {
		t.Errorf("presses took %s; the stream should carry them at once", d)
	}
	time.Sleep(200 * time.Millisecond)
	mu.Lock()
	if len(got) != 3 || got[0].Key != "a.low" || got[2].Action != "play" {
		t.Fatal(got)
	}
	mu.Unlock()

	// Questions go to the laptop and back.
	r := call("POST", "/api/dj/call", djremote.Header, djKey, `{"method":"songs","params":{"q":"x"}}`)
	var ans map[string]any
	_ = json.NewDecoder(r.Body).Decode(&ans)
	if r.StatusCode != 200 || !strings.Contains(fmtJSON(ans), `"title":"songs"`) {
		t.Fatal(r.StatusCode, ans)
	}
	if r := call("POST", "/api/dj/call", djremote.Header, djKey, `{"method":"rm -rf"}`); r.StatusCode != 400 {
		t.Fatal(r.StatusCode)
	}

	// A check-in reaches the laptop at once, through a poke and a pull.
	t0 = time.Now()
	if r := call("POST", "/api/checkin", "authorization", "Bearer "+desk, `{"name":"Nimal","ticket":"T1"}`); r.StatusCode != 200 {
		t.Fatal(r.StatusCode)
	}
	for {
		mu.Lock()
		n := len(changes)
		mu.Unlock()
		if n > 0 {
			break
		}
		if time.Since(t0) > 3*time.Second {
			t.Fatal("check-in never arrived")
		}
		time.Sleep(5 * time.Millisecond)
	}
	mu.Lock()
	if len(changes[0].Added) != 1 || changes[0].Added[0].Name != "Nimal" || changes[0].Total != 1 {
		t.Fatalf("%+v", changes)
	}
	mu.Unlock()

	// Revoking on the laptop reaches the service with the next pull, and ends the old key's open streams.
	open := call("GET", "/api/dj/live", djremote.Header, djKey, "")
	ended := make(chan struct{})
	go func() { _, _ = io.Copy(io.Discard, open.Body); close(ended) }()
	dk.New()
	time.Sleep(1500 * time.Millisecond)
	if r := call("POST", "/api/dj/do", djremote.Header, djKey, `{"action":"go","nonce":"abcdefgh"}`); r.StatusCode != 403 {
		t.Fatal("a revoked key still works", r.StatusCode)
	}
	select {
	case <-ended:
	case <-time.After(3 * time.Second):
		t.Fatal("a revoked key's stream stayed open")
	}
}

func TestCoalesce(t *testing.T) {
	s, _ := service(t)
	for i, v := range []float64{0.1, 0.2, 0.3} {
		_ = s.enqueue(djremote.Action{Action: "ctl", Key: "xf", Value: v})
		if i == 1 {
			_ = s.enqueue(djremote.Action{Action: "go", Nonce: "abcdefgh"})
		}
	}
	_ = s.enqueue(djremote.Action{Action: "ctl", Key: "a.low", Value: 0})
	if err := s.enqueue(djremote.Action{Action: "go", Nonce: "abcdefgh"}); err != djremote.ErrSeen {
		t.Fatal(err)
	}
	m := s.take()
	if len(m.Acts) != 3 || m.Acts[0].Value != 0.3 || m.Acts[1].Action != "go" || m.Acts[2].Key != "a.low" {
		t.Fatalf("%+v", m.Acts)
	}
}

func fmtJSON(v any) string { b, _ := json.Marshal(v); return string(b) }
