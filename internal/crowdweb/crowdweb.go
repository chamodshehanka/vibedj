// Package crowdweb serves the vote page to phones, both from the DJ's laptop and from the cloud service.
// It can only show the poll, take votes and take emoji reactions.
package crowdweb

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"net"
	"net/http"
	"path"
	"regexp"
	"strings"
	"sync"

	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/web"
)

var dist, _ = fs.Sub(web.Dist, "dist")

// ServeDist serves one of the exported pages or files. A page is a folder with an index.html.
func ServeDist(w http.ResponseWriter, r *http.Request) {
	p := path.Clean("/" + r.URL.Path)
	name := strings.TrimPrefix(p, "/")
	st, err := fs.Stat(dist, name)
	if name == "" || err != nil {
		http.Error(w, "Not found", 404)
		return
	}
	h := w.Header()
	h.Set("x-content-type-options", "nosniff")
	if st.IsDir() {
		index := name + "/index.html"
		if _, err := fs.Stat(dist, index); err != nil {
			http.Error(w, "Not found", 404)
			return
		}
		if !strings.HasSuffix(r.URL.Path, "/") {
			u := p + "/"
			if r.URL.RawQuery != "" {
				u += "?" + r.URL.RawQuery
			}
			http.Redirect(w, r, u, http.StatusFound)
			return
		}
		name = index
	}
	if strings.HasPrefix(name, "_next/static/chunks/") || strings.HasPrefix(name, "_next/static/media/") {
		h.Set("cache-control", "public, max-age=31536000, immutable") // the names change with the content
	} else {
		h.Set("cache-control", "no-cache")
	}
	http.ServeFileFS(w, r, dist, name)
}

var inline = regexp.MustCompile(`(?s)<script(?:\s[^>]*)?>(.*?)</script>`)

// Policy allows a page's own inline scripts by hash, and no others. page is its folder, such as crowd.
func Policy(page string) string {
	policyMu.Lock()
	defer policyMu.Unlock()
	if p, ok := policies[page]; ok {
		return p
	}
	html, _ := fs.ReadFile(dist, page+"/index.html")
	src := "'self'"
	seen := map[string]bool{}
	for _, m := range inline.FindAllSubmatch(html, -1) {
		if len(m[1]) == 0 {
			continue
		}
		sum := sha256.Sum256(m[1])
		if q := " 'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'"; !seen[q] {
			seen[q] = true
			src += q
		}
	}
	p := "default-src 'self'; script-src " + src + "; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
	policies[page] = p
	return p
}

var (
	policyMu sync.Mutex
	policies = map[string]string{}
)

// Handler is everything phones can reach.
type Handler struct {
	Hub *crowd.Hub
	// Theme answers /theme.js and Logo answers /api/theme/logo.
	Theme, Logo http.HandlerFunc
	// IP finds a phone's network address. Nil means the connection's own address.
	IP func(*http.Request) string
}

func (c *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("x-content-type-options", "nosniff")
	h.Set("referrer-policy", "no-referrer")
	h.Set("content-security-policy", Policy("crowd"))
	p := r.URL.Path
	read := r.Method == http.MethodGet || r.Method == http.MethodHead
	switch {
	case strings.Contains(p, ".."):
		http.Error(w, "Not found", 404)
	case p == "/" && read:
		http.Redirect(w, r, "/crowd/", http.StatusFound)
	case p == "/crowd/" && read:
		voterID(w, r)
		h.Set("cache-control", "no-store")
		http.ServeFileFS(w, r, dist, "crowd/index.html")
	case (p == "/favicon.svg" || strings.HasPrefix(p, "/_next/static/")) && read:
		ServeDist(w, r)
	case p == "/theme.js" && read:
		c.Theme(w, r)
	case p == "/api/theme/logo" && read:
		c.Logo(w, r)
	case p == "/api/crowd/state" && read:
		writeJSON(w, 200, map[string]any{"poll": c.Hub.State(voterID(nil, r)), "emojis": crowd.Emojis})
	case (p == "/api/crowd/vote" || p == "/api/crowd/react") && r.Method == http.MethodPost:
		voter := voterID(nil, r)
		// The custom header means a page on another site cannot vote through someone's phone.
		if r.Header.Get("x-vibedj-crowd") != "1" || voter == "" {
			fail(w, 403, "Open the vote page again")
			return
		}
		var b struct {
			ID     int `json:"id"`
			Choice int `json:"choice"`
			Emoji  int `json:"emoji"`
		}
		raw, err := io.ReadAll(io.LimitReader(r.Body, 257))
		if err != nil || len(raw) > 256 || json.Unmarshal(raw, &b) != nil {
			fail(w, 400, "Bad request")
			return
		}
		if p == "/api/crowd/vote" {
			err = c.Hub.Vote(voter, c.ip(r), b.ID, b.Choice)
		} else {
			err = c.Hub.React(voter, b.Emoji)
		}
		if err != nil {
			fail(w, 429, err.Error())
			return
		}
		writeJSON(w, 200, c.Hub.State(voter))
	default:
		http.Error(w, "Not found", 404)
	}
}

func (c *Handler) ip(r *http.Request) string {
	if c.IP != nil {
		return c.IP(r)
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	return ip
}

// voterID reads the phone's anonymous id. On the vote page (w is set) a new phone gets one.
func voterID(w http.ResponseWriter, r *http.Request) string {
	if c, err := r.Cookie("vdj"); err == nil && len(c.Value) == 32 {
		if _, err := hex.DecodeString(c.Value); err == nil {
			return c.Value
		}
	}
	if w == nil {
		return ""
	}
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	id := hex.EncodeToString(b)
	http.SetCookie(w, &http.Cookie{Name: "vdj", Value: id, Path: "/", MaxAge: 86400, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: r.Header.Get("x-forwarded-proto") == "https"})
	return id
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.Header().Set("cache-control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}
