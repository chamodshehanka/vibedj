package tui

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/library"
	"github.com/chamodshehanka/vibedj/internal/server"
)

func setup(t *testing.T, playing bool) (model, *server.Server) {
	t.Helper()
	t.Setenv("VIBEDJ_HOME", t.TempDir())
	dir := t.TempDir()
	for _, n := range []string{"Artist - One.mp3", "Artist - Two.mp3", "Bad \x1b[2J\x07Name.mp3", "日本語の長い名前の曲、とても長いタイトルです、もっともっと長い.mp3"} {
		if err := os.WriteFile(filepath.Join(dir, n), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	cfg := config.Defaults()
	cfg.Music = dir
	lib := library.New(dir, config.Dir())
	lib.Scan()
	s := server.New(cfg, lib)
	// A browser tab that is listening, and the state it posts.
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	hs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { r.Host = "localhost:4242"; s.ServeHTTP(w, r) }))
	t.Cleanup(hs.Close)
	t.Cleanup(cancel)
	req, _ := http.NewRequestWithContext(ctx, "GET", hs.URL+"/api/events", nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { res.Body.Close() })
	st, _ := json.Marshal(map[string]any{
		"a":  map[string]any{"song": "Bad \x1b[31mred\x1b[2J song", "playing": playing, "bpmNow": 124.0, "atBeat": 64, "beatsLeft": 300, "loopBeats": nil, "pads": map[string]any{"3": map[string]any{"beat": 96, "is": "drop"}}, "low": 0.5, "mid": 0.5, "hi": 0.5, "vol": 1},
		"b":  map[string]any{"song": "Demo", "playing": false, "bpmNow": 122.0, "atBeat": 0, "beatsLeft": "repeats forever", "pads": map[string]any{}},
		"xf": 0.25,
	})
	post, _ := http.NewRequest("POST", hs.URL+"/api/state", strings.NewReader(string(st)))
	post.Header.Set("x-vibedj", "1")
	if r, err := http.DefaultClient.Do(post); err != nil || r.StatusCode != 200 {
		t.Fatal(err, r)
	}
	m := newModel(Options{Server: s, Base: "http://localhost:4242", Version: "0.5.0", Log: &Log{}, Open: func(string) {}})
	m.read()
	return m, s
}

func press(m model, keys ...string) (model, tea.Cmd) {
	var c tea.Cmd
	for _, k := range keys {
		var msg tea.KeyPressMsg
		switch k {
		case "enter":
			msg = tea.KeyPressMsg{Code: tea.KeyEnter}
		case "esc":
			msg = tea.KeyPressMsg{Code: tea.KeyEscape}
		case "tab":
			msg = tea.KeyPressMsg{Code: tea.KeyTab}
		case "down":
			msg = tea.KeyPressMsg{Code: tea.KeyDown}
		case "ctrl+c":
			msg = tea.KeyPressMsg{Code: 'c', Mod: tea.ModCtrl}
		default:
			msg = tea.KeyPressMsg{Code: rune(k[0]), Text: k}
		}
		var n tea.Model
		n, c = m.Update(msg)
		m = n.(model)
	}
	return m, c
}

func quits(c tea.Cmd) bool {
	if c == nil {
		return false
	}
	_, ok := c().(tea.QuitMsg)
	return ok
}

// Every screen fits every window, and nothing from a file name reaches the terminal as a control code.
func TestFits(t *testing.T) {
	m, s := setup(t, true)
	s.EnableCrowd([]string{"http://192.168.1.20:4243/"}, false)
	if _, err := s.Crowd.Start(PollLabels, 45); err != nil {
		t.Fatal(err)
	}
	m.o.Log.Write([]byte("hello \x1b[2J there\nsecond line " + strings.Repeat("long ", 80) + "\n"))
	for _, k := range []string{"", "/", "t", "c", "p", "q"} {
		n := m
		if k != "" {
			n, _ = press(m, k)
		}
		for _, sz := range [][2]int{{200, 60}, {120, 40}, {80, 24}, {74, 20}, {60, 30}, {40, 12}, {20, 5}, {1, 1}} {
			n2, _ := n.Update(tea.WindowSizeMsg{Width: sz[0], Height: sz[1]})
			out := n2.(model).draw()
			lines := strings.Split(out, "\n")
			if len(lines) > sz[1] {
				t.Errorf("screen %q at %v: %d lines", k, sz, len(lines))
			}
			for _, l := range lines {
				if lipgloss.Width(l) > sz[0] {
					t.Errorf("screen %q at %v: line %d wide", k, sz, lipgloss.Width(l))
				}
			}
			if strings.Contains(out, "\x1b[2J") || strings.Contains(out, "\x07") {
				t.Errorf("screen %q at %v: a control code got through", k, sz)
			}
		}
	}
}

