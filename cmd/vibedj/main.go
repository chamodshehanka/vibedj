// Command vibedj runs the VibeDJ console for your music folder, and works as an MCP server for AI agents.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strings"
	"sync"
	"syscall"

	"github.com/chamodshehanka/vibedj/internal/ai"
	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/library"
	"github.com/chamodshehanka/vibedj/internal/mcpserver"
	"github.com/chamodshehanka/vibedj/internal/remote"
	"github.com/chamodshehanka/vibedj/internal/server"
	"github.com/chamodshehanka/vibedj/internal/tui"
)

var version = "dev"

const help = `VibeDJ: a 3D DJ console for your music folder, with AI vibe prompts.

Usage
  vibedj [--music <folder>] [--port <n>] [--no-open]   Start the console
  vibedj setup                                        Choose your music, AI and theme, step by step
  vibedj --crowd [--crowd-port 4243] [--crowd-url URL] Also let the audience vote and react from their phones
  vibedj --crowd-cloud https://...run.app              The same over the internet, through your Cloud Run service
  vibedj --remote                                      A phone remote for the event's host: speeches, next song, sections
  vibedj --dj-remote                                   The whole console on an iPad or phone, through your service or on Wi-Fi
  vibedj --checkin                                     Welcome people by name on the stage as the registration desk checks them in
  vibedj mcp                                          MCP server for Claude Code, Antigravity, Cursor...
  vibedj config                                       Show settings
  vibedj config set <key> <value>                     Change a setting (saved)
  vibedj generate [options] "<prompt>"                Make an AI track with Lyria into your music folder
  vibedj set [show|check] <name>                      List sets for autopilot, show one, or check it before the event
  vibedj lyrics [<set>]                               Find timed lyrics for a set or every song, for lyric-match mixes
  vibedj themes                                       List themes; pick one with: vibedj config set theme devfest
  vibedj version [--check]                            Show the version, or check for a newer one
  vibedj update                                       Update to the latest release

In a terminal, VibeDJ shows a live screen: both decks, song search, prompts, votes and a QR code for phones.
Add --plain for simple text output. Scripts, pipes and vibedj mcp always get plain output.

Examples
  vibedj --music ~/Music/DJ
  vibedj config set music ~/Music/DJ
  vibedj config set provider gemini
  vibedj config set models.claude claude-sonnet-5-5
  vibedj generate --name "DevFest Opener" --bpm 122 "deep house, tabla, warm pads, uplifting"

AI providers (keys are read from the environment, never saved):
  ANTHROPIC_API_KEY   Claude        GEMINI_API_KEY   Gemini
  OPENAI_API_KEY      OpenAI, or any OpenAI-compatible service with OPENAI_BASE_URL
  Ollama              runs locally, no key needed
  Claude Code         uses your signed-in claude CLI, no key needed (provider claudecode)
`

