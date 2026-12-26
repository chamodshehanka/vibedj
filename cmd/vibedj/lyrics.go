package main

import (
	"context"
	"errors"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/library"
	"github.com/chamodshehanka/vibedj/internal/lyrics"
	"github.com/chamodshehanka/vibedj/internal/set"
	"github.com/chamodshehanka/vibedj/internal/tui"
)

// lyricsCmd finds timed lyrics for every song of a set, or of the whole music folder, ahead of the event,
// so lyric-match mixes work with no internet at the venue.
func lyricsCmd(args []string) int {
	cfg := config.Load()
	lib := library.New(cfg.Music, config.Dir())
	log.SetOutput(io.Discard)
	lib.Scan()
	lib.WaitForTags()
	log.SetOutput(os.Stderr)
	var songs []library.Song
	if len(args) > 0 {
		name := strings.Join(args, " ")
		f, err := set.Load(name)
		if err != nil {
			report(err)
			return 1
		}
		r, err := set.Resolve(f, lib)
		if err != nil {
			report(err)
			return 1
		}
		seen := map[string]bool{}
		for _, p := range r.Sections {
			for _, s := range p.Songs {
				if g, ok := lib.Get(s.ID); ok && !seen[s.ID] {
					seen[s.ID] = true
					songs = append(songs, g)
				}
			}
		}
	} else {
		songs = lib.List()
	}
	st := lyrics.New(filepath.Join(config.Dir(), "lyrics"), cfg.Lyrics != "off", currentVersion())
	if !st.Online {
		tui.Note("Looking up lyrics online is off (vibedj config set lyrics online turns it on), so only .lrc files count.")
	}
	var file, online, none int
	var missing []tui.Row
	for i, s := range songs {
		path, _, _ := lib.File(s.ID)
		d := 0.0
		if s.Duration != nil {
			d = *s.Duration
		}
		song := lyrics.Song{ID: s.ID, Artist: s.Artist, Title: s.Title, Duration: d, Path: path}
		_, cached := st.Cached(song)
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		l, err := st.Get(ctx, song)
		cancel()
		if errors.Is(err, lyrics.ErrOffline) {
			tui.Fail("Could not reach lrclib.net. Check the internet and run this again; songs found so far are kept.")
			return 1
		}
		if errors.Is(err, lyrics.ErrSave) {
			tui.Fail("%s", err.Error())
			return 1
		}
		switch l.Source {
		case "file":
			file++
		case "lrclib":
			online++
		default:
			none++
			missing = append(missing, tui.Row{Name: s.Rel, Value: l.Why})
		}
		if !cached && st.Online && i < len(songs)-1 {
			time.Sleep(300 * time.Millisecond) // Go easy on a free service.
		}
	}
	if len(missing) > 0 {
		tui.Table("No timed lyrics", missing, "Add a .lrc file with the same name next to a song to give it lyrics.")
	}
	tui.Done("%s: %d from .lrc files, %d from lrclib.net, %d without. They are saved, so the event needs no internet.", plural(len(songs), "song"), file, online, none)
	return 0
}
