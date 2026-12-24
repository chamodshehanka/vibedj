package lyria

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGenerate(t *testing.T) {
	mp3 := []byte("ID3fake-mp3-bytes")
	var got map[string]any
	var key string
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key = r.Header.Get("x-goog-api-key")
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &got)
		io.WriteString(w, `{"id":"x","steps":[{"type":"model_output","content":[{"type":"text","text":"Intro, build, drop"},{"type":"audio","mime_type":"audio/mpeg","data":"`+base64.StdEncoding.EncodeToString(mp3)+`"}]}]}`)
	}))
	defer s.Close()
	URL = s.URL
	res, err := Generate(context.Background(), "k", "lyria-3.5", "deep house")
	if err != nil || string(res.Audio) != string(mp3) || res.Ext != ".mp3" || res.Text != "Intro, build, drop" {
		t.Fatalf("%v %+v", err, res)
	}
	if key != "k" || got["model"] != "lyria-3.5" || got["input"] != "deep house" {
		t.Fatalf("request: %q %v", key, got)
	}
}

func TestGenerateErrors(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.RawQuery, "noaudio") {
			io.WriteString(w, `{"steps":[{"type":"model_output","content":[{"type":"text","text":"That prompt was blocked"}]}]}`)
			return
		}
		w.WriteHeader(403)
		io.WriteString(w, `{"error":{"code":403,"message":"Lyria needs the paid tier"}}`)
	}))
	defer s.Close()
	URL = s.URL
	if _, err := Generate(context.Background(), "k", "m", "p"); err == nil || !strings.Contains(err.Error(), "paid tier") {
		t.Fatal(err)
	}
	URL = s.URL + "?noaudio=1"
	if _, err := Generate(context.Background(), "k", "m", "p"); err == nil || !strings.Contains(err.Error(), "blocked") {
		t.Fatal(err)
	}
	if _, err := Generate(context.Background(), "", "m", "p"); err == nil {
		t.Fatal("no key should fail")
	}
}

func TestPromptAndTags(t *testing.T) {
	p := Prompt("deep house, tabla", 122, "2 minutes", false)
	for _, want := range []string{"122 BPM", "2 minutes", "Instrumental only", "16 bars"} {
		if !strings.Contains(p, want) {
			t.Errorf("prompt lacks %q: %s", want, p)
		}
	}
	tags := Tags("deep house, tabla; warm analog pads that glow + සිංහල")
	if len(tags) != 4 || tags[0] != "Deep house" || tags[2] != "Warm analog pads" || tags[3] != "සිංහල" {
		t.Fatal(tags)
	}
}
