<p align="center"><img src="site/brand/logo.svg" width="120" alt="VibeDJ logo"></p>

<h1 align="center">VibeDJ</h1>

<p align="center"><b>A 3D DJ console you can prompt.</b> Your music folder, your keyboard, any AI.</p>

<p align="center">
  <a href="https://chamodshehanka.github.io/vibedj/">Website</a> ·
  <a href="https://chamodshehanka.github.io/vibedj/app/">Try it in your browser</a> ·
  <a href="https://github.com/chamodshehanka/vibedj/releases">Download</a> ·
  <a href="#let-an-agent-dj-mcp">MCP setup</a>
</p>

<p align="center">
  <a href="https://github.com/chamodshehanka/vibedj/actions/workflows/ci.yml"><img src="https://github.com/chamodshehanka/vibedj/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://goreportcard.com/report/github.com/chamodshehanka/vibedj"><img src="https://goreportcard.com/badge/github.com/chamodshehanka/vibedj" alt="Go Report Card"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center"><img src="site/console.jpg" width="860" alt="The VibeDJ console with two decks, a mixer and a prompt box"></p>

A 3D DJ console that runs in your browser and plays songs from your own music folder. Mix with the mouse or with the keyboard, holding as many keys as you like at once. Type a vibe ("slow sunset blend into B", "drop on my go") and an AI plans the move, then the console plays it in time with the beat.

Works with Claude, Gemini, OpenAI (or any OpenAI-compatible service) and local models through Ollama. It is also an MCP server, so Claude Code, Claude Desktop, Antigravity, Cursor and other agents can DJ with it.

## Install

One file, no runtime needed. Download the binary for your computer from the releases page, or build it with Go 1.23 or later:

```bash
go install github.com/chamodshehanka/vibedj/cmd/vibedj@latest
```

From the source folder: `make build` (needs Node.js once, to bundle the console) and `make install`.

On macOS, a downloaded binary may be blocked the first time. Run `xattr -d com.apple.quarantine ./vibedj` once.

## Start

```bash
vibedj --music ~/Music/DJ
```

The console opens at http://localhost:4242. Save the folder so you don't have to type it again:

```bash
vibedj config set music ~/Music/DJ
vibedj
```

Press **Library** (or `\`) to search your songs and load them onto deck A or B. It reads MP3, M4A, AAC, WAV, FLAC, OGG, Opus and AIFF, in subfolders too. The first load of a song finds its beat, drops and waveform in the background while you keep mixing; VibeDJ saves that, so the next load of the same song skips it. Files from Apple Music, Spotify or YouTube won't play: they are locked.

> **Use your own music.** VibeDJ plays files you already have. It doesn't download, rip or remove protection from any streaming service.

## Keys

Hold several at once. EQ, filter, volume, tempo and crossfader keys move while held. Shift with a lower key kills that band; Shift with an upper key resets it. Press **Keys** in the console for the full map.

| | Deck A | Deck B |
|---|---|---|
| Cue, Play | `Z` `X` | `N` `M` |
| Sync, Loop | `C` `V` | `,` `.` |
| Hot cues 1 to 4 (Shift for 5 to 8) | `1` `2` `3` `4` | `7` `8` `9` `0` |
| High up, down | `Q` `A` | `U` `J` |
| Mid up, down | `W` `S` | `I` `K` |
| Low up, down | `E` `D` | `O` `L` |
| Filter up, down | `R` `F` | `P` `;` |
| Volume up, down | `T` `G` | `Y` `H` |
| Tempo down, up | `5` `6` | `-` `=` |
| Headphones | `` ` `` | `/` |

Crossfader `←` `→` (hold), `↓` to centre. `Space` fires a move waiting for Go, `Esc` stops it, `Enter` runs Auto mix, `B` jumps to the prompt box. Hold a pad key to clear that cue.

Keys use their physical position, so the layout is the same on any keyboard language.

## AI providers

Set one or more API keys before starting. Keys are read from the environment and never saved.

| Provider | Set this | Default model |
|---|---|---|
| Claude | `ANTHROPIC_API_KEY` | `claude-haiku-5-5` |
| Gemini | `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) | `gemini-flash-latest` |
| OpenAI | `OPENAI_API_KEY` | `gpt-5-mini` |
| OpenAI-compatible (OpenRouter, Groq, LM Studio...) | `OPENAI_API_KEY` and `OPENAI_BASE_URL` | set with `models.openai` |
| Ollama | nothing; start Ollama | `llama3.2` |

```bash
export ANTHROPIC_API_KEY=sk-ant-...
vibedj
```

With more than one set up, pick in the **AI** menu, or save a default:

```bash
vibedj config set provider gemini
vibedj config set models.claude claude-sonnet-5-5
```

Each prompt is one call of about 2,000 tokens. API keys are billed by each provider, separately from a Claude or Gemini app subscription. Ollama is free and fully offline.

## Let an agent DJ (MCP)

`vibedj mcp` is an MCP server. It starts the console too, if it isn't already running. Its tools are `get_state`, `list_songs`, `load_song`, `run_plan`, `go`, `stop` and `auto_mix`. `run_plan` sends a whole timed move in one call, which keeps the agent's token use low. The agent can't load onto the deck that is playing.

**Claude Code**

```bash
claude mcp add vibedj -- vibedj mcp
```

**Claude Desktop**: Settings > Developer > Edit Config, then add:

```json
{ "mcpServers": { "vibedj": { "command": "vibedj", "args": ["mcp"] } } }
```

**Antigravity**: add the same entry to `~/.gemini/config/mcp_config.json`, or to `.agents/mcp_config.json` in a workspace.

**Cursor**: add it to `~/.cursor/mcp.json`.

If your app can't find `vibedj`, use the full path from `which vibedj` (often `~/go/bin/vibedj`). Then try: "Look at my library and play a 20 minute warm-up set, starting around 120 BPM."

## Settings

`vibedj config` shows them, `vibedj config set <key> <value>` changes one. Keys: `music`, `port`, `open`, `provider`, `models.claude`, `models.gemini`, `models.openai`, `models.ollama`, `ollamaUrl`, `openaiBaseUrl`. The file is `~/.config/vibedj/config.json` (or `$VIBEDJ_HOME`). Song analysis is saved next to it in `analysis/`; delete that folder to redo it.

## Privacy and safety

The server only listens on this computer (127.0.0.1), refuses other host names, and only serves audio files inside your music folder. Nothing is uploaded except the short text summary of the decks that goes to the AI provider you chose. Song audio never leaves your computer.

## How loading stays fast

- The beat, drop and waveform analysis runs in a background worker, so the console keeps drawing and playing while a song loads.
- The decoded audio is handed to the audio thread instead of copied, and the browser's own decoded copy is dropped, so a song sits in memory once.
- The analysis is saved per song and reused on the next load. It is thrown away if the file changes.
- The old song on a deck is let go as soon as the new one is ready, and if you ask for two songs on one deck quickly, only the last one loads.

## Development

```bash
make build      # bundles client/ into web/dist, then builds ./vibedj
make test
./vibedj --music ~/Music/DJ
make release    # binaries for macOS, Linux and Windows in dist/
```

The console (`client/src`) is TypeScript in strict mode, type-checked with `tsc` and bundled with esbuild, then embedded in the Go binary. Run `cd client && npm run typecheck` after changing it. The MCP server is a small JSON-RPC layer written directly on the standard library, because the official Go MCP SDK needs Go 1.25.

If `go mod download` complains about checksums, run `rm go.sum && go mod tidy`.
