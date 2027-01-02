package checkin

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestClean(t *testing.T) {
	for in, want := range map[string]string{
		"  Nimal   Perera ": "Nimal Perera",
		"Ama\u202eredaeH":   "AmaredaeH", // bidi override
		"Zero\u200bwidth":   "Zerowidth",
		"Line\nbreak\tTab":  "Line break Tab",
		"\x00\x07":          "",
		"Kasun Wickramasinghe Jayawardena Rajapaksa": "Kasun Wickramasinghe Jayawardena Rajapak",
		"සුනිල් පෙරේරා":                              "සුනිල් පෙරේරා",
		"José":                                       "José",
	} {
		if got := Clean(in); got != want {
			t.Errorf("Clean(%q) = %q, want %q", in, got, want)
		}
	}
	if n := len([]rune(Clean(strings.Repeat("a ", 100)))); n > MaxName {
		t.Fatal(n)
	}
}

func TestStore(t *testing.T) {
	s := NewStore()
	if _, _, _, err := s.Add(" \u200b ", ""); err != ErrEmpty {
		t.Fatal(err)
	}
	a, again, total, err := s.Add("Nimal", "T-1")
	if err != nil || again || total != 1 {
		t.Fatal(a, again, total, err)
	}
	b, again, total, _ := s.Add("Nimal P.", "T-1")
	if !again || b.ID != a.ID || total != 1 {
		t.Fatal("second scan of a ticket was counted", b, total)
	}
	c, _, _, _ := s.Add("Ama", "")
	if ok, total := s.Undo("", "T-1"); !ok || total != 1 {
		t.Fatal(ok, total)
	}
	if ok, _ := s.Undo("nope", ""); ok {
		t.Fatal("undid nothing")
	}
	// The ticket can check in again after an undo.
	if _, again, _, _ := s.Add("Nimal", "T-1"); again {
		t.Fatal("ticket stayed taken after undo")
	}

	f := s.Since("", 0)
	if !f.IsReset || len(f.Reset) != 2 || f.Reset[0].ID != c.ID || f.Total != 2 {
		t.Fatalf("%+v", f)
	}
	g := s.Since(f.Instance, f.Seq)
	if g.IsReset || len(g.Events) != 0 {
		t.Fatalf("%+v", g)
	}
	s.Add("Kamal", "")
	g = s.Since(f.Instance, f.Seq)
	if len(g.Events) != 1 || g.Events[0].Add.Name != "Kamal" || g.Total != 3 {
		t.Fatalf("%+v", g)
	}

	for i := range Keep + 10 {
		s.Add(fmt.Sprint("P", i), fmt.Sprint("t", i))
	}
	if f := s.Since("", 0); len(f.Reset) != Keep || f.Total != Keep+13 {
		t.Fatal(len(f.Reset), f.Total)
	}
	if f := s.Since(f.Instance, 1); f.IsReset || len(f.Events) != int(f.Seq)-1 {
		t.Fatal("a cursor in the log should get the changes since", f.IsReset, len(f.Events))
	}
	for range logLen {
		s.Add("Q", "")
	}
	if f := s.Since(f.Instance, 1); !f.IsReset {
		t.Fatal("a cursor older than the log should get the whole list")
	}
}

func TestMirror(t *testing.T) {
	s := NewStore()
	var m Mirror
	s.Add("A", "")
	s.Add("B", "")
	c := m.Merge(s.Since(m.Cursor()))
	if c == nil || len(c.Added) != 2 || c.Total != 2 {
		t.Fatalf("%+v", c)
	}
	if m.Merge(s.Since(m.Cursor())) != nil {
		t.Fatal("no change reported a change")
	}
	p, _, _, _ := s.Add("C", "")
	s.Undo(p.ID, "")
	c = m.Merge(s.Since(m.Cursor()))
	if len(c.Added) != 1 || len(c.Removed) != 1 || c.Total != 2 {
		t.Fatalf("%+v", c)
	}
	// The service restarts and loses its list: the wall keeps the names and the count goes on.
	s = NewStore()
	s.Add("D", "")
	c = m.Merge(s.Since(m.Cursor()))
	if len(c.Added) != 1 || c.Total != 3 {
		t.Fatalf("%+v", c)
	}
	if snap := m.Snapshot(); len(snap.Added) != 3 || !snap.Reset {
		t.Fatalf("%+v", snap)
	}
	if !m.Hide(c.Added[0].ID) || len(m.Snapshot().Added) != 2 {
		t.Fatal("hide")
	}
}

