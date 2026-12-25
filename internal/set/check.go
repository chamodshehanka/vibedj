package set

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Warning is something a person should look at before the event. It doesn't stop the set from loading.
type Warning = Problem

// minutes turns "18:30" into minutes after midnight.
func minutes(hm string) int {
	h, m, _ := strings.Cut(hm, ":")
	a, _ := strconv.Atoi(h)
	b, _ := strconv.Atoi(m)
	return a*60 + b
}

// tempoGap is the tempo change in percent that matches b to a, counting half and double time.
func tempoGap(a, b float64) float64 {
	best := math.Inf(1)
	for _, m := range []float64{1, 2, 0.5} {
		if g := (a*m/b - 1) * 100; math.Abs(g) < math.Abs(best) {
			best = g
		}
	}
	return best
}

// Check looks for trouble that is easy to find without playing anything: too little music for a section's time,
// neighbouring songs too far apart in tempo to beat match, and a missing backup.
func Check(r Resolved) []Warning {
	var w []Warning
	if len(r.Backup) == 0 {
		w = append(w, Warning{Section: "backup", Msg: `add "backup": a song or folder that plays if something goes wrong`})
	}
	for i, p := range r.Sections {
		var have float64
		unknown := 0
		for _, s := range p.Songs {
			if s.Duration != nil {
				have += *s.Duration / 60
			} else {
				unknown++
			}
		}
		if unknown > 0 {
			w = append(w, Warning{Section: p.ID, Msg: fmt.Sprintf("%d %s no known length yet; load them once or run the full check with the console open", unknown, map[bool]string{true: "song has", false: "songs have"}[unknown == 1])})
		}
		// A section with a start time lasts until the next one with a start time.
		if p.From != "" {
			for _, q := range r.Sections[i+1:] {
				if q.From == "" {
					continue
				}
				need := float64((minutes(q.From) - minutes(p.From) + 24*60) % (24 * 60))
				if unknown == 0 && have < need*1.2 {
					w = append(w, Warning{Section: p.ID, Msg: fmt.Sprintf("about %.0f minutes of music for %.0f minutes; add some to spare", have, need)})
				}
				break
			}
		}
		if p.Order != "auto" {
			for j := 1; j < len(p.Songs); j++ {
				a, b := p.Songs[j-1], p.Songs[j]
				if a.BPM != nil && b.BPM != nil && math.Abs(tempoGap(*a.BPM, *b.BPM)) > 8 {
					w = append(w, Warning{Section: p.ID, Song: b.Rel, Msg: fmt.Sprintf("%.0f BPM after %.0f BPM is too far to beat match, so it will fade instead", *b.BPM, *a.BPM)})
				}
			}
		}
	}
	return w
}
