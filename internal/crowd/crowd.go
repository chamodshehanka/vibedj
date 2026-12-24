// Package crowd counts votes and emoji reactions from the audience's phones.
//
// Phones only ever see the poll's labels and counts. The AI prompts behind each choice stay in the console.
package crowd

import (
	"errors"
	"sync"
	"time"
)

// Emojis people can send. Phones send an index, never text, so nothing unexpected reaches the stage screen.
var Emojis = []string{"🔥", "🙌", "💃", "❤️", "🎉", "🤖"}

const (
	maxOptions     = 4
	maxLabel       = 24
	maxVoters      = 5000
	reactGap       = 700 * time.Millisecond // per phone
	reactPerSecond = 40                     // for the whole room
)

// State is what phones, the console and the stage see.
type State struct {
	ID      int      `json:"id"`
	Labels  []string `json:"labels"`
	Counts  []int    `json:"counts"`
	EndsIn  float64  `json:"endsIn"` // seconds left, 0 when closed
	Done    bool     `json:"done"`
	Winner  int      `json:"winner"` // index into Labels, -1 before the end or with no votes
	Voted   int      `json:"voted"`  // for a phone: what it voted, -1 for none
	Running bool     `json:"running"`
}

// Event goes to the console when the poll changes or reactions arrive.
type Event struct {
	T         string `json:"t"`
	Poll      *State `json:"poll"`
	Reactions []int  `json:"reactions,omitempty"` // count per emoji since the last event
	Final     bool   `json:"final,omitempty"`
}

type poll struct {
	id     int
	labels []string
	counts []int
	ends   time.Time
	done   bool
	winner int
	voters map[string]int
	perIP  map[string]int
}

// Hub holds the current poll. Emit is called with events for the console, at most a few times a second.
type Hub struct {
	mu       sync.Mutex
	p        *poll
	seq      int
	pending  []int
	dirty    bool
	lastReac map[string]time.Time
	window   time.Time
	inWindow int
	timer    *time.Timer
	Emit     func(Event)
	// PerIP is how many phones may vote from one network address. On the laptop's own Wi-Fi each phone has its
	// own address, so a few is plenty. Behind a tunnel or on the internet a whole hall can share one address.
	PerIP int
	stop  chan struct{}
}

const (
	PerIPLocal  = 6
	PerIPShared = 3000
)

// Host is what the console needs from a vote, whether it is counted here (Hub) or by the cloud service.
type Host interface {
	State(voter string) State
	Start(labels []string, seconds int) (State, error)
	End()
}

func New(emit func(Event)) *Hub {
	h := &Hub{Emit: emit, PerIP: PerIPLocal, seq: int(time.Now().Unix()), // ids keep rising across restarts
		pending: make([]int, len(Emojis)), lastReac: map[string]time.Time{}, stop: make(chan struct{})}
	go h.flush()
	return h
}

// Close stops the hub's background work.
func (h *Hub) Close() { close(h.stop) }

func clean(labels []string) []string {
	var out []string
	for _, l := range labels {
		r := []rune(l)
		if len(r) > maxLabel {
			r = r[:maxLabel]
		}
		if s := string(r); s != "" {
			out = append(out, s)
		}
		if len(out) == maxOptions {
			break
		}
	}
	return out
}

// Start opens a new poll, replacing any open one.
func (h *Hub) Start(labels []string, seconds int) (State, error) {
	labels = clean(labels)
	if len(labels) < 2 {
		return State{}, errors.New("a poll needs 2 to 4 choices")
	}
	if seconds < 10 || seconds > 600 {
		seconds = 45
	}
	h.mu.Lock()
	h.seq++
	h.p = &poll{id: h.seq, labels: labels, counts: make([]int, len(labels)), ends: time.Now().Add(time.Duration(seconds) * time.Second), winner: -1, voters: map[string]int{}, perIP: map[string]int{}}
	if h.timer != nil {
		h.timer.Stop()
	}
	id := h.seq
	h.timer = time.AfterFunc(time.Duration(seconds)*time.Second, func() { h.end(id) })
	st := h.stateLocked("")
	h.mu.Unlock()
	h.Emit(Event{T: "crowd", Poll: &st})
	return st, nil
}