func main() {
	log.SetFlags(0)
	log.SetOutput(os.Stderr) // stdout stays clean for MCP.
	mcpserver.Version = currentVersion()

	var args []string
	for _, a := range os.Args[1:] {
		if a == "--plain" {
			tui.Plain = true
		} else {
			args = append(args, a)
		}
	}
	cmd := ""
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		cmd, args = args[0], args[1:]
	}
	switch cmd {
	case "help":
		tui.Help(os.Stdout, help)
		return
	case "setup":
		os.Exit(setup())
	case "version":
		if len(args) > 0 && (args[0] == "--check" || args[0] == "-c") {
			os.Exit(checkVersion())
		}
		fmt.Println(currentVersion())
		return
	case "update", "upgrade":
		os.Exit(update(args))
	case "config":
		if len(args) >= 2 && args[0] == "set" {
			v, err := config.Set(args[1], strings.Join(args[2:], " "))
			if err != nil {
				log.Fatal(err)
			}
			tui.Done("Saved %s = %s", args[1], v)
			return
		}
		showConfig()
		return
	case "themes":
		showThemes()
		return
	case "generate":
		os.Exit(generate(args))
	case "set", "sets":
		os.Exit(sets(args))
	case "lyrics":
		os.Exit(lyricsCmd(args))
	case "", "mcp", "start":
	default:
		tui.Fail("Unknown command %q.\n", cmd)
		tui.Help(os.Stderr, help)
		os.Exit(2)
	}

	cfg := config.Load()
	fs := flag.NewFlagSet("vibedj", flag.ExitOnError)
	fs.SetOutput(os.Stderr)
	fs.Usage = func() { tui.Help(os.Stderr, help) }
	music := fs.String("music", "", "music folder")
	fs.StringVar(music, "m", "", "music folder")
	port := fs.Int("port", 0, "port")
	fs.IntVar(port, "p", 0, "port")
	noOpen := fs.Bool("no-open", false, "don't open the browser")
	crowdOn := fs.Bool("crowd", false, "let phones on this network vote and react")
	remoteOn := fs.Bool("remote", false, "let the event's host pause for speeches and skip songs from a phone")
	djOn := fs.Bool("dj-remote", false, "control the whole console from an iPad or phone")
	checkinOn := fs.Bool("checkin", false, "show the registration desk's check-ins on the stage screen (needs the cloud service)")
	crowdPort := fs.Int("crowd-port", 4243, "port for the phone vote page")
	crowdCloud := fs.String("crowd-cloud", "", "address of your voting service, or off for Wi-Fi voting")
	crowdURL := fs.String("crowd-url", "", "address phones should open, if not this computer's own")
	showVersion := fs.Bool("version", false, "print the version")
	_ = fs.Parse(args)
	if *showVersion {
		fmt.Println(currentVersion())
		return
	}
	if *music != "" {
		cfg.Music = config.Expand(*music)
	}
	if *port != 0 {
		cfg.Port = *port
	}
	if *noOpen {
		cfg.Open = false
	}
	if st, err := os.Stat(cfg.Music); (err != nil || !st.IsDir()) && cmd != "mcp" && *music == "" && tui.Interactive() {
		tui.Note("There is no music folder at %s, so let's set VibeDJ up.", cfg.Music)
		if setup() != 0 {
			os.Exit(1)
		}
		saved := config.Load()
		cfg.Music, cfg.Provider, cfg.Theme, cfg.CrowdCloud = saved.Music, saved.Provider, saved.Theme, saved.CrowdCloud
		cfg.Open = saved.Open && !*noOpen
	}
	if st, err := os.Stat(cfg.Music); err != nil || !st.IsDir() {
		log.Fatalf("No music folder at %s\nRun: vibedj --music /path/to/your/songs", cfg.Music)
	}
	base := fmt.Sprintf("http://localhost:%d", cfg.Port)
	runningVersion, running := server.Running(cfg.Port)
	quit := make(chan struct{})
	stopOnce := sync.OnceFunc(func() { close(quit) })

	if cmd == "mcp" {
		// Start the console too, unless it already runs in another terminal.
		if !running {
			if _, _, err := start(cfg, nil); err != nil {
				log.Printf("Could not start the console: %v", err)
			} else {
				log.Printf("VibeDJ console: %s", base)
				if cfg.Open {
					openBrowser(base)
				}
			}
		}
		if err := mcpserver.New(base).Serve(os.Stdin, os.Stdout); err != nil && !errors.Is(err, io.EOF) {
			log.Fatal(err)
		}
		return
	}

	if running && !replaceRunning(cfg.Port, runningVersion) {
		if cfg.Open {
			openBrowser(base)
		}
		return
	}
	live := tui.Interactive()
	logs := &tui.Log{}
	if live {
		log.SetOutput(logs) // the live screen shows these lines
	}
	lib, srv, err := start(cfg, stopOnce)
	if err != nil {
		log.SetOutput(os.Stderr)
		if strings.Contains(err.Error(), "address already in use") {
			log.Fatalf("Port %d is busy. Try: vibedj --port %d", cfg.Port, cfg.Port+1)
		}
		log.Fatal(err)
	}
	if *remoteOn {
		srv.Remote = &remote.Key{}
		srv.Remote.New()
	}
	if *djOn {
		k, err := server.LoadDJKey()
		if err != nil {
			log.Printf("The DJ remote's key could not be saved (%v), so a restart will need a new QR code.", err)
		}
		srv.DJ = k
	}
	if *checkinOn {
		srv.EnableCheckins()
	}
	cloudSet := *crowdCloud != "" && *crowdCloud != "off" || *crowdCloud == "" && cfg.CrowdCloud != ""
	if *crowdOn || *crowdCloud != "" || (*djOn || *checkinOn) && cloudSet {
		startCrowd(srv, cfg, *crowdCloud, *crowdURL, *crowdPort)
	} else if *remoteOn || *djOn {
		startRemote(srv, *crowdURL, *crowdPort)
	}
	if *checkinOn && !srv.CloudOn() {
		log.Printf("The check-in wall needs the cloud service: start with --crowd-cloud https://... (see \"Check-in wall\" in the README).")
	}
	if *remoteOn && len(srv.RemoteURLs) > 0 {
		log.Printf("Host remote: open the console and press Remote for its QR code. Only phones that scan it can control the music.")
	}
	if *djOn && len(srv.DJURLs) > 0 {
		log.Printf("DJ remote: open the console and press DJ remote for its QR code. Its key is kept for next time; Make a new code revokes it.")
	}
	aiName := ""
	info := ai.Available(cfg)
	if info.Current != nil {
		for _, p := range info.Providers {
			if p.ID == *info.Current {
				aiName = p.Label + ", " + p.Model
			}
		}
	}
	if cfg.Open {
		openBrowser(base)
	}
	if live {
		log.Printf("Music folder: %s", lib.Root)
		err := tui.Run(tui.Options{Server: srv, Base: base, Version: currentVersion(), AI: aiName, Log: logs, Open: openBrowser, Quit: quit})
		log.SetOutput(os.Stderr)
		if err == nil {
			tui.Done("VibeDJ stopped.")
			return
		}
		// The screen broke, but the set must go on: keep serving the console without it.
		log.Printf("The live screen stopped (%v). VibeDJ is still running.", err)
	}
	if aiName == "" {
		aiName = "none set up (the prompt box stays off; run vibedj help)"
	}
	log.Printf("\n  VibeDJ is live at %s\n  Music: %s (%d songs)\n  AI: %s\n  Stop with Ctrl+C\n", base, lib.Root, lib.Count(), aiName)
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	select {
	case <-stop:
	case <-quit:
		log.Print("Another VibeDJ is taking over, so this one stopped.")
	}
}

