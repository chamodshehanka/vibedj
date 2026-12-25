import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseTransition, tempoGap, type DeckFacts, type Transition } from './transition';
import type { DeckId, Step } from './types';

const deck = (d: DeckId, bpm: number, o: Partial<DeckFacts> = {}): DeckFacts => ({ d, bpm, tempo: 0, sure: true, dropPad: false, ...o });

/** Plays the steps beat by beat and reports, for each beat, whether both decks can be heard. */
function both(t: Transition, from: DeckId): number[] {
  const to: DeckId = from === 'a' ? 'b' : 'a';
  const s = { on: { [from]: true, [to]: false } as Record<DeckId, boolean>, vol: { a: 0.85, b: 0.85 } as Record<DeckId, number>, xf: from === 'a' ? 0 : 1 };
  const ramps: { key: string; from: number; to: number; b: number; n: number }[] = [];
  const read = (key: string) => (key === 'xf' ? s.xf : key.endsWith('.vol') ? s.vol[key[0] as DeckId] : 0);
  const write = (key: string, v: number) => { if (key === 'xf') s.xf = v; else if (key.endsWith('.vol')) s.vol[key[0] as DeckId] = v; };
  const end = t.plan.steps.reduce((m, x) => Math.max(m, x.beat + (x.over ?? 0)), 0) + 2, out: number[] = [];
  let i = 0;
  for (let b = 0; b <= end; b += 0.25) {
    while (i < t.plan.steps.length && t.plan.steps[i].beat <= b) {
      const x: Step = t.plan.steps[i++];
      if (x.do === 'play' || x.do === 'pad') s.on[x.deck!] = true;
      if (x.do === 'pause') s.on[x.deck!] = false;
      if (x.do === 'set' && x.key && x.to != null) { if ((x.over ?? 0) > 0) ramps.push({ key: x.key, from: read(x.key), to: x.to, b: x.beat, n: x.over! }); else write(x.key, x.to); }
    }
    for (const r of ramps) write(r.key, r.from + (r.to - r.from) * Math.min(1, Math.max(0, (b - r.b) / r.n)));
    const heard = (d: DeckId) => s.on[d] && s.vol[d] > 0.05 && (d === 'a' ? s.xf < 0.98 : s.xf > 0.02);
    if (heard('a') && heard('b')) out.push(b);
  }
  return out;
}
const ends = (t: Transition, d: DeckId) => {
  const last = (c: string) => t.plan.steps.filter((s) => s.key === d + '.' + c).at(-1)?.to;
  assert.equal(last('low'), 0.5); assert.equal(last('mid'), 0.5); assert.equal(last('hi'), 0.5); assert.equal(last('filter'), 0.5); assert.equal(last('vol'), 0.85);
  assert.ok(t.plan.steps.some((s) => s.do === 'pause' && s.deck === d) || t.kind === 'none');
  assert.ok(t.plan.steps.some((s) => s.do === 'loop_off' && s.deck === d));
};

test('tempo gap counts half and double time', () => {
  assert.equal(Math.round(tempoGap(128, 64)), 0);
  assert.equal(Math.round(tempoGap(124, 120) * 10) / 10, 3.3);
});

test('close tempos blend with a bass swap and go back to neutral', () => {
  const t = chooseTransition(deck('a', 124), deck('b', 120), { blendBeats: 32 });
  assert.equal(t.kind, 'blend'); assert.equal(t.beats, 32);
  assert.ok(t.plan.steps.some((s) => s.do === 'sync' && s.deck === 'b'));
  assert.ok(t.plan.steps.some((s) => s.key === 'a.low' && s.to === 0 && s.beat === 16));
  assert.ok(t.plan.steps.some((s) => s.key === 'b.tempo' && s.to === 0 && (s.over ?? 0) > 0), 'eases back to its own tempo');
  ends(t, 'a');
});

test('far tempos fade, and the two songs are never heard together', () => {
  const t = chooseTransition(deck('b', 90), deck('a', 128));
  assert.equal(t.kind, 'fade'); assert.match(t.reason, /8%/);
  assert.deepEqual(both(t, 'b'), []);
  ends(t, 'b');
});

test('an unclear beat fades', () => {
  const t = chooseTransition(deck('a', 124), deck('b', 124, { sure: false }));
  assert.equal(t.kind, 'fade'); assert.deepEqual(both(t, 'a'), []);
});

test('a lively section with a drop builds and drops', () => {
  const t = chooseTransition(deck('a', 126), deck('b', 125, { dropPad: true }), { vibe: 'building' });
  assert.equal(t.kind, 'drop');
  assert.ok(t.plan.steps.some((s) => s.do === 'pad' && s.deck === 'b' && s.pad === 3));
  assert.deepEqual(both(t, 'a'), [], 'a drop cuts, it does not overlap');
  ends(t, 'a');
});

test('a drop into a far tempo does not sync', () => {
  const t = chooseTransition(deck('a', 90), deck('b', 128, { dropPad: true }), { mix: 'drop' });
  assert.equal(t.kind, 'drop'); assert.ok(!t.plan.steps.some((s) => s.do === 'sync'));
});

test('special songs play to the end with no mixing', () => {
  const t = chooseTransition(deck('a', 124), deck('b', 124), { mix: 'none' });
  assert.equal(t.kind, 'none'); assert.equal(t.beats, 0); assert.deepEqual(both(t, 'a'), []);
  ends(t, 'a');
});

test('steps are in beat order', () => {
  for (const t of [chooseTransition(deck('a', 124), deck('b', 124)), chooseTransition(deck('a', 80), deck('b', 124))]) {
    const b = t.plan.steps.map((s) => s.beat); assert.deepEqual(b, [...b].sort((x, y) => x - y));
  }
});
