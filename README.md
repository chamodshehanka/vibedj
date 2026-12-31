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

One file, no runtime needed. Download the binary for your computer from the releases page, or build it with Go 1.21 or later (it fetches the Go 1.26 toolchain it needs):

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

Crossfader `←` `→` (hold), `↓` to centre. `Space` fires a move waiting for Go, `Esc` stops it, `Enter` runs Auto mix, `Shift` `Enter` turns autopilot on or pauses it, `B` jumps to the prompt box. Hold a pad key to clear that cue.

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

`vibedj mcp` is an MCP server. It starts the console too, if it isn't already running. Its tools are `get_state`, `list_songs`, `load_song`, `run_plan`, `go`, `stop` and `auto_mix`, and for autopilot `get_set`, `autopilot`, `queue_song` and `set_section`. `queue_song` takes only songs of the set that is playing. `run_plan` sends a whole timed move in one call, which keeps the agent's token use low. The agent can't load onto the deck that is playing.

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

## Big screens: themes and the stage screen

**Moves panel.** Beside the decks, the console shows each AI move as it happens: how long the AI has been thinking, the plan on a beat timeline for deck A, the mixer and deck B, and a playhead moving through it. Cancel, Go, Stop and Try again are there too, with ideas and your earlier prompts below. **Hide panel** gives the decks the full width; news then appears over the edge. In the prompt box, the up arrow brings back earlier prompts and `Esc` cancels.

