// Package lyrics finds timed lyrics for a song, so the console can cut from one song to another on a line they share.
// They come from a .lrc file next to the song, or once from LRCLIB (lrclib.net), and are kept in the cache folder.
package lyrics

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Word is one word with its own time, from enhanced LRC lines that time each word.
type Word struct {
	T float64 `json:"t"`
	W string  `json:"w"`
}

// Line is one line of lyrics and the time in the song, in seconds, when it is sung. An empty Text marks a gap.
type Line struct {
	T     float64 `json:"t"`
	Text  string  `json:"text"`
	Words []Word  `json:"words,omitempty"`
}

// Lyrics is what the console gets for a song.
type Lyrics struct {
	// Source is "file" for a .lrc file next to the song, "lrclib" for lyrics found online, or "none".
	Source string `json:"source"`
	Lines  []Line `json:"lines"`
	// Why says, when there are none, what was tried.
	Why     string    `json:"why,omitempty"`
	Checked time.Time `json:"checked,omitzero"`
	// Length is the length of the version LRCLIB matched, and File the size and time of the audio file it was found
	// for. A song file that changes, or turns out to be another length, is looked up again.
	Length float64 `json:"length,omitempty"`
	File   string  `json:"file,omitempty"`
}

// Song is what a lookup needs to know about a song.
type Song struct {
	ID, Artist, Title string
	Duration          float64
	// Path is the audio file; a .lrc file with the same name next to it wins over anything online.
	Path string
}

const (
	maxLines = 2000
	maxText  = 300
	// A song that LRCLIB does not know is looked up again after this long, in case someone has added it.
	retryNone = 7 * 24 * time.Hour
	// maxGap is how many seconds another length can be and still be the same version of the song.
	maxGap = 6
)

var (
	stamp    = regexp.MustCompile(`^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]`)
	wordTag  = regexp.MustCompile(`<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>`)
	metaTag  = regexp.MustCompile(`^\[([a-zA-Z]+):([^\]]*)\]\s*$`)
	sameLine = regexp.MustCompile(`\s+`)
)

func clock(m, s string) (float64, bool) {
	mm, err := strconv.Atoi(m)
	if err != nil {
		return 0, false
	}
	ss, err := strconv.ParseFloat(strings.Replace(s, ":", ".", 1), 64)
	if err != nil || ss >= 60 {
		return 0, false
	}
	return float64(mm)*60 + ss, true
}

// Parse reads LRC text: lines like "[01:02.50]Come closer", several times on one line, an [offset:] tag, and
// enhanced word times like "<01:02.80>closer". Lines without a time are left out. The result is in time order.
func Parse(text string) []Line {
	var out []Line
	offset := 0.0
	sc := bufio.NewScanner(strings.NewReader(text))
	sc.Buffer(make([]byte, 0, 64<<10), 1<<20)
	for sc.Scan() && len(out) < maxLines {
		raw := strings.TrimSpace(strings.TrimPrefix(sc.Text(), "\ufeff"))
		if m := metaTag.FindStringSubmatch(raw); m != nil && !stamp.MatchString(raw) {
			if strings.EqualFold(m[1], "offset") {
				if ms, err := strconv.Atoi(strings.TrimSpace(m[2])); err == nil {
					offset = float64(ms) / 1000 // A positive offset makes the words come sooner.
				}
			}
			continue
		}
		var times []float64
		for {
			m := stamp.FindStringSubmatch(raw)
			if m == nil {
				break
			}
			if t, ok := clock(m[1], m[2]); ok {
				times = append(times, t)
			}
			raw = raw[len(m[0]):]
		}
		if len(times) == 0 {
			continue
		}
		var words []Word
		if wordTag.MatchString(raw) {
			parts := wordTag.Split(raw, -1)
			tags := wordTag.FindAllStringSubmatch(raw, -1)
			for i, tg := range tags {
				t, ok := clock(tg[1], tg[2])
				if !ok {
					continue
				}
				for w := range strings.FieldsSeq(parts[i+1]) {
					words = append(words, Word{T: math.Max(0, t-offset), W: w})
				}
			}
			raw = wordTag.ReplaceAllString(raw, " ")
		}
		txt := strings.TrimSpace(sameLine.ReplaceAllString(raw, " "))
		if len(txt) > maxText {
			txt, words = txt[:maxText], nil
		}
		for _, t := range times {
			l := Line{T: math.Max(0, t-offset), Text: txt}
			if len(times) == 1 {
				l.Words = words
			}
			out = append(out, l)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].T < out[j].T })
	if len(out) > maxLines {
		out = out[:maxLines]
	}
	return out
}

