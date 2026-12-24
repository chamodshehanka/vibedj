// Package lyria makes music tracks with Google's Lyria models through the Gemini API, ahead of a set.
// Lyria RealTime (live streaming) was shut down on 15 December 2026, so tracks are made beforehand and mixed live.
package lyria

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode"
)

// URL is the Gemini Interactions endpoint. Tests point it elsewhere.
var URL = "https://generativelanguage.googleapis.com/v1beta/interactions"

var client = &http.Client{Timeout: 6 * time.Minute}

// Result is one generated track.
type Result struct {
	Audio []byte
	// Ext is the file extension for the audio, ".mp3" or ".wav".
	Ext string
	// Text is any text the model sent with the music, such as its structure.
	Text string
}

// Generate asks a Lyria model for one track and waits for it. It can take a minute or two.
func Generate(ctx context.Context, apiKey, model, prompt string) (*Result, error) {
	if apiKey == "" {
		return nil, errors.New("set GEMINI_API_KEY (a paid-tier Gemini API key) to make tracks")
	}
	body, _ := json.Marshal(map[string]any{"model": model, "input": prompt})
	req, err := http.NewRequestWithContext(ctx, "POST", URL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("x-goog-api-key", apiKey)
	res, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("could not reach the Gemini API: %w", err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return nil, err
	}
	if res.StatusCode >= 300 {
		msg := string(data)
		var e struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(data, &e) == nil && e.Error.Message != "" {
			msg = e.Error.Message
		}
		if len(msg) > 400 {
			msg = msg[:400]
		}
		return nil, fmt.Errorf("Gemini API %d: %s", res.StatusCode, msg)
	}
	var doc any
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, errors.New("the Gemini API reply was not JSON")
	}
	out := &Result{}
	var texts []string
	walk(doc, func(m map[string]any) {
		switch m["type"] {
		case "audio":
			if out.Audio != nil {
				return
			}
			s, _ := m["data"].(string)
			b, err := base64.StdEncoding.DecodeString(s)
			if err != nil || len(b) == 0 {
				return
			}
			out.Audio, out.Ext = b, ext(m, b)
		case "text":
			if t, ok := m["text"].(string); ok && strings.TrimSpace(t) != "" {
				texts = append(texts, strings.TrimSpace(t))
			}
		}
	})
	out.Text = strings.Join(texts, "\n")
	if out.Audio == nil {
		why := "the reply had no audio"
		if out.Text != "" {
			why += "; the model said: " + trim(out.Text, 300)
		}
		return nil, errors.New(why)
	}
	return out, nil
}

// walk calls f on every JSON object in v, so small changes to the reply's nesting don't break it.
func walk(v any, f func(map[string]any)) {
	switch x := v.(type) {
	case map[string]any:
		f(x)
		for _, c := range x {
			walk(c, f)
		}
	case []any:
		for _, c := range x {
			walk(c, f)
		}
	}
}

// ext picks the file extension from the reply's MIME type, or from the bytes themselves.
func ext(m map[string]any, b []byte) string {
	mt, _ := m["mime_type"].(string)
	if mt == "" {
		mt, _ = m["mimeType"].(string)
	}
	switch {
	case strings.Contains(mt, "wav"), bytes.HasPrefix(b, []byte("RIFF")):
		return ".wav"
	default:
		return ".mp3"
	}
}

func trim(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}

// Prompt builds the full prompt from the DJ's words and options. Lyria takes tempo, length and vocals from the text.
func Prompt(words string, bpm int, length string, vocals bool) string {
	p := strings.TrimSpace(words)
	if bpm > 0 {
		p += fmt.Sprintf(". Steady %d BPM with a clear four-on-the-floor beat, easy to beatmatch", bpm)
	}
	if length != "" {
		p += ". About " + length + " long"
	}
	if !vocals {
		p += ". Instrumental only, no vocals"
	}
	p += ". Start and end with 16 bars of drums and bass so a DJ can mix in and out."
	return p
}

// Tags picks short key words from a prompt for the stage screen: the comma-separated parts, up to six.
func Tags(words string) []string {
	var out []string
	for _, part := range strings.FieldsFunc(words, func(r rune) bool { return r == ',' || r == ';' || r == '+' || r == '\n' }) {
		part = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(part), "."))
		if part == "" {
			continue
		}
		if fs := strings.Fields(part); len(fs) > 3 {
			part = strings.Join(fs[:3], " ")
		}
		r := []rune(part)
		if len(r) > 28 {
			r = r[:28]
		}
		r[0] = unicode.ToUpper(r[0])
		out = append(out, string(r))
		if len(out) == 6 {
			break
		}
	}
	return out
}