**Terminal screen.** While VibeDJ runs, the terminal shows both decks live and works as a remote for the console, built with [Charm](https://charm.land)'s Bubble Tea, Lip Gloss, Bubbles and Huh.

| Key | What it does |
| --- | --- |
| `p` | Type a prompt, a `screen:` message or `visuals lasers`, as in the console |
| `/` | Search your songs and load one onto the free deck (`Tab` switches deck) |
| `m` `g` `x` | Auto mix, Go, stop the plan |
| `o` `s` | Open the console or the stage screen |
| `c` `v` | Show the phones' QR code, open or close a crowd vote (with `--crowd`) |
| `t` `r` `q` | Pick a theme, rescan the music folder, quit (it asks first during a set) |

`vibedj setup` asks for your music folder, AI and theme step by step, and `vibedj generate` on its own asks what track to make. Add `--plain` for simple text. Scripts, pipes and `vibedj mcp` always get plain text.

If another version of VibeDJ is still running, starting a new one says so and, from 0.5 on, offers to replace it.

**Themes.** Pick one from the Theme menu in the console, or with `vibedj config set theme devfest`. Built in: `classic`, `devfest` (dark, Google colours), `devfest-light`. The DevFest themes show the Sri Lankan visuals and the sushi bar between the usual ones. A theme file that `extends` a built-in theme replaces it in the menu. List them with `vibedj themes`. The DevFest Sri Lanka 2026 theme, with its logo, is in [`docs/themes/devfest-lk-2026`](docs/themes/devfest-lk-2026) with steps to install it.

Make your own by putting a JSON file in `~/.config/vibedj/themes/`, for example `devfest-colombo.json`. It can extend a built-in theme and change any part, and use your own logo image from the same folder:

```json
{
  "extends": "devfest",
  "name": "DevFest Sri Lanka 2026",
  "logo": "devfest-logo.png",
  "event": { "title": "DevFest Sri Lanka 2026", "subtitle": "Opening keynote at 13:05", "until": "13:00" },
  "tiles": ["Gemini", "Android", "Firebase", "Flutter", "Cloud"]
}
```

Colours you can set: `bg`, `ink`, `dim`, `panel`, `room`, `deck` (`a` and `b`), `pads` (8) and `palette` (the stage colours). `visuals` lists the stage visuals auto mode goes through, in order, for example `["landmarks", "wildlife", "surf", "lasers"]`. VibeDJ checks every value, so a typo falls back to the base theme.

**Stage screen.** Press the **Stage** button at the bottom of the console, then **Open stage screen**; drag the new window to the projector and press `F` for full screen. It shows the song that is playing, the tempo and beat, visuals on the beat in the theme colours, and the prompt words of AI tracks as tiles that light up bar by bar. It runs in the same browser as the console, with no network and no AI tokens.

- **Visuals** in Three.js fill the screen behind the words: lasers, a neon tunnel, a crystal core and an equaliser city, in the theme colours. They follow the song's beat and bands, build up over the 16 beats before a detected drop, and burst on it. Auto changes scene every 16 bars and on each drop.
- Three Sri Lankan visuals, in neon outlines and with no religious symbols: `landmarks` (Lotus Tower, Sigiriya, Colombo's twin towers, Galle lighthouse and palms along a road under the Nine Arch Bridge, with a train crossing on the beat), `wildlife` (a herd of elephants with a calf walking in step, trunks up on the drop, and two peacocks that open their tails through the build and the drop) and `surf` (waves rolling in under a sunset, surfers carving on the beat and jumping on the drop, and stilt fishermen). There is also `food`: a sushi bar where plates of nigiri, maki and salad ride two conveyor belts, chopsticks click on the beat and two big salad bowls toss their leaves on the drop. Auto shows them when the theme lists them in `visuals`, as `devfest` and `devfest-light` do. The landmark and elephant shapes follow the 3D island of the DevFest Sri Lanka 2026 website.
- Any screen shape works. On a screen wider than 16:9, such as a 40 by 12 foot LED wall (10:3), the scenes see further to the sides instead of stretching, and the text is sized from the screen's height. Set the computer's output to the LED processor's resolution (for example 1920×576 or 3840×1152) and open the stage screen full screen on it.
- The console's **Stage** button (it reads, for example, "Stage: auto · Surf") opens the stage controls in the settings drawer: what the screen shows right now, buttons to pick any scene, auto or off, a Drop button, which scenes auto goes through and how many bars each stays (kept for next time), and a message for the crowd. The cogwheel opens the same drawer at the music, event and look settings.
- Island Run: `island` tours Sri Lanka in an open-world game look, and `comic` is the same tour drawn as a comic book, with ink outlines, flat colour, halftone dots and speech bubbles. The places are Galle Road in Colombo at night (seen from a DevFest tuk-tuk past shops, buses and DevFest banners), Galle Face at sunset (kites, food stalls and a DevFest stage), Ella (the blue train through the tea estates), Sigiriya at sunrise (hot-air balloons over the jungle) and Yala (a safari jeep, elephants and a leopard). The place changes every 16 bars and on each drop. Over the picture the stage screen shows the event as a mission, with the theme's subtitle under it, a map, a crowd hype meter that follows the music, a "Now entering" card for each place, and a word on each drop. Everything is drawn in code, so it needs no network. It is the heaviest visual; on a slow laptop the stage screen draws fewer pixels by itself.
- On the stage screen itself, `1` to `9`, `-` and `=` pick a visual, `0` is auto, `O` turns them off and `D` fires the drop. From the prompt box, type `visuals lasers` (or `tunnel`, `core`, `city`, `symbols`, `landmarks`, `wildlife`, `surf`, `food`, `island`, `comic`, `auto`, `off`).
- A stage screen left open from an older VibeDJ reloads itself when the console is newer, so it never shows old visuals.
- The fifth visual, `symbols`, flies your theme's own images past on the beat: list image files from the themes folder in the theme's `symbols`. VibeDJ ships none.
- `[` and `]` shift the visuals 10 ms later or earlier, for a projector or speakers that lag. The setting is remembered.
- The full-screen flash happens only on a drop, at most once every 4 seconds. It is off when the computer asks for reduced motion.
- `C` turns a crowd camera on, in a frame of the theme colours. `H` hides the key hints.
- **Messages.** In the stage controls, type a message (or pick a ready one such as "Lunch is served"), choose **Banner** or **Full screen** and press **Show**; **Take down** removes it. Full screen fills the screen with the words as big as they fit, keeping your line breaks. From the prompt box, `screen: Make some noise!` shows a banner and `screen: clear` removes it.
- Add `?until=13:00` to the stage address (or `until` in the theme) for a countdown. The last ten seconds fill the screen, then it shows the theme's welcome line.

## Lyric match: cut on a line both songs sing

When song A sings "come closer" and song B sings it too, VibeDJ can hand over on that line: A sings the first half of the moment, B carries on, and the crowd hears one line move from one song into the next.

1. Load a song from the library onto each deck and play one. The **Lyrics** button in the footer shows how many lines the two songs share.
2. Open it. It shows where each deck's lyrics came from and the line it is singing now, then the phrases both songs sing, with when the playing song sings each next and where the other song sings it.
3. Press **Drop here** on a line. The other deck waits at its line. When the playing song gets there, it comes in, timed to within a few milliseconds:
   - **Cut**: the playing song stops on the line and the next one sings it. Works at any tempo.
   - **Blend 4 beats**: the next song is matched in tempo, fades in for 4 beats with its bass cut, and takes over on the line. Songs more than 8% apart in tempo, even at half or double speed, get a cut.

`Esc` or **Cancel** calls it off, and touching the crossfader or a bass knob during a blend takes that control back. If the lyrics file is a little early or late, **Next song's line** moves it by up to 0.3 seconds.

Timed lyrics come from a `.lrc` file with the same name next to the song (`Song.mp3` and `Song.lrc`), or else from [LRCLIB](https://lrclib.net), a free lyrics database, by the song's title and artist (the length only picks the right version, on this computer). Found lyrics are saved in `lyrics/` next to the settings, so a song is looked up again only if its file changes, it turns out to be another length, or LRCLIB had nothing for it a week ago. Before the event, look up a whole set, or every song, at home:

```sh
vibedj lyrics "DevFest Day 2"   # or vibedj lyrics for the whole music folder
```

To never look lyrics up online, run `vibedj config set lyrics off` and restart VibeDJ; `.lrc` files still work.

## Crowd voting from phones

```bash
vibedj --crowd                                   # phones on the same Wi-Fi can vote and react
vibedj --crowd --crowd-url http://192.168.1.20:4243/   # if the address shown is not the one phones should use
```

The stage screen shows a QR code. Press **Crowd vote** in the console to open a 45 second vote: Hype it up, Keep it chill, Drop it! or Next song. Phones see live percentages, and the stage shows the bars, then the winner. If an AI is set up, the winning vibe becomes one AI move (a "Drop it!" waits for your Go). People can send emoji reactions at any time, and they float up the stage screen.

Phones get a separate page on port 4243 that can only read the vote, vote and send reactions. It cannot reach the decks, the library, the AI or the settings, and it takes no free text. Votes are anonymous and limited per phone and per network address, and reactions are rate limited.

Venue Wi-Fi often stops phones from reaching a laptop. If phones can't open the page, put the laptop and audience on your own router or a phone hotspot.

### Voting over the internet (Cloud Run)

When phones can't reach your laptop, run the small voting service in this repo on Google Cloud. Phones and your laptop both connect out to it, so the firewall and venue Wi-Fi don't matter, and people can vote on mobile data.

```bash
export VIBEDJ_CROWD_KEY=$(openssl rand -hex 24)     # keep this: your laptop needs it too
gcloud run deploy vibedj-crowd --source . --region asia-south1 --allow-unauthenticated \
  --min-instances 1 --max-instances 1 --concurrency 1000 --cpu 1 --memory 256Mi --timeout 3600 \
  --set-env-vars CROWD_KEY=$VIBEDJ_CROWD_KEY

vibedj --crowd-cloud https://YOUR-SERVICE.run.app
```

- Save the address with `vibedj config set crowdCloud https://...`; then `vibedj --crowd` uses it. `--crowd-cloud off` goes back to Wi-Fi voting. If the service can't be reached at start, VibeDJ uses Wi-Fi voting by itself.
- `--timeout 3600` lets the DJ remote's live link stay open; both ends reconnect by themselves before it runs out. For the [check-in wall](#check-in-wall), add `CHECKIN_KEYS` to `--set-env-vars`.
- Keep `--max-instances 1`: the vote is held in memory, so a second copy would count separately. A restart loses only the vote that is open.
- The service sees vote choices, emoji and your theme and logo. Your music, decks and AI keys stay on the laptop. Opening a vote or reading results needs the key.
- Votes are one per browser. A whole hall can share one address, so the limit per address is high and a determined person could vote more than once.
- After the event: `gcloud run services delete vibedj-crowd --region asia-south1`.

## Check-in wall

On a very wide LED wall, the visuals can leave a part of the screen to a welcome wall: the event's logo, "Welcome to DevFest", a running count ("412 in the room") and the name of each person as the registration desk checks them in. Names come in one at a time, with the newest on top.

1. Make a key for each registration desk and give it to the voting service:

   ```bash
   gcloud run services update vibedj-crowd --region asia-south1 \
     --update-env-vars CHECKIN_KEYS=desk1:$(openssl rand -hex 24),desk2:$(openssl rand -hex 24)
   ```

2. Start VibeDJ with `--checkin` (it needs `--crowd-cloud`), and turn on **Show beside the visuals** in the Stage card, or the Stage tab of the DJ remote. Pick the left or right side and a width of 20 to 40%. The vote QR code moves to the bottom of the wall.

3. The registration desk checks people in with its key, from its own app or a script:

   ```bash
   curl https://YOUR-SERVICE.run.app/api/checkin -H "Authorization: Bearer DESK_KEY" \
     -H "content-type: application/json" -d '{"name": "Nimal Perera", "ticket": "T-1042"}'
   # {"ok":true,"id":"4f1a2b-17","name":"Nimal Perera","total":17,"again":false}

   curl https://YOUR-SERVICE.run.app/api/checkin/undo -H "Authorization: Bearer DESK_KEY" -H "content-type: application/json" -d '{"ticket": "T-1042"}'
   curl https://YOUR-SERVICE.run.app/api/checkin/stats -H "Authorization: Bearer DESK_KEY"
   ```

   Or from an AI agent, through MCP. In Claude Code:

   ```bash
   claude mcp add --transport http devfest-checkin https://YOUR-SERVICE.run.app/mcp --header "Authorization: Bearer DESK_KEY"
   ```

   It has three tools: `check_in` (a name and an optional ticket), `undo_check_in` and `checkin_count`.

- Only the name is shown. Names are cleaned (no control or invisible characters, at most 40 letters) and are kept only in memory, on the service and on the laptop: they are never written to disk or to the event log. Deleting the service after the event deletes them.
- A ticket scanned twice counts once and is not shown again. Each desk is limited to 5 check-ins a second.
- A desk key opens only the check-in routes. It can't reach the votes, the host remote or the DJ remote, and their keys can't check people in.
- **Hide** in the DJ remote's Check-ins tab takes a name off the screen, for example one that is misspelt, and the person still counts.

## Autopilot: play a whole set by itself

Autopilot plays a prepared set with nobody at the console. While one deck plays, it loads the next song on the other, mixes on a phrase before the song runs out, and does it again. It needs no AI and no internet, so a dropped connection changes nothing the room hears.

A person always wins. Touch any control and autopilot lets go of it. `Esc` takes over completely: autopilot pauses and the music keeps playing. Starting Auto mix or a move of your own pauses it too. Press **Autopilot** again, or `Shift` `Enter`, to carry on.

How it mixes depends on the two songs:

| The two songs | What autopilot does |
| --- | --- |
| Tempos within 8% | Beat matched blend with a bass swap, then eases back to the new song's own tempo |
| Tempos further apart, or a beat that is hard to hear | Fades out on a phrase, then starts the next song cleanly. Two beats that don't line up are never heard together |
| A lively (`building`) section, and the next song has a drop | Builds for 4 bars, then drops into it |
| A section with `"mix": "none"`, such as a first dance | Plays to the end, a short pause, then the next song |

A song that won't load is skipped. When a section runs out of songs it moves on to the next one, or plays its songs again while it waits for a section that starts by hand or at a set time.

### Set files

A set describes the event in sections. Put it in `~/.config/vibedj/sets/<name>.json` (`vibedj set` shows the folder):

```json
{
  "name": "Party",
  "sections": [
    { "id": "arrival", "from": "18:30", "songs": ["folder:Arrival"], "vibe": "calm", "blendBeats": 64 },
    { "id": "first-dance", "start": "manual", "songs": ["Artist - Song.mp3"], "mix": "none" },
    { "id": "dancing", "songs": ["folder:Dance", "search:remix"], "order": "list", "blendBeats": 32 }
  ],
  "backup": "folder:Backup"
}
```

| Field | Meaning |
| --- | --- |
| `id` | The section's name, used in messages and to start it by hand |
| `from` | A time of day, `"18:30"`. The section takes over at the first mix after that time |
| `start` | `"manual"` waits for someone to start it. With neither `from` nor `start`, a section follows the one before |
| `songs` | Files (`"Folder/Artist - Song.mp3"`, or a file name alone when only one song has it), whole folders (`"folder:Dance"`, with the folders inside it) or a search (`"search:remix"`). Everything is inside the music folder; paths outside it are refused |
| `order` | `"list"` plays them in the order written. `"auto"` picks the best next song each time: a close tempo, a key that goes with it, no artist twice in a row, and faster or slower for the section's `vibe`. It always picks the same way, so a rehearsal plays what the event will play, and the panel says why each song was picked |
| `vibe` | `calm`, `steady` or `building` |
| `votes` | `false` to ignore crowd votes in this section |
| `blendBeats` | How long a blend lasts, 4 to 128 beats. 32 is 8 bars |
| `mix` | `auto` (the default), `blend`, `fade`, `drop` or `none` |
| `backup` | A song or folder for emergencies |
| `votes` (for the whole set) | `{"every": 4, "seconds": 45}` opens a crowd vote by itself after every 4 songs, when phone voting is on |

While autopilot plays, a crowd vote steers it instead of asking the AI: **Hype it up** and **Keep it chill** lean the next two picks faster or calmer, **Drop it!** drops into the next song when it has a drop marked, and **Next song** brings the next mix forward, once a song has played a minute and at most once every 5 minutes. The panel shows what the vote changed.

Check a set before the event:

```bash
vibedj set                 # list your sets
vibedj set show Party      # sections and songs
vibedj set check Party     # mistakes, songs too far apart in tempo to beat match, too little music for a section's time
```

Mistakes name the section and the song, such as `section "dancing", song "x.mp3": not found in the music folder`. When the console is open, `set check` also has it read, decode and analyse every song, one at a time while the music plays, and lists songs that won't play or whose beat is hard to hear. What it learns is saved, so the songs load at once later and a second check is quick. The **Check set** button in the console's footer does the same. Then choose the set in the console's footer and press **Autopilot**. An agent can do the same with a console command (`{"t":"autopilot","action":"start","set":"Party"}`; also `pause`, `resume`, `next`, `section`, `stop` and `status`).

### The AI director

Autopilot needs no AI. With a budget set, an AI model may also choose the order of the next few songs between songs, in sections with `"order": "auto"`:

```bash
vibedj config set directorBudget 0.50     # US dollars for one run of VibeDJ; 0 turns it off
vibedj config set directorPrice 1,5       # your model's price per million tokens, input,output
```

It uses the AI you set up for prompts. Its answer is only a suggestion: songs outside the set are dropped, songs the DJ locked stay first, and an answer that comes after the song has changed, or after 20 seconds, is ignored. Without a price set, every call is counted at a high rate ($15 and $75 per million tokens), so the budget runs out early rather than late. Once it is spent, or with no network, autopilot carries on picking by itself. Ollama and Claude Code cost nothing per call. Song titles go to the model as data, never as instructions.

### Rehearse before the event

```bash
vibedj set rehearse Party
```

With the console open, autopilot plays the set but jumps to about 30 seconds before each mix, so you hear every transition of a long set in minutes. Every section follows the one before, even ones with a start time. At the end it lists each mix and checks for silence over 2 seconds, clipping, songs that failed and watchdog rescues; it exits with an error if any happened, so it can run in a script. `make e2e` does the same with generated songs in headless Chrome, as CI does. [docs/autopilot-soak.md](docs/autopilot-soak.md) lists the longer tests to run on the event laptop.

### The host's phone remote

Start VibeDJ with `--remote` and press **Remote** in the console's footer. The event's host scans the QR code and gets big buttons: **Pause for a speech** (the music fades out, and the watchdog knows the silence is planned), **Bring the music back**, **Next song**, a button for each part of the set (such as `first-dance`), and the volume. Banners say when the phone can't reach the laptop.

- Only phones that scan this QR code can use it. Its key is 32 random bytes made each time VibeDJ starts. It travels in the part of the address after `#`, which browsers never send to a server, and the page then moves it out of the address bar. The audience's vote page and its QR code can't reach any of the remote's controls.
- **Make a new code** in the same dialog revokes the old one at once, for example if a guest photographed it.
- It works on the same Wi-Fi (it shares the vote page's port, 4243, and needs the same firewall permission). With `--crowd-cloud` it also works through your voting service, from any network; the service only ever sees a hash of the key.
- Each press is carried out once, even if a weak signal makes the phone send it again, and every press is written to the event log.

### The DJ remote: mix from an iPad or phone

When you can't be at the laptop, for example because you are at the registration desk, `--dj-remote` puts the whole console on an iPad or a phone:

```bash
vibedj --crowd-cloud https://YOUR-SERVICE.run.app --dj-remote --checkin
```

Press **DJ remote** in the settings drawer and scan the QR code. On an iPad held sideways you get both decks and the mixer: waveforms (tap to jump), play, cue, sync, loops, 8 hot cues (hold to clear), tempo, hi, mid, low, filter and volume for each deck, the crossfader and master. A phone shows one deck at a time with an A/B switch. The other tabs hold the **Library** (search, load onto A or B), **Autopilot** (start a set, carry on, pause for a speech, next song, start a part, skip, lock and move the next songs), **Stage** (scenes, drop, messages, the check-in wall), **Crowd** (open and close a vote) and **Check-ins**.

- It goes through your voting service, so neither the laptop nor the iPad needs to reach the other, and the laptop opens no port to the venue. Presses reach the console in about the time of one round trip to the service. The console sends the decks to the iPad ten times a second, only while a DJ page is open, and the playheads move smoothly in between.
- Every control sets a value, so a dropped connection never leaves a knob turning. A control moved on the iPad takes it back from autopilot, Auto mix or a plan, as a touch on the laptop does. The laptop's own controls keep working; the last one moved wins.
- Its key is separate from the host remote's, the voting service's and the registration desks'. It is kept in `~/.config/vibedj/dj-remote.key`, readable only by you, so the iPad keeps working when VibeDJ restarts. **Make a new code** revokes it at once, and an iPad with the old code stops seeing the decks within a second.
- Each press is carried out once, even if the iPad sends it again, and every press (not each fader move) is written to the event log.
- Without `--crowd-cloud` it works on the same Wi-Fi, on the vote page's port.
- Keep the console's tab open on the laptop. The decks and the audio are there; the iPad is a remote for them.

See [docs/event-day.md](docs/event-day.md) for a checklist for the day.

### Safe to leave alone

- **Silence watchdog.** If the room is silent for 3 seconds while autopilot should be playing, it starts the next song. If that doesn't work, it plays the set's `backup` song, which is decoded at the start and plays outside the decks. Once the decks play again, the backup fades out. A **pause for a speech** (from the phone remote, or the `speech` command) fades the music out and is never mistaken for a failure; `resume` brings it back.
- **Event log.** Every rescue, speech and problem is written with its time to `~/.config/vibedj/logs/<date>.log`, and shown in the terminal.
- **Loudness.** Each song's loudness is measured once (as in EBU R128) and saved with its analysis. When it loads, its trim is set so songs sound about equally loud, with room for two decks together. Turn off **Match loudness** in the footer to keep your own trim.
- **Seeing what it does.** The panel beside the decks shows the section, the song and its time left, the next song and when the mix starts, why it was picked, and problems with their times. Drag songs in the queue to reorder them, lock one in place or skip it, all during the set. In the terminal screen, `a` starts or pauses autopilot and `n` mixes into the next song.
- **Hidden tab.** Autopilot keeps time with the audio, not the screen, so it keeps mixing on the beat when the console's tab is hidden or the window is minimised.
- **Staying awake.** While autopilot runs, the console holds a screen wake lock, and VibeDJ runs `caffeinate` on macOS or `systemd-inhibit` on Linux so the laptop doesn't sleep. It warns when the laptop is on battery. Also check the system settings: on macOS, *Battery > Options > Prevent automatic sleeping when the display is off* (on power adapter); on Windows, *Power & battery > Screen and sleep* set to *Never* when plugged in; on Linux, your desktop's power settings. Turn off screen savers that lock the session.
- **Carry on after a reload or a crash.** Autopilot saves where it is every 5 seconds. Open the console again and press **Carry on**: the same song starts where it was, with the same history. Browsers block sound until someone clicks on the page, so that click is needed. To start a set with no click at all, run Chrome with `--autoplay-policy=no-user-gesture-required` (for example `open -a "Google Chrome" --args --autoplay-policy=no-user-gesture-required` on macOS).

Browser limits: Chrome and Edge support everything here. Safari and Firefox have no battery information; Firefox before 126 and older Safari have no screen wake lock, so rely on the system settings.

## AI tracks with Lyria

Google shut down Lyria RealTime, its live music model, on 15 December 2026, so VibeDJ makes AI tracks before the set and you mix them live like any other song.

```bash
export GEMINI_API_KEY=...        # needs paid-tier access for Lyria
vibedj generate --name "DevFest Opener" --bpm 122 "deep house, tabla, warm pads, uplifting"
vibedj generate --file tracks.txt   # one per line: Title | prompt | bpm
vibedj generate --dry-run "..."     # see the full prompt without calling the API
```

Tracks go into an `AI` folder in your music folder, each with a `.vibedj.json` file holding its prompt. The stage screen shows that prompt as tiles while the track plays. Each track is one paid request; the model is set with `vibedj config set lyria lyria-3.5`. Generated audio carries Google's SynthID watermark.

## Settings

`vibedj config` shows them, `vibedj config set <key> <value>` changes one. Keys: `music`, `port`, `open`, `provider`, `models.claude`, `models.gemini`, `models.openai`, `models.ollama`, `ollamaUrl`, `openaiBaseUrl`, `lyrics` (`online` or `off`). The file is `~/.config/vibedj/config.json` (or `$VIBEDJ_HOME`). Song analysis is saved next to it in `analysis/`; delete that folder to redo it.

## Privacy and safety

The server only listens on this computer (127.0.0.1), refuses other host names, and only serves audio files inside your music folder. Nothing is uploaded except the short text summary of the decks that goes to the AI provider you chose, and, for lyric match, the title and artist of songs whose lyrics are not saved yet, sent to lrclib.net (`vibedj config set lyrics off` stops it). Song audio never leaves your computer.

## How loading stays fast

- The beat, drop and waveform analysis runs in a background worker, so the console keeps drawing and playing while a song loads.
- The decoded audio is handed to the audio thread instead of copied, and the browser's own decoded copy is dropped, so a song sits in memory once.
- The analysis is saved per song and reused on the next load. It is thrown away if the file changes.
- The old song on a deck is let go as soon as the new one is ready, and if you ask for two songs on one deck quickly, only the last one loads.

## Versions and updating

VibeDJ uses [semantic versioning](https://semver.org) (see [CHANGELOG.md](CHANGELOG.md)). Check yours, and update:

```bash
vibedj version --check   # shows your version and whether a newer one is out
vibedj update            # installs the latest release in place
```

`vibedj update` uses `go install` if that is how you installed it, otherwise it downloads the release for your computer, checks it against the release's checksums, and swaps the binary. You can also update by hand with `go install github.com/chamodshehanka/vibedj/cmd/vibedj@latest`, or by downloading the new binary from the Releases page. Your settings, themes and saved song analysis stay where they are.

### Publishing a release

The version lives in the `VERSION` file. The Release workflow publishes it in one of three ways:

1. **Edit and push.** Change `VERSION` (say `0.3.0` to `0.3.1`), add a `## 0.3.1 (date)` section to `CHANGELOG.md`, and push to `main`. The workflow tags `v0.3.1`, runs the tests, builds macOS, Linux and Windows binaries, and publishes the release with that changelog section as its notes.
2. **One click.** Actions, then Release, then **Run workflow**, and pick patch, minor or major. It raises `VERSION`, commits it, then releases.
3. **Tag yourself.** `git tag v0.3.1 && git push origin v0.3.1` also works.

Patch (`0.3.1`) is for fixes, minor (`0.4.0`) for new features, major (`1.0.0`) for changes that break settings or behaviour. Pushing a `VERSION` that is already released does nothing. CI checks that `VERSION` is a valid version and warns when `CHANGELOG.md` has no section for it.

## Development

```bash
make build      # bundles client/ into web/dist, then builds ./vibedj
make test       # Go tests, and the console's engine tests (cd client && npm test)
./vibedj --music ~/Music/DJ
make release    # binaries for macOS, Linux and Windows in dist/ (versioned from the latest git tag)
```

The pages in `client/` are a Next.js app in strict TypeScript: the console (`/app/`), stage (`/stage/`), vote page (`/crowd/`) and website (`/`). Next exports them as plain files, which the Go binary embeds, so running VibeDJ needs no Node. The 3D and audio code is in `client/engine`. Run `cd client && npm run typecheck && npm run build` after changing anything, and commit `web/`. The MCP server is a small JSON-RPC layer written directly on the standard library.

If `go mod download` complains about checksums, run `rm go.sum && go mod tidy`.