// LRCPath is where a song's own lyrics file goes: "Song.mp3" has "Song.lrc".
func LRCPath(audio string) string { return strings.TrimSuffix(audio, filepath.Ext(audio)) + ".lrc" }

// Store finds lyrics and keeps what it found.
type Store struct {
	Dir string
	// Online lets it ask LRCLIB for songs that have no .lrc file.
	Online bool
	// Base is LRCLIB's address, and UA what VibeDJ calls itself there. Tests point Base at a fake.
	Base   string
	UA     string
	Client *http.Client

	mu   sync.Mutex
	busy map[string]*sync.Mutex
}

// New makes a store that keeps lyrics in dir.
func New(dir string, online bool, version string) *Store {
	if version == "" {
		version = "dev"
	}
	return &Store{Dir: dir, Online: online, Base: "https://lrclib.net", UA: "VibeDJ/" + version + " (https://github.com/chamodshehanka/vibedj)",
		Client: &http.Client{Timeout: 12 * time.Second}, busy: map[string]*sync.Mutex{}}
}

func (s *Store) path(id string) string { return filepath.Join(s.Dir, id+".json") }

func (s *Store) lock(id string) func() {
	s.mu.Lock()
	m := s.busy[id]
	if m == nil {
		m = &sync.Mutex{}
		s.busy[id] = m
	}
	s.mu.Unlock()
	m.Lock()
	return m.Unlock
}

// fileSig is the audio file's size and change time, so a replaced file is not given the old file's lyrics.
func fileSig(path string) string {
	st, err := os.Stat(path)
	if err != nil {
		return ""
	}
	return strconv.FormatInt(st.Size(), 10) + "-" + strconv.FormatInt(st.ModTime().UnixNano(), 36)
}

// Cached returns saved lyrics without going online: a .lrc file, or what an earlier lookup found.
func (s *Store) Cached(song Song) (Lyrics, bool) {
	if song.Path != "" {
		if b, err := os.ReadFile(LRCPath(song.Path)); err == nil && len(b) < 1<<20 {
			if lines := Parse(string(b)); len(lines) > 0 {
				return Lyrics{Source: "file", Lines: lines}, true
			}
		}
	}
	b, err := os.ReadFile(s.path(song.ID))
	if err != nil {
		return Lyrics{}, false
	}
	var l Lyrics
	if json.Unmarshal(b, &l) != nil {
		return Lyrics{}, false
	}
	if l.Source == "none" && time.Since(l.Checked) > retryNone {
		return Lyrics{}, false
	}
	if song.Path != "" && l.File != "" && l.File != fileSig(song.Path) {
		return Lyrics{}, false
	}
	if l.Source == "lrclib" && song.Duration > 0 && l.Length > 0 && math.Abs(l.Length-song.Duration) > maxGap {
		return Lyrics{}, false
	}
	return l, true
}

// ErrOffline means LRCLIB could not be reached; nothing is saved, so the next try asks again.
var ErrOffline = errors.New("could not reach lrclib.net")

// ErrSave means lyrics were found but could not be saved, so they will be looked up again next time.
var ErrSave = errors.New("could not save the lyrics")

