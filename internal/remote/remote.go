// Package remote is the host's phone remote: a page with big buttons for the person running the event, so they
// can pause the music for a speech, skip a song or start the next part without walking to the laptop.
//
// It shares the phone listener with the vote page, but every request must carry the remote's key in the
// x-vibedj-remote header. The key is 32 random bytes made for each run, shown only in the DJ console's QR code,
// and kept in the page address's fragment, which browsers never send to a server or in a referrer.
package remote

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/chamodshehanka/vibedj/internal/crowdweb"
)

// Header carries the key.
const Header = "x-vibedj-remote"

// Action is one button press. Each sets a state rather than toggling one, so a press sent twice does no harm,
// and the nonce lets a retried request be recognised and ignored.
type Action struct {
	Action string  `json:"action"`
	Arg    string  `json:"arg,omitempty"`
	Value  float64 `json:"value,omitempty"`
	Nonce  string  `json:"nonce"`
}

var (
	sectionID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$`)
	nonceRe   = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
	// ErrSeen means the action already arrived.
	ErrSeen = errors.New("already done")
)

// Check refuses anything a host could not have meant.
func (a Action) Check() error {
	if !nonceRe.MatchString(a.Nonce) {
		return errors.New("bad nonce")
	}
	switch a.Action {
	case "speech", "resume", "next", "pause":
	case "section":
		if !sectionID.MatchString(a.Arg) {
			return errors.New("bad section")
		}
	case "volume":
		if math.IsNaN(a.Value) || a.Value < 0 || a.Value > 1 {
			return errors.New("volume goes from 0 to 1")
		}
	default:
		return errors.New("unknown action")
	}
	return nil
}

// Key is the remote's key. The zero Key is off and accepts nothing.
type Key struct {
	mu   sync.Mutex
	key  string
	hash [32]byte
	seen map[string]time.Time
}

// New makes a fresh key, which also revokes the one before.
func (k *Key) New() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	k.mu.Lock()
	defer k.mu.Unlock()
	k.key = hex.EncodeToString(b)
	k.hash = sha256.Sum256([]byte(k.key))
	k.seen = map[string]time.Time{}
	return k.key
}

// Set uses a key kept from an earlier run, such as the DJ remote's, which survives a restart.
func (k *Key) Set(key string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.key = key
	k.hash = sha256.Sum256([]byte(key))
	k.seen = map[string]time.Time{}
}

// Get is the key, or "" when the remote is off.
func (k *Key) Get() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.key
}

// Hash is the key's SHA-256, which the cloud service checks keys against without knowing the key.
func (k *Key) Hash() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.key == "" {
		return ""
	}
	return hex.EncodeToString(k.hash[:])
}

// Match compares a key in constant time.
func (k *Key) Match(got string) bool {
	k.mu.Lock()
	h, on := k.hash, k.key != ""
	k.mu.Unlock()
	return on && MatchHash(got, h)
}

// MatchHash compares a key with a key's hash in constant time.
func MatchHash(got string, want [32]byte) bool {
	g := sha256.Sum256([]byte(got))
	return got != "" && subtle.ConstantTimeCompare(g[:], want[:]) == 1
}

// Fresh records a nonce and says whether it is new. Nonces are kept for 10 minutes.
func (k *Key) Fresh(nonce string) bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.seen == nil {
		k.seen = map[string]time.Time{}
	}
	now := time.Now()
	if len(k.seen) > 500 {
		for n, t := range k.seen {
			if now.Sub(t) > 10*time.Minute {
				delete(k.seen, n)
			}
		}
	}
	if _, ok := k.seen[nonce]; ok {
		return false
	}
	k.seen[nonce] = now
	return true
}

// Handler serves the remote page and its two calls.
type Handler struct {
	// Allow says whether a key is the right one.
	Allow func(key string) bool
	// Do carries out an action and says what happened.
	Do func(Action) (string, error)
	// Status is what the page shows: autopilot, the master volume, and when the laptop last reported.
	Status func() (json.RawMessage, error)
}

// Routes says whether a path belongs to the remote.
func Routes(p string) bool {
	return p == "/remote" || strings.HasPrefix(p, "/remote/") || strings.HasPrefix(p, "/api/remote/")
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	hd := w.Header()
	hd.Set("x-content-type-options", "nosniff")
	hd.Set("referrer-policy", "no-referrer")
	hd.Set("content-security-policy", crowdweb.Policy("remote"))
	p := r.URL.Path
	read := r.Method == http.MethodGet || r.Method == http.MethodHead
	switch {
	case strings.Contains(p, ".."):
		http.Error(w, "Not found", 404)
	case (p == "/remote" || p == "/remote/") && read:
		// The page itself holds nothing secret: the key lives in the fragment, which the page reads.
		hd.Set("cache-control", "no-store")
		r.URL.Path = "/remote/"
		crowdweb.ServeDist(w, r)
	case strings.HasPrefix(p, "/api/remote/"):
		if !h.Allow(r.Header.Get(Header)) {
			reply(w, 403, map[string]string{"error": "This remote's key is wrong or was revoked. Scan the QR code in the DJ console again."})
			return
		}
		switch {
		case p == "/api/remote/state" && read:
			st, err := h.Status()
			if err != nil {
				reply(w, 503, map[string]string{"error": err.Error()})
				return
			}
			reply(w, 200, st)
		case p == "/api/remote/do" && r.Method == http.MethodPost:
			var a Action
			raw, err := io.ReadAll(io.LimitReader(r.Body, 1025))
			if err != nil || len(raw) > 1024 || json.Unmarshal(raw, &a) != nil {
				reply(w, 400, map[string]string{"error": "Bad request"})
				return
			}
			if err := a.Check(); err != nil {
				reply(w, 400, map[string]string{"error": err.Error()})
				return
			}
			msg, err := h.Do(a)
			switch {
			case errors.Is(err, ErrSeen):
				reply(w, 200, map[string]any{"ok": true, "msg": "Already done.", "again": true})
			case err != nil:
				reply(w, 502, map[string]any{"ok": false, "error": err.Error()})
			default:
				reply(w, 200, map[string]any{"ok": true, "msg": msg})
			}
		default:
			reply(w, 404, map[string]string{"error": "Not found"})
		}
	default:
		http.Error(w, "Not found", 404)
	}
}

func reply(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.Header().Set("cache-control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
