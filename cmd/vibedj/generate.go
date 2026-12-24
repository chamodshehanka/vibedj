package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"charm.land/huh/v2"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/library"
	"github.com/chamodshehanka/vibedj/internal/lyria"
	"github.com/chamodshehanka/vibedj/internal/tui"
)

const generateHelp = `Make AI tracks with Google's Lyria into your music folder, ready to mix.

Usage
  vibedj generate [options] "<what the track sounds like>"
  vibedj generate --file tracks.txt          One track per line: Title | prompt | bpm

Options
  --name     Track title (default: the first words of the prompt)
  --bpm      Tempo to ask for, like 122
  --length   Length to ask for, like "2 minutes" (default "2 minutes")
  --vocals   Allow vocals (default: instrumental)
  --tags     Words for the stage screen tiles, comma-separated (default: taken from the prompt)
  --folder   Subfolder of the music folder (default "AI")
  --model    Lyria model (default from "vibedj config", lyria-3.5)
  --dry-run  Show what would be sent, without calling the API

Needs GEMINI_API_KEY with paid-tier access. Each track is one paid request (around $0.08 to $0.10).
Each track is saved with a .vibedj.json file holding its prompt, which the stage screen shows as tiles.
`

type job struct {
	name, words string
	bpm         int
}

var safeName = regexp.MustCompile(`[^\p{L}\p{N} ._-]+`)

