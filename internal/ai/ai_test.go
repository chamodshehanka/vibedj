package ai

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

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

// Gemini is asked to think little, and a model without thinking levels still gets an answer.
func TestGeminiThinking(t *testing.T) {
	var got []string
	old := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = append(got, string(b))
		if old && strings.Contains(string(b), "thinkingLevel") {
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"error":{"message":"Thinking level is not supported for this model."}}`))
			return
		}
		_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"{\"steps\":[]}"}]}}]}`))
	}))
	defer srv.Close()
	was := GeminiURL
	GeminiURL = srv.URL + "/"
	defer func() { GeminiURL = was }()
	out, err := Call(context.Background(), config.Defaults(), "gemini", "k", "m", "s", "u")
	if err != nil || out != `{"steps":[]}` || len(got) != 1 || !strings.Contains(got[0], `"thinkingConfig":{"thinkingLevel":"LOW"}`) {
		t.Fatal(out, err, got)
	}
	got, old = nil, true
	out, err = Call(context.Background(), config.Defaults(), "gemini", "k", "m", "s", "u")
	if err != nil || out != `{"steps":[]}` || len(got) != 2 || strings.Contains(got[1], "thinking") {
		t.Fatal(out, err, got)
	}
}

func TestTimeoutIsExplained(t *testing.T) {
	stop := make(chan bool)
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-stop }))
	defer srv.Close()
	defer close(stop)
	wasURL, wasT := GeminiURL, client.Timeout
	GeminiURL, client.Timeout = srv.URL+"/", 100*time.Millisecond
	defer func() { GeminiURL, client.Timeout = wasURL, wasT }()
	_, err := Call(context.Background(), config.Defaults(), "gemini", "k", "m", "s", "u")
	var e *Error
	if !errors.As(err, &e) || e.Status != 504 || strings.Contains(e.Msg, "http") {
		t.Fatal(err)
	}
}
