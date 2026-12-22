// Package config loads and saves VibeDJ settings. API keys are never stored: they come from the environment.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Models struct {
	Claude string `json:"claude"`
	Gemini string `json:"gemini"`
	OpenAI string `json:"openai"`
	Ollama string `json:"ollama"`
}

type Config struct {
	Music         string `json:"music"`
	Port          int    `json:"port"`
	Open          bool   `json:"open"`
	Provider      string `json:"provider"`
	Models        Models `json:"models"`
	OllamaURL     string `json:"ollamaUrl"`
	OpenAIBaseURL string `json:"openaiBaseUrl"`
}

// Keys lists the settings "vibedj config set" accepts.
var Keys = []string{"music", "port", "open", "provider", "models.claude", "models.gemini", "models.openai", "models.ollama", "ollamaUrl", "openaiBaseUrl"}

func Defaults() Config {
	home, _ := os.UserHomeDir()
	return Config{
		Music: filepath.Join(home, "Music"), Port: 4242, Open: true, Provider: "auto",
		Models:    Models{Claude: "claude-haiku-5-5", Gemini: "gemini-flash-latest", OpenAI: "gpt-5-mini", Ollama: "llama3.2"},
		OllamaURL: "http://127.0.0.1:11434", OpenAIBaseURL: "https://api.openai.com/v1",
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
		switch value {
		case "auto", "claude", "gemini", "openai", "ollama":
			c.Provider = value
		default:
			return "", errors.New("provider must be auto, claude, gemini, openai or ollama")
		}
	case "models.claude":
		c.Models.Claude = value
	case "models.gemini":
		c.Models.Gemini = value
	case "models.openai":
		c.Models.OpenAI = value
	case "models.ollama":
		c.Models.Ollama = value
	case "ollamaUrl":
		c.OllamaURL = value
	case "openaiBaseUrl":
		c.OpenAIBaseURL = value
	default:
		return "", fmt.Errorf("unknown setting %q; settings: %s", key, strings.Join(Keys, ", "))
	}
	if err := os.MkdirAll(Dir(), 0o755); err != nil {
		return "", err
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	return value, os.WriteFile(File(), append(b, '\n'), 0o644)
}
