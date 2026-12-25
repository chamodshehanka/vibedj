package tui

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"charm.land/bubbles/v2/textinput"
	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"
	qrcode "github.com/skip2/go-qrcode"

	"github.com/chamodshehanka/vibedj/internal/library"
	"github.com/chamodshehanka/vibedj/internal/server"
	"github.com/chamodshehanka/vibedj/internal/theme"
)

// Options is what the live screen shows besides the server's own state.
type Options struct {
	Server        *server.Server
	Base, Version string
	AI            string // "" when no AI is set up
	Log           *Log
	Open          func(url string)
	Quit          <-chan struct{} // closed when something else asks VibeDJ to stop
}

// PollLabels are the vibes a crowd vote offers, the same as the console's Crowd vote button.
var PollLabels = []string{"Hype it up", "Keep it chill", "Drop it!", "Next song"}

type deck struct {
	Song      string          `json:"song"`
	Playing   bool            `json:"playing"`
	BPM       float64         `json:"bpmNow"`
	AtBeat    float64         `json:"atBeat"`
	BeatsLeft json.RawMessage `json:"beatsLeft"` // a number, or "repeats forever"
	LoopBeats *float64        `json:"loopBeats"`
	Pads      map[string]struct {
		Beat float64 `json:"beat"`
		Is   string  `json:"is"`
	} `json:"pads"`
	Low    float64 `json:"low"`
	Mid    float64 `json:"mid"`
	Hi     float64 `json:"hi"`
	Filter float64 `json:"filter"`
	Vol    float64 `json:"vol"`
}

type decks struct {
	A         deck    `json:"a"`
	B         deck    `json:"b"`
	XF        float64 `json:"xf"`
	Autopilot *pilot  `json:"autopilot"`
}

// pilot is autopilot as the console reports it.
type pilot struct {
	State      string     `json:"state"`
	Set        string     `json:"set"`
	Section    string     `json:"section"`
	Song       *pilotSong `json:"song"`
	Next       *pilotSong `json:"next"`
	MixIn      *float64   `json:"mixIn"`
	Transition string     `json:"transition"`
	Note       string     `json:"note"`
}

type pilotSong struct {
	Title  string `json:"title"`
	Artist string `json:"artist"`
}

func (s *pilotSong) String() string {
	if s == nil {
		return "choosing"
	}
	if s.Artist != "" {
		return s.Artist + " - " + s.Title
	}
	return s.Title
}

type screen int

const (
	home screen = iota
	typing
	songs
	looks
	phones
	leaving
)

type (
	tickMsg   time.Time
	answerMsg struct {
		text string
		err  error
	}
)

type model struct {
	o      Options
	look   Look
	w, h   int
	at     screen
	in     textinput.Model
	find   textinput.Model
	found  []library.Song
	pick   int
	onB    bool // which deck Enter loads
	themes []theme.Info
	busy   bool
	say    string
	saidAt time.Time
	bad    bool
	d      decks
	have   bool
	open   bool
	age    time.Duration
}

func newModel(o Options) model {
	in, find := textinput.New(), textinput.New()
	in.Prompt, find.Prompt = "", ""
	in.CharLimit, find.CharLimit = 300, 80
	in.Placeholder = "screen: Make some noise!   or   visuals lasers"
	if o.AI != "" {
		in.Placeholder = "build tension for 16 beats, then drop into deck B"
	}
	find.Placeholder = "Type to search your songs"
	return model{o: o, look: NewLook(o.Server.Theme()), w: 80, h: 24, in: in, find: find}
}

func tick() tea.Cmd {
	return tea.Tick(250*time.Millisecond, func(t time.Time) tea.Msg { return tickMsg(t) })
}

func (m model) Init() tea.Cmd { return tick() }

func (m *model) read() {
	raw, age, open := m.o.Server.State()
	m.open, m.age = open, age
	var d decks
	if len(raw) > 0 && json.Unmarshal(raw, &d) == nil {
		m.d, m.have = d, true
	}
}

// playing reports whether a set is on, so quitting asks first.
func (m model) playing() bool {
	return m.open && m.have && m.age < 10*time.Second && (m.d.A.Playing || m.d.B.Playing)
}

func (m *model) tell(s string, bad bool) { m.say, m.bad, m.saidAt = Clean(s), bad, time.Now() }