func TestQuitAsksWhilePlaying(t *testing.T) {
	m, _ := setup(t, true)
	if m2, c := press(m, "q"); quits(c) || m2.at != leaving {
		t.Fatal("q must ask first while music plays")
	}
	if m2, c := press(m, "q", "n"); quits(c) || m2.at != home {
		t.Fatal("n keeps it running")
	}
	if _, c := press(m, "q", "y"); !quits(c) {
		t.Fatal("y quits")
	}
	if _, c := press(m, "ctrl+c"); quits(c) {
		t.Fatal("one Ctrl+C must ask while music plays")
	}
	if _, c := press(m, "ctrl+c", "ctrl+c"); !quits(c) {
		t.Fatal("two quit")
	}
	idle, _ := setup(t, false)
	if _, c := press(idle, "q"); !quits(c) {
		t.Fatal("nothing plays, so q quits")
	}
}

func TestTypingDoesNotTriggerKeys(t *testing.T) {
	m, _ := setup(t, true)
	m, _ = press(m, "p", "q", "x", "t")
	if m.at != typing || m.in.Value() != "qxt" {
		t.Fatal(m.at, m.in.Value())
	}
	m, _ = press(m, "esc")
	if m.at != home {
		t.Fatal("esc goes back")
	}
}

func TestSearchPicksTheFreeDeck(t *testing.T) {
	m, _ := setup(t, true)
	m, _ = press(m, "/")
	if !m.onB || len(m.found) != 4 {
		t.Fatal("deck A plays, so Enter should load B", m.onB, len(m.found))
	}
	m, _ = press(m, "t", "w", "o")
	if len(m.found) != 1 {
		t.Fatal(len(m.found))
	}
	m, c := press(m, "enter")
	if m.at != home || c == nil || !m.busy {
		t.Fatal("enter should load")
	}
	m, _ = press(m, "/", "z", "z", "enter")
	if m.at != songs {
		t.Fatal("nothing to load, so stay")
	}
}

func TestThemePick(t *testing.T) {
	m, s := setup(t, false)
	m, _ = press(m, "t", "down", "enter")
	if s.Theme() != "devfest" || config.Load().Theme != "devfest" {
		t.Fatal(s.Theme())
	}
	m, _ = press(m, "t", "down", "esc")
	if s.Theme() != "devfest" {
		t.Fatal("esc must not save")
	}
}

func TestPilotLine(t *testing.T) {
	m, _ := setup(t, true)
	if m.drawPilot(80) != nil {
		t.Fatal("autopilot shown while off")
	}
	b := 12.0
	m.d.Autopilot = &pilot{State: "on", Set: "Party", Section: "dancing", Song: &pilotSong{Title: "One", Artist: "Artist"}, MixIn: &b, Transition: "Blends over 8 bars \x1b[2J"}
	raw := strings.Join(m.drawPilot(80), "\n")
	out := ansiStrip(raw)
	for _, want := range []string{"Autopilot", "Party · dancing", "Artist - One", "Next: choosing", "mix in 12 beats", "Blends over 8 bars"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in %q", want, out)
		}
	}
	if strings.Contains(raw, "\x1b[2J") {
		t.Fatal("escape codes from the console reached the terminal")
	}
}

func ansiStrip(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == 0x1b && i+1 < len(s) && s[i+1] == '[' {
			for i += 2; i < len(s) && (s[i] < 0x40 || s[i] > 0x7e); i++ {
			}
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}
