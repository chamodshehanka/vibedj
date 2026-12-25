package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/library"
	"github.com/chamodshehanka/vibedj/internal/server"
	"github.com/chamodshehanka/vibedj/internal/set"
	"github.com/chamodshehanka/vibedj/internal/tui"
)

const setHelp = `Sets describe a whole event for autopilot, in ` + "`<name>.json`" + ` files in the sets folder.

Usage
  vibedj set                 List sets
  vibedj set show <name>     Show a set's sections and songs
  vibedj set check <name>    Check a set before the event
  vibedj set rehearse <name> Hear every transition of the set in minutes: autopilot jumps to 30 seconds
                             before each mix. Needs the console open. Fails on silence, clipping or rescues.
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
	if len(args) < 2 || (args[0] != "show" && args[0] != "check" && args[0] != "rehearse") {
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
	if args[0] == "rehearse" {
		return rehearse(cfg.Port, name)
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
	bad := false
	if _, ok := server.Running(cfg.Port); ok {
		if c, err := preflight(cfg.Port, name); err != nil {
			tui.Note("%s", err.Error())
		} else {
			bad = len(c.Problems) > 0
			for _, p := range c.Problems {
				tui.Fail("song %q: %s", p.Song, p.Msg)
			}
			for _, u := range c.Unsure {
				tui.Note("song %q: the beat is hard to hear, so check its BPM in the console", u)
			}
			if !bad {
				tui.Done("Every song reads, decodes and has its beat found (%d were already done).", c.Cached)
			}
			// The console told VibeDJ each song's length, so check the time each section needs again.
			var got struct {
				Warnings []set.Warning `json:"warnings"`
			}
			if localJSON(cfg.Port, "GET", "/api/set/"+url.PathEscape(name), nil, &got) == nil {
				w = got.Warnings
			}
		}
	} else {
		tui.Note("Start vibedj and open the console, then check again: it also reads, decodes and analyses every song.")
	}
	if len(w) == 0 && !bad {
		tui.Done("%s: %s, %s, nothing to fix.", name, plural(len(r.Sections), "section"), plural(songs, "song"))
		return 0
	}
	if len(w) == 0 {
		return 1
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

// check is a preflight check, as the console reports it.
type check struct {
	Set      string   `json:"set"`
	Total    int      `json:"total"`
	Done     int      `json:"done"`
	Running  bool     `json:"running"`
	Cached   int      `json:"cached"`
	At       int64    `json:"at"`
	Unsure   []string `json:"unsure"`
	Problems []struct {
		Song string `json:"song"`
		Msg  string `json:"msg"`
	} `json:"problems"`
}

// preflight asks the open console to read, decode and analyse every song of the set, and waits for it.
func preflight(port int, name string) (check, error) {
	var c check
	start := time.Now().UnixMilli()
	if err := localJSON(port, "POST", "/api/command", map[string]any{"t": "preflight", "set": name}, nil); err != nil {
		return c, fmt.Errorf("the songs were not decoded: %v", err)
	}
	last, seen, heard := -1, int64(0), time.Now()
	for {
		time.Sleep(time.Second)
		if time.Since(heard) > time.Minute {
			return c, errors.New("the console stopped reporting; is it still open?")
		}
		if err := localJSON(port, "GET", "/api/preflight", nil, &c); err != nil || c.Set != name || c.At < start {
			continue
		}
		if c.At != seen {
			seen, heard = c.At, time.Now()
		}
		if c.Done != last && c.Total > 0 {
			last = c.Done
			fmt.Fprintf(os.Stderr, "\rChecked %d of %d songs", c.Done, c.Total)
		}
		if !c.Running {
			fmt.Fprintln(os.Stderr)
			return c, nil
		}
	}
}

// localJSON calls the VibeDJ running on this computer.
func localJSON(port int, method, path string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, _ := json.Marshal(in)
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, fmt.Sprintf("http://localhost:%d%s", port, path), body)
	if err != nil {
		return err
	}
	req.Header.Set("x-vibedj", "1")
	req.Header.Set("content-type", "application/json")
	res, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode >= 300 {
		var e struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(b, &e) == nil && e.Error != "" {
			return errors.New(e.Error)
		}
		return fmt.Errorf("VibeDJ answered %d", res.StatusCode)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(b, out)
}

// rehearsal is a rehearsal's report, as the console posts it.
type rehearsal struct {
	Set     string `json:"set"`
	Running bool   `json:"running"`
	Songs   int    `json:"songs"`
	Total   int    `json:"total"`
	Mixes   []struct {
		To  string `json:"to"`
		How string `json:"how"`
	} `json:"mixes"`
	Rescues        int      `json:"rescues"`
	LongestSilence float64  `json:"longestSilence"`
	Silence        float64  `json:"silence"`
	Peak           float64  `json:"peak"`
	Failed         []string `json:"failed"`
	At             int64    `json:"at"`
}

// rehearse has the open console play the set in rehearsal mode, prints what happened, and fails on anything
// that would be heard at the event: a gap of silence over 2 seconds, clipping, a rescue or a song that failed.
func rehearse(port int, name string) int {
	if _, ok := server.Running(port); !ok {
		tui.Fail("Start vibedj and open the console first: the rehearsal plays there.")
		return 1
	}
	start := time.Now().UnixMilli()
	if err := localJSON(port, "POST", "/api/command", map[string]any{"t": "autopilot", "action": "rehearse", "set": name}, nil); err != nil {
		tui.Fail("The rehearsal did not start: %v", err)
		return 1
	}
	var r rehearsal
	last, quiet, seen := -1, time.Now(), int64(0)
	for {
		time.Sleep(time.Second)
		if err := localJSON(port, "GET", "/api/rehearsal", nil, &r); err != nil || r.Set != name || r.At < start {
			if time.Since(quiet) > 30*time.Second {
				tui.Fail("The console stopped reporting. Is it still open?")
				return 1
			}
			continue
		}
		if r.At != seen {
			seen, quiet = r.At, time.Now()
		} else if time.Since(quiet) > time.Minute {
			tui.Fail("The console stopped reporting. Is it still open?")
			return 1
		}
		if len(r.Mixes) != last {
			last = len(r.Mixes)
			fmt.Fprintf(os.Stderr, "\rRehearsing %s: song %d of %d", name, r.Songs, r.Total)
		}
		if !r.Running {
			fmt.Fprintln(os.Stderr)
			break
		}
	}
	rows := make([]tui.Row, 0, len(r.Mixes))
	for _, m := range r.Mixes {
		rows = append(rows, tui.Row{Name: m.To, Value: m.How})
	}
	tui.Table("Mixes", rows, "")
	peak := -120.0
	if r.Peak > 0 {
		peak = 20 * math.Log10(r.Peak)
	}
	bad := false
	check := func(ok bool, good, problem string) {
		if ok {
			tui.Done("%s", good)
		} else {
			bad = true
			tui.Fail("%s", problem)
		}
	}
	check(r.Songs >= r.Total, fmt.Sprintf("All %d songs played.", r.Total), fmt.Sprintf("Only %d of %d songs played.", r.Songs, r.Total))
	check(len(r.Failed) == 0, "No song failed to load.", fmt.Sprintf("%s failed to load: %s", plural(len(r.Failed), "song"), strings.Join(r.Failed, ", ")))
	check(r.Rescues == 0, "The watchdog never had to step in.", fmt.Sprintf("The watchdog stepped in %d times; see the event log.", r.Rescues))
	check(r.LongestSilence <= 2, fmt.Sprintf("No silence over 2 seconds (longest %.1f s).", r.LongestSilence), fmt.Sprintf("A silence of %.1f seconds.", r.LongestSilence))
	check(r.Peak < 0.999, fmt.Sprintf("No clipping (peak %.1f dBFS).", peak), fmt.Sprintf("The output clipped (peak %.1f dBFS).", peak))
	if bad {
		return 1
	}
	return 0
}