// send passes a command to the open console, without freezing this screen while it works.
func (m *model) send(b map[string]any, wait time.Duration) tea.Cmd {
	srv := m.o.Server
	m.busy = true
	m.tell("Working on it...", false)
	return func() tea.Msg {
		s, err := srv.Do(context.Background(), b, wait)
		return answerMsg{s, err}
	}
}

func (m model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.w, m.h = msg.Width, msg.Height
		m.in.SetWidth(max(10, m.w-12))
		m.find.SetWidth(max(10, m.w-12))
		return m, nil
	case tickMsg:
		m.read()
		if !m.busy && time.Since(m.saidAt) > 10*time.Second {
			m.say = ""
		}
		return m, tick()
	case answerMsg:
		m.busy = false
		if msg.err != nil {
			m.tell(msg.err.Error(), true)
		} else {
			m.tell(msg.text, false)
		}
		return m, nil
	case tea.KeyPressMsg:
		return m.key(msg)
	}
	var a, b tea.Cmd
	m.in, a = m.in.Update(msg) // pasted text and the blinking cursor
	m.find, b = m.find.Update(msg)
	if m.at == songs {
		m.search()
	}
	return m, tea.Batch(a, b)
}

func (m *model) search() {
	m.found = m.o.Server.Lib.Find(m.find.Value(), 500)
	m.pick = max(0, min(m.pick, len(m.found)-1))
}

func (m *model) back() { m.at = home; m.in.Blur(); m.find.Blur() }

func (m model) key(msg tea.KeyPressMsg) (tea.Model, tea.Cmd) {
	k := msg.String()
	if k == "ctrl+c" {
		if m.at == leaving || !m.playing() {
			return m, tea.Quit
		}
		m.back()
		m.at = leaving
		return m, nil
	}
	var c tea.Cmd
	switch m.at {
	case leaving:
		if k == "y" {
			return m, tea.Quit
		}
		m.back()
		return m, nil
	case typing:
		switch k {
		case "esc":
			m.back()
		case "enter":
			t := strings.TrimSpace(m.in.Value())
			m.back()
			m.in.Reset()
			if t != "" {
				return m, m.send(map[string]any{"t": "say", "text": t}, 60*time.Second)
			}
		default:
			m.in, c = m.in.Update(msg)
		}
		return m, c
	case songs:
		switch k {
		case "esc":
			m.back()
		case "up":
			m.pick = max(0, m.pick-1)
		case "down":
			m.pick = min(max(0, len(m.found)-1), m.pick+1)
		case "pgup":
			m.pick = max(0, m.pick-10)
		case "pgdown":
			m.pick = min(max(0, len(m.found)-1), m.pick+10)
		case "tab":
			m.onB = !m.onB
		case "enter":
			if len(m.found) == 0 {
				return m, nil
			}
			d := "a"
			if m.onB {
				d = "b"
			}
			id := m.found[m.pick].ID
			m.back()
			return m, m.send(map[string]any{"t": "load", "deck": d, "id": id}, 8*time.Second)
		default:
			m.find, c = m.find.Update(msg)
			m.pick = 0
			m.search()
		}
		return m, c
	case looks:
		switch k {
		case "esc", "t", "q":
			m.look = NewLook(m.o.Server.Theme())
			m.back()
		case "up", "k", "down", "j":
			step := 1
			if k == "up" || k == "k" {
				step = -1
			}
			m.pick = max(0, min(len(m.themes)-1, m.pick+step))
			m.look = NewLook(m.themes[m.pick].ID) // shown right away
		case "enter":
			t := m.themes[m.pick]
			m.back()
			if err := m.o.Server.SetTheme(t.ID); err != nil {
				m.look = NewLook(m.o.Server.Theme())
				m.tell(err.Error(), true)
			} else {
				m.tell("Theme saved: "+t.Name+". Open pages show it when you reload them; reloading the console stops the music.", false)
			}
		}
		return m, nil
	case phones:
		m.back()
		if k != "v" {
			return m, nil
		}
	}
	switch k {
	case "q":
		if !m.playing() {
			return m, tea.Quit
		}
		m.at = leaving
	case "o":
		m.o.Open(m.o.Base)
		m.tell("Opening the console in your browser.", false)
	case "s":
		m.o.Open(m.o.Base + "/stage/")
		m.tell("Opening the stage screen. Use the browser that has the console, and press F there for full screen.", false)
	case "p", "enter":
		m.at = typing
		return m, m.in.Focus()
	case "/", "l":
		m.at, m.onB, m.pick = songs, m.d.A.Playing && !m.d.B.Playing, 0
		m.find.Reset()
		m.search()
		return m, m.find.Focus()
	case "t":
		m.themes, m.at, m.pick = theme.List(), looks, 0
		for i, t := range m.themes {
			if t.ID == m.o.Server.Theme() {
				m.pick = i
			}
		}
	case "r":
		lib := m.o.Server.Lib
		m.busy = true
		m.tell("Looking for new songs...", false)
		return m, func() tea.Msg {
			before := lib.Count()
			n := lib.Scan()
			return answerMsg{fmt.Sprintf("%s in the library (%+d). Press Rescan in the console's library too.", count(n, "song"), n-before), nil}
		}
	case "m":
		return m, m.send(map[string]any{"t": "automix"}, 4*time.Second)
	case "a":
		// The same as the Autopilot button: start the chosen set, pause it, or carry on.
		action := "start"
		if p := m.d.Autopilot; m.have && p != nil {
			switch p.State {
			case "on":
				action = "pause"
			case "paused":
				action = "resume"
			}
		}
		return m, m.send(map[string]any{"t": "autopilot", "action": action}, 8*time.Second)
	case "n":
		return m, m.send(map[string]any{"t": "autopilot", "action": "next"}, 4*time.Second)
	case "g":
		return m, m.send(map[string]any{"t": "go"}, 4*time.Second)
	case "x":
		return m, m.send(map[string]any{"t": "stop"}, 4*time.Second)
	case "c":
		if len(m.o.Server.CrowdURLs) == 0 {
			m.tell("Phone voting is off. Quit and start again with: vibedj --crowd", true)
			return m, nil
		}
		m.at = phones
	case "v":
		return m, m.vote()
	}
	return m, nil
}