// replaceRunning handles a VibeDJ that is already on this port. It returns true once that one has stopped.
func replaceRunning(port int, v string) bool {
	cur := currentVersion()
	if v == cur {
		tui.Note("VibeDJ %s is already running at http://localhost:%d", v, port)
		return false
	}
	if v == "" { // 0.4 and older don't say which version they are, and can't be asked to stop
		tui.Note("An older VibeDJ is still running at http://localhost:%d, so this one (%s) did not start.", port, cur)
		tui.Note("Stop the old one with Ctrl+C in its terminal, or run: pkill vibedj")
		tui.Note("Then start this one again.")
		return false
	}
	tui.Note("VibeDJ %s is already running at http://localhost:%d. This one is %s.", tui.Clean(v), port, cur)
	if !tui.Interactive() || !tui.Ask("Stop the running VibeDJ and start this one?", "A song that is playing carries on in the browser. Reload the console page afterwards to get the new version.", "Stop it", "Keep it") {
		return false
	}
	if err := server.Stop(port); err != nil {
		tui.Fail("Could not stop it: %v", err)
		return false
	}
	return true
}

// startCrowd turns phone voting on: through the cloud service if one is set, otherwise over the local network.
func startCrowd(srv *server.Server, cfg config.Config, cloud, url string, port int) {
	if cloud == "" && url == "" {
		cloud = cfg.CrowdCloud
	}
	if cloud != "" && cloud != "off" {
		err := srv.EnableCloudCrowd(context.Background(), cloud, os.Getenv("VIBEDJ_CROWD_KEY"))
		if err == nil {
			log.Printf("Phone voting: phones open %s from any network (the stage screen shows a QR code)", srv.CrowdURLs[0])
			if srv.Remote != nil {
				srv.RemoteURLs = []string{srv.CrowdURLs[0] + "remote/"}
			}
			if srv.DJ != nil {
				srv.DJURLs = []string{srv.CrowdURLs[0] + "dj/"}
			}
			return
		}
		log.Printf("Cloud voting did not start: %v\nUsing Wi-Fi voting instead.", err)
	}
	urls := server.LANURLs(port)
	if url != "" {
		urls = append([]string{url}, urls...)
	}
	hub := srv.EnableCrowd(urls, url != "")
	if _, err := srv.StartCrowd(hub, port); err != nil {
		log.Printf("Phone voting could not start on port %d: %v", port, err)
		return
	}
	if srv.Remote != nil {
		srv.RemoteURLs = remoteURLs(urls)
	}
	if srv.DJ != nil {
		srv.DJURLs = pageURLs(urls, "dj/")
	}
	if len(urls) == 0 {
		log.Printf("Phone voting is on, but this computer has no network address phones can reach. Join the venue Wi-Fi or a hotspot.")
		return
	}
	log.Printf("Phone voting: phones open %s (the stage screen shows a QR code)", urls[0])
	if url != "" {
		return
	}
	if len(urls) > 1 {
		log.Printf("  Other addresses of this computer: %s", strings.Join(urls[1:], "  "))
		log.Printf("  If phones can't connect, use the Wi-Fi one: vibedj --crowd --crowd-url <address>")
	}
	log.Printf("  Phones must be on the same Wi-Fi, and the firewall must allow vibedj (macOS: System Settings > Network > Firewall).")
}

