package ai

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/chamodshehanka/vibedj/internal/config"
)

func TestParseJSON(t *testing.T) {
	for _, in := range []string{`{"say":"x","steps":[]}`, "```json\n{\"say\":\"x\"}\n```", "Sure! {\"say\":\"x\"} hope that helps"} {
		if _, err := ParseJSON(in); err != nil {
			t.Errorf("%q: %v", in, err)
		}
	}
	if _, err := ParseJSON("no json here"); err == nil {
		t.Error("expected error")
	}
}

type got struct {
	path    string
	headers http.Header
	body    map[string]any
}

func fake(t *testing.T, reply string) (*httptest.Server, *got) {
	g := &got{}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		g.path, g.headers = r.URL.Path, r.Header
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &g.body)
		io.WriteString(w, reply)
	}))
	t.Cleanup(s.Close)
	return s, g
}

func TestProviders(t *testing.T) {
	c := config.Defaults()
	ctx := context.Background()

	s, g := fake(t, `{"content":[{"type":"text","text":"{\"say\":\"hi\"}"}]}`)
	AnthropicURL = s.URL + "/v1/messages"
	text, err := Call(ctx, c, "claude", "k1", "m", "SYS", "USER")
	if err != nil || !strings.Contains(text, "hi") || g.headers.Get("x-api-key") != "k1" || g.headers.Get("anthropic-version") != "2023-06-01" || g.body["system"] != "SYS" {
		t.Fatalf("claude: %v %q %v", err, text, g.body)
	}

	s, g = fake(t, `{"candidates":[{"content":{"parts":[{"text":"{\"say\":\"g\"}"}]}}]}`)
	GeminiURL = s.URL + "/models/"
	text, err = Call(ctx, c, "gemini", "k2", "gem", "SYS", "USER")
	if err != nil || !strings.Contains(text, "g") || g.headers.Get("x-goog-api-key") != "k2" || g.path != "/models/gem:generateContent" {
		t.Fatalf("gemini: %v %q %s", err, text, g.path)
	}

	s, g = fake(t, `{"choices":[{"message":{"content":"{\"say\":\"o\"}"}}]}`)
	c.OpenAIBaseURL = s.URL + "/v1"
	t.Setenv("OPENAI_BASE_URL", "")
	text, err = Call(ctx, c, "openai", "k3", "gpt", "SYS", "USER")
	if err != nil || g.headers.Get("authorization") != "Bearer k3" || g.path != "/v1/chat/completions" || g.body["response_format"] != nil {
		t.Fatalf("openai: %v %q %v", err, text, g.body)
	}

	s, g = fake(t, `{"message":{"content":"{\"say\":\"l\"}"}}`)
	c.OllamaURL = s.URL
	text, err = Call(ctx, c, "ollama", "", "llama", "SYS", "USER")
	if err != nil || g.path != "/api/chat" || g.body["format"] != "json" || g.body["stream"] != false {
		t.Fatalf("ollama: %v %q %v", err, text, g.body)
	}

	s, _ = fake(t, `nope`)
	AnthropicURL = s.URL
	if _, err := Call(ctx, c, "claude", "k", "m", "s", "u"); err == nil {
		t.Fatal("expected bad JSON error")
	}
}

func TestPromptTrims(t *testing.T) {
	p := Prompt(Request{Request: strings.Repeat("a", 900)})
	if strings.Count(p, "a") > 520 || !strings.Contains(p, "Console state now: {}") {
		t.Fatal(p)
	}
}