// vote opens a 45 second crowd vote, or closes the one that is open.
func (m *model) vote() tea.Cmd {
	hub := m.o.Server.Crowd
	if hub == nil {
		m.tell("Phone voting is off. Quit and start again with: vibedj --crowd", true)
		return nil
	}
	m.busy = true
	m.tell("Working on it...", false)
	return func() tea.Msg {
		if hub.State("").Running {
			hub.End()
			return answerMsg{"Vote closed.", nil}
		}
		if _, err := hub.Start(PollLabels, 45); err != nil {
			return answerMsg{"", err}
		}
		return answerMsg{"Vote open for 45 seconds. Press v to close it early.", nil}
	}
}

func count(n int, what string) string {
	if n == 1 {
		return "1 " + what
	}
	return fmt.Sprintf("%d %ss", n, what)
}

/* ---------- drawing ---------- */

func (m model) View() tea.View {
	v := tea.NewView(m.draw())
	v.AltScreen = true
	v.WindowTitle = "VibeDJ"
	return v
}

func (m model) draw() string {
	if m.w < 40 || m.h < 12 {
		return cut("VibeDJ is running. Make this window bigger.", m.w)
	}
	w := m.w - 2
	head := m.header(w)
	foot := m.footer(w)
	room := m.h - len(head) - len(foot)
	var body []string
	switch m.at {
	case songs:
		body = m.drawSongs(w, room)
	case looks:
		body = m.drawThemes(w, room)
	case phones:
		body = m.drawPhones(w, room)
	default:
		body = m.drawDecks(w, room)
	}
	if len(body) > room {
		body = body[:room]
	}
	for len(body) < room {
		body = append(body, "")
	}
	all := append(append(head, body...), foot...)
	for i := range all {
		all[i] = " " + cut(all[i], w)
	}
	return strings.Join(all, "\n")
}

func (m model) header(w int) []string {
	left := m.look.Title("◉ VibeDJ") + faint.Render("  "+m.o.Version)
	right := m.look.fg(0).Underline(true).Render(m.o.Base)
	ai := m.o.AI
	if ai == "" {
		ai = "no AI set up"
	}
	info := []string{count(m.o.Server.Lib.Count(), "song"), ai, m.o.Server.Theme()}
	if u := m.o.Server.CrowdURLs; len(u) > 0 {
		info = append(info, "phones: "+strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(u[0], "http://"), "https://"), "/"))
	}
	return []string{pad(left, w-lipgloss.Width(right)) + right, faint.Render(Clean(strings.Join(info, "  ·  "))), ""}
}