// End closes the open poll now.
func (h *Hub) End() {
	h.mu.Lock()
	id := 0
	if h.p != nil {
		id = h.p.id
	}
	h.mu.Unlock()
	h.end(id)
}

func (h *Hub) end(id int) {
	h.mu.Lock()
	if h.p == nil || h.p.id != id || h.p.done {
		h.mu.Unlock()
		return
	}
	p := h.p
	p.done = true
	best := 0
	for i, c := range p.counts {
		if c > p.counts[best] {
			best = i
		}
	}
	if p.counts[best] > 0 {
		p.winner = best
	}
	st := h.stateLocked("")
	h.mu.Unlock()
	h.Emit(Event{T: "crowd", Poll: &st, Final: true})
}

func (h *Hub) stateLocked(voter string) State {
	p := h.p
	if p == nil {
		return State{Winner: -1, Voted: -1, Labels: []string{}, Counts: []int{}}
	}
	st := State{ID: p.id, Labels: p.labels, Counts: append([]int(nil), p.counts...), Done: p.done, Winner: p.winner, Voted: -1, Running: !p.done}
	if !p.done {
		st.EndsIn = time.Until(p.ends).Seconds()
		if st.EndsIn < 0 {
			st.EndsIn = 0
		}
	}
	if v, ok := p.voters[voter]; ok && voter != "" {
		st.Voted = v
	}
	return st
}

// State returns the poll as a phone sees it.
func (h *Hub) State(voter string) State {
	h.mu.Lock()
	late, id := h.p != nil && !h.p.done && time.Now().After(h.p.ends), 0
	if late {
		id = h.p.id
	}
	h.mu.Unlock()
	if late { // the timer can run late when a cloud host pauses the process between requests
		h.end(id)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.stateLocked(voter)
}

// Vote records one phone's choice. A phone may change its vote while the poll is open.
func (h *Hub) Vote(voter, ip string, id, choice int) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	p := h.p
	if p == nil || p.done || p.id != id || time.Now().After(p.ends) {
		return errors.New("that vote has closed")
	}
	if choice < 0 || choice >= len(p.labels) {
		return errors.New("no such choice")
	}
	if old, ok := p.voters[voter]; ok {
		p.counts[old]--
	} else {
		if len(p.voters) >= maxVoters || p.perIP[ip] >= h.PerIP {
			return errors.New("too many votes from this network address")
		}
		p.perIP[ip]++
	}
	p.voters[voter] = choice
	p.counts[choice]++
	h.dirty = true
	return nil
}

// React records one emoji. Phones and the room are both rate limited, so the stage never floods.
func (h *Hub) React(voter string, i int) error {
	if i < 0 || i >= len(Emojis) {
		return errors.New("no such reaction")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	now := time.Now()
	if now.Sub(h.lastReac[voter]) < reactGap {
		return errors.New("slow down")
	}
	if now.Sub(h.window) > time.Second {
		h.window, h.inWindow = now, 0
	}
	if h.inWindow >= reactPerSecond {
		return errors.New("the room is busy, try again")
	}
	h.inWindow++
	h.lastReac[voter] = now
	if len(h.lastReac) > 20000 { // forget old phones now and then
		for k, t := range h.lastReac {
			if now.Sub(t) > time.Minute {
				delete(h.lastReac, k)
			}
		}
	}
	h.pending[i]++
	return nil
}

// flush sends counts and reactions to the console four times a second, only when something changed.
func (h *Hub) flush() {
	t := time.NewTicker(250 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-h.stop:
			return
		case <-t.C:
		}
		h.mu.Lock()
		got := false
		for _, c := range h.pending {
			if c > 0 {
				got = true
			}
		}
		if !got && !h.dirty {
			h.mu.Unlock()
			continue
		}
		ev := Event{T: "crowd"}
		if got {
			ev.Reactions = h.pending
			h.pending = make([]int, len(Emojis))
		}
		if h.dirty {
			st := h.stateLocked("")
			ev.Poll = &st
			h.dirty = false
		}
		h.mu.Unlock()
		h.Emit(ev)
	}
}