// startRemote serves only the host's remote to phones on this network.
func startRemote(srv *server.Server, url string, port int) {
	urls := server.LANURLs(port)
	if url != "" {
		urls = append([]string{url}, urls...)
	}
	if _, err := srv.StartCrowd(nil, port); err != nil {
		log.Printf("The phone remotes could not start on port %d: %v", port, err)
		return
	}
	if srv.DJ != nil {
		srv.DJURLs = pageURLs(urls, "dj/")
	}
	if len(urls) == 0 {
		log.Printf("The remote is on, but this computer has no network address phones can reach. Join the venue Wi-Fi or a hotspot.")
		return
	}
	if srv.Remote != nil {
		srv.RemoteURLs = remoteURLs(urls)
	}
}

func remoteURLs(urls []string) []string { return pageURLs(urls, "remote/") }

func pageURLs(urls []string, page string) []string {
	out := make([]string, len(urls))
	for i, u := range urls {
		out[i] = strings.TrimRight(u, "/") + "/" + page
	}
	return out
}

func start(cfg config.Config, quit func()) (*library.Library, *server.Server, error) {
	lib := library.New(cfg.Music, config.Dir())
	lib.Scan()
	srv := server.New(cfg, lib)
	srv.Version, srv.Quit, srv.KeepAwake = currentVersion(), quit, &server.Awake{}
	srv.Lyrics.UA = "VibeDJ/" + currentVersion() + " (https://github.com/chamodshehanka/vibedj)"
	if _, err := srv.Start(); err != nil {
		return nil, nil, err
	}
	return lib, srv, nil
}

func openBrowser(url string) {
	var c *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		c = exec.Command("open", url)
	case "windows":
		c = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		c = exec.Command("xdg-open", url)
	}
	_ = c.Start()
}