func TestHandler(t *testing.T) {
	if _, err := ParseKeys("desk1:short"); err == nil {
		t.Fatal("short key accepted")
	}
	keys, err := ParseKeys("desk1:aaaaaaaaaaaaaaaaaaaaaaaaaa, desk2:bbbbbbbbbbbbbbbbbbbbbbbbbb")
	if err != nil || len(keys) != 2 {
		t.Fatal(keys, err)
	}
	changed := 0
	h := &Handler{Store: NewStore(), Keys: keys, Changed: func() { changed++ }}
	srv := httptest.NewServer(h)
	defer srv.Close()
	call := func(key, method, path, body string) (int, map[string]any) {
		r, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		if key != "" {
			r.Header.Set("authorization", "Bearer "+key)
		}
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var v map[string]any
		_ = json.NewDecoder(res.Body).Decode(&v)
		return res.StatusCode, v
	}
	for _, k := range []string{"", "wrong", "aaaaaaaaaaaaaaaaaaaaaaaaa"} {
		if code, _ := call(k, "POST", "/api/checkin", `{"name":"X"}`); code != 401 {
			t.Fatal(k, code)
		}
	}
	code, v := call("bbbbbbbbbbbbbbbbbbbbbbbbbb", "POST", "/api/checkin", `{"name":"Nimal","ticket":"T1"}`)
	if code != 200 || v["total"].(float64) != 1 || changed != 1 {
		t.Fatal(code, v)
	}
	if code, v = call("aaaaaaaaaaaaaaaaaaaaaaaaaa", "POST", "/api/checkin", `{"name":"Nimal","ticket":"T1"}`); v["again"] != true || changed != 1 {
		t.Fatal(code, v)
	}
	if code, _ = call("aaaaaaaaaaaaaaaaaaaaaaaaaa", "POST", "/api/checkin", `{"name":""}`); code != 400 {
		t.Fatal(code)
	}
	if code, v = call("aaaaaaaaaaaaaaaaaaaaaaaaaa", "POST", "/api/checkin/undo", `{"ticket":"T1"}`); v["ok"] != true || v["total"].(float64) != 0 {
		t.Fatal(code, v)
	}
	if code, v = call("aaaaaaaaaaaaaaaaaaaaaaaaaa", "GET", "/api/checkin/stats", ""); code != 200 || v["total"].(float64) != 0 {
		t.Fatal(code, v)
	}
	// A burst past the limit is refused, and the other desk is not.
	limited := false
	for i := range 40 {
		if code, _ := call("aaaaaaaaaaaaaaaaaaaaaaaaaa", "POST", "/api/checkin", fmt.Sprintf(`{"name":"P%d"}`, i)); code == 429 {
			limited = true
		}
	}
	if code, _ := call("bbbbbbbbbbbbbbbbbbbbbbbbbb", "POST", "/api/checkin", `{"name":"Other desk"}`); !limited || code != 200 {
		t.Fatal(limited, code)
	}

	// MCP
	if code, _ := call("", "POST", "/mcp", `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`); code != 401 {
		t.Fatal("MCP without a key", code)
	}
	_, v = call("bbbbbbbbbbbbbbbbbbbbbbbbbb", "POST", "/mcp", `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`)
	if v["result"].(map[string]any)["protocolVersion"] != "2025-06-18" {
		t.Fatal(v)
	}
	_, v = call("bbbbbbbbbbbbbbbbbbbbbbbbbb", "POST", "/mcp", `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	if b, _ := json.Marshal(v); !strings.Contains(string(b), `"check_in"`) || !strings.Contains(string(b), `"undo_check_in"`) {
		t.Fatal(string(b))
	}
	_, v = call("bbbbbbbbbbbbbbbbbbbbbbbbbb", "POST", "/mcp", `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"check_in","arguments":{"name":"Agent Added"}}}`)
	if b, _ := json.Marshal(v); !strings.Contains(string(b), `Agent Added`) || strings.Contains(string(b), "isError") {
		t.Fatal(string(b))
	}
	if code, _ := call("bbbbbbbbbbbbbbbbbbbbbbbbbb", "POST", "/mcp", `{"jsonrpc":"2.0","method":"notifications/initialized"}`); code != 202 {
		t.Fatal(code)
	}
}
