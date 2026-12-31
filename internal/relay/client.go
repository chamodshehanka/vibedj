package relay

import (
	"bufio"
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

	"github.com/chamodshehanka/vibedj/internal/checkin"
	"github.com/chamodshehanka/vibedj/internal/crowd"
	"github.com/chamodshehanka/vibedj/internal/djremote"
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

	// DJ, when set, gives the DJ remote's key hash, or nil while it is off. OnDJ gets each press, at once
	// over a stream; OnCall answers the DJ page's questions.
	DJ     func() *RemoteOut
	OnDJ   func(djremote.Action)
	OnCall func(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, error)

	// Checkins, when set, keeps the check-in wall, and OnCheckins hears what changed. Hide gives names the DJ
	// took off the wall since the last pull.
	Checkins   *checkin.Mirror
	OnCheckins func(checkin.Change)
	Hide       func() []string

	http     *http.Client
	long     *http.Client
	now      chan struct{} // pull now
	watching bool
	pending  *LiveIn // news for the DJ pages waiting to go, newest decks only
	sendNow  chan struct{}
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
	c.long = &http.Client{CheckRedirect: c.http.CheckRedirect}
	c.now = make(chan struct{}, 1)
	c.sendNow = make(chan struct{}, 1)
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
	c.took(ctx, p)
	go c.loop(ctx)
	if c.DJ != nil {
		go c.listen(ctx)
		go c.sender(ctx)
	}
	return nil
}

// QueueLive sends news for the DJ pages soon, without waiting. Decks sent before the last ones went are
// replaced: only the newest matter.
func (c *Client) QueueLive(in LiveIn) {
	c.mu.Lock()
	if c.pending == nil {
		c.pending = &LiveIn{}
	}
	p := c.pending
	if len(in.Live) > 0 {
		p.Live = in.Live
	}
	for d, w := range in.Waves {
		if p.Waves == nil {
			p.Waves = map[string]json.RawMessage{}
		}
		p.Waves[d] = w
	}
	p.Acks = append(p.Acks, in.Acks...)
	if len(p.Acks) > 50 {
		p.Acks = p.Acks[len(p.Acks)-50:]
	}
	p.Replies = append(p.Replies, in.Replies...)
	if len(p.Replies) > 20 {
		p.Replies = p.Replies[len(p.Replies)-20:]
	}
	if len(in.Checkins) > 0 {
		p.Checkins = in.Checkins
	}
	c.mu.Unlock()
	if c.sendNow == nil {
		return // not connected
	}
	select {
	case c.sendNow <- struct{}{}:
	default:
	}
}

func (c *Client) sender(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.sendNow:
		}
		c.mu.Lock()
		p := c.pending
		c.pending = nil
		c.mu.Unlock()
		if p == nil {
			continue
		}
		if _, err := c.SendLive(ctx, *p); err != nil && ctx.Err() == nil {
			// Keep the acks and answers for the next try; the decks will be new by then anyway.
			c.mu.Lock()
			if c.pending == nil {
				c.pending = &LiveIn{}
			}
			c.pending.Acks = append(p.Acks, c.pending.Acks...)
			c.pending.Replies = append(p.Replies, c.pending.Replies...)
			if c.pending.Waves == nil {
				c.pending.Waves = p.Waves
			}
			c.mu.Unlock()
			time.Sleep(time.Second)
			select {
			case c.sendNow <- struct{}{}:
			default:
			}
		}
	}
}

func (c *Client) loop(ctx context.Context) {
	down := false
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		case <-c.now:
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
		c.took(ctx, p)
	}
}

// took handles the parts of a pull that are not the vote: DJ presses the stream missed, and check-ins.
func (c *Client) took(ctx context.Context, p Pull) {
	c.mu.Lock()
	c.watching = p.Watching
	c.mu.Unlock()
	if p.DJ != nil {
		c.handle(ctx, *p.DJ)
	}
	if c.Checkins != nil && p.Checkins != nil {
		if ch := c.Checkins.Merge(*p.Checkins); ch != nil && c.OnCheckins != nil {
			c.OnCheckins(*ch)
		}
	}
}

// Watching says whether a DJ page is open on the service, as of the last pull.
func (c *Client) Watching() bool { c.mu.Lock(); defer c.mu.Unlock(); return c.watching }

func (c *Client) pullIn() PullIn {
	var in PullIn
	if c.Remote != nil {
		in.Remote = c.Remote()
	}
	if c.DJ != nil {
		in.DJ = c.DJ()
	}
	if c.Checkins != nil {
		inst, seq := c.Checkins.Cursor()
		in.Checkin = &Cursor{Instance: inst, Seq: seq}
		if c.Hide != nil {
			in.Hide = c.Hide()
		}
	}
	return in
}

// handle carries out what the service passed on.
func (c *Client) handle(ctx context.Context, m HostMsg) {
	if c.OnDJ != nil {
		for _, a := range m.Acts {
			if a.Check() == nil {
				c.OnDJ(a) // in order: a fader's moves must not overtake each other
			}
		}
	}
	for _, q := range m.Calls {
		go func(q Call) {
			r := Reply{ID: q.ID}
			if c.OnCall == nil || !djremote.CallMethods[q.Method] {
				r.Error = "the laptop cannot answer that"
			} else if body, err := c.OnCall(ctx, q.Method, q.Params); err != nil {
				r.Error = err.Error()
			} else {
				r.Body = body
			}
			c.QueueLive(LiveIn{Replies: []Reply{r}})
		}(q)
	}
	if m.Poke {
		select {
		case c.now <- struct{}{}:
		default:
		}
	}
}

// SendLive posts news for the DJ pages, and says whether one is open.
func (c *Client) SendLive(ctx context.Context, in LiveIn) (bool, error) {
	var out struct {
		Watching bool `json:"watching"`
	}
	if err := c.post(ctx, "/api/host/live", in, &out); err != nil {
		return false, err
	}
	c.mu.Lock()
	c.watching = out.Watching
	c.mu.Unlock()
	return out.Watching, nil
}

// listen keeps the stream from the service open, so DJ presses arrive at once. When it is down, pulls carry
// them a second late.
func (c *Client) listen(ctx context.Context) {
	wait := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		err := c.stream(ctx)
		if ctx.Err() != nil {
			return
		}
		if time.Since(start) > 30*time.Second {
			wait = time.Second
		}
		if err != nil {
			log.Printf("The DJ remote's link to the service dropped (%v). Trying again in %s.", err, wait)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = min(wait*2, 15*time.Second)
	}
}

func (c *Client) stream(ctx context.Context) error {
	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
	req, err := http.NewRequestWithContext(sctx, http.MethodGet, c.Base+"/api/host/stream", nil)
	if err != nil {
		return err
	}
	req.Header.Set("authorization", "Bearer "+c.Key)
	req.Header.Set("accept", "text/event-stream")
	res, err := c.long.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return &statusError{res.StatusCode, "the voting service answered " + res.Status}
	}
	// The service writes at least every 15 seconds. Silence for longer means the link is dead.
	alive := make(chan struct{}, 1)
	go func() {
		t := time.NewTimer(40 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-sctx.Done():
				return
			case <-alive:
				t.Reset(40 * time.Second)
			case <-t.C:
				cancel()
				return
			}
		}
	}()
	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		select {
		case alive <- struct{}{}:
		default:
		}
		line := sc.Text()
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		var m HostMsg
		if json.Unmarshal([]byte(line[6:]), &m) == nil {
			c.handle(ctx, m)
		}
	}
	if err := sc.Err(); err != nil {
		return err
	}
	return errors.New("the stream ended")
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
