package relay

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/internal/remote"
)

// Client is the laptop's side. It implements crowd.Host.
type Client struct {
	Base, Key string
	Emit      func(crowd.Event)
	// Look gives the current theme and logo.
	Look func() Look
	// Remote, when set, gives the host's remote to send with each pull, or nil while it is off.
	// OnRemote gets each button press that came through the service.
	Remote   func() *RemoteOut
	OnRemote func(remote.Action)

	http     *http.Client
	mu       sync.Mutex
	last     crowd.State
	instance string
	sent     string // the theme the service has
	finished int    // the last vote reported as final
}

// Connect checks the address and key, then keeps pulling until ctx ends.
func (c *Client) Connect(ctx context.Context) error {
	c.Base = strings.TrimRight(c.Base, "/")
	u, err := url.Parse(c.Base)
	if err != nil || u.Host == "" {
		return errors.New("the voting service needs a full address, like https://vibedj-crowd-abc.a.run.app")
	}
	if u.Scheme != "https" && u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost" {
		return errors.New("the voting service address must start with https://, so your key stays private")
	}
	if c.Key == "" {
		return errors.New("set VIBEDJ_CROWD_KEY to the service's key")
	}
	c.http = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	first, cancel := context.WithTimeout(ctx, 20*time.Second) // a cold start can take a few seconds
	defer cancel()
	var p Pull
	for try := 0; ; try++ {
		if err = c.post(first, "/api/host/pull", c.pullIn(), &p); err == nil {
			break
		}
		var se *statusError
		if errors.As(err, &se) && se.code < 500 || try == 2 || first.Err() != nil {
			return err
		}
		time.Sleep(time.Second)
	}
	c.last = p.Poll
	if p.Poll.Done {
		c.finished = p.Poll.ID // an old vote, already dealt with
	}
	c.pushLook(ctx, p.Instance)
	go c.loop(ctx)
	return nil
}

func (c *Client) loop(ctx context.Context) {
	down := false
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		}
		var p Pull
		if err := c.post(ctx, "/api/host/pull", c.pullIn(), &p); err != nil {
			if !down && ctx.Err() == nil {
				log.Printf("Lost the voting service (%v). Trying again every second.", err)
			}
			down = true
			continue
		}
		if down {
			log.Printf("The voting service is back.")
			down = false
		}
		c.pushLook(ctx, p.Instance)
		c.take(p)
		if c.OnRemote != nil {
			for _, a := range p.Remote {
				if a.Check() == nil {
					go c.OnRemote(a)
				}
			}
		}
	}
}

func (c *Client) pullIn() PullIn {
	if c.Remote == nil {
		return PullIn{}
	}
	return PullIn{Remote: c.Remote()}
}

// take tells the console what changed since the last pull.
func (c *Client) take(p Pull) {
	c.mu.Lock()
	ev := crowd.Event{T: "crowd"}
	if p.Poll.ID == 0 && c.last.Running {
		// The service restarted in the middle of a vote. Close it here, so the console is not left waiting.
		st := c.last
		st.Running, st.Done, st.EndsIn, st.Winner = false, true, 0, -1
		c.last, c.finished = p.Poll, st.ID
		ev.Poll, ev.Final = &st, true
	} else if p.Poll.ID >= c.last.ID || p.Poll.ID == 0 {
		changed := p.Poll.ID != c.last.ID || p.Poll.Done != c.last.Done || fmt.Sprint(p.Poll.Counts) != fmt.Sprint(c.last.Counts)
		c.last = p.Poll
		if changed && p.Poll.ID != 0 {
			st := p.Poll
			ev.Poll = &st
		}
		if p.Poll.Done && p.Poll.ID != c.finished {
			st := p.Poll
			ev.Poll, ev.Final, c.finished = &st, true, p.Poll.ID
		}
	}
	c.mu.Unlock()
	for _, n := range p.Reactions {
		if n > 0 {
			ev.Reactions = p.Reactions
		}
	}
	if ev.Poll != nil || ev.Reactions != nil {
		c.Emit(ev)
	}
}

// pushLook sends the theme when it changes, or when the service has restarted and lost it.
func (c *Client) pushLook(ctx context.Context, instance string) {
	if c.Look == nil {
		return
	}
	l := c.Look()
	c.mu.Lock()
	same := c.instance == instance && c.sent == string(l.Theme)
	c.mu.Unlock()
	if same {
		return
	}
	if err := c.post(ctx, "/api/host/look", l, nil); err != nil {
		log.Printf("Could not send the theme to the voting service: %v", err)
		return
	}
	c.mu.Lock()
	c.instance, c.sent = instance, string(l.Theme)
	c.mu.Unlock()
}

// State is the vote as of the last pull.
func (c *Client) State(string) crowd.State {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.last.Labels == nil {
		c.last.Labels, c.last.Counts = []string{}, []int{}
	}
	return c.last
}

func (c *Client) Start(labels []string, seconds int) (crowd.State, error) {
	var st crowd.State
	if err := c.post(context.Background(), "/api/host/poll", map[string]any{"labels": labels, "seconds": seconds}, &st); err != nil {
		return st, err
	}
	c.mu.Lock()
	c.last = st
	c.mu.Unlock()
	c.Emit(crowd.Event{T: "crowd", Poll: &st})
	return st, nil
}

// End closes the vote now. The result arrives with the next pull, or straight away when this call works.
func (c *Client) End() {
	var st crowd.State
	if err := c.post(context.Background(), "/api/host/close", struct{}{}, &st); err != nil {
		log.Printf("Could not close the vote: %v", err)
		return
	}
	c.take(Pull{Poll: st})
}

type statusError struct {
	code int
	msg  string
}

func (e *statusError) Error() string { return e.msg }

func (c *Client) post(ctx context.Context, path string, in, out any) error {
	b, err := json.Marshal(in)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.Base+path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("authorization", "Bearer "+c.Key)
	res, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode != 200 {
		msg := "the voting service answered " + res.Status
		if res.StatusCode == 401 {
			msg = "the voting service refused the key; check VIBEDJ_CROWD_KEY"
		}
		return &statusError{res.StatusCode, msg}
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(raw, out)
}
