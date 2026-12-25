import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Autopilot, due, type Hands, type PlaySet, type SetSong } from './autopilot';
import type { Transition } from './transition';
import type { DeckId } from './types';

const song = (i: number, bpm = 120 + (i % 5), duration = 180): SetSong => ({ id: 's' + i, rel: 'S' + i + '.mp3', title: 'Song ' + i, artist: 'A' + i, duration, bpm, key: null });

/** A pretend console: decks that play in time, and plans that run their play and pause steps on the beat. */
class Desk implements Hands {
  t = 0; wall = 20 * 60; loads: string[] = []; bad = new Set<string>(); runs: Transition[] = []; said: string[] = [];
  frozen: DeckId | null = null;
  decks: Record<DeckId, { s: SetSong | null; on: boolean; pos: number }> = { a: { s: null, on: false, pos: 0 }, b: { s: null, on: false, pos: 0 } };
  plan: { t: Transition; t0: number; bpm: number; i: number; end: number } | null = null;
  silent = 0; longest = 0; started = false;
  now() { return this.t; }
  minutes() { return this.wall; }
  deck(d: DeckId) {
    const k = this.decks[d], bpm = k.s?.bpm ?? 120, dur = k.s?.duration ?? 0;
    return { d, on: k.on, song: k.s?.id ?? null, beat: k.pos * bpm / 60, endBeat: dur * bpm / 60, facts: { d, bpm, tempo: 0, sure: true, dropPad: false } };
  }
  load(d: DeckId, s: SetSong) {
    this.loads.push(s.id);
    if (this.decks[d].on) return Promise.resolve(false);
    if (this.bad.has(s.id)) return Promise.resolve(false);
    this.decks[d] = { s, on: false, pos: 0 }; return Promise.resolve(true);
  }
  run(t: Transition) {
    const lead = (['a', 'b'] as const).find((d) => this.decks[d].on), bpm = lead ? this.decks[lead].s!.bpm! : 120;
    this.runs.push(t); this.plan = { t, t0: this.t, bpm, i: 0, end: t.plan.steps.reduce((m, s) => Math.max(m, s.beat + (s.over ?? 0)), 0) };
  }
  moving() { return !!this.plan; }
  say(text: string) { this.said.push(text); }
  seeks = 0;
  seek(d: DeckId, beat: number) { const k = this.decks[d]; k.pos = beat * 60 / (k.s?.bpm ?? 120); this.seeks++; }
  async tick(dt: number) {
    this.t += dt; this.wall += dt / 60;
    for (const [d, k] of Object.entries(this.decks)) if (k.on && d !== this.frozen) { k.pos += dt; if (k.s && k.pos >= k.s.duration!) k.on = false; }
    const p = this.plan;
    if (p) {
      const b = (this.t - p.t0) * p.bpm / 60;
      while (p.i < p.t.plan.steps.length && p.t.plan.steps[p.i].beat <= b) {
        const s = p.t.plan.steps[p.i++];
        if (s.do === 'play' || s.do === 'pad') this.decks[s.deck!].on = true;
        if (s.do === 'pause') this.decks[s.deck!].on = false;
      }
      if (b >= p.end) this.plan = null;
    }
    const heard = this.decks.a.on || this.decks.b.on;
    if (heard) this.started = true;
    this.silent = heard || !this.started ? 0 : this.silent + dt; this.longest = Math.max(this.longest, this.silent);
    await Promise.resolve();
  }
}

async function play(ap: Autopilot, desk: Desk, seconds: number) { for (let i = 0; i < seconds * 20; i++) { ap.step(); await desk.tick(0.05); } }

test('a set of 20 songs plays from start to end with nobody touching it', async () => {
  const desk = new Desk(), songs = Array.from({ length: 20 }, (_, i) => song(i)); desk.bad.add('s7');
  const set: PlaySet = { name: 'Party', backup: [], sections: [{ id: 'main', start: 'after', order: 'list', songs, blendBeats: 32 }] };
  const ap = new Autopilot(desk); ap.start(set);
  await play(ap, desk, 20 * 170);
  const want = songs.map((s) => s.id).filter((id) => id !== 's7');
  assert.deepEqual(ap.played.slice(0, 19), want, 'every song in order, skipping the broken one');
  assert.deepEqual([...ap.failed], ['s7']);
  assert.ok(desk.longest < 0.5, 'no gap, longest silence ' + desk.longest);
  assert.ok(desk.runs.slice(1).every((t) => t.kind === 'blend'), 'close tempos blend');
});

test('pausing and resuming never stops the music', async () => {
  const desk = new Desk(), songs = Array.from({ length: 4 }, (_, i) => song(i));
  const ap = new Autopilot(desk); ap.start({ name: 'x', backup: [], sections: [{ id: 'main', start: 'after', order: 'list', songs }] });
  await play(ap, desk, 30); ap.pause(); assert.equal(ap.state, 'paused');
  await play(ap, desk, 30); assert.ok(desk.decks.a.on || desk.decks.b.on, 'still playing while paused');
  const runs = desk.runs.length; await play(ap, desk, 200); assert.equal(desk.runs.length, runs, 'no mixes while paused');
  desk.longest = desk.silent = 0; ap.resume(); await play(ap, desk, 400);
  assert.ok(desk.runs.length > runs, 'mixes again after resume'); assert.ok(desk.longest < 3, 'the ended song was followed quickly: ' + desk.longest);
});

