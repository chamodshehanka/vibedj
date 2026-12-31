// Package checkin is the check-in wall: the registration team says who has come in, and the stage screen
// welcomes them by name. The cloud service holds the list (Store, Handler); the DJ's laptop keeps a copy that
// survives a restart of the service (Mirror).
//
// Only names are kept, in memory, and never written to disk. Each desk of the registration team has its own key,
// which opens these routes and nothing else.
package checkin

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/chamodshehanka/vibedj/internal/mcpserver"
)

const (
	// Keep is how many people the service remembers, and the stage can list.
	Keep = 500
	// MaxName is the longest name shown, in characters.
	MaxName   = 40
	maxTicket = 64
	logLen    = 2000
)

// Person is one arrival.
type Person struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// At is when they checked in, in Unix milliseconds.
	At int64 `json:"at"`
}

// Event is one change to the list, numbered in order.
type Event struct {
	Seq    int64   `json:"seq"`
	Add    *Person `json:"add,omitempty"`
	Remove string  `json:"remove,omitempty"`
}

// Feed is what the laptop gets: the changes after its cursor, or the whole list when its cursor is too old.
type Feed struct {
	Instance string   `json:"instance"`
	Seq      int64    `json:"seq"`
	Total    int      `json:"total"`
	Events   []Event  `json:"events,omitempty"`
	Reset    []Person `json:"reset,omitempty"`
	IsReset  bool     `json:"isReset,omitempty"`
}

// Store is the service's list.
type Store struct {
	mu       sync.Mutex
	instance string
	n        int64
	seq      int64
	people   []Person
	tickets  map[string]string // ticket -> id
	log      []Event
	total    int
}

// NewStore makes an empty list. Each one has its own instance id, so ids never repeat across restarts.
func NewStore() *Store {
	b := make([]byte, 3)
	_, _ = rand.Read(b)
	return &Store{instance: hex.EncodeToString(b), tickets: map[string]string{}}
}

// Clean makes a name safe and short for a big screen: no control, format (bidi, zero-width) or unassigned
// characters, single spaces, at most MaxName characters.
func Clean(name string) string {
	var b strings.Builder
	space := false
	n := 0
	for _, r := range name {
		if unicode.IsSpace(r) {
			space = b.Len() > 0
			continue
		}
		if unicode.Is(unicode.Cc, r) || unicode.Is(unicode.Cf, r) || unicode.Is(unicode.Co, r) || unicode.Is(unicode.Cs, r) || r == unicode.ReplacementChar || !unicode.IsPrint(r) && !unicode.IsMark(r) {
			continue
		}
		if n >= MaxName {
			break
		}
		if space {
			b.WriteByte(' ')
			n++
			space = false
			if n >= MaxName {
				break
			}
		}
		b.WriteRune(r)
		n++
	}
	return strings.TrimSpace(b.String())
}

// ErrEmpty means the name had nothing to show.
var ErrEmpty = errors.New("the name is empty")

