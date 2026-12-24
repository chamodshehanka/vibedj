package crowd

import (
	"sync"
	"testing"
	"time"
)

func TestPoll(t *testing.T) {
	var mu sync.Mutex
	var got []Event
	h := New(func(e Event) { mu.Lock(); got = append(got, e); mu.Unlock() })
	defer h.Close()
	if _, err := h.Start([]string{"Only one"}, 30); err == nil {
		t.Fatal("one choice should fail")
	}
	st, err := h.Start([]string{"Hype it up", "Keep it chill", "Drop it!", "Next song", "Extra"}, 30)
	if err != nil || len(st.Labels) != 4 || !st.Running {
		t.Fatal(st, err)
	}
	if err := h.Vote("p1", "1.1.1.1", st.ID, 2); err != nil {
		t.Fatal(err)
	}
	h.Vote("p2", "1.1.1.2", st.ID, 2)
	h.Vote("p3", "1.1.1.3", st.ID, 0)
	h.Vote("p3", "1.1.1.3", st.ID, 1) // changing a vote moves it
	if err := h.Vote("p4", "1.1.1.4", st.ID+1, 0); err == nil {
		t.Fatal("old poll id accepted")
	}
	if err := h.Vote("p4", "1.1.1.4", st.ID, 9); err == nil {
		t.Fatal("bad choice accepted")
	}
	s := h.State("p3")
	if s.Counts[2] != 2 || s.Counts[0] != 0 || s.Counts[1] != 1 || s.Voted != 1 {
		t.Fatal(s)
	}
	// Six phones per address, then no more.
	for i := 0; i < 6; i++ {
		h.Vote(string(rune('a'+i)), "9.9.9.9", st.ID, 3)
	}
	if err := h.Vote("g", "9.9.9.9", st.ID, 3); err == nil {
		t.Fatal("seventh phone on one address accepted")
	}
	h.End()
	s = h.State("")
	if !s.Done || s.Winner != 3 || s.Running {
		t.Fatal(s)
	}
	if err := h.Vote("z", "2.2.2.2", st.ID, 0); err == nil {
		t.Fatal("vote after the end accepted")
	}
	mu.Lock()
	final := len(got) > 0 && got[len(got)-1].Final
	mu.Unlock()
	if !final {
		t.Fatal("no final event")
	}
}

func TestReactLimits(t *testing.T) {
	h := New(func(Event) {})
	defer h.Close()
	if err := h.React("p", 0); err != nil {
		t.Fatal(err)
	}
	if err := h.React("p", 1); err == nil {
		t.Fatal("second reaction straight away accepted")
	}
	if err := h.React("q", 99); err == nil {
		t.Fatal("bad emoji accepted")
	}
	ok := 0
	for i := 0; i < 100; i++ {
		if h.React(string(rune(1000+i)), 1) == nil {
			ok++
		}
	}
	if ok >= 100 || ok > reactPerSecond {
		t.Fatalf("room limit not applied: %d", ok)
	}
}

func TestTimerEnds(t *testing.T) {
	done := make(chan bool, 4)
	h := New(func(e Event) {
		if e.Final {
			done <- true
		}
	})
	defer h.Close()
	h.Start([]string{"A", "B"}, 10)
	h.mu.Lock()
	id := h.p.id
	h.mu.Unlock()
	go h.end(id) // as the timer would
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("no final event")
	}
}
