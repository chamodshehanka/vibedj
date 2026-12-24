package main

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strconv"
	"strings"
	"time"

	"github.com/chamodshehanka/vibedj/internal/tui"
)

const repo = "chamodshehanka/vibedj"

// releasesAPI is where the latest release is read from. Tests point it elsewhere.
var releasesAPI = "https://api.github.com/repos/" + repo + "/releases/latest"

// currentVersion is the version of this binary: set by release builds, or read from "go install" metadata.
func currentVersion() string {
	if version != "dev" && version != "" {
		return strings.TrimPrefix(version, "v")
	}
	if bi, ok := debug.ReadBuildInfo(); ok && bi.Main.Version != "" && bi.Main.Version != "(devel)" {
		return strings.TrimPrefix(bi.Main.Version, "v")
	}
	return "dev"
}

// installedWithGo reports whether this binary came from "go install", so updating should use Go too.
func installedWithGo() bool {
	if version != "dev" && version != "" {
		return false // release binaries are built by GoReleaser with a version stamped in
	}
	bi, ok := debug.ReadBuildInfo()
	return ok && bi.Main.Path == "github.com/"+repo && bi.Main.Version != "" && bi.Main.Version != "(devel)"
}

// semver turns "1.2.3" or "v1.2.3-rc.1" into numbers. A pre-release sorts before its release.
func semver(v string) (parts [3]int, pre bool, ok bool) {
	v = strings.TrimPrefix(strings.TrimSpace(v), "v")
	if i := strings.IndexAny(v, "-+"); i >= 0 {
		pre = v[i] == '-'
		v = v[:i]
	}
	f := strings.Split(v, ".")
	if len(f) != 3 {
		return parts, pre, false
	}
	for i, s := range f {
		n, err := strconv.Atoi(s)
		if err != nil || n < 0 {
			return parts, pre, false
		}
		parts[i] = n
	}
	return parts, pre, true
}

// newer reports whether version a is newer than b.
func newer(a, b string) bool {
	pa, prea, oka := semver(a)
	pb, preb, okb := semver(b)
	if !oka {
		return false
	}
	if !okb {
		return true // "dev" and other odd versions are older than any release
	}
	for i := 0; i < 3; i++ {
		if pa[i] != pb[i] {
			return pa[i] > pb[i]
		}
	}
	return preb && !prea
}

type release struct {
	Tag    string `json:"tag_name"`
	URL    string `json:"html_url"`
	Assets []struct {
		Name string `json:"name"`
		URL  string `json:"browser_download_url"`
		Size int64  `json:"size"`
	} `json:"assets"`
}

func latest(ctx context.Context) (*release, error) {
	api := releasesAPI
	if u := os.Getenv("VIBEDJ_RELEASES_API"); u != "" { // for testing a release before it is published
		api = u
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", api, nil)
	req.Header.Set("accept", "application/vnd.github+json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("could not reach GitHub: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode == 404 {
		return nil, errors.New("no releases published yet")
	}
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("GitHub said %s", res.Status)
	}
	var r release
	if err := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&r); err != nil {
		return nil, err
	}
	return &r, nil
}

// checkVersion prints this version and whether a newer release exists.
func checkVersion() int {
	cur := currentVersion()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	r, err := latest(ctx)
	if err != nil {
		fmt.Printf("vibedj %s (could not check for updates: %v)\n", cur, err)
		return 1
	}
	lv := strings.TrimPrefix(r.Tag, "v")
	if newer(lv, cur) {
		fmt.Printf("vibedj %s. A newer version, %s, is out: run \"vibedj update\".\n%s\n", cur, lv, r.URL)
	} else {
		fmt.Printf("vibedj %s is the latest version.\n", cur)
	}
	return 0
}

