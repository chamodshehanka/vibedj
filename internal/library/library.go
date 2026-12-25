// Package library finds audio files in the music folder, reads their tags, and remembers what the console learns about each song.
package library

import (
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"io/fs"
	"log"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dhowden/tag"
)

var (
	audioExt    = regexp.MustCompile(`(?i)\.(mp3|m4a|aac|wav|flac|ogg|oga|opus|aif|aiff)$`)
	artistTitle = regexp.MustCompile(`^(.+?)\s+-\s+(.+)$`)
	types       = map[string]string{"mp3": "audio/mpeg", "m4a": "audio/mp4", "aac": "audio/aac", "wav": "audio/wav", "flac": "audio/flac", "ogg": "audio/ogg", "oga": "audio/ogg", "opus": "audio/ogg", "aif": "audio/aiff", "aiff": "audio/aiff"}
)

// Song is what the console and agents see.
type Song struct {
	ID       string   `json:"id"`
	Rel      string   `json:"rel"`
	Size     int64    `json:"size"`
	Title    string   `json:"title"`
	Artist   string   `json:"artist"`
	Duration *float64 `json:"duration"`
	BPM      *float64 `json:"bpm"`
	Key      *string  `json:"key"`
	Folder   string   `json:"folder"`
	// Prompt and Tags come from a .vibedj.json file next to a track made with "vibedj generate".
	Prompt string   `json:"prompt,omitempty"`
	Tags   []string `json:"tags,omitempty"`
	full   string
}

// entry is what is cached on disk for each file, keyed by its path in the music folder.
type entry struct {
	Sig      string   `json:"sig"`
	Tagged   bool     `json:"tagged,omitempty"`
	Title    string   `json:"title,omitempty"`
	Artist   string   `json:"artist,omitempty"`
	Duration *float64 `json:"duration,omitempty"`
	TagBPM   *float64 `json:"tagBpm,omitempty"`
	BPM      *float64 `json:"bpm,omitempty"`
	Key      string   `json:"key,omitempty"`
}

type Library struct {
	Root     string
	dir      string
	mu       sync.RWMutex
	songs    map[string]*Song
	cache    map[string]*entry
	saveSoon *time.Timer
	tagging  sync.WaitGroup
}

// New opens the library. cacheDir holds library.json and saved song analyses.
func New(root, cacheDir string) *Library {
	abs, _ := filepath.Abs(root)
	l := &Library{Root: abs, dir: cacheDir, songs: map[string]*Song{}, cache: map[string]*entry{}}
	if b, err := os.ReadFile(filepath.Join(cacheDir, "library.json")); err == nil {
		_ = json.Unmarshal(b, &l.cache)
	}
	return l
}

// ID is a short, stable id for a path in the music folder.
func ID(rel string) string {
	h := sha1.Sum([]byte(filepath.ToSlash(rel)))
	return base64.RawURLEncoding.EncodeToString(h[:])[:14]
}

// Scan walks the folder for audio files, skipping hidden files and links, then reads tags in the background.
func (l *Library) Scan() int {
	found := map[string]*Song{}
	l.mu.Lock()
	_ = filepath.WalkDir(l.Root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if strings.HasPrefix(d.Name(), ".") && p != l.Root {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() || !audioExt.MatchString(d.Name()) {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(l.Root, p)
		sig := strconv.FormatInt(info.Size(), 10) + ":" + strconv.FormatInt(info.ModTime().UnixMilli(), 10)
		c := l.cache[rel]
		if c == nil || c.Sig != sig {
			c = &entry{Sig: sig}
			l.cache[rel] = c
		}
		s := &Song{ID: ID(rel), Rel: filepath.ToSlash(rel), Size: info.Size(), full: p}
		folder := filepath.ToSlash(filepath.Dir(rel))
		if folder != "." {
			s.Folder = folder
		}
		l.fill(s, c)
		found[s.ID] = s
		return nil
	})
	l.songs = found
	l.mu.Unlock()
	log.Printf("Found %d songs in %s", len(found), l.Root)
	l.tagging.Add(1)
	go l.readTags()
	return len(found)
}

// fill copies cached and file-name details onto a song. Call with the lock held.
func (l *Library) fill(s *Song, c *entry) {
	base := audioExt.ReplaceAllString(filepath.Base(s.full), "")
	s.Title, s.Artist = base, ""
	if m := artistTitle.FindStringSubmatch(base); m != nil {
		s.Artist, s.Title = m[1], m[2]
	}
	if c.Title != "" {
		s.Title = c.Title
	}
	if c.Artist != "" {
		s.Artist = c.Artist
	}
	s.Duration = c.Duration
	s.BPM = c.BPM
	if s.BPM == nil {
		s.BPM = c.TagBPM
	}
	s.Prompt, s.Tags = "", nil
	if sc, ok := ReadSidecar(s.full); ok {
		s.Prompt, s.Tags = sc.Prompt, sc.Tags
		if sc.Title != "" {
			s.Title = sc.Title
		}
		if sc.Artist != "" {
			s.Artist = sc.Artist
		}
	}
	s.Key = nil
	if c.Key != "" {
		k := c.Key
		s.Key = &k
	}
}

// readTags reads ID3, MP4, FLAC and Ogg tags, four files at a time.
func (l *Library) readTags() {
	defer l.tagging.Done()
	l.mu.RLock()
	var todo []*Song
	for _, s := range l.songs {
		if c := l.cache[s.Rel]; c != nil && !c.Tagged {
			todo = append(todo, s)
		}
	}
	l.mu.RUnlock()
	if len(todo) == 0 {
		return
	}
	work := make(chan *Song)
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for s := range work {
				title, artist, key, bpm := readTag(s.full)
				l.mu.Lock()
				if c := l.cache[filepath.FromSlash(s.Rel)]; c != nil {
					c.Tagged, c.Title, c.Artist, c.Key = true, title, artist, key
					if bpm > 0 {
						v := math.Round(bpm*100) / 100
						c.TagBPM = &v
					}
					l.fill(s, c)
				}
				l.mu.Unlock()
			}
		}()
	}
	for _, s := range todo {
		work <- s
	}
	close(work)
	wg.Wait()
	l.save()
}

