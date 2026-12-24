# Changelog

VibeDJ uses [semantic versioning](https://semver.org): MAJOR.MINOR.PATCH. Before 1.0, a MINOR release can change settings or behaviour; PATCH releases only fix things.

## 0.3.0 (2026-12-24)

- Themes: built-in DevFest dark and DevFest light, plus custom theme files with your own logo and event text (`vibedj themes`, `vibedj config set theme <name>`).
- Stage screen for projectors and LED walls: visuals on the beat, now playing, prompt tiles, `screen:` messages, crowd camera and a countdown to your next session.
- Crowd voting (`vibedj --crowd`): the audience scans a QR code, votes for the next vibe and sends emoji reactions. The winning vibe becomes one AI move.
- `vibedj generate`: make instrumental tracks with Google Lyria before a set, with their prompts shown on the stage.
- `vibedj version --check` and `vibedj update`.
- Automatic releases: change `VERSION` and push, or run the Release workflow and pick patch, minor or major.
- The console is now TypeScript (strict).

## 0.2.0 (2026-12-22)

- Rewritten in Go: one binary, no runtime needed.
- Song analysis in the background, saved per song, so later loads are instant.
- GitHub Pages site with a browser demo.

## 0.1.0 (2026-12-21)

- First version, as a Node CLI: 3D two-deck console, music library, multi-key keyboard control, Claude, Gemini, OpenAI and Ollama, and an MCP server for agents.
