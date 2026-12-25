// Package ai turns a DJ's request into a timed plan, using Claude, Gemini, OpenAI (or any OpenAI-compatible service), Ollama or the Claude Code CLI.
package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/web"
)

// Endpoints can be changed by tests.
var (
	AnthropicURL = "https://api.anthropic.com/v1/messages"
	GeminiURL    = "https://generativelanguage.googleapis.com/v1beta/models/"
	client       = &http.Client{Timeout: 45 * time.Second}
	// ClaudeBin is the Claude Code CLI the claudecode provider runs.
	ClaudeBin = "claude"
)

type Provider struct {
	ID    config.ProviderID `json:"id"`
	Label string            `json:"label"`
	Model string            `json:"model"`
	Ready bool              `json:"ready"`
	Needs string            `json:"needs"`
}

type Info struct {
	Providers []Provider         `json:"providers"`
	Current   *config.ProviderID `json:"current"`
}

// Error carries an HTTP status for the console to show.
type Error struct {
	Status int
	Msg    string
}

func (e *Error) Error() string { return e.Msg }

var envKeys = map[config.ProviderID][]string{
	config.ProviderClaude: {"ANTHROPIC_API_KEY"},
	config.ProviderGemini: {"GEMINI_API_KEY", "GOOGLE_API_KEY"},
	config.ProviderOpenAI: {"OPENAI_API_KEY"},
}

var labels = map[config.ProviderID]string{
	config.ProviderClaude:     "Claude",
	config.ProviderGemini:     "Gemini",
	config.ProviderOpenAI:     "OpenAI",
	config.ProviderOllama:     "Ollama (local)",
	config.ProviderClaudeCode: "Claude Code",
}

func key(id config.ProviderID) string {
	for _, n := range envKeys[id] {
		if v := os.Getenv(n); v != "" {
			return v
		}
	}
	return ""
}

func model(c config.Config, id config.ProviderID) string {
	switch id {
	case config.ProviderClaude:
		return c.Models.Claude
	case config.ProviderGemini:
		return c.Models.Gemini
	case config.ProviderOpenAI:
		return c.Models.OpenAI
	case config.ProviderClaudeCode:
		return c.Models.ClaudeCode
	}
	return c.Models.Ollama
}

var (
	ollamaMu   sync.Mutex
	ollamaAt   time.Time
	ollamaSeen bool
)

func ollamaUp(c config.Config) bool {
	ollamaMu.Lock()
	defer ollamaMu.Unlock()
	// Remember a yes for 30 seconds and a no for 5, so starting Ollama later is noticed quickly.
	if age := time.Since(ollamaAt); (ollamaSeen && age < 30*time.Second) || (!ollamaSeen && age < 5*time.Second) {
		return ollamaSeen
	}
	ctx, cancel := context.WithTimeout(context.Background(), 800*time.Millisecond)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", strings.TrimRight(c.OllamaURL, "/")+"/api/tags", nil)
	res, err := client.Do(req)
	ollamaSeen = err == nil && res.StatusCode == 200
	if res != nil {
		res.Body.Close()
	}
	ollamaAt = time.Now()
	return ollamaSeen
}

// Available lists every provider, whether it is set up, and which one is used by default.
func Available(c config.Config) Info {
	var info Info
	for _, id := range config.Providers {
		p := Provider{ID: id, Label: labels[id], Model: model(c, id)}
		switch id {
		case config.ProviderOllama:
			p.Ready, p.Needs = ollamaUp(c), "Ollama running on this computer"
		case config.ProviderClaudeCode:
			_, err := exec.LookPath(ClaudeBin)
			p.Ready, p.Needs = err == nil, "Claude Code installed and signed in (the claude command)"
		default:
			p.Ready, p.Needs = key(id) != "", strings.Join(envKeys[id], " or ")
		}
		info.Providers = append(info.Providers, p)
	}
	// Claude Code is used only when chosen, never as a silent default or fallback.
	usable := func(p Provider) bool {
		return p.Ready && (p.ID != config.ProviderClaudeCode || c.Provider == config.ProviderClaudeCode)
	}
	for _, p := range info.Providers {
		if usable(p) && (c.Provider == config.ProviderAuto || c.Provider == p.ID) {
			id := p.ID
			info.Current = &id
			break
		}
	}
	if info.Current == nil {
		for _, p := range info.Providers {
			if usable(p) {
				id := p.ID
				info.Current = &id
				break
			}
		}
	}
	return info
}

// Request is what the console sends: the deck state, the DJ's words and the last few requests.
type Request struct {
	Provider config.ProviderID `json:"provider"`
	State    json.RawMessage   `json:"state"`
	Request  string            `json:"request"`
	Past     json.RawMessage   `json:"past"`
}

