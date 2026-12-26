// Package config loads and saves VibeDJ settings. API keys are never stored: they come from the environment.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// ProviderID names an AI provider. It is stored as a plain string in config.json and the console's API.
type ProviderID string

const (
	ProviderAuto       ProviderID = "auto" // the first provider that is ready
	ProviderClaude     ProviderID = "claude"
	ProviderGemini     ProviderID = "gemini"
	ProviderOpenAI     ProviderID = "openai"
	ProviderOllama     ProviderID = "ollama"
	ProviderClaudeCode ProviderID = "claudecode"
)

// Providers lists every real provider, in the order "auto" tries them.
var Providers = []ProviderID{ProviderClaude, ProviderGemini, ProviderOpenAI, ProviderOllama, ProviderClaudeCode}

// Valid reports whether p is "auto" or a known provider.
func (p ProviderID) Valid() bool {
	return p == ProviderAuto || slices.Contains(Providers, p)
}

type Models struct {
	Claude string `json:"claude"`
	Gemini string `json:"gemini"`
	OpenAI string `json:"openai"`
	Ollama string `json:"ollama"`
	// ClaudeCode is the model for the claudecode provider, which runs the signed-in Claude Code CLI.
	ClaudeCode string `json:"claudecode"`
}

type Config struct {
	Music         string     `json:"music"`
	Port          int        `json:"port"`
	Open          bool       `json:"open"`
	Provider      ProviderID `json:"provider"`
	Models        Models     `json:"models"`
	OllamaURL     string     `json:"ollamaUrl"`
	OpenAIBaseURL string     `json:"openaiBaseUrl"`
	Theme         string     `json:"theme"`
	Lyria         string     `json:"lyria"`
	// CrowdCloud is the address of your voting service on Cloud Run. Its key comes from VIBEDJ_CROWD_KEY.
	CrowdCloud string `json:"crowdCloud"`
	// DirectorBudget is how many US dollars the AI director may spend in one run of VibeDJ. 0 turns it off.
	DirectorBudget float64 `json:"directorBudget,omitempty"`
	// DirectorPrice is the AI model's price as "input,output" dollars per million tokens. Empty means the
	// director counts every call at a high rate, so it stops early rather than late.
	DirectorPrice string `json:"directorPrice,omitempty"`
	// Lyrics is "off" to only use .lrc files next to songs, and never look lyrics up on lrclib.net.
	Lyrics string `json:"lyrics,omitempty"`
}

// ThemeName is the shape of a theme name: a built-in one, or a file in the themes folder.
var ThemeName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)

// ThemesDir holds custom themes: one JSON file each, plus any logo images they use.
func ThemesDir() string { return filepath.Join(Dir(), "themes") }

// Keys lists the settings "vibedj config set" accepts.
var Keys = []string{"music", "port", "open", "provider", "models.claude", "models.gemini", "models.openai", "models.ollama", "models.claudecode", "ollamaUrl", "openaiBaseUrl", "theme", "lyria", "crowdCloud", "directorBudget", "directorPrice", "lyrics"}

func Defaults() Config {
	home, _ := os.UserHomeDir()
	return Config{
		Music: filepath.Join(home, "Music"), Port: 4242, Open: true, Provider: ProviderAuto,
		Models:    Models{Claude: "claude-haiku-5-5", Gemini: "gemini-flash-latest", OpenAI: "gpt-5-mini", Ollama: "llama3.2", ClaudeCode: "haiku"},
		OllamaURL: "http://127.0.0.1:11434", OpenAIBaseURL: "https://api.openai.com/v1",
		Theme: "classic", Lyria: "lyria-3.5",
	}
}

// Dir is where settings and caches live: $VIBEDJ_HOME, else $XDG_CONFIG_HOME/vibedj, else ~/.config/vibedj.
func Dir() string {
	if d := os.Getenv("VIBEDJ_HOME"); d != "" {
		return d
	}
	if x := os.Getenv("XDG_CONFIG_HOME"); x != "" {
		return filepath.Join(x, "vibedj")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "vibedj")
}

func File() string { return filepath.Join(Dir(), "config.json") }

