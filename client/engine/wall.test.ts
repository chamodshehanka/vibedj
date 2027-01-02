import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRail, layout, Wall } from './wall';

test('rail layout on a 10:3 LED wall', () => {
  const r = cleanRail({ on: true, side: 'right', width: 0.3 });
  const { visuals, rail } = layout(3840, 1152, r);
  assert.equal(visuals.left, 0);
  assert.equal(visuals.width + rail!.width, 3840);
  assert.equal(rail!.left, visuals.width);
  assert.equal(rail!.width, 1152);
  const left = layout(3840, 1152, { ...r, side: 'left' });
  assert.equal(left.rail!.left, 0);
  assert.equal(left.visuals.left, left.rail!.width);
});

test('rail is readable on a 16:9 screen and never takes more than half', () => {
  const { rail } = layout(1280, 720, cleanRail({ on: true, width: 0.2 }));
  assert.ok(rail!.width >= 720 * 0.34 - 1);
  assert.ok(layout(800, 1200, cleanRail({ on: true })).rail!.width <= 400);
  assert.equal(layout(1920, 1080, cleanRail({ on: false })).rail, null);
});

test('cleanRail refuses odd values', () => {
  assert.deepEqual(cleanRail({ on: 'yes', side: 'top', width: 9 }), { on: false, side: 'right', width: 0.4 });
  assert.deepEqual(cleanRail(null), { on: false, side: 'right', width: 0.3 });
});

test('a burst of check-ins comes in one at a time', () => {
  const w = new Wall(5, 1000);
  const p = (i: number) => ({ id: 'x-' + i, name: 'P' + i, at: i });
  w.take({ people: [p(1), p(2), p(3)], removed: [], total: 3 });
  assert.equal(w.count, 0);
  assert.equal(w.next(0)?.name, 'P1');
  assert.equal(w.next(500), null);
  assert.equal(w.count, 1);
  assert.equal(w.next(1000)?.name, 'P2');
  // A repeat and a removal while waiting.
  w.take({ people: [p(2), p(4)], removed: ['x-3'], total: 3 });
  assert.equal(w.next(2000)?.name, 'P4');
  assert.deepEqual(w.shown.map((x) => x.name), ['P4', 'P2', 'P1']);
  w.take({ people: [], removed: ['x-2'], total: 2 });
  assert.deepEqual(w.shown.map((x) => x.name), ['P4', 'P1']);
  assert.equal(w.count, 2);
});

test('a reset shows the newest names at once', () => {
  const w = new Wall(3);
  w.take({ people: [1, 2, 3, 4].map((i) => ({ id: 'y-' + i, name: 'N' + i, at: i })), removed: [], total: 10, reset: true });
  assert.deepEqual(w.shown.map((x) => x.name), ['N4', 'N3', 'N2']);
  assert.equal(w.count, 10);
});

test('a long backlog does not take minutes', () => {
  const w = new Wall(40);
  w.take({ people: Array.from({ length: 100 }, (_, i) => ({ id: 'z-' + i, name: 'Z' + i, at: i })), removed: [], total: 100 });
  assert.equal(w.queue.length, 30);
  assert.equal(w.shown[0].name, 'Z69');
});
