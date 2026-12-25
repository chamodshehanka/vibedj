// Autopilot plays a whole set by itself: while one deck plays it loads the next song on the other, mixes on a phrase
// before the song runs out, then does it again. It needs no AI and no internet. A person always wins: touching a
// control takes it back, and pausing autopilot never stops the music.
import { chooseTransition, type DeckFacts, type Mix, type Transition, type Vibe } from './transition';
import type { DeckId, Step } from './types';

/** A song of a set, as the server finds it in the music folder. */
export interface SetSong { id: string; rel: string; title: string; artist: string; duration: number | null; bpm: number | null; key: string | null }
export interface SetPart {
  id: string;
  start: 'after' | 'manual' | 'time';
  from?: string;
  songs: SetSong[];
  order: 'list' | 'auto';
  vibe?: Vibe;
  blendBeats?: number;
  mix?: Mix;
  votes?: boolean;
}
export interface PlaySet {
  /** Opens a crowd vote by itself every so many songs. */
  votes?: { every: number; seconds: number }; name: string; sections: SetPart[]; backup: SetSong[] }

/** A deck as autopilot sees it. Beats count from the song's first downbeat. */
export interface DeckNow { d: DeckId; on: boolean; song: string | null; beat: number; endBeat: number; facts: DeckFacts }

/** What autopilot can do on the console. The console gives the real ones; tests give fakes. */
export interface Hands {
  /** Seconds on the audio clock. */
  now(): number;
  /** Minutes after midnight on the wall clock, for sections with a start time. */
  minutes(): number;
  deck(d: DeckId): DeckNow;
  load(d: DeckId, s: SetSong): Promise<boolean>;
  /** Runs a transition plan on the console. */
  run(t: Transition): void;
  /** True while a plan is waiting or running. */
  moving(): boolean;
  say(text: string): void;
  /** Moves a deck to a beat. Only rehearsals use it. */
  seek?(d: DeckId, beat: number): void;
}

/** Picks the next song of a section. The default plays them in the order of the set. */
export type Picker = (part: SetPart, choices: SetSong[], played: string[], playing: SetSong | null) => { song: SetSong; reason: string } | null;
export const inOrder: Picker = (_p, choices) => (choices.length ? { song: choices[0], reason: 'next in the set' } : null);

export interface Status {
  state: 'off' | 'on' | 'paused';
  set: string | null;
  section: string | null;
  song: SetSong | null;
  deck: DeckId | null;
  next: SetSong | null;
  nextSection: string | null;
  reason: string;
  /** Beats of the playing song until the mix starts, or null when it is not known yet. */
  mixIn: number | null;
  transition: string | null;
  played: number;
  left: number;
  failed: string[];
  note: string;
  /** The set's sections, for the remote's buttons. */
  sections: { id: string; start: SetPart['start'] }[];
}

const other = (d: DeckId): DeckId => (d === 'a' ? 'b' : 'a');
/** The mix starts on a 16-beat phrase, with 8 beats to spare before the song runs out. */
const PHRASE = 16, SPARE = 8, GAP = 2, STUCK = 4;
/** In a rehearsal, how many beats of each song play before its mix: about 30 seconds. */
export const LEAD = 64;

interface Slot { d: DeckId; song: SetSong; part: number }

export class Autopilot {
  state: 'off' | 'on' | 'paused' = 'off';
  set: PlaySet | null = null;
  /** The section the next song comes from. */
  part = 0;
  cur: Slot | null = null;
  next: (Slot & { t?: Transition; mixAt?: number }) | null = null;
  played: string[] = [];
  failed = new Set<string>();
  reason = '';
  note = '';
  private loading = false;
  /** Songs the DJ moved, in the order they want them, and songs they skipped or locked. */
  front: string[] = [];
  skipped = new Set<string>();
  locked = new Set<string>();
  private after: (() => void) | null = null;
  private forced = false;
  private forcedAt = -1;
  private wanted: number | null = null;
  private stoppedAt: number | null = null;
  private lastBeat = -1;
  private movedAt = 0;
  private stuckTold = false;
  /** A lean on the next mix, such as from a crowd vote: building asks for a drop or a build. */
  lean: () => { vibe: Vibe; drop: boolean } | null = () => null;
  /** A rehearsal jumps to just before each mix, so a whole set's transitions can be heard in minutes. */
  rehearse = false;
  private jumped: string | null = null;
  onChange: () => void = () => {};

