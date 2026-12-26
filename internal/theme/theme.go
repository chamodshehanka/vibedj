// Package theme finds the look the console and stage screen use: a built-in theme, or a JSON file in the themes folder.
//
// A custom theme file, say ~/.config/vibedj/themes/devfest-colombo.json, can extend a built-in theme and change any part:
//
//	{"extends": "devfest", "name": "DevFest Sri Lanka 2026", "logo": "devfest-logo.png",
//	 "event": {"title": "DevFest Sri Lanka 2026", "subtitle": "Opening keynote at 13:05", "until": "13:00"}}
//
// The browser checks every colour and text again, so a bad file cannot break the page.
package theme

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/chamodshehanka/vibedj/internal/config"
)

// Builtin lists the themes the console has without any file.
var Builtin = map[string]string{"classic": "Classic", "devfest": "DevFest dark", "devfest-light": "DevFest light"}

// renamed maps old built-in names to what replaced them, so configs that still name them keep working.
var renamed = map[string]string{"lanka": "devfest"}

func current(id string) string {
	if n, ok := renamed[id]; ok {
		return n
	}
	return id
}

// Choice is what the browser gets: a theme name, the built-in theme it extends, and its overrides.
type Choice struct {
	ID        string         `json:"id"`
	Extends   string         `json:"extends,omitempty"`
	Overrides map[string]any `json:"overrides,omitempty"`
}

// Info names a theme for the console's theme menu.
type Info struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

var logoTypes = map[string]bool{".png": true, ".jpg": true, ".jpeg": true, ".webp": true, ".svg": true, ".gif": true}

func file(id string) string { return filepath.Join(config.ThemesDir(), id+".json") }

// read loads a custom theme file. Files bigger than 64 KB are refused.
func read(id string) (map[string]any, error) {
	if !config.ThemeName.MatchString(id) {
		return nil, errors.New("bad theme name")
	}
	f, err := os.Open(file(id))
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.Size() > 64<<10 {
		return nil, errors.New("theme file too big")
	}
	var m map[string]any
	if err := json.NewDecoder(f).Decode(&m); err != nil {
		return nil, err
	}
	return m, nil
}

// Exists reports whether a theme is built in or has a file.
func Exists(id string) bool {
	id = current(id)
	if _, ok := Builtin[id]; ok {
		return true
	}
	_, err := read(id)
	return err == nil
}

// Load returns the choice for a theme name. An unknown name falls back to the classic theme.
func Load(id string) Choice {
	id = current(id)
	if _, ok := Builtin[id]; ok {
		return Choice{ID: id}
	}
	m, err := read(id)
	if err != nil {
		return Choice{ID: "classic"}
	}
	c := Choice{ID: id, Overrides: m}
	if e, ok := m["extends"].(string); ok {
		c.Extends = current(e)
		delete(m, "extends")
	}
	if l, ok := m["logo"].(string); ok && logoName(l) != "" {
		m["logo"] = "/api/theme/logo"
	} else {
		delete(m, "logo")
	}
	// Symbols are images the stage's "symbols" visual flies past. The browser only sees their numbers.
	if names := symbolNames(m); len(names) > 0 {
		urls := make([]string, len(names))
		for i := range names {
			urls[i] = "/api/theme/symbol/" + strconv.Itoa(i)
		}
		m["symbols"] = urls
	} else {
		delete(m, "symbols")
	}
	return c
}

const maxSymbols = 32

func symbolNames(m map[string]any) []string {
	list, _ := m["symbols"].([]any)
	var out []string
	for _, v := range list {
		if s, _ := v.(string); logoName(s) != "" && len(out) < maxSymbols {
			out = append(out, s)
		}
	}
	return out
}

// Symbol returns the path of a theme's i-th symbol image.
func Symbol(id string, i int) (string, bool) {
	m, err := read(id)
	if err != nil {
		return "", false
	}
	names := symbolNames(m)
	if i < 0 || i >= len(names) {
		return "", false
	}
	return image(names[i])
}

// logoName keeps a logo to a plain image file name inside the themes folder.
func logoName(l string) string {
	if l == "" || strings.ContainsAny(l, `/\`) || strings.HasPrefix(l, ".") || !logoTypes[strings.ToLower(filepath.Ext(l))] {
		return ""
	}
	return l
}

// Logo returns the path of a theme's logo file, if it has one.
func Logo(id string) (string, bool) {
	m, err := read(id)
	if err != nil {
		return "", false
	}
	l, _ := m["logo"].(string)
	if l = logoName(l); l == "" {
		return "", false
	}
	return image(l)
}

// image finds an ordinary file of a sensible size in the themes folder.
func image(name string) (string, bool) {
	p := filepath.Join(config.ThemesDir(), name)
	if st, err := os.Stat(p); err != nil || !st.Mode().IsRegular() || st.Size() > 8<<20 {
		return "", false
	}
	return p, true
}

// List returns every theme file and the built-in themes, sorted by name. A built-in theme that a file extends is
// left out: the file is its customised version, and two "DevFest" entries would only confuse.
func List() []Info {
	var out []Info
	extended := map[string]bool{}
	files, _ := filepath.Glob(filepath.Join(config.ThemesDir(), "*.json"))
	for _, f := range files {
		if m, err := read(strings.TrimSuffix(filepath.Base(f), ".json")); err == nil {
			if e, ok := m["extends"].(string); ok {
				extended[current(e)] = true
			}
		}
	}
	for id, name := range Builtin {
		if !extended[id] {
			out = append(out, Info{id, name})
		}
	}
	for _, f := range files {
		id := strings.TrimSuffix(filepath.Base(f), ".json")
		if _, builtin := Builtin[id]; builtin || !config.ThemeName.MatchString(id) {
			continue
		}
		name := id
		if m, err := read(id); err == nil {
			if n, ok := m["name"].(string); ok && n != "" {
				name = n
			}
		}
		out = append(out, Info{id, name})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// palettes are the stage colours of the built-in themes, as in client/engine/themes.ts.
var palettes = map[string][]string{
	"classic":       {"#ff8a33", "#5b9aff", "#46d17c", "#ff5a4a"},
	"devfest":       {"#4285F4", "#EA4335", "#FBBC04", "#34A853"},
	"devfest-light": {"#4285F4", "#EA4335", "#FBBC04", "#34A853"},
}

var hex = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// Palette is a theme's four main colours, for the terminal.
func Palette(id string) []string {
	c := Load(id)
	base := palettes[c.ID]
	if base == nil {
		base = palettes[c.Extends]
	}
	if base == nil {
		base = palettes["classic"]
	}
	out := append([]string(nil), base...)
	if list, ok := c.Overrides["palette"].([]any); ok && len(list) > 0 {
		for i := range out {
			if s, _ := list[i%len(list)].(string); hex.MatchString(s) {
				out[i] = s
			}
		}
	}
	return out
}
