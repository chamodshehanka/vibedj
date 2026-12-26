package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/theme"
)

func TestThemes(t *testing.T) {
	home := t.TempDir()
	t.Setenv("VIBEDJ_HOME", home)
	os.MkdirAll(config.ThemesDir(), 0o755)
	os.WriteFile(filepath.Join(config.ThemesDir(), "devfest-lk.json"), []byte(`{"extends":"devfest","name":"DevFest Sri Lanka","logo":"logo.png","event":{"title":"DevFest Sri Lanka 2026","until":"13:00"}}`), 0o644)
	os.WriteFile(filepath.Join(config.ThemesDir(), "logo.png"), []byte("\x89PNG\r\n\x1a\nfake"), 0o644)
	os.WriteFile(filepath.Join(config.ThemesDir(), "sneaky.json"), []byte(`{"logo":"../config.json"}`), 0o644)
	s, _ := setup(t)
	s.Cfg.Theme = "classic"

	w := do(s, "GET", "/theme.js", "localhost:4242", "", false)
	if !strings.HasPrefix(w.Body.String(), `window.__vibedjTheme={"id":"classic"}`) || !strings.Contains(w.Header().Get("content-type"), "javascript") {
		t.Fatal(w.Body.String())
	}
	w = do(s, "GET", "/api/themes", "localhost:4242", "", false)
	var list []struct{ ID, Name string }
	json.Unmarshal(w.Body.Bytes(), &list)
	// devfest-lk extends devfest, so the plain devfest theme is left out of the menu.
	if len(list) != len(theme.Builtin)-1+2 {
		t.Fatalf("want the built-in themes but devfest, + 2 files, got %v", list)
	}
	for _, x := range list {
		if x.ID == "devfest" {
			t.Fatal("devfest listed next to the file that extends it")
		}
	}
	if !theme.Exists("lanka") || theme.Load("lanka").ID != "devfest" {
		t.Fatal("the old lanka theme should load as devfest")
	}
	if w := do(s, "POST", "/api/theme", "localhost:4242", `{"id":"nope"}`, true); w.Code != 400 {
		t.Fatal("unknown theme accepted", w.Code)
	}
	if w := do(s, "POST", "/api/theme", "localhost:4242", `{"id":"devfest-lk"}`, true); w.Code != 200 || config.Load().Theme != "devfest-lk" {
		t.Fatal("theme not saved", w.Code, w.Body.String())
	}
	w = do(s, "GET", "/theme.js", "localhost:4242", "", false)
	if b := w.Body.String(); !strings.Contains(b, `"extends":"devfest"`) || !strings.Contains(b, `"logo":"/api/theme/logo"`) || !strings.Contains(b, "DevFest Sri Lanka 2026") {
		t.Fatal(b)
	}
	if w := do(s, "GET", "/api/theme/logo", "localhost:4242", "", false); w.Code != 200 || !strings.HasPrefix(w.Body.String(), "\x89PNG") {
		t.Fatal("logo", w.Code)
	}
	os.WriteFile(filepath.Join(config.ThemesDir(), "sym.json"), []byte(`{"extends":"devfest","symbols":["logo.png","../config.json",5,"/etc/passwd"]}`), 0o644)
	s.Cfg.Theme = "sym"
	if w := do(s, "GET", "/theme.js", "localhost:4242", "", false); !strings.Contains(w.Body.String(), `"symbols":["/api/theme/symbol/0"]`) {
		t.Fatal(w.Body.String())
	}
	for p, want := range map[string]int{"0": 200, "1": 404, "-1": 404, "x": 404} {
		if w := do(s, "GET", "/api/theme/symbol/"+p, "localhost:4242", "", false); w.Code != want {
			t.Fatal("symbol", p, w.Code)
		}
	}
	// A theme whose logo points outside the themes folder gets no logo.
	s.Cfg.Theme = "sneaky"
	if w := do(s, "GET", "/api/theme/logo", "localhost:4242", "", false); w.Code != 404 {
		t.Fatal("logo outside the themes folder was served", w.Code)
	}
	if w := do(s, "GET", "/theme.js", "localhost:4242", "", false); strings.Contains(w.Body.String(), "config.json") {
		t.Fatal(w.Body.String())
	}
}

func TestSidecar(t *testing.T) {
	s, id := setup(t)
	path, _, _ := s.Lib.File(id)
	os.WriteFile(strings.TrimSuffix(path, ".mp3")+".vibedj.json", []byte(`{"title":"DevFest Opener","artist":"AI with Lyria","prompt":"deep house, tabla","tags":["Deep house","Tabla"]}`), 0o644)
	s.Lib.Scan()
	s.Lib.WaitForTags()
	w := do(s, "GET", "/api/songs", "localhost:4242", "", false)
	if b := w.Body.String(); !strings.Contains(b, `"title":"DevFest Opener"`) || !strings.Contains(b, `"tags":["Deep house","Tabla"]`) || strings.Contains(b, ".vibedj.json") {
		t.Fatal(b)
	}
}