func (m model) drawDecks(w, room int) []string {
	if !m.open {
		box := lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).BorderForeground(m.look.P[0]).Padding(1, 2).Width(min(w, 72))
		return append(strings.Split(box.Render(bold.Render("The console is not open in a browser.")+"\nPress "+m.look.fg(0).Bold(true).Render("o")+" to open it. The music plays there; this screen is its remote."), "\n"), m.activity(w, room-7)...)
	}
	// The posted position is up to 1.5 seconds old, so move it on by the beats played since.
	var rows []string
	if w >= 74 {
		half := (w - 1) / 2
		rows = strings.Split(lipgloss.JoinHorizontal(lipgloss.Top, m.drawDeck("A", m.d.A, half, 0), " ", m.drawDeck("B", m.d.B, half, deckB(m.look))), "\n")
	} else {
		rows = append(strings.Split(m.drawDeck("A", m.d.A, w, 0), "\n"), strings.Split(m.drawDeck("B", m.d.B, w, deckB(m.look)), "\n")...)
	}
	// Crossfader.
	n := max(10, min(w-6, 60))
	at := int(math.Round(math.Max(0, math.Min(1, m.d.XF)) * float64(n-1)))
	fader := m.look.fg(0).Bold(true).Render("A ") + faint.Render(strings.Repeat("─", at)) + bold.Render("█") + faint.Render(strings.Repeat("─", n-1-at)) + m.look.fg(deckB(m.look)).Bold(true).Render(" B")
	rows = append(rows, strings.Repeat(" ", max(0, (w-lipgloss.Width(fader))/2))+fader)
	rows = append(rows, m.drawPilot(w)...)
	rows = append(rows, m.poll(w)...)
	return append(rows, m.activity(w, room-len(rows))...)
}

// deckB is the colour of deck B: green in the four-colour Google themes, else the second colour.
func deckB(l Look) int {
	if fmt.Sprint(l.P[0]) == fmt.Sprint(lipgloss.Color("#4285F4")) {
		return 3
	}
	return 1
}

func (m model) drawDeck(name string, d deck, w, c int) string {
	in, col := w-4, m.look.fg(c)
	st := faint.Render("❚❚ paused")
	beat := d.AtBeat
	if d.Playing {
		st = col.Bold(true).Render("▶ playing")
		if d.LoopBeats == nil && m.age < 5*time.Second {
			beat += m.age.Seconds() * d.BPM / 60
		}
	}
	bpm := fmt.Sprintf("%.1f BPM", d.BPM)
	top := col.Bold(true).Render(name) + "  " + st
	song := Clean(d.Song)
	if song == "" {
		song = "Nothing loaded"
	}
	lines := []string{pad(top, in-len(bpm)) + bpm, bold.Render(cut(song, in))}

	var left float64
	if json.Unmarshal(d.BeatsLeft, &left) == nil && d.AtBeat+left > 0 {
		total := d.AtBeat + left
		part := math.Max(0, math.Min(1, beat/total))
		full := int(part * float64(in))
		lines = append(lines, col.Render(strings.Repeat("━", full))+faint.Render(strings.Repeat("─", in-full)))
		next := math.Inf(1)
		for _, p := range d.Pads {
			if strings.Contains(p.Is, "drop") && p.Beat > beat {
				next = math.Min(next, p.Beat-beat)
			}
		}
		note := fmt.Sprintf("%.0f beats left", math.Max(0, total-beat))
		switch {
		case d.LoopBeats != nil:
			note = fmt.Sprintf("looping %g beats", *d.LoopBeats)
		case !math.IsInf(next, 1):
			note += fmt.Sprintf(", drop in %.0f", next)
		}
		lines = append(lines, faint.Render(cut(note, in)))
	} else {
		lines = append(lines, faint.Render(strings.Repeat("─", in)), faint.Render("demo loop, repeats"))
	}
	knob := func(n string, v float64) string {
		b := []rune("▁▂▃▄▅▆▇█")
		return faint.Render(n+" ") + col.Render(string(b[int(math.Max(0, math.Min(1, v))*7+0.5)]))
	}
	lines = append(lines, strings.Join([]string{knob("low", d.Low), knob("mid", d.Mid), knob("hi", d.Hi), knob("vol", d.Vol)}, "  "))
	for i := range lines {
		lines[i] = cut(lines[i], in)
	}
	border := lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).BorderForeground(lipgloss.Color("8")).Padding(0, 1).Width(w)
	if d.Playing {
		border = border.BorderForeground(m.look.P[c%len(m.look.P)])
	}
	return border.Render(strings.Join(lines, "\n"))
}

