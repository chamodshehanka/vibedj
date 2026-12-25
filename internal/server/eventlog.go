package server

import (
	"fmt"
	"log"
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
