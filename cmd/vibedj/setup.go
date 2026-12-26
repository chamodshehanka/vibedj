package main

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"charm.land/huh/v2"

	"github.com/chamodshehanka/vibedj/internal/ai"
	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/theme"
	"github.com/chamodshehanka/vibedj/internal/tui"
)

// setup asks for the main settings and saves them. API keys are never asked for: they stay in the environment.
func setup() int {
	if !tui.Interactive() {
		fmt.Fprintln(os.Stderr, "vibedj setup needs a terminal. In a script, use: vibedj config set <key> <value>")
		return 1
	}
	c := config.Load()
	music, provider, look, open, cloud := c.Music, c.Provider, c.Theme, c.Open, c.CrowdCloud
	if st, err := os.Stat(music); err != nil || !st.IsDir() {
		music = "" // the default folder isn't there, so start empty
	}
	providers := []huh.Option[config.ProviderID]{huh.NewOption("Automatic: the first one that is ready", config.ProviderAuto)}
	for _, p := range ai.Available(c).Providers {
		l := p.Label + ": ready"
		if !p.Ready {
			l = p.Label + ": needs " + p.Needs
		}
		providers = append(providers, huh.NewOption(l, p.ID))
	}
	var looks []huh.Option[string]
	for _, t := range theme.List() {
		looks = append(looks, huh.NewOption(tui.Clean(t.Name), t.ID))
	}
	if !theme.Exists(look) {
		look = "classic"
	}
	ok, err := tui.Form(
		huh.NewGroup(
			huh.NewInput().Title("Where is your music?").Description("A folder of MP3, WAV, FLAC, M4A or OGG files. Subfolders are included.").Placeholder("~/Music/DJ").Value(&music).Validate(func(s string) error {
				if st, err := os.Stat(config.Expand(strings.TrimSpace(s))); strings.TrimSpace(s) == "" || err != nil || !st.IsDir() {
					return errors.New("there is no folder there")
				}
				return nil
			}),
		),
		huh.NewGroup(
			huh.NewSelect[config.ProviderID]().Title("Which AI plans your moves?").Description("Keys are read from your environment and never saved. You can DJ without AI.").Options(providers...).Value(&provider),
			huh.NewSelect[string]().Title("Which theme?").Options(looks...).Value(&look),
		),
		huh.NewGroup(
			huh.NewConfirm().Title("Open the console in your browser when VibeDJ starts?").Affirmative("Yes").Negative("No").Value(&open),
			huh.NewInput().Title("Cloud Run voting address").Description("Optional. Leave it empty to vote over Wi-Fi.").Placeholder("https://vibedj-crowd-....run.app").Value(&cloud).Validate(func(s string) error {
				if s != "" && !strings.HasPrefix(s, "https://") {
					return errors.New("it should start with https://")
				}
				return nil
			}),
		),
	)
	if err != nil {
		tui.Fail("%v", err)
		return 1
	}
	if !ok {
		tui.Note("Nothing was changed.")
		return 1
	}
	for _, kv := range [][2]string{{"music", strings.TrimSpace(music)}, {"provider", string(provider)}, {"theme", look}, {"open", strconv.FormatBool(open)}, {"crowdCloud", cloud}} {
		if _, err := config.Set(kv[0], kv[1]); err != nil {
			tui.Fail("%s: %v", kv[0], err)
			return 1
		}
	}
	tui.Done("Saved to %s", config.File())
	return 0
}

func lyricsSetting(v string) string {
	if v == "" {
		return "online"
	}
	return v
}

// showConfig prints the settings.
func showConfig() {
	c := config.Load()
	rows := []tui.Row{
		{Name: "music", Value: c.Music}, {Name: "port", Value: strconv.Itoa(c.Port)}, {Name: "open", Value: strconv.FormatBool(c.Open)},
		{Name: "theme", Value: c.Theme}, {Name: "provider", Value: string(c.Provider)},
		{Name: "models.claude", Value: c.Models.Claude}, {Name: "models.gemini", Value: c.Models.Gemini},
		{Name: "models.openai", Value: c.Models.OpenAI}, {Name: "models.ollama", Value: c.Models.Ollama},
		{Name: "models.claudecode", Value: c.Models.ClaudeCode},
		{Name: "ollamaUrl", Value: c.OllamaURL}, {Name: "openaiBaseUrl", Value: c.OpenAIBaseURL},
		{Name: "lyria", Value: c.Lyria}, {Name: "crowdCloud", Value: c.CrowdCloud}, {Name: "lyrics", Value: lyricsSetting(c.Lyrics)},
	}
	tui.Table("Settings", rows, "Saved in "+config.File()+". Change them with: vibedj setup, or vibedj config set <key> <value>")
}

func showThemes() {
	cur := config.Load().Theme
	var rows []tui.Row
	for _, t := range theme.List() {
		rows = append(rows, tui.Row{Name: t.ID, Value: t.Name, On: t.ID == cur, Swatch: theme.Palette(t.ID)})
	}
	tui.Table("Themes", rows, "Custom themes go in "+config.ThemesDir()+" as <name>.json. Pick one with: vibedj config set theme <name>")
}
