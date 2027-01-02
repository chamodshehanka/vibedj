package relay

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/chamodshehanka/vibedj/internal/djremote"
	"github.com/chamodshehanka/vibedj/internal/remote"
)

// Call is a question from the DJ page that only the laptop can answer, such as a song search.
type Call struct {
	ID     string          `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params,omitempty"`
}

// HostMsg is what the service passes to the laptop over its stream, or with a pull when the stream is down.
type HostMsg struct {
	Acts  []djremote.Action `json:"acts,omitempty"`
	Calls []Call            `json:"calls,omitempty"`
	// Poke asks the laptop to pull now, because check-ins or votes changed.
	Poke bool `json:"poke,omitempty"`
}

func (m HostMsg) empty() bool { return len(m.Acts) == 0 && len(m.Calls) == 0 && !m.Poke }

// Reply is the laptop's answer to a Call.
type Reply struct {
	ID    string          `json:"id"`
	Body  json.RawMessage `json:"body,omitempty"`
	Error string          `json:"error,omitempty"`
}

// LiveIn is what the laptop posts to /api/host/live while a DJ page is open.
type LiveIn struct {
	// Live is the decks right now.
	Live json.RawMessage `json:"live,omitempty"`
	// Waves are song outlines by deck, sent once per song.
	Waves map[string]json.RawMessage `json:"waves,omitempty"`
	// Acks say what presses did.
	Acks    []json.RawMessage `json:"acks,omitempty"`
	Replies []Reply           `json:"replies,omitempty"`
	// Checkins is the check-in wall's latest change, for the DJ page's list.
	Checkins json.RawMessage `json:"checkins,omitempty"`
}

const maxQueue = 200

// enqueue keeps a press for the laptop. A control move replaces one of the same control that has not gone yet,
// so a slow link carries only the newest value.
func (s *Service) enqueue(a djremote.Action) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if a.Continuous() {
		for i, q := range s.hostQ.Acts {
			if q.Continuous() && q.Merge() == a.Merge() {
				s.hostQ.Acts[i] = a
				return nil
			}
		}
	} else if a.Nonce != "" {
		if s.djSeen == nil {
			s.djSeen = &remote.Key{}
		}
		if !s.djSeen.Fresh(a.Nonce) {
			return djremote.ErrSeen
		}
	}
	if len(s.hostQ.Acts) >= maxQueue {
		return errors.New("the laptop has not collected the last presses; it may be offline")
	}
	s.hostQ.Acts = append(s.hostQ.Acts, a)
	s.wakeLocked()
	return nil
}

func (s *Service) wakeLocked() {
	if s.hostQAt.IsZero() {
		s.hostQAt = time.Now()
	}
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// poke tells the laptop to pull now.
func (s *Service) poke() {
	s.mu.Lock()
	s.hostQ.Poke = true
	s.wakeLocked()
	s.mu.Unlock()
}

// take hands over everything queued for the laptop.
func (s *Service) take() HostMsg {
	s.mu.Lock()
	defer s.mu.Unlock()
	m := s.hostQ
	s.hostQ, s.hostQAt = HostMsg{}, time.Time{}
	return m
}

// call asks the laptop a question and waits for the answer.
func (s *Service) call(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, error) {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	id := hex.EncodeToString(b)
	ch := make(chan Reply, 1)
	s.mu.Lock()
	if !s.djStream && time.Since(s.pulledAt) > 5*time.Second {
		s.mu.Unlock()
		return nil, errors.New("the laptop is not connected")
	}
	if len(s.hostQ.Calls) >= 20 {
		s.mu.Unlock()
		return nil, errors.New("the laptop is busy; try again")
	}
	s.calls[id] = ch
	s.hostQ.Calls = append(s.hostQ.Calls, Call{ID: id, Method: method, Params: params})
	s.wakeLocked()
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.calls, id); s.mu.Unlock() }()
	select {
	case r := <-ch:
		if r.Error != "" {
			return nil, errors.New(r.Error)
		}
		return r.Body, nil
	case <-ctx.Done():
		return nil, errors.New("the laptop did not answer in time")
	}
}

func (s *Service) djAllow(key string) bool {
	s.mu.Lock()
	on, h := s.djOn, s.djHash
	s.mu.Unlock()
	return on && remote.MatchHash(key, h)
}

// stream keeps one stream open to the laptop and writes to it whatever is queued, as soon as it is queued.
// A new stream replaces the one before.
func (s *Service) stream(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		reply(w, 500, map[string]string{"error": "streaming not supported"})
		return
	}
	// The server's write timeout suits short requests; a stream stays open.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	s.mu.Lock()
	s.streamGen++
	gen := s.streamGen
	s.djStream = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		if s.streamGen == gen {
			s.djStream = false
		}
		s.mu.Unlock()
	}()
	h := w.Header()
	h.Set("content-type", "text/event-stream")
	h.Set("cache-control", "no-store")
	h.Set("x-accel-buffering", "no")
	_, _ = fmt.Fprintf(w, "event: hello\ndata: %q\n\n", s.instance)
	fl.Flush()
	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	end := time.NewTimer(50 * time.Minute)
	defer end.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-end.C:
			return
		case <-ping.C:
			_, _ = io.WriteString(w, ": ping\n\n")
		case <-s.wake:
			s.mu.Lock()
			stale := s.streamGen != gen
			s.mu.Unlock()
			if stale {
				select { // let the newer stream have it
				case s.wake <- struct{}{}:
				default:
				}
				return
			}
			if m := s.take(); !m.empty() {
				b, _ := json.Marshal(m)
				_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
			}
		}
		fl.Flush()
	}
}

// live takes the laptop's news for the DJ pages.
func (s *Service) live(w http.ResponseWriter, r *http.Request) {
	var in LiveIn
	if !body(w, r, 512<<10, &in) {
		return
	}
	if len(in.Live) > 0 {
		s.djLive.Publish("live", djremote.Frame{Event: "live", Data: in.Live})
	}
	for d, wv := range in.Waves {
		if d == "a" || d == "b" {
			s.djLive.Publish("wave:"+d, djremote.Frame{Event: "wave", Data: wv})
		}
	}
	for _, a := range in.Acks {
		s.djLive.Publish("", djremote.Frame{Event: "ack", Data: a})
	}
	if len(in.Checkins) > 0 {
		s.djLive.Publish("checkins", djremote.Frame{Event: "checkins", Data: in.Checkins})
	}
	s.mu.Lock()
	for _, rp := range in.Replies {
		if ch, ok := s.calls[rp.ID]; ok {
			ch <- rp
			delete(s.calls, rp.ID)
		}
	}
	s.mu.Unlock()
	reply(w, 200, map[string]bool{"ok": true, "watching": s.djLive.Watching()})
}