type Result struct {
	Provider config.ProviderID `json:"provider"`
	Model    string            `json:"model"`
	Plan     json.RawMessage   `json:"plan"`
}

// Prompt builds the user message. The rules go in the system prompt.
func Prompt(r Request) string {
	past, state := r.Past, r.State
	if len(past) == 0 {
		past = json.RawMessage("[]")
	}
	if len(state) == 0 {
		state = json.RawMessage("{}")
	}
	req := r.Request
	if len([]rune(req)) > 500 {
		req = string([]rune(req)[:500])
	}
	q, _ := json.Marshal(req)
	return "Earlier requests tonight: " + string(past) + "\nConsole state now: " + string(state) + "\n\nThe DJ says: " + string(q)
}

// Plan asks the chosen (or default) provider for a plan.
func Plan(ctx context.Context, c config.Config, r Request) (*Result, error) {
	info := Available(c)
	var id config.ProviderID
	for _, p := range info.Providers {
		if p.ID == r.Provider && p.Ready {
			id = p.ID
		}
	}
	if id == "" && info.Current != nil {
		id = *info.Current
	}
	if id == "" {
		return nil, &Error{503, "No AI provider is set up. Set ANTHROPIC_API_KEY, GEMINI_API_KEY or OPENAI_API_KEY, or start Ollama, then restart vibedj."}
	}
	m := model(c, id)
	text, err := Call(ctx, c, id, key(id), m, web.Rules, Prompt(r))
	if err != nil {
		return nil, err
	}
	plan, err := ParseJSON(text)
	if err != nil {
		return nil, &Error{502, err.Error()}
	}
	return &Result{Provider: id, Model: m, Plan: plan}, nil
}

// Usage is the tokens one call used, as the provider reports them. Free says the call costs nothing per token:
// a model on this computer, or a subscription.
type Usage struct {
	In, Out int
	Free    bool
}

// Call sends one prompt to one provider and returns the model's text.
func Call(ctx context.Context, c config.Config, id config.ProviderID, apiKey, model, system, user string) (string, error) {
	text, _, err := CallUsage(ctx, c, id, apiKey, model, system, user)
	return text, err
}

// CallUsage is Call, and also says how many tokens the call used.
func CallUsage(ctx context.Context, c config.Config, id config.ProviderID, apiKey, model, system, user string) (string, Usage, error) {
	var u Usage
	switch id {
	case config.ProviderClaude:
		var out struct {
			Content []struct{ Type, Text string } `json:"content"`
			Usage   struct {
				In  int `json:"input_tokens"`
				Out int `json:"output_tokens"`
			} `json:"usage"`
		}
		err := post(ctx, AnthropicURL, map[string]string{"x-api-key": apiKey, "anthropic-version": "2023-06-01"},
			map[string]any{"model": model, "max_tokens": 2000, "system": system, "messages": []map[string]string{{"role": "user", "content": user}}}, &out)
		var b strings.Builder
		for _, p := range out.Content {
			if p.Type == "text" {
				b.WriteString(p.Text)
			}
		}
		u.In, u.Out = out.Usage.In, out.Usage.Out
		return b.String(), u, err
	case config.ProviderGemini:
		var out struct {
			Candidates []struct {
				Content struct {
					Parts []struct{ Text string } `json:"parts"`
				} `json:"content"`
			} `json:"candidates"`
			Usage struct {
				In       int `json:"promptTokenCount"`
				Out      int `json:"candidatesTokenCount"`
				Thoughts int `json:"thoughtsTokenCount"`
			} `json:"usageMetadata"`
		}
		// A plan is a small job and the DJ is waiting, so ask for little thinking: some models think at length by default.
		// Thinking counts towards the output limit, so leave room for it.
		gen := map[string]any{"responseMimeType": "application/json", "maxOutputTokens": 8192, "thinkingConfig": map[string]string{"thinkingLevel": "LOW"}}
		send := func() error {
			return post(ctx, GeminiURL+url.PathEscape(model)+":generateContent", map[string]string{"x-goog-api-key": apiKey},
				map[string]any{
					"systemInstruction": map[string]any{"parts": []map[string]string{{"text": system}}},
					"contents":          []map[string]any{{"role": "user", "parts": []map[string]string{{"text": user}}}},
					"generationConfig":  gen,
				}, &out)
		}
		err := send()
		var ae *Error
		if errors.As(err, &ae) && ae.Status == 400 && strings.Contains(strings.ToLower(ae.Msg), "thinking") {
			delete(gen, "thinkingConfig") // an older model that has no thinking levels
			err = send()
		}
		var b strings.Builder
		if len(out.Candidates) > 0 {
			for _, p := range out.Candidates[0].Content.Parts {
				b.WriteString(p.Text)
			}
		}
		u.In, u.Out = out.Usage.In, out.Usage.Out+out.Usage.Thoughts
		return b.String(), u, err
	case config.ProviderOpenAI:
		base := os.Getenv("OPENAI_BASE_URL")
		if base == "" {
			base = c.OpenAIBaseURL
		}
		base = strings.TrimRight(base, "/")
		body := map[string]any{"model": model, "messages": []map[string]string{{"role": "system", "content": system}, {"role": "user", "content": user}}}
		if strings.Contains(base, "api.openai.com") {
			body["response_format"] = map[string]string{"type": "json_object"}
		}
		var out struct {
			Choices []struct {
				Message struct{ Content string } `json:"message"`
			} `json:"choices"`
			Usage struct {
				In  int `json:"prompt_tokens"`
				Out int `json:"completion_tokens"`
			} `json:"usage"`
		}
		err := post(ctx, base+"/chat/completions", map[string]string{"authorization": "Bearer " + apiKey}, body, &out)
		u.In, u.Out = out.Usage.In, out.Usage.Out
		if len(out.Choices) > 0 {
			return out.Choices[0].Message.Content, u, err
		}
		return "", u, err
	case config.ProviderOllama:
		var out struct {
			Message struct{ Content string } `json:"message"`
			In      int                      `json:"prompt_eval_count"`
			Out     int                      `json:"eval_count"`
		}
		err := post(ctx, strings.TrimRight(c.OllamaURL, "/")+"/api/chat", nil,
			map[string]any{"model": model, "stream": false, "format": "json", "messages": []map[string]string{{"role": "system", "content": system}, {"role": "user", "content": user}}}, &out)
		return out.Message.Content, Usage{In: out.In, Out: out.Out, Free: true}, err
	case config.ProviderClaudeCode:
		text, err := claudeCode(ctx, model, system, user)
		return text, Usage{Free: true}, err
	}
	return "", u, fmt.Errorf("unknown provider %q", id)
}

