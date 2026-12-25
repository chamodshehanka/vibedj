import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Watchdog, type Ears } from './watchdog';

function room() {
  const r = { t: 0, lvl: 0.3, want: 'music' as 'music' | 'quiet' | 'off', deck: true, decks: true, back: false, told: [] as string[], started: 0 };
  const e: Ears = {
    now: () => r.t, level: () => (r.back ? 0.3 : r.lvl), expect: () => r.want, decksHeard: () => r.decks && r.lvl > 0.01,
    startDeck: () => { if (!r.deck) return false; r.started++; r.lvl = 0.3; return true; }, backup: (on) => { r.back = on; }, backupOn: () => r.back,
    tell: (_k, t) => { r.told.push(t); },
  };
  return { r, w: new Watchdog(e) };
}
const run = (x: ReturnType<typeof room>, secs: number) => { for (let i = 0; i < secs * 10; i++) { x.r.t += 0.1; x.w.step(); } };

test('silence starts the next song within 5 seconds', () => {
  const x = room(); run(x, 2); x.r.lvl = 0; run(x, 3.5);
  assert.equal(x.r.started, 1); assert.equal(x.w.rescues, 1); assert.ok(x.w.longest >= 3 && x.w.longest < 4);
});

test('with no song ready, the backup plays, and fades once the decks are back', () => {
  const x = room(); x.r.deck = false; run(x, 2); x.r.lvl = 0; run(x, 3.5);
  assert.ok(x.r.back); assert.match(x.r.told[0], /backup/);
  x.r.lvl = 0.3; run(x, 3); assert.ok(!x.r.back); assert.match(x.r.told.at(-1)!, /faded out/);
});

test('a deck that claims to play but is silent falls back to the backup', () => {
  const x = room(); run(x, 2); x.r.lvl = 0;
  const e = x.w as unknown as { e: Ears }; e.e.startDeck = () => true; // started, but still nothing comes out
  run(x, 6); assert.ok(x.r.back);
});

test('a pause for a speech stays silent', () => {
  const x = room(); run(x, 2); x.r.want = 'quiet'; x.r.lvl = 0; run(x, 60);
  assert.equal(x.r.started, 0); assert.ok(!x.r.back); assert.equal(x.w.longest, 0);
});

test('loading the first song is not a silence', () => {
  const x = room(); x.r.lvl = 0; run(x, 10); assert.equal(x.w.rescues, 0);
});
