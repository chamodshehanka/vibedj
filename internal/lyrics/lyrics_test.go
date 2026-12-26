package lyrics

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
)

func TestParse(t *testing.T) {
	lines := Parse("\ufeff[ar:Someone]\n[offset:+500]\n[00:10.00]Come closer\n[00:05.50][01:05.50]Twice here\nno time\n[00:20.00]\n[00:30.00]<00:30.00>Come <00:30.40>closer <00:31.00>now")
	want := []Line{{T: 5, Text: "Twice here"}, {T: 9.5, Text: "Come closer"}, {T: 19.5}, {T: 29.5, Text: "Come closer now"}, {T: 65, Text: "Twice here"}}
	if len(lines) != len(want) {
		t.Fatalf("got %d lines: %+v", len(lines), lines)
	}
	for i, w := range want {
		if lines[i].T != w.T || lines[i].Text != w.Text {
			t.Errorf("line %d = %+v, want %+v", i, lines[i], w)
		}
	}
	if w := lines[3].Words; len(w) != 3 || w[1].W != "closer" || w[1].T != 29.9 {
		t.Errorf("word times = %+v", w)
	}
}

func TestPlain(t *testing.T) {
	ti, a := plain("Come Closer (Official Video) - Radio Edit", "Artist feat. Guest")
	if ti != "Come Closer" || a != "Artist" {
		t.Errorf("plain = %q, %q", ti, a)
	}
}

func TestStore(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("user-agent") == "" || r.URL.Path != "/api/search" {
			http.Error(w, "bad", 400)
			return
		}
		var hits []hit
		switch r.URL.Query().Get("track_name") {
		case "Closer":
			hits = []hit{
				{Track: "Closer", Duration: 300, Synced: "[00:01.00]Wrong version"},
				{Track: "Closer", Duration: 201, Synced: "[00:12.00]Come closer"},
			}
		case "Beat":
			hits = []hit{{Track: "Beat", Instrumental: true}}
		}
		_ = json.NewEncoder(w).Encode(hits)
	}))
	defer srv.Close()
	dir := t.TempDir()
	s := New(filepath.Join(dir, "cache"), true, "test")
	s.Base = srv.URL
	ctx := context.Background()

	l, err := s.Get(ctx, Song{ID: "a", Artist: "X", Title: "Closer", Duration: 200, Path: filepath.Join(dir, "a.mp3")})
	if err != nil || l.Source != "lrclib" || len(l.Lines) != 1 || l.Lines[0].Text != "Come closer" {
		t.Fatalf("lookup = %+v, %v", l, err)
	}
	n := calls.Load()
	if l, _ := s.Get(ctx, Song{ID: "a", Artist: "X", Title: "Closer", Duration: 200}); l.Source != "lrclib" || calls.Load() != n {
		t.Errorf("second lookup went online again: %+v", l)
	}
	// The same song turns out to be another length: that version's lyrics are looked up.
	if l, _ := s.Get(ctx, Song{ID: "a", Artist: "X", Title: "Closer", Duration: 299, Path: filepath.Join(dir, "a.mp3")}); l.Lines[0].Text != "Wrong version" || calls.Load() == n {
		t.Errorf("another length kept the old lyrics: %+v", l)
	}
	if l, _ := s.Get(ctx, Song{ID: "b", Title: "Beat", Path: filepath.Join(dir, "b.mp3")}); l.Source != "none" || l.Why == "" {
		t.Errorf("instrumental = %+v", l)
	}

	// A .lrc file next to the song wins, and needs no network.
	audio := filepath.Join(dir, "c.mp3")
	if err := os.WriteFile(LRCPath(audio), []byte("[00:03.00]From the file"), 0o644); err != nil {
		t.Fatal(err)
	}
	off := New(filepath.Join(dir, "cache"), false, "test")
	if l, _ := off.Get(ctx, Song{ID: "c", Title: "Closer", Path: audio}); l.Source != "file" || l.Lines[0].Text != "From the file" {
		t.Errorf("lrc file = %+v", l)
	}
	if l, _ := off.Get(ctx, Song{ID: "d", Title: "Closer", Path: filepath.Join(dir, "d.mp3")}); l.Source != "none" {
		t.Errorf("offline = %+v", l)
	}

	// Unreachable: nothing is saved, so it is tried again later.
	srv.Close()
	if _, err := s.Get(ctx, Song{ID: "e", Title: "Closer", Path: filepath.Join(dir, "e.mp3")}); err == nil {
		t.Error("expected an error when lrclib is unreachable")
	}
	if _, err := os.Stat(s.path("e")); err == nil {
		t.Error("an unreachable lookup was saved")
	}
}
