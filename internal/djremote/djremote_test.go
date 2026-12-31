package djremote

import (
	"math"
	"testing"
)

func TestCheck(t *testing.T) {
	n := "abcdefgh"
	good := []Action{
		{Action: "ctl", Key: "xf", Value: 1},
		{Action: "ctl", Key: "b.tempo", Value: -8},
		{Action: "ctl", Key: "master", Value: 0.3},
		{Action: "play", Deck: "a", Value: 1, Nonce: n},
		{Action: "loopsize", Deck: "b", Value: 0.25, Nonce: n},
		{Action: "hot", Deck: "a", Value: 8, Nonce: n},
		{Action: "load", Deck: "a", Key: "Ab3_x-9QzLm2Pw", Nonce: n},
		{Action: "say", Arg: "slow sunset blend into B", Nonce: n},
		{Action: "autopilot", Arg: "start", Key: "DevFest Day 2", Nonce: n},
		{Action: "autopilot", Arg: "move", Key: "abc", Value: 3, Nonce: n},
		{Action: "stage", Arg: "scene", Key: "island", Nonce: n},
		{Action: "stage", Arg: "message", Key: "Lunch is served", Value: 1, Nonce: n},
		{Action: "stage", Arg: "rail", Key: "on", Value: 0.3, Nonce: n},
		{Action: "vote", Arg: "open", Value: 45, Nonce: n},
		{Action: "hide", Key: "a1b2c3-12", Nonce: n},
		{Action: "carryon", Nonce: n},
	}
	for _, a := range good {
		if err := a.Check(); err != nil {
			t.Errorf("%+v: %v", a, err)
		}
	}
	bad := []Action{
		{Action: "ctl", Key: "xf", Value: 1.01},
		{Action: "ctl", Key: "a.tempo", Value: 9},
		{Action: "ctl", Key: "c.low", Value: 0},
		{Action: "ctl", Key: "xf", Value: math.NaN()},
		{Action: "play", Deck: "a", Value: 1},             // no nonce
		{Action: "play", Deck: "c", Value: 1, Nonce: n},   // no such deck
		{Action: "play", Deck: "a", Value: 0.5, Nonce: n}, // play is on or off
		{Action: "hot", Deck: "a", Value: 9, Nonce: n},
		{Action: "hot", Deck: "a", Value: 1.5, Nonce: n},
		{Action: "load", Deck: "a", Key: "../../etc/passwd", Nonce: n},
		{Action: "say", Arg: "   ", Nonce: n},
		{Action: "autopilot", Arg: "format", Nonce: n},
		{Action: "autopilot", Arg: "start", Key: "../x", Nonce: n},
		{Action: "stage", Arg: "scene", Key: "<script>", Nonce: n},
		{Action: "stage", Arg: "rail", Key: "on", Value: 0.9, Nonce: n},
		{Action: "vote", Arg: "open", Value: 5, Nonce: n},
		{Action: "hide", Key: "x", Nonce: n},
		{Action: "shell", Nonce: n},
	}
	for _, a := range bad {
		if a.Check() == nil {
			t.Errorf("%+v was accepted", a)
		}
	}
}

func TestBroadcaster(t *testing.T) {
	var b Broadcaster
	b.Publish("live", Frame{Event: "live", Data: []byte(`1`)})
	b.Publish("live", Frame{Event: "live", Data: []byte(`2`)})
	b.Publish("", Frame{Event: "ack", Data: []byte(`x`)})
	if b.Watching() {
		t.Fatal("nobody is watching")
	}
	ch, done := b.Subscribe()
	if f := <-ch; string(f.Data) != "2" || len(ch) != 0 {
		t.Fatal("a new page gets the newest frame of each kind, and no old acks", string(f.Data))
	}
	if !b.Watching() {
		t.Fatal("watching")
	}
	done()
	if !b.Watching() {
		t.Fatal("a page that just closed may come back: still watching for a few seconds")
	}
}
