package mcpserver

import (
	"encoding/json"
	"io"
	"net/http"
)

// Tool is one MCP tool. Run gets the call's arguments and returns the text the agent reads.
type Tool struct {
	Name        string                                     `json:"name"`
	Title       string                                     `json:"title"`
	Description string                                     `json:"description"`
	InputSchema map[string]any                             `json:"inputSchema"`
	Run         func(args json.RawMessage) (string, error) `json:"-"`
}

// Core answers MCP's JSON-RPC methods for a list of tools. It knows no transport: stdio (Server.Serve) and
// streamable HTTP (ServeHTTP) both use it.
type Core struct {
	Name, Title, Instructions string
	Tools                     []Tool
}

// Obj is a JSON schema for an object with these properties.
func Obj(props map[string]any, required ...string) map[string]any {
	m := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
	if len(required) > 0 {
		m["required"] = required
	}
	return m
}

// handle answers one request. Notifications (no id) and responses get no reply.
func (c *Core) handle(r request) *response {
	if len(r.ID) == 0 || string(r.ID) == "null" {
		return nil
	}
	if r.Method == "" {
		return nil // A response to something we never send.
	}
	ok := func(v any) *response { return &response{JSONRPC: "2.0", ID: r.ID, Result: v} }
	bad := func(code int, msg string) *response {
		return &response{JSONRPC: "2.0", ID: r.ID, Error: &rpcError{code, msg}}
	}
	switch r.Method {
	case "initialize":
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(r.Params, &p)
		v := versions[0]
		for _, known := range versions {
			if known == p.ProtocolVersion {
				v = known
			}
		}
		return ok(map[string]any{
			"protocolVersion": v,
			"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
			"serverInfo":      map[string]any{"name": c.Name, "title": c.Title, "version": Version},
			"instructions":    c.Instructions,
		})
	case "ping":
		return ok(map[string]any{})
	case "tools/list":
		return ok(map[string]any{"tools": c.Tools})
	case "tools/call":
		var p struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(r.Params, &p); err != nil {
			return bad(-32602, "Invalid params")
		}
		var t *Tool
		for i := range c.Tools {
			if c.Tools[i].Name == p.Name {
				t = &c.Tools[i]
			}
		}
		if t == nil {
			return bad(-32602, "Unknown tool: "+p.Name)
		}
		if len(p.Arguments) == 0 || string(p.Arguments) == "null" {
			p.Arguments = json.RawMessage("{}")
		}
		text, err := t.Run(p.Arguments)
		if err != nil {
			return ok(map[string]any{"content": []map[string]string{{"type": "text", "text": err.Error()}}, "isError": true})
		}
		return ok(map[string]any{"content": []map[string]string{{"type": "text", "text": text}}})
	case "resources/list":
		return ok(map[string]any{"resources": []any{}})
	case "prompts/list":
		return ok(map[string]any{"prompts": []any{}})
	}
	return bad(-32601, "Method not found: "+r.Method)
}

// ServeHTTP is MCP's streamable HTTP transport, without sessions or server-sent events: each POST holds one
// message or a batch, and gets its answers as JSON. Check who is calling before handing a request here.
func (c *Core) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("cache-control", "no-store")
	if r.Method != http.MethodPost {
		// No stream for server-to-client messages: this server never sends any.
		w.Header().Set("allow", "POST")
		http.Error(w, "Use POST", http.StatusMethodNotAllowed)
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20+1))
	if err != nil || len(raw) > 1<<20 {
		http.Error(w, "Too big", http.StatusRequestEntityTooLarge)
		return
	}
	var out any
	if len(raw) > 0 && raw[0] == '[' {
		var batch []request
		if json.Unmarshal(raw, &batch) != nil {
			out = response{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcError{-32700, "Parse error"}}
		} else {
			var replies []response
			for _, q := range batch {
				if res := c.handle(q); res != nil {
					replies = append(replies, *res)
				}
			}
			if len(replies) > 0 {
				out = replies
			}
		}
	} else {
		var q request
		if json.Unmarshal(raw, &q) != nil {
			out = response{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcError{-32700, "Parse error"}}
		} else if res := c.handle(q); res != nil {
			out = res
		}
	}
	if out == nil {
		w.WriteHeader(http.StatusAccepted) // notifications and responses
		return
	}
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(out)
}
