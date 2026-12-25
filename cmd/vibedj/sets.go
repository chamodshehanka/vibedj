package main

import (
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"strings"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/library"
	"github.com/chamodshehanka/vibedj/internal/set"
	"github.com/chamodshehanka/vibedj/internal/tui"
)

const setHelp = `Sets describe a whole event for autopilot, in ` + "`<name>.json`" + ` files in the sets folder.

Usage
  vibedj set                 List sets
  vibedj set show <name>     Show a set's sections and songs
  vibedj set check <name>    Check a set before the event
`

// sets runs "vibedj set ...". It returns the exit code.
func sets(args []string) int {
	if len(args) == 0 || args[0] == "list" {
		var rows []tui.Row
		for _, n := range set.List() {
			v := "ok"
			if _, err := set.Load(n); err != nil {
				v = "has problems: run vibedj set check " + quoteName(n)
			}
			rows = append(rows, tui.Row{Name: n, Value: v})
		}
		tui.Table("Sets", rows, "Sets go in "+set.Dir()+" as <name>.json. The README has a full example.")
		return 0
	}
	if len(args) < 2 || (args[0] != "show" && args[0] != "check") {
		tui.Help(os.Stderr, setHelp)
		return 2
	}
	name := strings.Join(args[1:], " ")
	f, err := set.Load(name)
	if err != nil {
		report(err)
		return 1
	}
	cfg := config.Load()
	lib := library.New(cfg.Music, config.Dir())
	log.SetOutput(io.Discard)
	lib.Scan()
	lib.WaitForTags()
	log.SetOutput(os.Stderr)
	r, err := set.Resolve(f, lib)
	if err != nil {
		report(err)
		return 1
	}
	if args[0] == "show" {
		for _, p := range r.Sections {
			var rows []tui.Row
			for _, s := range p.Songs {
				rows = append(rows, tui.Row{Name: s.Rel, Value: songInfo(s)})
			}
			tui.Table(sectionTitle(p), rows, "")
		}
		return 0
	}
	w := set.Check(r)
	songs := 0
	for _, p := range r.Sections {
		songs += len(p.Songs)
	}
	if len(w) == 0 {
		tui.Done("%s: %s, %s, nothing to fix.", name, plural(len(r.Sections), "section"), plural(songs, "song"))
		return 0
	}
	tui.Note("%s: %s, %s. Look at these before the event:", name, plural(len(r.Sections), "section"), plural(songs, "song"))
	for _, p := range w {
		tui.Fail("%s", p.Error())
	}
	return 1
}

func report(err error) {
	if ps, ok := errors.AsType[set.Problems](err); ok {
		for _, p := range ps {
			tui.Fail("%s", p.Error())
		}
		return
	}
	tui.Fail("%s", err.Error())
}

func sectionTitle(p set.Part) string {
	t := p.ID
	switch p.Start {
	case "manual":
		t += ", started by hand"
	case "time":
		t += ", from " + p.From
	}
	if p.Vibe != "" {
		t += ", " + p.Vibe
	}
	return t
}

func songInfo(s set.Song) string {
	var b []string
	if s.BPM != nil {
		b = append(b, fmt.Sprintf("%.1f BPM", *s.BPM))
	}
	if s.Key != nil {
		b = append(b, *s.Key)
	}
	if s.Duration != nil {
		b = append(b, fmt.Sprintf("%d:%02d", int(*s.Duration)/60, int(*s.Duration)%60))
	}
	return strings.Join(b, "  ")
}

func quoteName(n string) string {
	if strings.Contains(n, " ") {
		return `"` + n + `"`
	}
	return n
}

func plural(n int, what string) string {
	if n == 1 {
		return "1 " + what
	}
	return fmt.Sprintf("%d %ss", n, what)
}
