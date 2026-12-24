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
	"syscall"

	"github.com/chamodshehanka/vibedj/internal/ai"
	"github.com/chamodshehanka/vibedj/internal/config"
	"github.com/chamodshehanka/vibedj/internal/library"
	"github.com/chamodshehanka/vibedj/internal/mcpserver"
	"github.com/chamodshehanka/vibedj/internal/server"
	"github.com/chamodshehanka/vibedj/internal/theme"
)

var version = "dev"

const help = `VibeDJ: a 3D DJ console for your music folder, with AI vibe prompts.

Usage
  vibedj [--music <folder>] [--port <n>] [--no-open]   Start the console
  vibedj --crowd [--crowd-port 4243] [--crowd-url URL] Also let the audience vote and react from their phones
  vibedj --crowd-cloud https://...run.app              The same over the internet, through your Cloud Run service
  vibedj mcp                                          MCP server for Claude Code, Antigravity, Cursor...
  vibedj config                                       Show settings
  vibedj config set <key> <value>                     Change a setting (saved)
  vibedj generate [options] "<prompt>"                Make an AI track with Lyria into your music folder
  vibedj themes                                       List themes; pick one with: vibedj config set theme devfest
  vibedj version [--check]                            Show the version, or check for a newer one
  vibedj update                                       Update to the latest release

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
`

func main() {
	log.SetFlags(0)
	log.SetOutput(os.Stderr) // stdout stays clean for MCP.
	mcpserver.Version = currentVersion()

	args := os.Args[1:]
	cmd := ""
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		cmd, args = args[0], args[1:]
	}
	switch cmd {
	case "help":
		fmt.Print(help)
		return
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
			log.Printf("Saved %s = %s", args[1], v)
			return
		}
		c := config.Load()
		fmt.Printf("Settings file: %s\n", config.File())
		fmt.Printf("music: %s\nport: %d\nopen: %v\nprovider: %s\nmodels: claude=%s gemini=%s openai=%s ollama=%s\nollamaUrl: %s\nopenaiBaseUrl: %s\n",
			c.Music, c.Port, c.Open, c.Provider, c.Models.Claude, c.Models.Gemini, c.Models.OpenAI, c.Models.Ollama, c.OllamaURL, c.OpenAIBaseURL)
		return
	case "themes":
		for _, t := range theme.List() {
			mark := "  "
			if t.ID == config.Load().Theme {
				mark = "* "
			}
			fmt.Printf("%s%-16s %s\n", mark, t.ID, t.Name)
		}
		fmt.Printf("\nCustom themes go in %s as <name>.json. Pick one with: vibedj config set theme <name>\n", config.ThemesDir())
		return
	case "generate":
		os.Exit(generate(args))
	case "", "mcp", "start":
	default:
		fmt.Fprintf(os.Stderr, "Unknown command %q.\n\n%s", cmd, help)
		os.Exit(2)
	}

	cfg := config.Load()
	fs := flag.NewFlagSet("vibedj", flag.ExitOnError)
	fs.SetOutput(os.Stderr)
	fs.Usage = func() { fmt.Fprint(os.Stderr, help) }
	music := fs.String("music", "", "music folder")
	fs.StringVar(music, "m", "", "music folder")
	port := fs.Int("port", 0, "port")
	fs.IntVar(port, "p", 0, "port")
	noOpen := fs.Bool("no-open", false, "don't open the browser")
	crowdOn := fs.Bool("crowd", false, "let phones on this network vote and react")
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
	if st, err := os.Stat(cfg.Music); err != nil || !st.IsDir() {
		log.Fatalf("No music folder at %s\nRun: vibedj --music /path/to/your/songs", cfg.Music)
	}
	base := fmt.Sprintf("http://localhost:%d", cfg.Port)
	running := server.Running(cfg.Port)

	if cmd == "mcp" {
		// Start the console too, unless it already runs in another terminal.
		if !running {
			if _, _, err := start(cfg); err != nil {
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

	if running {
		log.Printf("VibeDJ is already running at %s", base)
		if cfg.Open {
			openBrowser(base)
		}
		return
	}
	lib, srv, err := start(cfg)
	if err == nil && (*crowdOn || *crowdCloud != "") {
		startCrowd(srv, cfg, *crowdCloud, *crowdURL, *crowdPort)
	}
	if err != nil {
		if strings.Contains(err.Error(), "address already in use") {
			log.Fatalf("Port %d is busy. Try: vibedj --port %d", cfg.Port, cfg.Port+1)
		}
		log.Fatal(err)
	}
	aiLine := "none set up (the prompt box stays off; run vibedj help)"
	info := ai.Available(cfg)
	if info.Current != nil {
		for _, p := range info.Providers {
			if p.ID == *info.Current {
				aiLine = p.Label + ", " + p.Model
			}
		}
	}
	log.Printf("\n  VibeDJ is live at %s\n  Music: %s (%d songs)\n  AI: %s\n  Stop with Ctrl+C\n", base, lib.Root, lib.Count(), aiLine)
	if cfg.Open {
		openBrowser(base)
	}
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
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

func start(cfg config.Config) (*library.Library, *server.Server, error) {
	lib := library.New(cfg.Music, config.Dir())
	lib.Scan()
	srv := server.New(cfg, lib)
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