  constructor(private h: Hands, public pick: Picker = inOrder) {}

  /** Starts a set from its first section, or carries on with whatever is playing. */
  start(set: PlaySet, section = 0, played: string[] = []) {
    this.set = set; this.part = Math.max(0, Math.min(set.sections.length - 1, section)); this.played = [...played]; this.failed.clear();
    this.cur = null; this.next = null; this.after = null; this.forced = false; this.front = []; this.skipped.clear(); this.locked.clear(); this.forcedAt = -1; this.wanted = null; this.stoppedAt = null;
    this.state = 'on'; this.adopt(); this.tell('Autopilot is playing ' + (set.name || 'the set') + '.');
  }
  /** Stops deciding. The music keeps playing. */
  pause(why = 'Autopilot paused. The music keeps playing.') { if (this.state !== 'on') return; this.state = 'paused'; this.tell(why); }
  resume() { if (this.state !== 'paused') return; this.state = 'on'; this.adopt(); this.tell('Autopilot is back on.'); }
  stop() { this.state = 'off'; this.set = null; this.cur = this.next = null; this.after = null; this.tell('Autopilot is off.'); }
  /** Brings the next mix forward to the next bar. */
  skip() { if (this.state !== 'on') return; this.forced = true; this.forcedAt = this.h.now(); if (this.next) this.next.t = undefined; this.tell('Mixing into the next song soon.'); }
  /** Moves to a section by its id, at the next phrase: used to start a section by hand. */
  section(id: string): boolean {
    const i = this.set ? this.set.sections.findIndex((s) => s.id === id) : -1; if (i < 0) return false;
    this.wanted = i; this.forced = true; this.forcedAt = this.h.now();
    // A song already waiting from another section is put back.
    if (this.next && this.next.part !== i && !this.after) this.next = null;
    this.tell('Starting ' + id + ' at the next phrase.'); return true;
  }