func generate(args []string) int {
	cfg := config.Load()
	fs := flag.NewFlagSet("generate", flag.ContinueOnError)
	fs.SetOutput(os.Stderr)
	fs.Usage = func() { tui.Help(os.Stderr, generateHelp) }
	name := fs.String("name", "", "")
	bpm := fs.Int("bpm", 0, "")
	length := fs.String("length", "2 minutes", "")
	vocals := fs.Bool("vocals", false, "")
	tags := fs.String("tags", "", "")
	folder := fs.String("folder", "AI", "")
	model := fs.String("model", cfg.Lyria, "")
	file := fs.String("file", "", "")
	music := fs.String("music", "", "")
	dry := fs.Bool("dry-run", false, "")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if *music != "" {
		cfg.Music = config.Expand(*music)
	}
	var jobs []job
	if *file != "" {
		f, err := os.Open(*file)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		sc := bufio.NewScanner(f)
		for n := 1; sc.Scan(); n++ {
			line := strings.TrimSpace(sc.Text())
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			parts := strings.Split(line, "|")
			j := job{}
			switch len(parts) {
			case 1:
				j.words = parts[0]
			default:
				j.name, j.words = strings.TrimSpace(parts[0]), parts[1]
				if len(parts) > 2 {
					fmt.Sscanf(strings.TrimSpace(parts[2]), "%d", &j.bpm)
				}
			}
			if strings.TrimSpace(j.words) == "" {
				fmt.Fprintf(os.Stderr, "Line %d has no prompt, skipped.\n", n)
				continue
			}
			jobs = append(jobs, j)
		}
		f.Close()
	} else {
		words := strings.TrimSpace(strings.Join(fs.Args(), " "))
		if words == "" && tui.Interactive() {
			var ok bool
			if words, ok = askTrack(name, bpm, length, vocals, *dry); !ok {
				tui.Note("Nothing was made.")
				return 1
			}
		}
		if words == "" {
			fs.Usage()
			return 2
		}
		jobs = []job{{name: *name, words: words, bpm: *bpm}}
	}
	if len(jobs) == 0 {
		fmt.Fprintln(os.Stderr, "Nothing to make.")
		return 2
	}
	key := os.Getenv("GEMINI_API_KEY")
	if key == "" {
		key = os.Getenv("GOOGLE_API_KEY")
	}
	if key == "" && !*dry {
		fmt.Fprintln(os.Stderr, "Set GEMINI_API_KEY first (it needs paid-tier access for Lyria).")
		return 1
	}
	dir := filepath.Join(cfg.Music, *folder)
	if !*dry {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	failed := 0
	for i, j := range jobs {
		title := j.name
		if title == "" {
			var fs []string
			if parts := strings.FieldsFunc(j.words, func(r rune) bool { return r == ',' || r == '.' }); len(parts) > 0 {
				fs = strings.Fields(parts[0])
			}
			if len(fs) > 5 {
				fs = fs[:5]
			}
			title = strings.Title(strings.Join(fs, " ")) //nolint:staticcheck // plain English titles
		}
		title = strings.TrimSpace(safeName.ReplaceAllString(title, ""))
		if title == "" {
			title = "AI track"
		}
		b := j.bpm
		if b == 0 {
			b = *bpm
		}
		prompt := lyria.Prompt(j.words, b, *length, *vocals)
		t := lyria.Tags(j.words)
		if *tags != "" && len(jobs) == 1 {
			t = lyria.Tags(*tags)
		}
		fmt.Fprintf(os.Stderr, "[%d/%d] %s\n", i+1, len(jobs), title)
		if *dry {
			fmt.Fprintf(os.Stderr, "  model: %s\n  prompt: %s\n  tiles: %s\n", *model, prompt, strings.Join(t, ", "))
			continue
		}
		start := time.Now()
		var res *lyria.Result
		err := tui.Spin(ctx, "Making the track with "+*model+". This can take a minute or two.", func(ctx context.Context) (err error) {
			res, err = lyria.Generate(ctx, key, *model, prompt)
			if ctx.Err() != nil {
				stop() // Ctrl+C on the spinner stops the rest of the list too
			}
			return err
		})
		if err != nil {
			tui.Fail("%v", err)
			failed++
			if ctx.Err() != nil {
				break
			}
			continue
		}
		path := free(filepath.Join(dir, title+res.Ext))
		if err := os.WriteFile(path, res.Audio, 0o644); err != nil {
			tui.Fail("could not save: %v", err)
			failed++
			continue
		}
		sc, _ := json.MarshalIndent(library.Sidecar{Title: title, Artist: "AI with Lyria", Prompt: prompt, Tags: t, Model: *model, Created: time.Now().Format(time.RFC3339)}, "", "  ")
		_ = os.WriteFile(library.SidecarPath(path), append(sc, '\n'), 0o644)
		tui.Done("saved %s (%.1f MB, %s)", path, float64(len(res.Audio))/1e6, time.Since(start).Round(time.Second))
	}
	if !*dry {
		fmt.Fprintln(os.Stderr, "\nIn the console, open the library (\\) and press Rescan to see the new tracks.")
	}
	if failed > 0 {
		return 1
	}
	return 0
}

// askTrack asks what to make. It says what it costs before anything is sent.
func askTrack(name *string, bpm *int, length *string, vocals *bool, dry bool) (string, bool) {
	words, tempo, send := "", "", true
	if *bpm > 0 {
		tempo = strconv.Itoa(*bpm)
	}
	about, yes := "This is one paid Gemini API request, around $0.08 to $0.10.", "Make it"
	if dry {
		about, yes = "This is a dry run. Nothing is sent.", "Show it"
	}
	ok, err := tui.Form(
		huh.NewGroup(
			huh.NewInput().Title("What should it sound like?").Placeholder("deep house, tabla, warm pads, uplifting").Value(&words).Validate(func(s string) error {
				if strings.TrimSpace(s) == "" {
					return errors.New("a few words are enough")
				}
				return nil
			}),
			huh.NewInput().Title("Title").Description("Leave empty to use the first words.").Value(name),
			huh.NewInput().Title("Tempo in BPM").Description("Leave empty to let Lyria choose.").Placeholder("122").Value(&tempo).Validate(func(s string) error {
				if n, err := strconv.Atoi(strings.TrimSpace(s)); s != "" && (err != nil || n < 40 || n > 220) {
					return errors.New("a number from 40 to 220")
				}
				return nil
			}),
			huh.NewSelect[string]().Title("Length").Options(huh.NewOptions("1 minute", "2 minutes", "3 minutes")...).Value(length),
			huh.NewConfirm().Title("Vocals?").Affirmative("Yes").Negative("Instrumental").Value(vocals),
		),
		huh.NewGroup(huh.NewConfirm().Title("Make this track?").Description(about).Affirmative(yes).Negative("Cancel").Value(&send)),
	)
	if err != nil {
		tui.Fail("%v", err)
	}
	*bpm, _ = strconv.Atoi(strings.TrimSpace(tempo))
	return strings.TrimSpace(words), ok && err == nil && send
}

// free returns path, or "name (2).mp3" and so on if a file is already there.
func free(path string) string {
	if _, err := os.Stat(path); os.IsNotExist(err) {
		return path
	}
	ext := filepath.Ext(path)
	base := strings.TrimSuffix(path, ext)
	for n := 2; ; n++ {
		p := fmt.Sprintf("%s (%d)%s", base, n, ext)
		if _, err := os.Stat(p); os.IsNotExist(err) {
			return p
		}
	}
}
