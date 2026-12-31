# Autopilot: soak and fault tests

What has been checked before autopilot is trusted with a real event, how, and what is still to do.
Run these again before a release that changes autopilot, the watchdog or the audio engine.

## Automatic, on every pull request

| Check | Where |
| --- | --- |
| A 20-song set plays end to end with no gap over 0.5 s, including a song that fails to load | `client/engine/autopilot.test.ts` (simulated clock) |
| Pause, resume, skip, manual and timed sections, a set past midnight, queue changes, a stuck deck | `client/engine/autopilot.test.ts` |
| Each transition kind, and two decks out of time are never both audible | `client/engine/transition.test.ts` |
| Watchdog: next song after 3 s, backup after 5 s, no alarm during a speech | `client/engine/watchdog.test.ts` |
| A generated set rehearsed in headless Chrome: every song plays, no silence over 2 s, no clipping, no rescues | CI job `e2e` (`make e2e`) |
| The host remote refuses the vote page, wrong keys and revoked keys, on Wi-Fi and through the relay | `internal/server/remote_test.go`, `internal/relay/relay_test.go` |

## By hand, in a browser

Checked on 25 December 2026 on macOS, Chrome headless, with six generated 45-second songs (90 to 126 BPM),
driven through the Chrome DevTools Protocol.

| Fault | What happened | Result |
| --- | --- | --- |
| Console tab hidden for the whole set | Mixes started on the beat with no frames drawn | Pass |
| The playing deck's audio thread broken (`__dj.breakDeck`) | Next song started after 3 s, logged | Pass |
| The same, with the next-song rescue turned off | Backup music after 5 s, faded out once the decks played | Pass |
| Pause for a speech, then resume (console and phone remote) | Silent with no alarm, then back | Pass |
| Page reloaded mid-song | **Carry on** loaded the same song at the same place with the same history | Pass |
| A file that won't decode in a set | `vibedj set check` named it before the event | Pass |
| Remote key revoked while a phone had it open | The phone got "scan again"; its buttons stopped | Pass |
| DJ remote through a local relay (31 December 2026): iPad and phone layouts, 10 check-ins, a repeat ticket, crossfader dragged by touch, a 35 s stream past the 20 s write timeout, revoke with the page open | Controls reached the console in 1 to 155 ms, the wall showed 10 and ignored the repeat, the revoked page lost the stream | Pass |

## Still to do

These have **not** been run yet. Do them on the laptop that will play the event, plugged in, with real music.

- [ ] **4-hour run.** A set of real songs on autopilot for 4 hours. Every 30 minutes note the tab's memory
      (Chrome's task manager, or `performance.measureUserAgentSpecificMemory()` in the console) and check
      `~/.config/vibedj/logs/` for rescues. Memory should stay flat: each deck frees the song it unloads.
- [ ] **VibeDJ stopped mid-set** (Ctrl+C in the terminal). The playing song carries on; the next load fails and
      the watchdog falls back to the backup song. Start VibeDJ again and check autopilot picks up.
- [ ] **Network off** (Wi-Fi off) mid-set with a cloud vote service set up. Music must not change.
- [ ] **A song deleted from the music folder mid-set.** Autopilot skips it with no gap (covered in the simulation,
      not yet in a browser).
- [ ] **Laptop lid closed / display sleep** with the OS settings from the README. Note what each OS does.
- [ ] **Output device unplugged and plugged back** (USB interface or headphones).

Record the results in the tables above with the date, the OS and the browser.