// claudeCode runs one headless Claude Code turn with no tools, so it bills the DJ's Claude subscription instead of an API key.
func claudeCode(ctx context.Context, model, system, user string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	args := []string{"-p", "--system-prompt", system, "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--output-format", "text"}
	if model != "" {
		args = append(args, "--model", model)
	}
	cmd := exec.CommandContext(ctx, ClaudeBin, args...)
	cmd.Dir = os.TempDir() // no project files or CLAUDE.md from wherever vibedj was started
	cmd.Stdin = strings.NewReader(user)
	// Without ANTHROPIC_API_KEY, Claude Code uses the signed-in subscription.
	for _, e := range os.Environ() {
		if !strings.HasPrefix(e, "ANTHROPIC_API_KEY=") {
			cmd.Env = append(cmd.Env, e)
		}
	}
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(errb.String() + " " + out.String())
		if len(msg) > 300 {
			msg = msg[:300]
		}
		if ctx.Err() == context.DeadlineExceeded {
			return "", &Error{504, "Claude Code took longer than 90 seconds, so nothing was changed. Try again, or pick a faster model."}
		}
		return "", &Error{502, "Claude Code: " + strings.TrimSpace(err.Error()+" "+msg)}
	}
	return out.String(), nil
}

func post(ctx context.Context, u string, headers map[string]string, body, out any) error {
	b, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, "POST", u, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("content-type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := client.Do(req)
	if err != nil {
		var ne net.Error
		if errors.As(err, &ne) && ne.Timeout() {
			return &Error{504, fmt.Sprintf("The AI took longer than %.0f seconds, so nothing was changed. Try again, or pick a faster model.", client.Timeout.Seconds())}
		}
		return &Error{502, "Could not reach the AI provider: " + err.Error()}
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode >= 300 {
		msg := string(data)
		if len(msg) > 300 {
			msg = msg[:300]
		}
		return &Error{res.StatusCode, fmt.Sprintf("%d: %s", res.StatusCode, msg)}
	}
	return json.Unmarshal(data, out)
}

// ParseJSON pulls the first JSON object out of a reply, even inside a code fence or prose.
func ParseJSON(text string) (json.RawMessage, error) {
	t := strings.NewReplacer("```json", "", "```JSON", "", "```", "").Replace(text)
	a, b := strings.Index(t, "{"), strings.LastIndex(t, "}")
	if a < 0 || b < a {
		return nil, errors.New("the model did not reply with JSON")
	}
	raw := json.RawMessage(t[a : b+1])
	if !json.Valid(raw) {
		return nil, errors.New("the model's JSON was not valid")
	}
	return raw, nil
}
