// Package tui is VibeDJ's terminal interface, built with the Charm libraries (charm.land): Bubble Tea, Bubbles, Lip Gloss and Huh.
package tui

import (
	"context"
	"errors"
	"fmt"
	"image/color"
	"io"
	"os"
	"strings"
	"sync"
	"unicode"

	"charm.land/bubbles/v2/spinner"
	tea "charm.land/bubbletea/v2"
	"charm.land/huh/v2"
	"charm.land/lipgloss/v2"
	"github.com/charmbracelet/x/ansi"
	"github.com/charmbracelet/x/term"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/theme"
)

// Plain turns the terminal interface off, for --plain.
var Plain bool

// Interactive reports whether a person is at a terminal that can show the interface.
func Interactive() bool {
	return !Plain && os.Getenv("TERM") != "dumb" && os.Getenv("CI") == "" &&
		term.IsTerminal(os.Stdin.Fd()) && term.IsTerminal(os.Stdout.Fd()) && term.IsTerminal(os.Stderr.Fd())
}

// Look is the chosen theme's colours. Text keeps the terminal's own colour, so it reads on dark and light terminals.
type Look struct{ P []color.Color }

func NewLook(id string) Look {
	var l Look
	for _, h := range theme.Palette(id) {
		l.P = append(l.P, lipgloss.Color(h))
	}
	return l
}

var (
	bold  = lipgloss.NewStyle().Bold(true)
	faint = lipgloss.NewStyle().Faint(true)
)

func (l Look) fg(i int) lipgloss.Style { return lipgloss.NewStyle().Foreground(l.P[i%len(l.P)]) }

// Title writes text in a blend of the theme's colours.
func (l Look) Title(s string) string {
	r := []rune(s)
	var b strings.Builder
	for i, c := range lipgloss.Blend1D(max(len(r), 2), l.P...) {
		if i < len(r) {
			b.WriteString(lipgloss.NewStyle().Bold(true).Foreground(c).Render(string(r[i])))
		}
	}
	return b.String()
}

// Clean removes anything that could move the cursor or change colours. Song names come from files, so they are not trusted.
func Clean(s string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if r == '\t' || r == '\n' {
			return ' '
		}
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) && r != '\u200d' {
			return -1
		}
		return r
	}, ansi.Strip(s)))
}

func cut(s string, w int) string { return ansi.Truncate(s, max(w, 0), "…") }

func pad(s string, w int) string { return s + strings.Repeat(" ", max(0, w-lipgloss.Width(s))) }

// Log keeps the latest messages, so background messages don't draw over the screen.
type Log struct {
	mu    sync.Mutex
	lines []string
}

func (l *Log) Write(b []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, s := range strings.Split(string(b), "\n") {
		if s = Clean(s); s != "" {
			l.lines = append(l.lines, s)
		}
	}
	if n := len(l.lines); n > 200 {
		l.lines = append([]string(nil), l.lines[n-200:]...)
	}
	return len(b), nil
}

func (l *Log) Last(n int) []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]string(nil), l.lines[max(0, len(l.lines)-n):]...)
}

// Help prints the help text with coloured headings and commands. Piped output stays plain.
func Help(w io.Writer, text string) {
	l := NewLook(config.Load().Theme)
	for i, line := range strings.Split(strings.TrimSuffix(text, "\n"), "\n") {
		switch {
		case i == 0:
			name, rest, _ := strings.Cut(line, ":")
			line = l.Title(name) + faint.Render(":"+rest)
		case line != "" && !strings.HasPrefix(line, " "):
			line = l.fg(1).Bold(true).Render(line)
		case strings.HasPrefix(line, "  vibedj"):
			// The command, then two or more spaces, then what it does.
			if cmd, what, ok := strings.Cut(line[2:], "  "); ok {
				line = "  " + l.fg(0).Render(cmd) + "  " + what
			} else {
				line = "  " + l.fg(0).Render(line[2:])
			}
		}
		_, _ = lipgloss.Fprintln(w, line)
	}
}

// Row is one line of a table: a name, a value and whether it is the chosen one.
type Row struct {
	Name, Value string
	On          bool
	Swatch      []string
}

// Table prints names and values in a box, or as plain lines when the output is not a terminal.
func Table(title string, rows []Row, note string) {
	if !term.IsTerminal(os.Stdout.Fd()) || Plain {
		for _, r := range rows {
			mark := "  "
			if r.On {
				mark = "* "
			}
			fmt.Printf("%s%-16s %s\n", mark, r.Name, r.Value)
		}
		fmt.Printf("\n%s\n", note)
		return
	}
	l := NewLook(config.Load().Theme)
	w := 0
	for _, r := range rows {
		w = max(w, lipgloss.Width(r.Name))
	}
	out := []string{l.Title(title), ""}
	for _, r := range rows {
		mark, name := "  ", pad(r.Name, w)
		if r.On {
			mark, name = l.fg(3).Render("● "), bold.Render(name)
		}
		sw := ""
		for _, h := range r.Swatch {
			sw += lipgloss.NewStyle().Foreground(lipgloss.Color(h)).Render("██")
		}
		if sw != "" {
			sw += "  "
		}
		out = append(out, mark+name+"  "+sw+Clean(r.Value))
	}
	box := lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).BorderForeground(l.P[0]).Padding(0, 1)
	_, _ = lipgloss.Println(box.Render(strings.Join(out, "\n")))
	_, _ = lipgloss.Println(faint.Render(note))
}