// poll shows the vote that is open, or the last result.
func (m model) poll(w int) []string {
	hub := m.o.Server.Crowd
	if hub == nil {
		return nil
	}
	p := hub.State("")
	if !p.Running && !p.Done || len(p.Labels) == 0 {
		return nil
	}
	total := 0
	for _, n := range p.Counts {
		total += n
	}
	title := fmt.Sprintf("Crowd vote, %.0fs left", math.Ceil(p.EndsIn))
	if p.Done {
		title = "Crowd vote, closed"
	}
	out := []string{"", bold.Render(title) + faint.Render("  "+count(total, "vote"))}
	bar := max(10, min(40, w-28))
	for i, l := range p.Labels {
		n := 0
		if i < len(p.Counts) {
			n = p.Counts[i]
		}
		full := 0
		if total > 0 {
			full = n * bar / total
		}
		mark := "  "
		if p.Done && p.Winner == i {
			mark = m.look.fg(3).Render("● ")
		}
		out = append(out, mark+pad(cut(Clean(l), 16), 17)+m.look.fg(i).Render(strings.Repeat("█", full))+faint.Render(strings.Repeat("░", bar-full))+fmt.Sprintf(" %d", n))
	}
	return out
}

func (m model) activity(w, room int) []string {
	if room < 4 {
		return nil
	}
	out := []string{"", bold.Render("Activity")}
	for _, l := range m.o.Log.Last(min(room-2, 12)) {
		out = append(out, faint.Render(cut(l, w)))
	}
	return out
}

func (m model) drawSongs(w, room int) []string {
	d, c := "A", 0
	if m.onB {
		d, c = "B", deckB(m.look)
	}
	out := []string{bold.Render("Load a song onto deck ") + m.look.fg(c).Bold(true).Render(d), m.look.fg(1).Render("> ") + m.find.View(), ""}
	n := max(1, room-len(out)-1)
	from := max(0, min(m.pick-n/2, len(m.found)-n))
	for i := from; i < min(len(m.found), from+n); i++ {
		s := m.found[i]
		name := Clean(s.Title)
		if s.Artist != "" {
			name = Clean(s.Artist) + " - " + name
		}
		var meta string
		if s.BPM != nil {
			meta += fmt.Sprintf("%5.0f BPM", *s.BPM)
		}
		if s.Duration != nil {
			meta += fmt.Sprintf("  %2d:%02d", int(*s.Duration)/60, int(*s.Duration)%60)
		}
		row := pad(cut(name, w-22), w-20) + faint.Render(meta)
		if i == m.pick {
			row = m.look.fg(c).Bold(true).Render("▌ ") + bold.Render(pad(cut(name, w-22), w-20)) + meta
		} else {
			row = "  " + row
		}
		out = append(out, row)
	}
	if len(m.found) == 0 {
		out = append(out, faint.Render("  No songs match."))
	}
	return out
}

func (m model) drawThemes(w, room int) []string {
	out := []string{bold.Render("Pick a theme"), ""}
	from := max(0, min(m.pick-(room-3)/2, len(m.themes)-(room-3)))
	for i := from; i < min(len(m.themes), from+max(1, room-3)); i++ {
		t, sw := m.themes[i], ""
		for _, c := range NewLook(t.ID).P {
			sw += lipgloss.NewStyle().Foreground(c).Render("██")
		}
		name := "  " + pad(cut(Clean(t.Name), 34), 36)
		if i == m.pick {
			name = m.look.fg(0).Bold(true).Render("▌ ") + bold.Render(pad(cut(Clean(t.Name), 34), 36))
		}
		out = append(out, name+sw)
	}
	return out
}