  /** The next n songs as things stand, with their sections. The first is the one already waiting, if any. */
  upcoming(n = 8): { song: SetSong; section: string; locked: boolean; loaded: boolean }[] {
    if (!this.set) return [];
    const s = this.set, out: { song: SetSong; section: string; locked: boolean; loaded: boolean }[] = [], played = [...this.played];
    let playing = this.cur ? this.cur.song : null, part = this.part;
    if (this.next) { out.push({ song: this.next.song, section: s.sections[this.next.part].id, locked: this.locked.has(this.next.song.id), loaded: true }); played.push(this.next.song.id); playing = this.next.song; part = this.next.part; }
    while (out.length < n) {
      const got = this.choose(played, playing, part); if (!got || out.some((o) => o.song.id === got.song.id)) break;
      out.push({ song: got.song, section: s.sections[got.part].id, locked: this.locked.has(got.song.id), loaded: false });
      played.push(got.song.id); playing = got.song; part = got.part;
    }
    return out;
  }
  /** Puts the queue in the order given by song ids. The song already loaded is swapped only if there is time. */
  reorder(ids: string[]) {
    this.front = ids.filter((id, i) => ids.indexOf(id) === i);
    this.swap(); this.onChange();
  }
  /** Moves one song in the queue to a new place. */
  move(id: string, to: number) {
    const ids = this.upcoming(50).map((u) => u.song.id).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(ids.length, to)), 0, id); this.reorder(ids);
  }
  /** Leaves a song out of this set. */
  skipSong(id: string) { this.skipped.add(id); this.front = this.front.filter((x) => x !== id); this.swap(); this.onChange(); }
  /** Keeps a song where it is in the queue, whatever picks the songs. */
  lock(id: string, on = true) {
    if (on) { const ids = this.upcoming(50).map((u) => u.song.id), at = ids.indexOf(id); if (at >= 0) this.front = ids.slice(0, at + 1).concat(this.front.filter((x) => !ids.slice(0, at + 1).includes(x))); this.locked.add(id); }
    else this.locked.delete(id);
    this.onChange();
  }
  /** After the queue changed: a waiting song that is no longer next is put back, unless its mix is about to start. */
  private swap() {
    const n = this.next; if (!n || this.after) return;
    const c = this.cur ? this.h.deck(this.cur.d) : null, soon = c && n.mixAt !== undefined && n.mixAt - c.beat < 16;
    const want = this.choose(this.played, this.cur ? this.cur.song : null);
    if (this.skipped.has(n.song.id) ? !soon : want && want.song.id !== n.song.id && !soon) this.next = null;
  }

  /** For the silence watchdog: start the song waiting on the other deck now. False when there is none. */
  rescue(): boolean {
    if (this.state !== 'on' || !this.next || this.after || this.loading) return false;
    this.mix(this.kickoff(this.next.d)); return true;
  }

  /** Called many times a second. Cheap when nothing needs doing. */
  step() {
    if (this.state !== 'on' || !this.set || this.loading) return;
    const h = this.h;
    if (this.after) { if (!h.moving()) { const f = this.after; this.after = null; f(); this.onChange(); } return; }
    if (!this.cur) { this.begin(); return; }
    const c = h.deck(this.cur.d), o = h.deck(other(this.cur.d));
    // A deck that says it plays but hasn't moved for a few seconds has failed: treat it as stopped.
    if (c.on && Math.abs(c.beat - this.lastBeat) > 0.01) { this.lastBeat = c.beat; this.movedAt = h.now(); }
    const stuck = c.on && h.now() - this.movedAt > STUCK;
    if (stuck && !this.stuckTold) { this.stuckTold = true; this.tell('Deck ' + c.d.toUpperCase() + ' stopped moving, so autopilot moves on.'); }
    if (!stuck) this.stuckTold = false;
    if (!c.on || stuck) {
      // The DJ moved to the other deck by hand: follow them.
      if (o.on && !stuck) { this.adopt(); return; }
      this.stoppedAt ??= h.now();
      // The song has ended. A planned stop waits a moment; anything else starts the next song straight away.
      if (this.next) { if (this.next.t?.kind !== 'none' || h.now() - this.stoppedAt >= GAP) this.mix(this.kickoff(this.next.d)); }
      else this.prepare();
      return;
    }
    this.stoppedAt = null;
    if (!this.next) { if (!o.on) this.prepare(); return; }
    if (o.on) return; // Someone started the next deck by hand. Wait for one of them to stop.
    const t = this.next.t ??= this.transition(this.forced);
    if (this.rehearse && h.seek && this.jumped !== this.cur.song.id && this.next.mixAt === undefined && !this.forced) {
      this.jumped = this.cur.song.id;
      const target = (t.kind === 'none' ? c.endBeat : Math.floor((c.endBeat - t.beats - SPARE) / PHRASE) * PHRASE) - LEAD;
      if (target > c.beat + 8) { h.seek(this.cur.d, target); this.lastBeat = -1; this.movedAt = h.now(); return; }
    }
    if (t.kind === 'none') return; // Plays to the end, then the next song starts after a short gap.
    if (this.next.mixAt === undefined) {
      const at = Math.floor((c.endBeat - t.beats - SPARE) / PHRASE) * PHRASE;
      this.next.mixAt = this.forced ? c.beat : Math.max(at, c.beat); this.onChange();
    }
    if (this.forced) this.next.mixAt = Math.min(this.next.mixAt, c.beat);
    if (c.beat >= this.next.mixAt - 1) this.mix(t);
  }

  status(): Status {
    const s = this.set, p = s ? s.sections[this.cur ? this.cur.part : this.part] : null, n = this.next, c = this.cur ? this.h.deck(this.cur.d) : null;
    return {
      state: this.state, set: s ? s.name : null, section: p ? p.id : null, song: this.cur ? this.cur.song : null, deck: this.cur ? this.cur.d : null,
      next: n ? n.song : null, nextSection: n && s ? s.sections[n.part].id : null, reason: this.reason,
      mixIn: n && n.mixAt !== undefined && c ? Math.max(0, n.mixAt - c.beat) : null, transition: n && n.t ? n.t.reason : null,
      played: this.played.length, left: s ? s.sections.slice(this.part).reduce((m, x) => m + x.songs.filter((y) => !this.played.includes(y.id)).length, 0) : 0,
      failed: [...this.failed], note: this.note, sections: s ? s.sections.map((x) => ({ id: x.id, start: x.start })) : [],
    };
  }

  private tell(t: string) { this.note = t; this.h.say(t); this.onChange(); }

  /** Takes whatever is playing as the current song. */
  private adopt() {
    const a = this.h.deck('a'), b = this.h.deck('b'), on = a.on && b.on ? null : a.on ? a : b.on ? b : null;
    this.next = null; this.after = null; this.lastBeat = -1; this.movedAt = this.h.now();
    if (!on) { this.cur = null; return; }
    const song = this.find(on.song);
    this.cur = { d: on.d, song: song ? song.song : { id: on.song || '', rel: '', title: 'the song on deck ' + on.d.toUpperCase(), artist: '', duration: null, bpm: null, key: null }, part: song ? song.part : this.part };
    if (song && !this.played.includes(song.song.id)) this.played.push(song.song.id);
  }
  private find(id: string | null) {
    if (!id || !this.set) return null;
    for (let i = 0; i < this.set.sections.length; i++) { const s = this.set.sections[i].songs.find((x) => x.id === id); if (s) return { song: s, part: i }; }
    return null;
  }

  /** The next song to play, and its section. Moves to the next section when one runs out of songs. */
  private choose(played = this.played, playing: SetSong | null = this.cur ? this.cur.song : null, from = this.part): { song: SetSong; part: number; reason: string } | null {
    const s = this.set!; let i = from;
    if (this.wanted !== null) i = this.wanted;
    else {
      // A section with a start time takes over once its time has come.
      const now = this.h.minutes();
      for (let j = s.sections.length - 1; j > i; j--) { const x = s.sections[j]; if (x.start === 'time' && x.from && due(x.from, now, s.sections[i].from)) { i = j; break; } }
    }
    const ok = (x: SetSong) => !this.failed.has(x.id) && !this.skipped.has(x.id) && x.id !== (playing && playing.id);
    for (let j = i; j < s.sections.length; j++) {
      const p = s.sections[j], fresh = p.songs.filter((x) => ok(x) && !played.includes(x.id));
      // Songs the DJ put in order come first, in that order.
      const first = this.front.map((id) => fresh.find((x) => x.id === id)).find((x) => x);
      const got = first ? { song: first, reason: this.locked.has(first.id) ? 'locked in place by the DJ' : 'put in order by the DJ' } : fresh.length ? this.pick(p, fresh, played, playing) : null;
      if (got) return { ...got, part: j };
      // Out of songs: go on to the next section if it follows by itself. Otherwise play this one again, oldest first.
      const n = s.sections[j + 1];
      if (n && n.start === 'after' && this.wanted === null) continue;
      const again = p.songs.filter(ok).sort((x, y) => played.lastIndexOf(x.id) - played.lastIndexOf(y.id));
      if (again.length) return { song: again[0], part: j, reason: 'the section has played every song, so it plays them again' };
      return null;
    }
    return null;
  }

  /** Loads the next song on the free deck. A song that fails is skipped, and the next one is tried right away. */
  private prepare() {
    const got = this.choose(); if (!got) { if (!this.note.startsWith('No song')) this.tell('No song left that can play.'); return; }
    const d = this.cur ? other(this.cur.d) : 'a';
    this.loading = true;
    void this.h.load(d, got.song).then((ok) => {
      this.loading = false;
      if (this.state === 'off') return;
      if (!ok) { this.failed.add(got.song.id); this.tell('Skipped ' + got.song.title + ': it would not load.'); return; }
      this.next = { d, song: got.song, part: got.part }; this.reason = got.reason; this.onChange();
    }, () => { this.loading = false; this.failed.add(got.song.id); });
  }

  /** Nothing is playing yet: load the first song and start it. */
  private begin() {
    if (!this.next) { this.prepare(); return; }
    this.mix(this.kickoff(this.next.d));
  }
  /** Starts deck d at full volume with the crossfader on its side, with nothing to mix from. */
  private kickoff(d: DeckId): Transition {
    const steps: Step[] = [
      { do: 'set', key: 'xf', to: d === 'a' ? 0 : 1, beat: 0 }, { do: 'set', key: `${d}.vol`, to: 0.85, beat: 0 }, { do: 'set', key: `${d}.low`, to: 0.5, beat: 0 },
      { do: 'set', key: `${d}.tempo`, to: 0, beat: 0 }, { do: 'play', deck: d, beat: 0 },
      // The other deck has ended, or failed: make sure it is stopped.
      { do: 'pause', deck: other(d), beat: 0 },
    ];
    return { kind: 'none', beats: 0, reason: 'Starts the next song.', plan: { say: 'Starting the next song.', wait: false, steps } };
  }

  private transition(now: boolean): Transition {
    const s = this.set!, n = this.next!, c = this.cur!, rules = s.sections[n.part], from = s.sections[c.part];
    const l = rules.votes === false ? null : this.lean(), mix = from.mix === 'none' && rules.mix !== 'none' ? 'none' : rules.mix;
    const t = chooseTransition(this.h.deck(c.d).facts, this.h.deck(n.d).facts, { ...rules, vibe: l ? l.vibe : rules.vibe, mix: l?.drop && mix !== 'none' ? 'drop' : mix });
    // Asked to move on now: a song that would play to its end fades out instead.
    return now && t.kind === 'none' && this.h.deck(c.d).on ? chooseTransition(this.h.deck(c.d).facts, this.h.deck(n.d).facts, { mix: 'fade' }) : t;
  }

  private mix(t: Transition) {
    const n = this.next!, started = this.h.now(); this.h.run(t);
    this.after = () => {
      this.cur = { d: n.d, song: n.song, part: n.part }; this.next = null; this.part = n.part; this.stoppedAt = null; this.movedAt = this.h.now(); this.lastBeat = -1;
      // A request to move on made during this mix is for the next one.
      if (this.forcedAt <= started) this.forced = false;
      if (this.wanted === n.part) this.wanted = null;
      if (this.played.at(-1) !== n.song.id) this.played.push(n.song.id);
      this.front = this.front.filter((x) => x !== n.song.id);
      this.note = 'Playing ' + n.song.title + '.';
    };
  }
}

/** Whether a section starting at `from` has started by `now`, both in minutes after midnight, with the section before
 *  starting at `since`. A time before `since` means after midnight. */
export function due(from: string, now: number, since?: string): boolean {
  const m = (t: string) => { const [h, mm] = t.split(':').map(Number); return h * 60 + mm; };
  const at = m(from), base = since ? m(since) : null;
  if (base === null) return now >= at;
  const span = (at - base + 1440) % 1440, gone = (now - base + 1440) % 1440;
  return gone >= span;
}