func readTag(path string) (title, artist, key string, bpm float64) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	m, err := tag.ReadFrom(f)
	if err != nil {
		return
	}
	title, artist = strings.TrimSpace(m.Title()), strings.TrimSpace(m.Artist())
	raw := m.Raw()
bpmLoop:
	for _, k := range []string{"TBPM", "TBP", "tmpo", "bpm", "BPM"} {
		if v, ok := raw[k]; ok {
			switch x := v.(type) {
			case string:
				bpm, _ = strconv.ParseFloat(strings.TrimSpace(x), 64)
			case int:
				bpm = float64(x)
			}
			if bpm > 0 {
				break bpmLoop
			}
		}
	}
	for _, k := range []string{"TKEY", "TKE", "initialkey", "INITIALKEY", "key"} {
		if v, ok := raw[k].(string); ok && strings.TrimSpace(v) != "" {
			key = strings.TrimSpace(v)
			break
		}
	}
	return
}

// WaitForTags blocks until background tag reading has finished. Used by tests.
func (l *Library) WaitForTags() { l.tagging.Wait() }

// Remember stores a BPM or length the console worked out, or the DJ typed in.
func (l *Library) Remember(id string, bpm, duration float64) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	s := l.songs[id]
	if s == nil {
		return false
	}
	c := l.cache[filepath.FromSlash(s.Rel)]
	if bpm >= 50 && bpm <= 220 {
		v := math.Round(bpm*100) / 100
		c.BPM, s.BPM = &v, &v
	}
	if duration > 0 && duration < 24*3600 {
		v := math.Round(duration)
		c.Duration, s.Duration = &v, &v
	}
	l.saveLocked()
	return true
}

func (l *Library) save() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.saveLocked()
}

// saveLocked writes library.json half a second after the last change.
func (l *Library) saveLocked() {
	if l.saveSoon != nil {
		l.saveSoon.Stop()
	}
	l.saveSoon = time.AfterFunc(500*time.Millisecond, func() {
		l.mu.RLock()
		b, err := json.Marshal(l.cache)
		l.mu.RUnlock()
		if err == nil && os.MkdirAll(l.dir, 0o755) == nil {
			tmp := filepath.Join(l.dir, "library.json.tmp")
			if os.WriteFile(tmp, b, 0o644) == nil {
				_ = os.Rename(tmp, filepath.Join(l.dir, "library.json"))
			}
		}
	})
}

// List returns every song, sorted by artist then title.
func (l *Library) List() []Song {
	l.mu.RLock()
	out := make([]Song, 0, len(l.songs))
	for _, s := range l.songs {
		out = append(out, *s)
	}
	l.mu.RUnlock()
	sort.Slice(out, func(i, j int) bool {
		return strings.ToLower(out[i].Artist+out[i].Title) < strings.ToLower(out[j].Artist+out[j].Title)
	})
	return out
}

// Find matches every word of the query against artist, title and folder.
func (l *Library) Find(query string, limit int) []Song {
	words := strings.Fields(strings.ToLower(query))
	var out []Song
	for _, s := range l.List() {
		hay := strings.ToLower(s.Artist + " " + s.Title + " " + s.Folder)
		ok := true
		for _, w := range words {
			if !strings.Contains(hay, w) {
				ok = false
				break
			}
		}
		if ok {
			out = append(out, s)
			if len(out) >= limit {
				break
			}
		}
	}
	return out
}