// update replaces this binary with the latest release, or runs "go install" if it came from Go.
func update(args []string) int {
	force := len(args) > 0 && (args[0] == "--force" || args[0] == "-f")
	cur := currentVersion()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	r, err := latest(ctx)
	if err != nil {
		tui.Fail("Update failed: %v", err)
		return 1
	}
	lv := strings.TrimPrefix(r.Tag, "v")
	if !newer(lv, cur) && !force {
		fmt.Printf("vibedj %s is already the latest version.\n", cur)
		return 0
	}
	if installedWithGo() {
		goBin, err := exec.LookPath("go")
		if err == nil {
			var out []byte
			err := tui.Spin(ctx, fmt.Sprintf("Updating vibedj %s to %s with go install...", cur, lv), func(ctx context.Context) (err error) {
				out, err = exec.CommandContext(ctx, goBin, "install", "github.com/"+repo+"/cmd/vibedj@"+r.Tag).CombinedOutput()
				return err
			})
			if err != nil {
				tui.Fail("go install failed: %v\n%s", err, strings.TrimSpace(string(out)))
				return 1
			}
			tui.Done("Updated to %s. Quit any VibeDJ that is still running, then start it again.", lv)
			return 0
		}
	}
	err = tui.Spin(ctx, fmt.Sprintf("Updating vibedj %s to %s...", cur, lv), func(ctx context.Context) error { return selfUpdate(ctx, r, lv) })
	if err != nil {
		tui.Fail("Update failed: %v", err)
		tui.Note("You can download it yourself from %s", r.URL)
		return 1
	}
	tui.Done("Updated to %s. Quit any VibeDJ that is still running, then start it again.", lv)
	return 0
}

// assetName is the release archive for this computer, as GoReleaser names it.
func assetName(v string) string {
	ext := ".tar.gz"
	if runtime.GOOS == "windows" {
		ext = ".zip"
	}
	return fmt.Sprintf("vibedj_%s_%s_%s%s", v, runtime.GOOS, runtime.GOARCH, ext)
}

func download(ctx context.Context, url string, max int64) ([]byte, error) {
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("download said %s", res.Status)
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > max {
		return nil, errors.New("download too big")
	}
	return b, nil
}

func selfUpdate(ctx context.Context, r *release, v string) error {
	want := assetName(v)
	var archiveURL, sumsURL string
	for _, a := range r.Assets {
		switch a.Name {
		case want:
			archiveURL = a.URL
		case "checksums.txt":
			sumsURL = a.URL
		}
	}
	if archiveURL == "" {
		return fmt.Errorf("this release has no build for %s/%s", runtime.GOOS, runtime.GOARCH)
	}
	if sumsURL == "" {
		return errors.New("this release has no checksums file")
	}
	sums, err := download(ctx, sumsURL, 1<<20)
	if err != nil {
		return err
	}
	var wantSum string
	sc := bufio.NewScanner(bytes.NewReader(sums))
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) == 2 && f[1] == want {
			wantSum = f[0]
		}
	}
	if wantSum == "" {
		return errors.New("the checksums file does not list this build")
	}
	archive, err := download(ctx, archiveURL, 200<<20)
	if err != nil {
		return err
	}
	got := sha256.Sum256(archive)
	if hex.EncodeToString(got[:]) != wantSum {
		return errors.New("the download did not match its checksum, so nothing was changed")
	}
	bin, err := extract(archive)
	if err != nil {
		return err
	}
	return replaceSelf(bin)
}

// extract pulls the vibedj binary out of a release archive.
func extract(archive []byte) ([]byte, error) {
	name := "vibedj"
	if runtime.GOOS == "windows" {
		name = "vibedj.exe"
		zr, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
		if err != nil {
			return nil, err
		}
		for _, f := range zr.File {
			if filepath.Base(f.Name) == name {
				rc, err := f.Open()
				if err != nil {
					return nil, err
				}
				defer rc.Close()
				return io.ReadAll(io.LimitReader(rc, 200<<20))
			}
		}
		return nil, errors.New("no vibedj.exe in the archive")
	}
	gz, err := gzip.NewReader(bytes.NewReader(archive))
	if err != nil {
		return nil, err
	}
	tr := tar.NewReader(gz)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return nil, errors.New("no vibedj binary in the archive")
		}
		if err != nil {
			return nil, err
		}
		if h.Typeflag == tar.TypeReg && filepath.Base(h.Name) == name {
			return io.ReadAll(io.LimitReader(tr, 200<<20))
		}
	}
}

// replaceSelf swaps the running binary for the new one, keeping the old one until the swap has worked.
func replaceSelf(bin []byte) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	dir := filepath.Dir(exe)
	tmp, err := os.CreateTemp(dir, ".vibedj-update-*")
	if err != nil {
		return fmt.Errorf("cannot write next to %s (try sudo, or reinstall there): %w", exe, err)
	}
	if _, err := tmp.Write(bin); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return err
	}
	tmp.Close()
	if err := os.Chmod(tmp.Name(), 0o755); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	old := exe + ".old"
	_ = os.Remove(old)
	if err := os.Rename(exe, old); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	if err := os.Rename(tmp.Name(), exe); err != nil {
		_ = os.Rename(old, exe) // put the old one back
		return err
	}
	if runtime.GOOS != "windows" {
		_ = os.Remove(old) // Windows keeps the running file; it is removed on the next update
	}
	return nil
}
