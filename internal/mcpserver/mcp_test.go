package mcpserver

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestProtocol(t *testing.T) {
	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"go","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"nope"}`,
		`not json`,
	}, "\n")
	var out bytes.Buffer
	if err := New("http://127.0.0.1:1").Serve(strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 5 {
		t.Fatalf("want 5 replies, got %d:\n%s", len(lines), out.String())
	}
	var init map[string]any
	json.Unmarshal([]byte(lines[0]), &init)
	if init["result"].(map[string]any)["protocolVersion"] != "2025-06-18" {
		t.Fatal(lines[0])
	}
	if !strings.Contains(lines[1], `"run_plan"`) || strings.Count(lines[1], `"name"`) != 11 || !strings.Contains(lines[1], `"queue_song"`) {
		t.Fatal(lines[1])
	}
	if !strings.Contains(lines[2], `"isError":true`) || !strings.Contains(lines[2], "not running") {
		t.Fatal(lines[2])
	}
	if !strings.Contains(lines[3], "-32601") || !strings.Contains(lines[4], "-32700") {
		t.Fatal(lines[3], lines[4])
	}
}
