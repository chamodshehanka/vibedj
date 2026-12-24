package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"runtime"
	"testing"
)

func TestNewer(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{
		{"0.3.0", "0.2.0", true}, {"0.2.0", "0.3.0", false}, {"1.0.0", "0.9.9", true}, {"0.10.0", "0.9.0", true},
		{"0.3.0", "0.3.0", false}, {"0.3.0", "0.3.0-rc.1", true}, {"0.3.0-rc.1", "0.3.0", false},
		{"0.3.0", "dev", true}, {"dev", "0.3.0", false}, {"v0.3.1", "0.3.0", true},
	}
	for _, c := range cases {
		if got := newer(c.a, c.b); got != c.want {
			t.Errorf("newer(%q, %q) = %v", c.a, c.b, got)
		}
	}
}

func TestExtract(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip()
	}
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for _, f := range []struct{ name, body string }{{"README.md", "hi"}, {"vibedj", "BINARY"}} {
		tw.WriteHeader(&tar.Header{Name: f.name, Mode: 0o755, Size: int64(len(f.body)), Typeflag: tar.TypeReg})
		tw.Write([]byte(f.body))
	}
	tw.Close()
	gz.Close()
	b, err := extract(buf.Bytes())
	if err != nil || string(b) != "BINARY" {
		t.Fatal(err, string(b))
	}
	if got := assetName("0.3.0"); got != "vibedj_0.3.0_"+runtime.GOOS+"_"+runtime.GOARCH+".tar.gz" {
		t.Fatal(got)
	}
}
