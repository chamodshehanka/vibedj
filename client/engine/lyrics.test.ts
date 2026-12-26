import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findMatches, lineAt, nextAfter, tokens } from './lyrics';

const A = [
  { t: 10, text: 'I see you in the crowd' },
  { t: 14, text: 'Come closer, come closer (yeah)' },
  { t: 18, text: '' },
  { t: 40, text: 'Oh oh oh yeah' },
  { t: 60, text: 'Come closer, come closer' },
];
const B = [
  { t: 5, text: 'Lights go down' },
  { t: 30, text: "Baby come closer to me" },
  { t: 33, text: 'Oh oh oh yeah' },
  { t: 50, text: 'Lights go down tonight' },
];

test('tokens spread words over the line and skip backing vocals', () => {
  const t = tokens(A).filter((x) => x.line === 1);
  assert.deepEqual(t.map((x) => x.w), ['come', 'closer', 'come', 'closer']);
  assert.equal(t[0].t, 14); assert.ok(t[2].t > 14 && t[2].t < 18); assert.ok(t[0].first && !t[1].first);
});

test('finds shared phrases, with each time they are sung', () => {
  const m = findMatches(A, B);
  const cc = m.find((x) => x.phrase === 'come closer');
  assert.ok(cc, JSON.stringify(m));
  assert.equal(cc.a.length, 4); assert.equal(cc.b.length, 1); assert.ok(cc.b[0] > 30 && cc.b[0] < 31);
  assert.ok(!m.some((x) => x.phrase.startsWith('oh')), 'fillers are no match');
  assert.ok(!findMatches(A, [{ t: 1, text: 'lights go down' }]).length);
});

test('a whole shared line ranks first', () => {
  const m = findMatches([{ t: 1, text: 'Lights go down tonight' }, { t: 9, text: 'baby come closer now' }], B);
  assert.equal(m[0].phrase, 'lights go down tonight'); assert.ok(m[0].whole);
  // B also sings "lights go down" alone at 5 s, so the shorter phrase stays for that place.
  assert.ok(m.some((x) => x.phrase === 'lights go down'), 'a shorter match sung elsewhere stays');
  const only = findMatches([{ t: 1, text: 'Lights go down tonight' }], [{ t: 50, text: 'Lights go down tonight' }]);
  assert.deepEqual(only.map((x) => x.phrase), ['lights go down tonight'], 'a part of a longer match at the same times is left out');
});

test('backing vocals in brackets are left out of word-timed lines', () => {
  const t = tokens([{ t: 2, text: 'Come (closer) tonight', words: [{ t: 2, w: 'Come' }, { t: 2.4, w: '(closer)' }, { t: 2.8, w: 'tonight' }] }]);
  assert.deepEqual(t.map((x) => x.w), ['come', 'tonight']);
});

test('words with their own times keep them', () => {
  const t = tokens([{ t: 2, text: 'Come closer', words: [{ t: 2, w: 'Come' }, { t: 2.7, w: 'closer,' }] }]);
  assert.deepEqual(t.map((x) => [x.w, x.t]), [['come', 2], ['closer', 2.7]]);
});

test('lineAt and nextAfter', () => {
  assert.equal(lineAt(A, 15), 'Come closer, come closer (yeah)'); assert.equal(lineAt(A, 1), '');
  assert.equal(nextAfter([1, 5, 9], 5), 9); assert.equal(nextAfter([1], 5), null);
});
