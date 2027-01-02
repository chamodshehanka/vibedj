// Command vibedj-crowd is the voting service for Cloud Run. Phones vote on it over the internet, and the DJ's
// VibeDJ opens votes and pulls the counts with a shared key. It also carries the host's and the DJ's remotes,
// and, with CHECKIN_KEYS set, the registration desk's check-ins. See "Voting over the internet" in the README.
package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/chamodshehanka/vibedj/internal/checkin"
	"github.com/chamodshehanka/vibedj/internal/relay"
)

func main() {
	log.SetFlags(0)
	s, err := relay.NewService(os.Getenv("CROWD_KEY"))
	if err != nil {
		log.Fatal(err)
	}
	if v := os.Getenv("CHECKIN_KEYS"); v != "" {
		keys, err := checkin.ParseKeys(v)
		if err != nil {
			log.Fatal(err)
		}
		s.Checkins(keys)
		log.Printf("Check-in wall on, for %d registration desk(s)", len(keys))
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	hs := relay.NewServer(":"+port, s)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		c, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = hs.Shutdown(c)
	}()
	log.Printf("VibeDJ voting service on port %s", port)
	if err := hs.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
