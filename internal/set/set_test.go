package set

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/chamodshehanka/vibedj/internal/library"
)

func lib(t *testing.T) *library.Library {
	t.Helper()
	music := t.TempDir()
	for _, f := range []string{"Arrival/A - One.mp3", "Arrival/B - Two.mp3", "Dance/C - Three.mp3", "Dance/Deep/D - Four.mp3", "Artist - Song.mp3", "Backup/E - Safe.mp3", "Other/Artist - Song.mp3"} {
		p := filepath.Join(music, filepath.FromSlash(f))
		os.MkdirAll(filepath.Dir(p), 0o755)
		os.WriteFile(p, []byte("ID3fake"), 0o644)
	}
	outside := t.TempDir()
	os.WriteFile(filepath.Join(outside, "secret.mp3"), []byte("ID3fake"), 0o644)
	_ = os.Symlink(filepath.Join(outside, "secret.mp3"), filepath.Join(music, "link.mp3"))
	l := library.New(music, t.TempDir())
	l.Scan()
	l.WaitForTags()
	return l
}

const good = `{
  "name": "Party",
  "sections": [
    { "id": "arrival", "from": "18:30", "songs": ["folder:Arrival"], "vibe": "calm", "blendBeats": 64 },
    { "id": "first-dance", "start": "manual", "songs": ["Artist - Song.mp3"], "mix": "none" },
    { "id": "dancing", "songs": ["folder:Dance", "search:three"], "order": "auto", "blendBeats": 32 }
  ],
  "backup": "folder:Backup"
}`

func TestGoodSet(t *testing.T) {
	f, err := Parse([]byte(good))
	if err != nil {
		t.Fatal(err)
	}
	r, err := Resolve(f, lib(t))
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Sections) != 3 || r.Sections[0].Start != "time" || r.Sections[1].Start != "manual" || r.Sections[2].Start != "after" {
		t.Fatalf("sections: %+v", r.Sections)
	}
	if n := len(r.Sections[0].Songs); n != 2 {
		t.Fatal("arrival songs", n)
	}
	if n := len(r.Sections[2].Songs); n != 2 { // the search finds a song the folder already has
		t.Fatal("dancing songs, without repeats", n)
	}
	if r.Sections[1].Songs[0].Rel != "Artist - Song.mp3" || r.Sections[0].Order != "list" {
		t.Fatalf("%+v", r.Sections[1])
	}
	if len(r.Backup) != 1 {
		t.Fatal("backup")
	}
}

func TestBrokenFileSaysWhat(t *testing.T) {
	for in, want := range map[string]string{
		`{"sections": [`:   "broken JSON",
		`{"sections": []}`: "no sections",
		`{"sections": [{"id":"x","songs":["a"],"vibe":"wild"}]}`:            `section "x": vibe is calm`,
		`{"sections": [{"id":"x","songs":["a"],"from":"25:00"}]}`:           "write a time like 18:30",
		`{"sections": [{"id":"x","songs":[]}]}`:                             `section "x": the section has no songs`,
		`{"sections": [{"id":"x","songs":["a"]},{"id":"x","songs":["a"]}]}`: "two sections",
		`{"sections": [{"id":"x","songs":["a"],"tempo":3}]}`:                "unknown field",
	} {
		if _, err := Parse([]byte(in)); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: got %v, want %q", in, err, want)
		}
	}
}

func TestSongsOutsideTheMusicFolderAreRefused(t *testing.T) {
	l := lib(t)
	for ref, want := range map[string]string{
		"../secret.mp3":     "outside the music folder",
		"folder:../":        "outside the music folder",
		"/etc/passwd":       "not from the top of the disk",
		"link.mp3":          "not found",
		"Missing.mp3":       "not found",
		"Song.mp3":          "not found",
		"folder:Nowhere":    "no songs in that folder",
		"Dance/../../x.mp3": "outside the music folder",
		"search:zzzz":       "no songs match",
	} {
		f, err := Parse([]byte(`{"sections":[{"id":"main","songs":[` + quote(ref) + `]}]}`))
		if err != nil {
			t.Fatal(err)
		}
		_, err = Resolve(f, l)
		var ps Problems
		if !errors.As(err, &ps) || len(ps) != 1 || ps[0].Section != "main" || ps[0].Song != ref || !strings.Contains(ps[0].Msg, want) {
			t.Errorf("%s: got %v, want %q", ref, err, want)
		}
	}
	// Two songs share this file name, so it needs its folder.
	f, _ := Parse([]byte(`{"sections":[{"id":"main","songs":["Artist - Song.mp3","Other/Artist - Song.mp3"]}]}`))
	if _, err := Resolve(f, l); err != nil {
		t.Fatal(err)
	}
}

func quote(s string) string { return `"` + strings.ReplaceAll(s, `"`, `\"`) + `"` }

func TestCheck(t *testing.T) {
	d, b1, b2 := 200.0, 124.0, 90.0
	r := Resolved{Sections: []Part{
		{Section: Section{ID: "a", From: "18:00", Order: "list"}, Songs: []Song{{Rel: "1", Duration: &d, BPM: &b1}, {Rel: "2", Duration: &d, BPM: &b2}}},
		{Section: Section{ID: "b", From: "19:00", Order: "list"}},
	}}
	w := Check(r)
	msgs := Problems(w).Error()
	for _, want := range []string{"backup", "minutes of music for 60 minutes", "too far to beat match"} {
		if !strings.Contains(msgs, want) {
			t.Errorf("missing %q in:\n%s", want, msgs)
		}
	}
}

func TestListAndLoad(t *testing.T) {
	t.Setenv("VIBEDJ_HOME", t.TempDir())
	os.MkdirAll(Dir(), 0o755)
	os.WriteFile(filepath.Join(Dir(), "Party.json"), []byte(good), 0o644)
	os.WriteFile(filepath.Join(Dir(), ".hidden.json"), []byte(good), 0o644)
	if l := List(); len(l) != 1 || l[0] != "Party" {
		t.Fatal(l)
	}
	if _, err := Load("Party"); err != nil {
		t.Fatal(err)
	}
	if _, err := Load("../config"); err == nil {
		t.Fatal("bad name allowed")
	}
}

func TestAutoVotes(t *testing.T) {
	f, err := Parse([]byte(`{"name":"x","sections":[{"id":"a","songs":["x.mp3"]}],"votes":{"every":3}}`))
	if err != nil || f.Votes == nil || f.Votes.Every != 3 || f.Votes.Seconds != 45 {
		t.Fatal(err, f.Votes)
	}
	for _, bad := range []string{`{"every":0}`, `{"every":3,"seconds":5}`, `{"every":99}`} {
		if _, err := Parse([]byte(`{"name":"x","sections":[{"id":"a","songs":["x.mp3"]}],"votes":` + bad + `}`)); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
}
