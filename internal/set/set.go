// Package set reads set files: a whole event in sections, each with its songs and simple rules, for autopilot.
package set

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/library"
)

// Name is the shape of a set's name, which is also its file name without .json.
var Name = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$`)

var (
	clock = regexp.MustCompile(`^([01]?\d|2[0-3]):([0-5]\d)$`)
	vibes = []string{"", "calm", "steady", "building"}
	mixes = []string{"", "auto", "none", "fade", "blend", "drop"}
)

// Section is one part of the event, as written in the file.
type Section struct {
	ID string `json:"id"`
	// From is a time of day, "18:30". Start "manual" waits for someone to start it. With neither, it follows the section before.
	From       string   `json:"from,omitempty"`
	Start      string   `json:"start,omitempty"`
	Songs      []string `json:"songs"`
	Order      string   `json:"order,omitempty"`
	Vibe       string   `json:"vibe,omitempty"`
	BlendBeats int      `json:"blendBeats,omitempty"`
	Mix        string   `json:"mix,omitempty"`
	// Votes is false to ignore crowd votes in this section.
	Votes *bool `json:"votes,omitempty"`
}

// File is a set file.
type File struct {
	Name     string    `json:"name"`
	Sections []Section `json:"sections"`
	Backup   string    `json:"backup,omitempty"`
	// Votes opens a crowd vote by itself every so many songs, when phone voting is on.
	Votes *AutoVote `json:"votes,omitempty"`
}

// AutoVote opens a vote after every Every songs, for Seconds seconds.
type AutoVote struct {
	Every   int `json:"every"`
	Seconds int `json:"seconds,omitempty"`
}

// Song is a song as the console needs it.
type Song struct {
	ID       string   `json:"id"`
	Rel      string   `json:"rel"`
	Title    string   `json:"title"`
	Artist   string   `json:"artist"`
	Duration *float64 `json:"duration"`
	BPM      *float64 `json:"bpm"`
	Key      *string  `json:"key"`
}

// Part is a section with its songs found in the music folder.
type Part struct {
	Section
	Start string `json:"start"` // "after", "manual" or "time"
	Songs []Song `json:"songs"`
}

// Resolved is a set ready to play.
type Resolved struct {
	Name     string    `json:"name"`
	Sections []Part    `json:"sections"`
	Backup   []Song    `json:"backup"`
	Votes    *AutoVote `json:"votes,omitempty"`
}

// ErrNoSet means there is no set file with that name.
var ErrNoSet = errors.New("no set") //nolint:staticcheck // shown to people

// Dir is where set files live.
func Dir() string { return filepath.Join(config.Dir(), "sets") }

// Problem is a mistake in a set file, named by section and song.
type Problem struct {
	Section string `json:"section,omitempty"`
	Song    string `json:"song,omitempty"`
	Msg     string `json:"msg"`
}

func (p Problem) Error() string {
	var b strings.Builder
	if p.Section != "" {
		fmt.Fprintf(&b, "section %q", p.Section)
	}
	if p.Song != "" {
		if b.Len() > 0 {
			b.WriteString(", ")
		}
		fmt.Fprintf(&b, "song %q", p.Song)
	}
	if b.Len() > 0 {
		b.WriteString(": ")
	}
	b.WriteString(p.Msg)
	return b.String()
}

// Problems is every mistake found in one set.
type Problems []Problem

func (ps Problems) Error() string {
	s := make([]string, len(ps))
	for i, p := range ps {
		s[i] = p.Error()
	}
	return strings.Join(s, "\n")
}

// List returns the names of the saved sets.
func List() []string {
	es, _ := os.ReadDir(Dir())
	var out []string
	for _, e := range es {
		n := strings.TrimSuffix(e.Name(), ".json")
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") && Name.MatchString(n) {
			out = append(out, n)
		}
	}
	sort.Strings(out)
	return out
}

// Load reads a set by name from the sets folder.
func Load(name string) (File, error) {
	if !Name.MatchString(name) {
		return File{}, errors.New("a set name uses letters, digits, spaces, dashes and underscores") //nolint:staticcheck // shown to people
	}
	b, err := os.ReadFile(filepath.Join(Dir(), name+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return File{}, fmt.Errorf("%w called %q in %s", ErrNoSet, name, Dir())
	}
	if err != nil {
		return File{}, err
	}
	return Parse(b)
}

// Parse reads a set file and checks its shape. Songs are checked by Resolve.
func Parse(b []byte) (File, error) {
	var f File
	d := json.NewDecoder(strings.NewReader(string(b)))
	d.DisallowUnknownFields()
	if err := d.Decode(&f); err != nil {
		return f, fmt.Errorf("the file is not valid: %s", plain(err))
	}
	var ps Problems
	if len(f.Sections) == 0 {
		ps = append(ps, Problem{Msg: "the set has no sections"})
	}
	if v := f.Votes; v != nil {
		if v.Seconds == 0 {
			v.Seconds = 45
		}
		if v.Every < 1 || v.Every > 50 {
			ps = append(ps, Problem{Msg: "votes.every is how many songs between votes, from 1 to 50"})
		}
		if v.Seconds < 15 || v.Seconds > 120 {
			ps = append(ps, Problem{Msg: "votes.seconds is how long a vote stays open, from 15 to 120"})
		}
	}
	seen := map[string]bool{}
	for i, s := range f.Sections {
		id := s.ID
		if id == "" {
			id = fmt.Sprintf("#%d", i+1)
			ps = append(ps, Problem{Section: id, Msg: "give the section an id"})
		} else if seen[id] {
			ps = append(ps, Problem{Section: id, Msg: "two sections have this id"})
		}
		seen[id] = true
		if s.From != "" && !clock.MatchString(s.From) {
			ps = append(ps, Problem{Section: id, Msg: fmt.Sprintf("from is %q; write a time like 18:30", s.From)})
		}
		if s.Start != "" && s.Start != "manual" {
			ps = append(ps, Problem{Section: id, Msg: `start can only be "manual"`})
		}
		if s.Start == "manual" && s.From != "" {
			ps = append(ps, Problem{Section: id, Msg: "use either from or start, not both"})
		}
		if len(s.Songs) == 0 {
			ps = append(ps, Problem{Section: id, Msg: "the section has no songs"})
		}
		if s.Order != "" && s.Order != "list" && s.Order != "auto" {
			ps = append(ps, Problem{Section: id, Msg: `order is "list" or "auto"`})
		}
		if !slices.Contains(vibes, s.Vibe) {
			ps = append(ps, Problem{Section: id, Msg: "vibe is calm, steady or building"})
		}
		if !slices.Contains(mixes, s.Mix) {
			ps = append(ps, Problem{Section: id, Msg: "mix is auto, none, fade, blend or drop"})
		}
		if s.BlendBeats != 0 && (s.BlendBeats < 4 || s.BlendBeats > 128) {
			ps = append(ps, Problem{Section: id, Msg: "blendBeats is from 4 to 128"})
		}
	}
	if len(ps) > 0 {
		return f, ps
	}
	return f, nil
}

func plain(err error) string {
	if se, ok := errors.AsType[*json.SyntaxError](err); ok {
		return fmt.Sprintf("broken JSON near character %d", se.Offset)
	}
	if errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, io.EOF) {
		return "broken JSON: it ends too soon"
	}
	return strings.TrimPrefix(err.Error(), "json: ")
}

// Resolve finds every song of the set in the music folder. Only songs the library found there can be used,
// so a path outside the music folder, a link or a hidden file is refused.
func Resolve(f File, lib *library.Library) (Resolved, error) {
	r := Resolved{Name: f.Name, Sections: []Part{}, Backup: []Song{}, Votes: f.Votes}
	all := lib.List()
	var ps Problems
	for _, s := range f.Sections {
		p := Part{Section: s, Start: "after", Songs: []Song{}}
		p.Section.Songs = nil
		if s.Start == "manual" {
			p.Start = "manual"
		} else if s.From != "" {
			p.Start = "time"
		}
		if p.Order == "" {
			p.Order = "list"
		}
		seen := map[string]bool{}
		for _, ref := range s.Songs {
			got, err := find(ref, all, lib)
			if err != nil {
				ps = append(ps, Problem{Section: s.ID, Song: ref, Msg: err.Error()})
				continue
			}
			for _, g := range got {
				if !seen[g.ID] {
					seen[g.ID] = true
					p.Songs = append(p.Songs, g)
				}
			}
		}
		r.Sections = append(r.Sections, p)
	}
	if f.Backup != "" {
		got, err := find(f.Backup, all, lib)
		if err != nil {
			ps = append(ps, Problem{Section: "backup", Song: f.Backup, Msg: err.Error()})
		}
		r.Backup = append(r.Backup, got...)
	}
	if len(ps) > 0 {
		return r, ps
	}
	return r, nil
}

func song(s library.Song) Song {
	return Song{ID: s.ID, Rel: s.Rel, Title: s.Title, Artist: s.Artist, Duration: s.Duration, BPM: s.BPM, Key: s.Key}
}

// clean checks a path written in a set and returns it relative to the music folder, with forward slashes.
func clean(p string) (string, error) {
	p = filepath.ToSlash(strings.TrimSpace(p))
	if p == "" {
		return "", errors.New("the path is empty")
	}
	if strings.HasPrefix(p, "/") || filepath.IsAbs(p) || (len(p) > 1 && p[1] == ':') {
		return "", errors.New("write paths inside the music folder, not from the top of the disk")
	}
	c := path.Clean(p)
	if c == ".." || strings.HasPrefix(c, "../") {
		return "", errors.New("the path goes outside the music folder")
	}
	return c, nil
}

func find(ref string, all []library.Song, lib *library.Library) ([]Song, error) {
	var out []Song
	switch {
	case strings.HasPrefix(ref, "folder:"):
		dir, err := clean(strings.TrimPrefix(ref, "folder:"))
		if err != nil {
			return nil, err
		}
		for _, s := range all {
			if s.Folder == dir || strings.HasPrefix(s.Folder, dir+"/") || dir == "." {
				out = append(out, song(s))
			}
		}
		sort.Slice(out, func(i, j int) bool { return out[i].Rel < out[j].Rel })
		if len(out) == 0 {
			return nil, errors.New("no songs in that folder of the music folder")
		}
	case strings.HasPrefix(ref, "search:"):
		q := strings.TrimSpace(strings.TrimPrefix(ref, "search:"))
		if q == "" {
			return nil, errors.New("the search is empty")
		}
		for _, s := range lib.Find(q, 500) {
			out = append(out, song(s))
		}
		if len(out) == 0 {
			return nil, errors.New("no songs match that search")
		}
	default:
		rel, err := clean(ref)
		if err != nil {
			return nil, err
		}
		for _, s := range all {
			if s.Rel == rel {
				return []Song{song(s)}, nil
			}
		}
		// A file name alone is fine when only one song has it.
		if !strings.Contains(rel, "/") {
			for _, s := range all {
				if path.Base(s.Rel) == rel {
					out = append(out, song(s))
				}
			}
			if len(out) == 1 {
				return out, nil
			}
			if len(out) > 1 {
				return nil, fmt.Errorf("%d songs have this name; add its folder", len(out))
			}
		}
		return nil, errors.New("not found in the music folder")
	}
	return out, nil
}