// Add checks someone in. A ticket that was already checked in is not shown again: again is true and the first
// check-in's id comes back.
func (s *Store) Add(name, ticket string) (p Person, again bool, total int, err error) {
	name = Clean(name)
	if name == "" {
		return p, false, 0, ErrEmpty
	}
	ticket = strings.TrimSpace(ticket)
	if len(ticket) > maxTicket {
		return p, false, 0, errors.New("the ticket id is too long")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if ticket != "" {
		if id, ok := s.tickets[ticket]; ok {
			for _, q := range s.people {
				if q.ID == id {
					return q, true, s.total, nil
				}
			}
		}
	}
	s.n++
	p = Person{ID: fmt.Sprintf("%s-%d", s.instance, s.n), Name: name, At: time.Now().UnixMilli()}
	s.people = append(s.people, p)
	if len(s.people) > Keep {
		old := s.people[0]
		s.people = s.people[1:]
		for t, id := range s.tickets {
			if id == old.ID {
				delete(s.tickets, t)
			}
		}
	}
	if ticket != "" {
		s.tickets[ticket] = p.ID
	}
	s.total++
	s.push(Event{Add: &p})
	return p, false, s.total, nil
}

// Undo takes a check-in back, by its id or its ticket. It says whether there was one.
func (s *Store) Undo(id, ticket string) (bool, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id == "" && ticket != "" {
		id = s.tickets[strings.TrimSpace(ticket)]
	}
	if id == "" {
		return false, s.total
	}
	for i, q := range s.people {
		if q.ID == id {
			s.people = append(s.people[:i:i], s.people[i+1:]...)
			for t, x := range s.tickets {
				if x == id {
					delete(s.tickets, t)
				}
			}
			s.total--
			s.push(Event{Remove: id})
			return true, s.total
		}
	}
	return false, s.total
}

// Hide takes a name off the wall without taking back the check-in: the count stays.
func (s *Store) Hide(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, q := range s.people {
		if q.ID == id {
			s.people = append(s.people[:i:i], s.people[i+1:]...)
			s.push(Event{Remove: id})
			return true
		}
	}
	return false
}

func (s *Store) push(e Event) {
	s.seq++
	e.Seq = s.seq
	s.log = append(s.log, e)
	if len(s.log) > logLen {
		s.log = s.log[len(s.log)-logLen:]
	}
}

// Total is how many people are checked in.
func (s *Store) Total() int { s.mu.Lock(); defer s.mu.Unlock(); return s.total }

// Since is the changes after cursor. A cursor from another instance, or older than the log, gets the whole list.
func (s *Store) Since(instance string, cursor int64) Feed {
	s.mu.Lock()
	defer s.mu.Unlock()
	f := Feed{Instance: s.instance, Seq: s.seq, Total: s.total}
	if instance == s.instance && cursor == s.seq {
		return f
	}
	if instance != s.instance || cursor > s.seq || len(s.log) > 0 && cursor < s.log[0].Seq-1 {
		f.IsReset, f.Reset = true, append([]Person{}, s.people...)
		return f
	}
	for _, e := range s.log {
		if e.Seq > cursor {
			f.Events = append(f.Events, e)
		}
	}
	return f
}

// Keys are the registration desks' keys, by desk name, kept as hashes.
type Keys map[string][32]byte

// MinKeyLen is the shortest desk key accepted.
const MinKeyLen = 24

// ParseKeys reads "desk1:KEY,desk2:KEY". A key without a name is called "desk".
func ParseKeys(v string) (Keys, error) {
	k := Keys{}
	for i, part := range strings.Split(v, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		name, key, ok := strings.Cut(part, ":")
		if !ok {
			name, key = "desk", part
			if i > 0 {
				name = fmt.Sprintf("desk%d", i+1)
			}
		}
		name, key = strings.TrimSpace(name), strings.TrimSpace(key)
		if len(key) < MinKeyLen {
			return nil, fmt.Errorf("CHECKIN_KEYS: the key for %q must be at least %d characters; make one with: openssl rand -hex 24", name, MinKeyLen)
		}
		if _, dup := k[name]; dup {
			return nil, fmt.Errorf("CHECKIN_KEYS: %q is there twice", name)
		}
		k[name] = sha256.Sum256([]byte(key))
	}
	return k, nil
}

// Desk is the desk whose key the request carries, or "".
func (k Keys) Desk(r *http.Request) string {
	got := sha256.Sum256([]byte(strings.TrimPrefix(r.Header.Get("authorization"), "Bearer ")))
	desk := ""
	for name, h := range k {
		if subtle.ConstantTimeCompare(got[:], h[:]) == 1 {
			desk = name
		}
	}
	return desk
}

// Routes says whether a path belongs to the check-in API.
func Routes(p string) bool {
	return p == "/mcp" || p == "/api/checkin" || strings.HasPrefix(p, "/api/checkin/")
}

// Handler serves the check-in API and its MCP tools.
type Handler struct {
	Store *Store
	Keys  Keys
	// Changed, when set, is called after each change, so the laptop hears at once.
	Changed func()

	mu      sync.Mutex
	buckets map[string]*bucket
}

type bucket struct {
	tokens float64
	at     time.Time
}

// allow lets each desk check in about 5 people a second, with bursts of 20.
func (h *Handler) allow(desk string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.buckets == nil {
		h.buckets = map[string]*bucket{}
	}
	now := time.Now()
	b := h.buckets[desk]
	if b == nil {
		b = &bucket{tokens: 20, at: now}
		h.buckets[desk] = b
	}
	b.tokens = min(20, b.tokens+now.Sub(b.at).Seconds()*5)
	b.at = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

type addIn struct {
	Name   string `json:"name"`
	Ticket string `json:"ticket"`
}

type undoIn struct {
	ID     string `json:"id"`
	Ticket string `json:"ticket"`
}

func (h *Handler) add(desk string, in addIn) (map[string]any, int, error) {
	if !h.allow(desk) {
		return nil, 429, errors.New("too many check-ins at once; wait a second")
	}
	p, again, total, err := h.Store.Add(in.Name, in.Ticket)
	if err != nil {
		return nil, 400, err
	}
	if !again && h.Changed != nil {
		h.Changed()
	}
	return map[string]any{"ok": true, "id": p.ID, "name": p.Name, "again": again, "total": total}, 200, nil
}

func (h *Handler) undo(in undoIn) map[string]any {
	ok, total := h.Store.Undo(strings.TrimSpace(in.ID), in.Ticket)
	if ok && h.Changed != nil {
		h.Changed()
	}
	return map[string]any{"ok": ok, "total": total}
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	desk := h.Keys.Desk(r)
	if desk == "" {
		w.Header().Set("www-authenticate", `Bearer realm="vibedj-checkin"`)
		reply(w, 401, map[string]string{"error": "wrong key: send Authorization: Bearer <your desk's key>"})
		return
	}
	switch p := r.URL.Path; {
	case p == "/mcp":
		h.mcp(desk).ServeHTTP(w, r)
	case p == "/api/checkin/stats" && r.Method == http.MethodGet:
		reply(w, 200, map[string]any{"total": h.Store.Total()})
	case p == "/api/checkin" && r.Method == http.MethodPost:
		var in addIn
		if !body(w, r, &in) {
			return
		}
		out, code, err := h.add(desk, in)
		if err != nil {
			reply(w, code, map[string]string{"error": err.Error()})
			return
		}
		reply(w, 200, out)
	case p == "/api/checkin/undo" && r.Method == http.MethodPost:
		var in undoIn
		if !body(w, r, &in) {
			return
		}
		reply(w, 200, h.undo(in))
	default:
		reply(w, 404, map[string]string{"error": "not found"})
	}
}

// mcp is the same API as MCP tools, so the registration team's agent can check people in.
func (h *Handler) mcp(desk string) *mcpserver.Core {
	str := func(desc string) map[string]any { return map[string]any{"type": "string", "description": desc} }
	text := func(v any) (string, error) { b, err := json.Marshal(v); return string(b), err }
	return &mcpserver.Core{Name: "vibedj-checkin", Title: "DevFest check-in wall",
		Instructions: "Each check_in puts the person's name on the stage screen's welcome wall. Send only the name the person goes by, as they would like it shown. Undo a mistake with undo_check_in.",
		Tools: []mcpserver.Tool{
			{Name: "check_in", Title: "Check someone in",
				Description: "Welcome someone who has just come in: their name appears on the stage screen. Pass their ticket id too, so a second scan of the same ticket is not shown twice.",
				InputSchema: mcpserver.Obj(map[string]any{"name": str("The name to show, at most 40 characters"), "ticket": str("Their ticket or registration id, if there is one")}, "name"),
				Run: func(raw json.RawMessage) (string, error) {
					var in addIn
					if err := json.Unmarshal(raw, &in); err != nil {
						return "", errors.New("give a name")
					}
					out, _, err := h.add(desk, in)
					if err != nil {
						return "", err
					}
					return text(out)
				}},
			{Name: "undo_check_in", Title: "Take a check-in back",
				Description: "Remove a name from the stage screen, by the id check_in returned or by ticket id.",
				InputSchema: mcpserver.Obj(map[string]any{"id": str("The id check_in returned"), "ticket": str("The ticket id")}),
				Run: func(raw json.RawMessage) (string, error) {
					var in undoIn
					_ = json.Unmarshal(raw, &in)
					if in.ID == "" && in.Ticket == "" {
						return "", errors.New("give the id or the ticket")
					}
					return text(h.undo(in))
				}},
			{Name: "checkin_count", Title: "How many are in", Description: "How many people are checked in.",
				InputSchema: mcpserver.Obj(map[string]any{}),
				Run:         func(json.RawMessage) (string, error) { return text(map[string]int{"total": h.Store.Total()}) }},
		}}
}

func body(w http.ResponseWriter, r *http.Request, v any) bool {
	b, err := io.ReadAll(io.LimitReader(r.Body, 4<<10+1))
	if err != nil || len(b) > 4<<10 || json.Unmarshal(b, v) != nil {
		reply(w, 400, map[string]string{"error": "bad request: send JSON such as {\"name\":\"Nimal Perera\",\"ticket\":\"T-1042\"}"})
		return false
	}
	return true
}

func reply(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.Header().Set("cache-control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

// Mirror is the laptop's copy. It carries on counting when the service restarts with an empty list.
type Mirror struct {
	mu       sync.Mutex
	instance string
	cursor   int64
	base     int // people counted by earlier instances of the service
	last     int // the current instance's total
	people   []Person
	hidden   map[string]bool
}

// Change is what the console hears after a merge.
type Change struct {
	Added   []Person `json:"people"`
	Removed []string `json:"removed"`
	Total   int      `json:"total"`
	// Reset means the console should forget its list and show People.
	Reset bool `json:"reset,omitempty"`
}

// Cursor is what to send with the next pull.
func (m *Mirror) Cursor() (string, int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.instance, m.cursor
}

// Merge takes a feed and says what changed, or nil.
func (m *Mirror) Merge(f Feed) *Change {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.hidden == nil {
		m.hidden = map[string]bool{}
	}
	c := &Change{}
	if f.Instance != m.instance {
		if m.instance != "" {
			m.base += m.last // the service restarted: keep counting from where it was
		}
		m.instance, m.cursor, m.last = f.Instance, 0, 0
	}
	if f.IsReset {
		have := map[string]bool{}
		for _, p := range m.people {
			have[p.ID] = true
		}
		in := map[string]bool{}
		for _, p := range f.Reset {
			in[p.ID] = true
			if !have[p.ID] && !m.hidden[p.ID] {
				m.people = append(m.people, p)
				c.Added = append(c.Added, p)
			}
		}
		// People of this instance the service no longer has were taken back.
		keep := m.people[:0]
		for _, p := range m.people {
			if strings.HasPrefix(p.ID, f.Instance+"-") && !in[p.ID] {
				c.Removed = append(c.Removed, p.ID)
				continue
			}
			keep = append(keep, p)
		}
		m.people = keep
	}
	for _, e := range f.Events {
		switch {
		case e.Add != nil && !m.hidden[e.Add.ID]:
			m.people = append(m.people, *e.Add)
			c.Added = append(c.Added, *e.Add)
		case e.Remove != "":
			for i, p := range m.people {
				if p.ID == e.Remove {
					m.people = append(m.people[:i:i], m.people[i+1:]...)
					c.Removed = append(c.Removed, e.Remove)
					break
				}
			}
		}
	}
	if len(m.people) > Keep {
		m.people = m.people[len(m.people)-Keep:]
	}
	changed := f.Total != m.last
	m.cursor, m.last = f.Seq, f.Total
	c.Total = m.base + m.last
	if len(c.Added) == 0 && len(c.Removed) == 0 && !changed {
		return nil
	}
	return c
}

// Hide takes a name off the wall on this laptop, for good. It says whether the name was there.
func (m *Mirror) Hide(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.hidden == nil {
		m.hidden = map[string]bool{}
	}
	m.hidden[id] = true
	for i, p := range m.people {
		if p.ID == id {
			m.people = append(m.people[:i:i], m.people[i+1:]...)
			return true
		}
	}
	return false
}

// Snapshot is the whole list, for a console that has just opened.
func (m *Mirror) Snapshot() Change {
	m.mu.Lock()
	defer m.mu.Unlock()
	return Change{Added: append([]Person{}, m.people...), Removed: []string{}, Total: m.base + m.last, Reset: true}
}
