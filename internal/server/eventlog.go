package server

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/chamodshehanka/vibedj/internal/config"
)

// LogDir holds one file a day of what happened during sets: rescues by the silence watchdog, speeches, problems.
func LogDir() string { return filepath.Join(config.Dir(), "logs") }

// Note writes one line to today's event log, and to the terminal.
func (s *Server) Note(kind, text string) error {
	switch kind {
	case "ok", "info", "warn", "error":
	default:
		kind = "info"
	}
	text = strings.Join(strings.Fields(text), " ")
	if len(text) > 300 {
		text = text[:300]
	}
	if text == "" {
		return nil
	}
	log.Printf("Autopilot: %s", text)
	if err := os.MkdirAll(LogDir(), 0o755); err != nil {
		return err
	}
	now := time.Now()
	f, err := os.OpenFile(filepath.Join(LogDir(), now.Format("2006-01-02")+".log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = fmt.Fprintf(f, "%s  %-5s  %s\n", now.Format("15:04:05"), kind, text)
	return err
}

// progressFile holds where autopilot had got to, so a set can carry on after the browser or the laptop restarts.
func progressFile() string { return filepath.Join(config.Dir(), "autopilot.json") }

func (s *Server) progress(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var raw json.RawMessage
		if err := readBody(r, 64<<10, &raw); err != nil || !json.Valid(raw) {
			fail(w, 400, "Bad JSON")
			return
		}
		_ = os.MkdirAll(config.Dir(), 0o755)
		writeJSON(w, 200, map[string]bool{"ok": os.WriteFile(progressFile(), raw, 0o644) == nil})
		return
	}
	b, err := os.ReadFile(progressFile())
	if err != nil || !json.Valid(b) {
		fail(w, 404, "No set in progress")
		return
	}
	w.Header().Set("content-type", "application/json")
	w.Header().Set("cache-control", "no-store")
	_, _ = w.Write(b)
}
