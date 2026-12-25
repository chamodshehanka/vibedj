package server

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"time"
	"unicode/utf8"

	"github.com/chamodshehanka/vibedj/internal/ai"
)

// directorBudget is what the AI director has spent in this run.
type directorBudget struct {
	spent float64
	calls int
}

// direct answers the console's question between songs: what next? It refuses once the evening's budget is
// spent, and returns only ids that were among the candidates.
func (s *Server) direct(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	cfg, spent, calls := s.Cfg, s.director.spent, s.director.calls
	s.mu.Unlock()
	on := cfg.DirectorBudget > 0 && ai.Available(cfg).Current != nil
	if r.Method != http.MethodPost {
		writeJSON(w, 200, map[string]any{"enabled": on, "spent": spent, "budget": cfg.DirectorBudget, "calls": calls})
		return
	}
	if !on {
		fail(w, 409, "The AI director is off. Set a budget: vibedj config set directorBudget 0.50")
		return
	}
	if spent >= cfg.DirectorBudget {
		fail(w, http.StatusPaymentRequired, "The AI director has spent its budget for tonight, so autopilot picks by itself.")
		return
	}
	var req ai.DirectorRequest
	if err := readBody(r, 64<<10, &req); err != nil || len(req.Candidates) == 0 || len(req.Candidates) > 40 || len(req.History) > 40 {
		fail(w, 400, "Bad request")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	d, u, _, err := ai.Direct(ctx, cfg, req)
	cost := ai.Cost(cfg, u)
	s.mu.Lock()
	s.director.spent += cost
	s.director.calls++
	spent = s.director.spent
	s.mu.Unlock()
	if err != nil {
		var ae *ai.Error
		if errors.As(err, &ae) {
			fail(w, ae.Status, ae.Msg)
			return
		}
		fail(w, 502, "The AI director did not answer: "+err.Error())
		return
	}
	ok := make([]string, 0, len(req.Candidates))
	for _, c := range req.Candidates {
		ok = append(ok, c.ID)
	}
	queue := []string{}
	for _, id := range d.Queue {
		if slices.Contains(ok, id) && !slices.Contains(queue, id) && len(queue) < 5 {
			queue = append(queue, id)
		}
	}
	say := d.Say
	for utf8.RuneCountInString(say) > 200 {
		say = string([]rune(say)[:200])
	}
	writeJSON(w, 200, map[string]any{"queue": queue, "say": say, "spent": spent, "budget": cfg.DirectorBudget})
}