test('a song with a far tempo fades, and skip brings the mix forward', async () => {
  const desk = new Desk(), songs = [song(0, 124, 300), song(1, 90, 300)];
  const ap = new Autopilot(desk); ap.start({ name: 'x', backup: [], sections: [{ id: 'main', start: 'after', order: 'list', songs }] });
  await play(ap, desk, 20); ap.skip(); await play(ap, desk, 20);
  assert.equal(desk.runs[1].kind, 'fade'); assert.equal(ap.cur?.song.id, 's1');
});

test('sections follow on, wait for a manual start, and a special song plays to the end', async () => {
  const desk = new Desk();
  const set: PlaySet = { name: 'Wedding', backup: [], sections: [
    { id: 'arrival', start: 'after', order: 'list', songs: [song(0, 120, 60), song(1, 121, 60)] },
    { id: 'first-dance', start: 'manual', order: 'list', songs: [song(2, 70, 60)], mix: 'none' },
    { id: 'dancing', start: 'after', order: 'list', songs: [song(3, 126, 60), song(4, 127, 60)] },
  ] };
  const ap = new Autopilot(desk); ap.start(set);
  await play(ap, desk, 200);
  assert.ok(!ap.played.includes('s2'), 'the manual section waits');
  assert.ok(ap.played.filter((x) => x === 's0' || x === 's1').length >= 3, 'arrival plays again while it waits');
  assert.ok(ap.section('first-dance'));
  await play(ap, desk, 60);
  assert.equal(ap.cur?.song.id, 's2');
  const runs = desk.runs.length;
  await play(ap, desk, 80);
  assert.equal(ap.cur?.song.id, 's3', 'dancing follows the first dance');
  assert.equal(desk.runs[runs].reason, 'Starts the next song.', 'the first dance played to its end before dancing started');
});

test('a section with a start time takes over when its time comes', async () => {
  const desk = new Desk(); desk.wall = 18 * 60 + 58;
  const ap = new Autopilot(desk);
  ap.start({ name: 'x', backup: [], sections: [
    { id: 'early', start: 'time', from: '18:30', order: 'list', songs: [song(0), song(1), song(2), song(3)] },
    { id: 'late', start: 'time', from: '19:00', order: 'list', songs: [song(5), song(6)] },
  ] });
  await play(ap, desk, 400);
  assert.ok(ap.played.includes('s5'), ap.played.join());
  assert.ok(!ap.played.includes('s3'));
});

test('times after midnight', () => {
  assert.ok(due('00:30', 40, '22:00')); assert.ok(!due('00:30', 23 * 60, '22:00')); assert.ok(due('19:00', 19 * 60));
});

test('the queue can be changed during a set without a gap', async () => {
  const desk = new Desk(), songs = Array.from({ length: 8 }, (_, i) => song(i));
  const ap = new Autopilot(desk); ap.start({ name: 'x', backup: [], sections: [{ id: 'main', start: 'after', order: 'list', songs }] });
  await play(ap, desk, 20);
  assert.deepEqual(ap.upcoming(4).map((u) => u.song.id), ['s1', 's2', 's3', 's4']);
  assert.ok(ap.upcoming()[0].loaded);
  ap.move('s5', 0); await play(ap, desk, 2);
  assert.equal(ap.next?.song.id, 's5', 'the waiting song was swapped while there was time');
  ap.skipSong('s2'); ap.lock('s4');
  assert.deepEqual(ap.upcoming(4).map((u) => u.song.id), ['s5', 's1', 's3', 's4']);
  assert.ok(ap.upcoming(4)[3].locked);
  await play(ap, desk, 800);
  assert.deepEqual(ap.played.slice(0, 6), ['s0', 's5', 's1', 's3', 's4', 's6']);
  assert.ok(desk.longest < 0.5, String(desk.longest));
});

test('a deck that stops moving is treated as stopped, and the next song starts', async () => {
  const desk = new Desk(), songs = Array.from({ length: 4 }, (_, i) => song(i));
  const ap = new Autopilot(desk); ap.start({ name: 'x', backup: [], sections: [{ id: 'main', start: 'after', order: 'list', songs }] });
  await play(ap, desk, 20); const d = ap.cur!.d; desk.frozen = d;
  await play(ap, desk, 6);
  assert.equal(ap.cur?.song.id, 's1'); assert.equal(desk.decks[d].on, false, 'the frozen deck was stopped');
  assert.match(desk.said.join(' '), /stopped moving/);
});

test('pausing for a while and resuming is not mistaken for a stuck deck', async () => {
  const desk = new Desk(), songs = Array.from({ length: 4 }, (_, i) => song(i));
  const ap = new Autopilot(desk); ap.start({ name: 'x', backup: [], sections: [{ id: 'main', start: 'after', order: 'list', songs }] });
  await play(ap, desk, 20); ap.pause(); const d = ap.cur!.d; desk.decks[d].on = false; await play(ap, desk, 30);
  desk.decks[d].on = true; ap.resume(); await play(ap, desk, 3);
  assert.equal(ap.cur?.song.id, 's0');
});

test('a rehearsal jumps to just before each mix, and every mix still happens', async () => {
  const desk = new Desk(), songs = Array.from({ length: 6 }, (_, i) => song(i));
  const ap = new Autopilot(desk); ap.rehearse = true;
  ap.start({ name: 'x', backup: [], sections: [{ id: 'main', start: 'after', order: 'list', songs }] });
  await play(ap, desk, 6 * 70); // the songs are 3 minutes long, so a full play would take 18
  assert.deepEqual(ap.played.slice(0, 6), ['s0', 's1', 's2', 's3', 's4', 's5']);
  assert.ok(desk.seeks >= 5, 'jumped ' + desk.seeks);
  assert.ok(desk.runs.length >= 5, 'mixes ' + desk.runs.length);
  assert.ok(desk.longest < 0.5, String(desk.longest));
});