func (l *Library) Count() int { l.mu.RLock(); defer l.mu.RUnlock(); return len(l.songs) }

// File returns where a song lives on disk and its content type.
func (l *Library) File(id string) (path, contentType string, ok bool) {
	l.mu.RLock()
	defer l.mu.RUnlock()
	s := l.songs[id]
	if s == nil {
		return "", "", false
	}
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(s.full), "."))
	ct := types[ext]
	if ct == "" {
		ct = "application/octet-stream"
	}
	return s.full, ct, true
}

func (l *Library) Get(id string) (Song, bool) {
	l.mu.RLock()
	defer l.mu.RUnlock()
	s := l.songs[id]
	if s == nil {
		return Song{}, false
	}
	return *s, true
}

// sig returns the file signature, so a saved analysis is dropped when the file changes.
func (l *Library) sig(id string) (string, bool) {
	l.mu.RLock()
	defer l.mu.RUnlock()
	s := l.songs[id]
	if s == nil {
		return "", false
	}
	c := l.cache[filepath.FromSlash(s.Rel)]
	if c == nil {
		return "", false
	}
	return c.Sig, true
}

// Analysis is what the console worked out about a song: tempo, first beat, drops and the waveform.
// It is saved so the next load skips the analysis.
type Analysis struct {
	Sig   string  `json:"sig,omitempty"`
	BPM   float64 `json:"bpm"`
	First float64 `json:"first"`
	Sure  bool    `json:"sure"`
	Drops []int   `json:"drops"`
	// Loud is the song's integrated loudness in LUFS, used to match levels between songs.
	Loud *float64        `json:"loud,omitempty"`
	Map  json.RawMessage `json:"map"`
}

func (l *Library) analysisPath(id string) string { return filepath.Join(l.dir, "analysis", id+".json") }

// LoadAnalysis returns a saved analysis if the file has not changed since.
func (l *Library) LoadAnalysis(id string) (*Analysis, bool) {
	sig, ok := l.sig(id)
	if !ok {
		return nil, false
	}
	b, err := os.ReadFile(l.analysisPath(id))
	if err != nil {
		return nil, false
	}
	var a Analysis
	if json.Unmarshal(b, &a) != nil || a.Sig != sig {
		return nil, false
	}
	if s, ok := l.Get(id); ok && s.BPM != nil {
		a.BPM = *s.BPM // A BPM the DJ corrected wins over the detected one.
	}
	return &a, true
}

// SaveAnalysis stores an analysis for a song in the library.
func (l *Library) SaveAnalysis(id string, a Analysis) bool {
	sig, ok := l.sig(id)
	if !ok || a.BPM < 50 || a.BPM > 220 || len(a.Map) == 0 {
		return false
	}
	a.Sig = sig
	b, err := json.Marshal(a)
	if err != nil {
		return false
	}
	if err := os.MkdirAll(filepath.Join(l.dir, "analysis"), 0o755); err != nil {
		return false
	}
	return os.WriteFile(l.analysisPath(id), b, 0o644) == nil
}

// Sidecar is what "vibedj generate" writes next to a track: the prompt that made it, and its key words.
type Sidecar struct {
	Title   string   `json:"title"`
	Artist  string   `json:"artist,omitempty"`
	Prompt  string   `json:"prompt"`
	Tags    []string `json:"tags,omitempty"`
	Model   string   `json:"model,omitempty"`
	Created string   `json:"created,omitempty"`
}

// SidecarPath is where a track's sidecar lives: "Song.mp3" has "Song.vibedj.json".
func SidecarPath(audio string) string {
	return strings.TrimSuffix(audio, filepath.Ext(audio)) + ".vibedj.json"
}

// ReadSidecar reads a track's sidecar, if it has a small, valid one. Tags are cut to 8 short words.
func ReadSidecar(audio string) (Sidecar, bool) {
	var sc Sidecar
	b, err := os.ReadFile(SidecarPath(audio))
	if err != nil || len(b) > 32<<10 || json.Unmarshal(b, &sc) != nil {
		return Sidecar{}, false
	}
	if len(sc.Prompt) > 2000 {
		sc.Prompt = sc.Prompt[:2000]
	}
	var tags []string
	for _, t := range sc.Tags {
		if t = strings.TrimSpace(t); t != "" && len(t) <= 32 && len(tags) < 8 {
			tags = append(tags, t)
		}
	}
	sc.Tags = tags
	return sc, true
}
