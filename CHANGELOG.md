# Changelog

VibeDJ uses [semantic versioning](https://semver.org): MAJOR.MINOR.PATCH. Before 1.0, a MINOR release can change settings or behaviour; PATCH releases only fix things.

## Unreleased

- The DJ remote: `--dj-remote` puts the whole console on an iPad or phone, through the cloud voting service, so you can mix from the registration desk. Both decks with waveforms, play, cue, sync, loops, hot cues, tempo, EQ, filter and volume, the crossfader and master, the library, autopilot, the stage screen, votes and check-ins. Presses arrive over a live link from the service instead of the one second poll. Its key is separate from every other key, survives a restart, and **Make a new code** revokes it at once.
- The check-in wall: the registration desk checks people in by name over an HTTP API or an MCP server on the voting service, each desk with its own key (`CHECKIN_KEYS`), and the stage screen welcomes them in a side panel with a running count. On a wide LED wall the visuals take the rest of the screen. Names stay in memory only.
- The Cloud Run deploy command adds `--timeout 3600` for the live links.
- [docs/event-day.md](docs/event-day.md): a checklist for running an event while away from the laptop.

- New stage scenes now join the auto list you chose in the Stage card before they existed, when the theme shows them. Before, a list saved with an older version kept Island Run out of auto.
- Island Run, two new stage visuals in an open-world game look: `island` and `comic`, its comic book version with ink outlines, flat colour and halftone dots. They tour Sri Lanka: Galle Road in Colombo at night in a DevFest tuk-tuk, Galle Face at sunset with kites and a DevFest stage, the blue train through Ella's tea estates, Sigiriya at sunrise with hot-air balloons, and a Yala safari with elephants and a leopard. The place changes every 16 bars and on each drop, with a new camera every 4 bars. An overlay of its own shows the event as a mission, a map, a crowd hype meter, a "Now entering" card, speech bubbles in the comic version and a word on each drop. On the stage screen they are the `-` and `=` keys. The DevFest themes include them in auto.
- Lyric match: when both decks' songs sing the same line, such as "come closer", the new **Lyrics** card lists it and **Drop here** hands over to the other song on that line, as a cut or a 4 beat blend, timed to within a few milliseconds. Timed lyrics come from a `.lrc` file next to the song or once from lrclib.net, and are saved. `vibedj lyrics [<set>]` looks them up ahead of the event; `vibedj config set lyrics off` keeps it offline.
- Stage controls in the console: the **Stage** button shows what the stage screen is showing right now and opens controls to pick any scene, auto or off, fire a drop, choose which scenes auto goes through and how many bars each stays, and put up a message as a banner or full screen, with ready messages such as "Lunch is served".
- A settings drawer behind a cogwheel holds the set, loudness, headphones, AI, host remote, keys and theme, so the footer fits on one or two rows at any width.
- A new `food` stage visual: a sushi bar with plates of nigiri, maki and salad on conveyor belts, chopsticks on the beat and salad bowls that toss their leaves on the drop. The stage screen's keys are now `1` to `9` for visuals, `0` auto and `O` off.
- Galle lighthouse in the landmarks scene has a pointed roof instead of a dome, so nothing on the stage screen looks like a religious building.
- The Sri Lanka theme is folded into the DevFest themes, which show the Sri Lankan visuals and the sushi bar; a config that names `lanka` gets `devfest`. The theme menu no longer lists a built-in theme next to a theme file that customises it, so DevFest appears once.
- A stage screen left open from an older version reloads itself when the console is newer.
- `screen: clear` in the prompt box clears the message again, instead of showing the word "clear".

- Autopilot plays a whole set by itself: it loads the next song while one plays, mixes on a phrase before the song runs out, and does it again. It needs no AI and no internet. Touching a control takes it back, `Esc` takes over, and pausing never stops the music. A song that won't load is skipped.
- Each mix suits the two songs: a beat matched blend with a bass swap when the tempos are within 8%, a clean fade when they aren't or a beat is unclear, a build and drop in lively sections, and play to the end for special songs.
- Set files describe an event in sections that follow on, start at a time or start by hand. `vibedj set`, `vibedj set show` and `vibedj set check` list, show and check them. Paths outside the music folder are refused.
- Moves, Auto mix and plans keep the beat when the console's tab is hidden. They used to stop with the screen.
- A silence watchdog starts the next song, then the set's backup music, if the room goes quiet for 3 seconds. A pause for a speech fades the music out and back in. Rescues and speeches go to a log file for each day.
- Songs are measured for loudness and their trim is set when they load, so songs sound about equally loud. Turn it off with **Match loudness**. Songs analysed before are measured again the next time they load.
- `vibedj set check` and the console's **Check set** button read, decode and analyse every song of a set before the event, and list songs that won't play.
- `--remote` gives the event's host a phone remote with big buttons: pause for a speech, bring the music back, next song, start a part of the set, and volume. It works on Wi-Fi and through the cloud voting service, needs its own QR code from the console, and can be revoked at once.
- `vibedj set rehearse` plays a set jumping to just before each mix, and reports silence, clipping and rescues. CI rehearses a generated set in headless Chrome.
- The fade transition starts the next song as soon as the last one is silent, a beat earlier than before.
- Sections with `"order": "auto"` pick the best next song by tempo, key, artist and vibe, the same way every time, and say why.
- While autopilot plays, crowd votes steer it: Hype and Chill lean the next picks, Drop asks for a drop, and Next song skips with a cooldown. A set can open a vote by itself every few songs.
- An optional AI director reorders the next few songs between songs, within a budget for the evening (`directorBudget`, `directorPrice`). It can only choose songs of the set.
- MCP tools for autopilot: `get_set`, `autopilot`, `queue_song` and `set_section`.
- Three Sri Lankan stage visuals, with no religious symbols: landmarks along a road under the Nine Arch Bridge, elephants and peacocks, and surfers on the south coast. A theme's `visuals` chooses what auto mode shows. A new built-in theme, `lanka`, uses them, and the `devfest` and `devfest-light` themes show them between the usual scenes.
- The stage screen's keys: `1` to `8` pick a visual and `9` turns them off. Off used to be `6`.
- The stage screen fits wide LED walls: on a screen wider than 16:9 the scenes see further to the sides instead of stretching.
- The panel shows autopilot at a glance: the song and its time left, the next song and when the mix starts, the queue to drag, lock and skip, and problems. The terminal screen shows it too, with `a` for autopilot and `n` for the next song.
- While autopilot runs, the laptop is kept awake, battery power is pointed out, and progress is saved: after a reload or a crash, one click carries on with the same song and history.

## 0.6.0 (2026-12-25)

- The console has a panel for every move: the AI's progress with a timer, the plan on a beat timeline with a playhead, Cancel, Go, Stop and Try again, ideas, and what you asked earlier. Auto mix and moves from agents show there too. It sits beside the decks and can be hidden.
- Messages for song loads, votes, stage messages, errors and a lost connection. The console connects again by itself when VibeDJ is back.
- The up arrow in the prompt box brings back earlier prompts, Esc cancels a request or Auto mix, and dropping a song shows which deck it will land on.
- A new website, with a live example of a prompt, a keyboard you can press and install steps for your system.
- Gemini plans moves faster: VibeDJ now asks it for little thinking and leaves room for a full answer. Before, newer Gemini models could run past the 45 second limit.
- When an AI takes too long, the message says so in plain words.

## 0.5.0 (2026-12-25)

- A live terminal screen built with [Charm](https://charm.land): both decks, song search, prompts, crowd votes, a QR code for phones and a theme picker. Use `--plain` for simple text.
- `vibedj setup` chooses your music, AI and theme step by step, and starts by itself when the music folder is missing. `vibedj generate` on its own asks what to make and says what it costs first.
- Starting VibeDJ while another version is running now says so, and offers to replace it, instead of opening the old one.
- Help, `themes` and `config` are coloured and easier to read. `config` now lists every setting.
- Building from source needs Go 1.26. Go 1.21 and later download it by themselves.

## 0.4.0 (2026-12-24)

- Themes can list `symbols`: their own images fly past on the beat as a fifth stage visual. Turning visuals off moved from `5` to `6`.
- The stage shows a theme's logo large before the music starts, always on a solid plate with clear space, and puts plates behind text over the visuals.
- Stage visuals in Three.js: lasers, neon tunnel, crystal core and equaliser city, in time with the beat, with a build-up and burst on every detected drop.
- Voting over the internet: a small service for Cloud Run (`cmd/vibedj-crowd`) and `vibedj --crowd-cloud`.
- The console, stage, vote page and website are now a Next.js app, still embedded in the one binary. The console moved to `/app/` and the stage to `/stage/`; the old addresses redirect.
- Wi-Fi voting picks the Wi-Fi or Ethernet address for the QR code, not a VPN or virtual machine, and explains how to fix connections. With `--crowd-url`, more than 6 people can vote through a tunnel.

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