// Load returns the defaults with any saved settings on top.
func Load() Config {
	c := Defaults()
	if b, err := os.ReadFile(File()); err == nil {
		_ = json.Unmarshal(b, &c)
	}
	return c
}

// Expand turns a leading ~ into the home folder.
func Expand(p string) string {
	if p == "~" || strings.HasPrefix(p, "~/") {
		home, _ := os.UserHomeDir()
		return filepath.Join(home, strings.TrimPrefix(p, "~"))
	}
	return p
}

// Set validates one setting and saves it.
func Set(key, value string) (string, error) {
	c := Load()
	switch key {
	case "music":
		p, err := filepath.Abs(Expand(value))
		if err != nil {
			return "", err
		}
		if st, err := os.Stat(p); err != nil || !st.IsDir() {
			return "", fmt.Errorf("no folder at %s", p)
		}
		c.Music, value = p, p
	case "port":
		n, err := strconv.Atoi(value)
		if err != nil || n < 1024 || n > 65535 {
			return "", errors.New("port must be a number from 1024 to 65535")
		}
		c.Port = n
	case "open":
		c.Open = !(strings.EqualFold(value, "false") || value == "0" || strings.EqualFold(value, "no") || strings.EqualFold(value, "off"))
		value = strconv.FormatBool(c.Open)
	case "provider":
		if !ProviderID(value).Valid() {
			return "", errors.New("provider must be auto, claude, gemini, openai, ollama or claudecode")
		}
		c.Provider = ProviderID(value)
	case "models.claude":
		c.Models.Claude = value
	case "models.gemini":
		c.Models.Gemini = value
	case "models.openai":
		c.Models.OpenAI = value
	case "models.ollama":
		c.Models.Ollama = value
	case "models.claudecode":
		c.Models.ClaudeCode = value
	case "ollamaUrl":
		c.OllamaURL = value
	case "openaiBaseUrl":
		c.OpenAIBaseURL = value
	case "theme":
		if !ThemeName.MatchString(value) {
			return "", errors.New("a theme name uses lower-case letters, digits and dashes, like devfest")
		}
		c.Theme = value
	case "crowdCloud":
		if value != "" && !strings.HasPrefix(value, "https://") && !strings.HasPrefix(value, "http://127.0.0.1") && !strings.HasPrefix(value, "http://localhost") {
			return "", errors.New("give the https:// address of your voting service, or an empty value to turn it off")
		}
		c.CrowdCloud = strings.TrimRight(value, "/")
	case "directorBudget":
		f, err := strconv.ParseFloat(value, 64)
		if err != nil || f < 0 || f > 100 {
			return "", errors.New("give the most the AI director may spend in one evening, in US dollars, like 0.50 (0 turns it off)")
		}
		c.DirectorBudget = f
	case "directorPrice":
		if _, _, ok := ParsePrice(value); !ok && value != "" {
			return "", errors.New(`give the model's price as "input,output" dollars per million tokens, like 1,5`)
		}
		c.DirectorPrice = value
	case "lyrics":
		if value != "online" && value != "off" {
			return "", errors.New("give online to look up lyrics on lrclib.net, or off to use only .lrc files next to songs")
		}
		c.Lyrics = value
	case "lyria":
		if !ThemeName.MatchString(value) && !strings.Contains(value, ".") {
			return "", errors.New("give a Lyria model name, like lyria-3.5")
		}
		c.Lyria = value
	default:
		return "", fmt.Errorf("unknown setting %q; settings: %s", key, strings.Join(Keys, ", "))
	}
	if err := os.MkdirAll(Dir(), 0o755); err != nil {
		return "", err
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	return value, os.WriteFile(File(), append(b, '\n'), 0o644)
}

// ParsePrice reads "input,output" dollars per million tokens.
func ParsePrice(v string) (in, out float64, ok bool) {
	a, b, found := strings.Cut(v, ",")
	if !found {
		return 0, 0, false
	}
	in, e1 := strconv.ParseFloat(strings.TrimSpace(a), 64)
	out, e2 := strconv.ParseFloat(strings.TrimSpace(b), 64)
	return in, out, e1 == nil && e2 == nil && in >= 0 && out >= 0 && in < 1000 && out < 1000
}
