package config

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestProviderID(t *testing.T) {
	for _, p := range append([]ProviderID{ProviderAuto}, Providers...) {
		if !p.Valid() {
			t.Errorf("%q should be valid", p)
		}
	}
	for _, p := range []ProviderID{"", "Claude", "gpt", "claude-code"} {
		if p.Valid() {
			t.Errorf("%q should not be valid", p)
		}
	}
	// Saved settings still read and write the provider as a plain string.
	var c Config
	if err := json.Unmarshal([]byte(`{"provider":"claudecode"}`), &c); err != nil || c.Provider != ProviderClaudeCode {
		t.Fatal(c.Provider, err)
	}
	if b, _ := json.Marshal(Config{Provider: ProviderGemini}); !json.Valid(b) || !strings.Contains(string(b), `"provider":"gemini"`) {
		t.Fatal(string(b))
	}
}

func TestSetProvider(t *testing.T) {
	t.Setenv("VIBEDJ_HOME", t.TempDir())
	if _, err := Set("provider", "claudecode"); err != nil || Load().Provider != ProviderClaudeCode {
		t.Fatal(err, Load().Provider)
	}
	if _, err := Set("provider", "nope"); err == nil {
		t.Fatal("bad provider accepted")
	}
}
