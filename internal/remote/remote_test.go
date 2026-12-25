package remote

import (
	"strings"
	"testing"
)

func TestKey(t *testing.T) {
	var k Key
	if k.Match("") || k.Match("x") || k.Hash() != "" {
		t.Fatal("a key that was never made matched")
	}
	a := k.New()
	if len(a) != 64 || !k.Match(a) || k.Match(a[:63]) || k.Match(strings.ToUpper(a)) {
		t.Fatal("match")
	}
	if !k.Fresh("nonce-01") || k.Fresh("nonce-01") || !k.Fresh("nonce-02") {
		t.Fatal("nonces")
	}
	b := k.New()
	if a == b || k.Match(a) || !k.Match(b) {
		t.Fatal("revoke")
	}
}

func TestCheck(t *testing.T) {
	ok := []Action{{Action: "speech", Nonce: "abcdefgh"}, {Action: "section", Arg: "first dance", Nonce: "abcdefgh"}, {Action: "volume", Value: 0, Nonce: "abcdefgh"}, {Action: "volume", Value: 1, Nonce: "abcdefgh"}}
	bad := []Action{{Action: "speech"}, {Action: "load", Nonce: "abcdefgh"}, {Action: "section", Arg: "", Nonce: "abcdefgh"}, {Action: "section", Arg: "a/../b", Nonce: "abcdefgh"}, {Action: "volume", Value: 1.5, Nonce: "abcdefgh"}, {Action: "next", Nonce: "has space!"}}
	for _, a := range ok {
		if err := a.Check(); err != nil {
			t.Errorf("%+v: %v", a, err)
		}
	}
	for _, a := range bad {
		if a.Check() == nil {
			t.Errorf("%+v accepted", a)
		}
	}
}