func (m model) drawPhones(w, room int) []string {
	u := m.o.Server.CrowdURLs[0]
	out := []string{bold.Render("Scan to vote and react"), m.look.fg(0).Underline(true).Render(Clean(u)), ""}
	q, err := qrcode.New(u, qrcode.Low)
	if err != nil {
		return append(out, "Could not draw the QR code. Type the address instead.")
	}
	q.DisableBorder = true
	bits := q.Bitmap()
	const quiet = 4
	n := len(bits) + quiet*2
	if (n+1)/2+len(out) > room || n > w {
		return append(out, faint.Render("Make this window taller to see the QR code, or type the address."))
	}
	at := func(y, x int) bool {
		y, x = y-quiet, x-quiet
		return y >= 0 && x >= 0 && y < len(bits) && x < len(bits) && bits[y][x]
	}
	// Always black on white, two rows per line, so any phone can read it on any terminal colours.
	st := lipgloss.NewStyle().Foreground(lipgloss.Color("#000000")).Background(lipgloss.Color("#ffffff"))
	for y := 0; y < n; y += 2 {
		var b strings.Builder
		for x := 0; x < n; x++ {
			switch t, l := at(y, x), at(y+1, x); {
			case t && l:
				b.WriteRune('█')
			case t:
				b.WriteRune('▀')
			case l:
				b.WriteRune('▄')
			default:
				b.WriteRune(' ')
			}
		}
		out = append(out, st.Render(b.String()))
	}
	return out
}

func (m model) footer(w int) []string {
	line := ""
	switch {
	case m.at == typing:
		line = m.look.fg(1).Bold(true).Render("Vibe > ") + m.in.View()
	case m.at == leaving:
		line = m.look.fg(1).Bold(true).Render("Stop VibeDJ? The console can't load songs or run votes without it.") + "  y yes, any other key no"
	case m.say != "" && m.bad:
		line = m.look.fg(1).Render("! ") + m.say
	case m.say != "":
		line = m.look.fg(3).Render("● ") + m.say
	}
	var keys []string
	add := func(k, what string) { keys = append(keys, m.look.fg(0).Bold(true).Render(k)+" "+faint.Render(what)) }
	switch m.at {
	case typing:
		add("enter", "send")
		add("esc", "cancel")
	case songs:
		add("↑↓", "choose")
		add("tab", "other deck")
		add("enter", "load")
		add("esc", "back")
	case looks:
		add("↑↓", "choose")
		add("enter", "save")
		add("esc", "back")
	case phones:
		add("v", "open a vote")
		add("esc", "back")
	case leaving:
	default:
		add("p", "prompt")
		add("/", "songs")
		add("m", "auto mix")
		add("a", "autopilot")
		if p := m.d.Autopilot; m.have && p != nil && p.State == "on" {
			add("n", "next song")
		}
		add("g", "go")
		add("x", "stop plan")
		add("o", "console")
		add("s", "stage")
		if len(m.o.Server.CrowdURLs) > 0 {
			add("c", "QR code")
			add("v", "vote")
		}
		add("t", "theme")
		add("r", "rescan")
		add("q", "quit")
	}
	// Wrap the keys onto as many lines as they need.
	out := []string{"", line}
	row := ""
	for _, k := range keys {
		if row != "" && lipgloss.Width(row)+3+lipgloss.Width(k) > w {
			out = append(out, row)
			row = ""
		}
		if row != "" {
			row += "   "
		}
		row += k
	}
	return append(out, row)
}

// Run shows the live screen until the person quits. An error means the screen broke, not VibeDJ.
func Run(o Options) error {
	p := tea.NewProgram(newModel(o))
	over := make(chan struct{})
	defer close(over)
	go func() {
		select {
		case <-o.Quit:
			p.Quit()
		case <-over:
		}
	}()
	_, err := p.Run()
	if errors.Is(err, tea.ErrInterrupted) {
		return nil
	}
	return err
}

// drawPilot shows what autopilot is doing: the set, the song, what comes next and when the mix starts.
func (m model) drawPilot(w int) []string {
	p := m.d.Autopilot
	if !m.have || p == nil || p.State == "off" {
		return nil
	}
	state := map[string]string{"on": "Autopilot", "paused": "Autopilot paused"}[p.State]
	head := m.look.fg(3).Bold(true).Render("● "+state) + faint.Render("  "+Clean(p.Set)+" · "+Clean(p.Section))
	now := "  " + bold.Render(cut(Clean(p.Song.String()), w-4))
	next := "  Next: " + Clean(p.Next.String())
	if p.MixIn != nil {
		next += faint.Render(fmt.Sprintf("  · mix in %.0f beats", *p.MixIn))
	}
	out := []string{"", head, now, cut(next, w)}
	if p.Transition != "" {
		out = append(out, faint.Render("  "+cut(Clean(p.Transition), w-2)))
	}
	return out
}