// Get returns a song's lyrics: its .lrc file, a saved lookup, or a new lookup on LRCLIB when Online is set.
func (s *Store) Get(ctx context.Context, song Song) (Lyrics, error) {
	if l, ok := s.Cached(song); ok {
		return l, nil
	}
	if !s.Online {
		return Lyrics{Source: "none", Why: "No " + filepath.Base(LRCPath(song.Path)) + " next to the song, and looking up lyrics online is off."}, nil
	}
	if strings.TrimSpace(song.Title) == "" {
		return Lyrics{Source: "none", Why: "The song has no title to look up."}, nil
	}
	defer s.lock(song.ID)()
	if l, ok := s.Cached(song); ok { // Another request may have found it while this one waited.
		return l, nil
	}
	l, err := s.lookup(ctx, song)
	if err != nil {
		return Lyrics{Source: "none", Why: "Could not reach lrclib.net to look up the lyrics. They are looked up again next time."}, err
	}
	l.Checked = time.Now().UTC()
	if song.Path != "" {
		l.File = fileSig(song.Path)
	}
	b, _ := json.Marshal(l)
	if err := os.MkdirAll(s.Dir, 0o755); err != nil {
		return l, fmt.Errorf("%w: %v", ErrSave, err)
	}
	if err := os.WriteFile(s.path(song.ID), b, 0o644); err != nil {
		return l, fmt.Errorf("%w: %v", ErrSave, err)
	}
	return l, nil
}

type hit struct {
	Artist       string  `json:"artistName"`
	Track        string  `json:"trackName"`
	Duration     float64 `json:"duration"`
	Instrumental bool    `json:"instrumental"`
	Synced       string  `json:"syncedLyrics"`
}

var (
	extra      = regexp.MustCompile(`\s*[\(\[][^\)\]]*[\)\]]`)
	afterDash  = regexp.MustCompile(`\s+-\s+.*$`)
	featuring  = regexp.MustCompile(`(?i)\s+(feat\.?|ft\.?|featuring|with)\s+.*$`)
	moreArtist = regexp.MustCompile(`\s*(,|&|\band\b|\bx\b|\bvs\.?)\s+.*$`)
)

// plain drops "(Official Video)", "[Remastered]", " - Radio Edit" and guests, which LRCLIB's titles rarely have.
func plain(title, artist string) (string, string) {
	t := strings.TrimSpace(featuring.ReplaceAllString(afterDash.ReplaceAllString(extra.ReplaceAllString(title, ""), ""), ""))
	a := strings.TrimSpace(moreArtist.ReplaceAllString(featuring.ReplaceAllString(artist, ""), ""))
	if t == "" {
		t = title
	}
	if a == "" {
		a = artist
	}
	return t, a
}

func (s *Store) lookup(ctx context.Context, song Song) (Lyrics, error) {
	tries := [][2]string{{song.Title, song.Artist}}
	if t, a := plain(song.Title, song.Artist); t != song.Title || a != song.Artist {
		tries = append(tries, [2]string{t, a})
	}
	sawInstrumental := false
	for _, tr := range tries {
		hits, err := s.search(ctx, tr[0], tr[1])
		if err != nil {
			return Lyrics{}, err
		}
		best, bestGap := -1, math.Inf(1)
		for i, h := range hits {
			if h.Instrumental {
				sawInstrumental = true
				continue
			}
			if strings.TrimSpace(h.Synced) == "" {
				continue
			}
			gap := 0.0
			if song.Duration > 0 && h.Duration > 0 {
				gap = math.Abs(h.Duration - song.Duration)
				if gap > maxGap { // Another version of the song: its lines would be at other times.
					continue
				}
			}
			if gap < bestGap {
				best, bestGap = i, gap
			}
		}
		if best >= 0 {
			if lines := Parse(hits[best].Synced); len(lines) > 0 {
				return Lyrics{Source: "lrclib", Lines: lines, Length: hits[best].Duration}, nil
			}
		}
	}
	why := "lrclib.net has no timed lyrics for this song at this length. Put a " + filepath.Base(LRCPath(song.Path)) + " file next to it."
	if sawInstrumental {
		why = "lrclib.net lists this song as instrumental."
	}
	return Lyrics{Source: "none", Why: why}, nil
}

func (s *Store) search(ctx context.Context, title, artist string) ([]hit, error) {
	q := url.Values{"track_name": {title}}
	if strings.TrimSpace(artist) != "" {
		q.Set("artist_name", artist)
	}
	req, err := http.NewRequestWithContext(ctx, "GET", s.Base+"/api/search?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("user-agent", s.UA)
	res, err := s.Client.Do(req)
	if err != nil {
		return nil, ErrOffline
	}
	defer res.Body.Close()
	if res.StatusCode == 404 {
		return nil, nil
	}
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("%w: status %d", ErrOffline, res.StatusCode)
	}
	var hits []hit
	if err := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&hits); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrOffline, err)
	}
	return hits, nil
}