// Done, Fail and Note print one coloured line to the terminal's error output.
func Done(format string, a ...any) { line(3, "✓", format, a...) }
func Fail(format string, a ...any) { line(1, "✗", format, a...) }
func Note(format string, a ...any) { line(0, "•", format, a...) }

func line(c int, mark, format string, a ...any) {
	_, _ = lipgloss.Fprintln(os.Stderr, NewLook(config.Load().Theme).fg(c).Render(mark)+" "+fmt.Sprintf(format, a...))
}

/* ---------- a spinner for slow jobs ---------- */

type spinDone struct{ err error }

type spin struct {
	s       spinner.Model
	title   string
	run     tea.Cmd
	cancel  context.CancelFunc
	err     error
	stopped bool
	over    bool
}

func (m spin) Init() tea.Cmd { return tea.Batch(m.s.Tick, m.run) }
func (m spin) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case spinDone:
		m.err, m.over = msg.err, true
		return m, tea.Quit
	case tea.KeyPressMsg:
		if k := msg.String(); k == "ctrl+c" || k == "esc" {
			m.stopped = true
			m.cancel() // the job notices, stops cleanly and answers
		}
		return m, nil
	}
	var c tea.Cmd
	m.s, c = m.s.Update(msg)
	return m, c
}
func (m spin) View() tea.View {
	if m.over {
		return tea.NewView("")
	}
	t := m.title
	if m.stopped {
		t = "Stopping..."
	}
	return tea.NewView(m.s.View() + " " + t)
}

// Spin runs a slow job with a spinner. Ctrl+C cancels the job's context. Without a terminal it prints the title and waits.
func Spin(ctx context.Context, title string, job func(context.Context) error) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	if !Interactive() {
		fmt.Fprintln(os.Stderr, title)
		return job(ctx)
	}
	res := make(chan error, 1)
	m := spin{s: spinner.New(spinner.WithSpinner(spinner.MiniDot), spinner.WithStyle(NewLook(config.Load().Theme).fg(0))), title: title, cancel: cancel,
		run: func() tea.Msg { e := job(ctx); res <- e; return spinDone{e} }}
	if _, err := tea.NewProgram(m, tea.WithOutput(os.Stderr)).Run(); err != nil {
		cancel()
	}
	return <-res // the job always finishes before we go on
}

/* ---------- forms ---------- */

// FormTheme gives Huh forms the theme's colours.
func FormTheme() huh.Theme {
	l := NewLook(config.Load().Theme)
	return huh.ThemeFunc(func(dark bool) *huh.Styles {
		t := huh.ThemeBase(dark)
		a, b := l.P[0], l.P[1]
		t.Focused.Base = t.Focused.Base.BorderForeground(a)
		t.Focused.Title = t.Focused.Title.Foreground(a).Bold(true)
		t.Focused.NoteTitle = t.Focused.NoteTitle.Foreground(a).Bold(true)
		t.Focused.Description = t.Focused.Description.Faint(true)
		t.Focused.ErrorIndicator = t.Focused.ErrorIndicator.Foreground(b)
		t.Focused.ErrorMessage = t.Focused.ErrorMessage.Foreground(b)
		t.Focused.SelectSelector = t.Focused.SelectSelector.Foreground(b)
		t.Focused.SelectedOption = t.Focused.SelectedOption.Foreground(a)
		t.Focused.FocusedButton = t.Focused.FocusedButton.Foreground(lipgloss.Color("#ffffff")).Background(lipgloss.Darken(a, 0.25)).Bold(true)
		t.Focused.TextInput.Prompt = t.Focused.TextInput.Prompt.Foreground(b)
		t.Focused.TextInput.Cursor = t.Focused.TextInput.Cursor.Foreground(a)
		t.Blurred = t.Focused
		t.Blurred.Base = t.Blurred.Base.BorderStyle(lipgloss.HiddenBorder())
		t.Blurred.Title = t.Blurred.Title.UnsetForeground()
		return t
	})
}

// Form runs a form. ok is false when the person pressed Ctrl+C.
func Form(groups ...*huh.Group) (ok bool, err error) {
	err = huh.NewForm(groups...).WithTheme(FormTheme()).Run()
	if errors.Is(err, huh.ErrUserAborted) {
		return false, nil
	}
	return err == nil, err
}

// Ask is a yes or no question. No is chosen to start with, so a stray Enter changes nothing.
func Ask(title, about, yes, no string) bool {
	v := false
	ok, err := Form(huh.NewGroup(huh.NewConfirm().Title(title).Description(about).Affirmative(yes).Negative(no).Value(&v)))
	return ok && err == nil && v
}
