// The silence watchdog: if the room goes quiet while autopilot should be playing, it brings music back.
// First the next song on the other deck, then the backup song, which plays outside the decks.

export interface Ears {
  /** Seconds on any steady clock. */
  now(): number;
  /** Peak level of what the room hears, 0 to 1. */
  level(): number;
  /** "music" while autopilot plays, "quiet" during a planned silence such as a speech, "off" otherwise. */
  expect(): 'music' | 'quiet' | 'off';
  /** True when a deck plays and can be heard. */
  decksHeard(): boolean;
  /** Starts the song waiting on the other deck. False when there is none. */
  startDeck(): boolean;
  backup(on: boolean): void;
  backupOn(): boolean;
  tell(kind: 'ok' | 'warn' | 'error', text: string): void;
}

/** Below this peak level (about -48 dB) the room is silent. */
export const QUIET = 0.004;
const WAIT = 3, NEXT = 5, BACK = 2;

export class Watchdog {
  private since: number | null = null;
  private stage = 0;
  private heardSince: number | null = null;
  private armed = false;
  /** For rehearsal reports: the longest unplanned silence, all of it together, and the rescues. */
  longest = 0;
  total = 0;
  rescues = 0;
  constructor(private e: Ears) {}

  reset() { this.since = null; this.stage = 0; this.armed = false; this.longest = this.total = this.rescues = 0; }

  step() {
    const e = this.e, now = e.now(), want = e.expect(), lvl = e.level();
    if (want !== 'music') { this.close(now); this.stage = 0; this.armed = want === 'quiet' ? this.armed : false; return; }
    // Nothing counts until the set has been heard once, so loading the first song is not a silence.
    if (!this.armed) { if (lvl >= QUIET) this.armed = true; return; }
    if (e.backupOn()) {
      // The decks are back: fade the backup out once they have played for a moment.
      if (e.decksHeard()) { this.heardSince ??= now; if (now - this.heardSince >= BACK) { e.backup(false); this.heardSince = null; e.tell('ok', 'The decks are playing again, so the backup music faded out.'); } }
      else this.heardSince = null;
    }
    if (lvl >= QUIET) { this.close(now); this.stage = 0; return; }
    this.since ??= now;
    const gap = now - this.since;
    if (gap >= WAIT && this.stage === 0) {
      this.stage = 1; this.rescues++;
      if (e.startDeck()) e.tell('warn', 'Silence for ' + WAIT + ' seconds: started the next song.');
      else { this.stage = 2; e.backup(true); e.tell('error', 'Silence for ' + WAIT + ' seconds: playing the backup music.'); }
    } else if (gap >= NEXT && this.stage === 1) {
      this.stage = 2; e.backup(true); e.tell('error', 'Still silent: playing the backup music.');
    }
  }

  private close(now: number) {
    if (this.since === null) return;
    const gap = now - this.since; this.since = null;
    if (gap > 0.5) { this.total += gap; this.longest = Math.max(this.longest, gap); }
  }
}
