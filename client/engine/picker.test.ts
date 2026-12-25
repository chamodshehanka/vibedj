import { test } from 'node:test';
import assert from 'node:assert/strict';
import { camelot, keyDistance, pickNext, picker } from './picker';
import type { SetPart, SetSong } from './autopilot';

const s = (id: string, bpm: number | null, key: string | null = null, artist = 'A' + id): SetSong => ({ id, rel: id + '.mp3', title: id, artist, duration: 200, bpm, key });
const part = (songs: SetSong[], vibe?: SetPart['vibe']): SetPart => ({ id: 'p', start: 'after', order: 'auto', songs, vibe });

test('keys on the Camelot wheel', () => {
  assert.deepEqual(camelot('8A'), { n: 8, m: 'A' });
  assert.deepEqual(camelot('Am'), { n: 8, m: 'A' });
  assert.deepEqual(camelot('C'), { n: 8, m: 'B' });
  assert.deepEqual(camelot('G'), { n: 9, m: 'B' });
  assert.deepEqual(camelot('F#m'), { n: 11, m: 'A' });
  assert.deepEqual(camelot('Ebm'), { n: 2, m: 'A' });
  assert.equal(camelot('nonsense'), null);
  assert.equal(keyDistance('Am', '8A'), 0);
  assert.equal(keyDistance('Am', 'C'), 1);
  assert.equal(keyDistance('Am', 'Em'), 1);
  assert.equal(keyDistance('Am', 'F#'), 3);
  assert.equal(keyDistance(null, 'C'), null);
});

test('close tempo and a matching key win, and say so', () => {
  const now = s('now', 124, 'Am'), songs = [s('far', 90, 'Am'), s('near', 125, 'F#'), s('best', 125, 'C')];
  const got = pickNext(part([now, ...songs]), songs, ['now'], now)!;
  assert.equal(got.song.id, 'best'); assert.match(got.reason, /close tempo/); assert.match(got.reason, /key/);
});

test('the same artist twice in a row is avoided', () => {
  const now = s('now', 124, null, 'Sam'), songs = [s('same', 124, null, 'Sam'), s('other', 125, null, 'Kim')];
  assert.equal(pickNext(part(songs), songs, ['now'], now)!.song.id, 'other');
});

test('building leans faster and calm leans slower', () => {
  const now = s('now', 124), songs = [s('slower', 122), s('faster', 126)];
  assert.equal(pickNext(part(songs, 'building'), songs, [], now)!.song.id, 'faster');
  assert.equal(pickNext(part(songs, 'calm'), songs, [], now)!.song.id, 'slower');
  assert.equal(pickNext(part(songs, 'calm'), songs, [], now, { vibe: 'building', why: 'the crowd voted Hype' })!.song.id, 'faster');
});

test('songs with nothing known are neutral, and the order is the same every time', () => {
  const songs = [s('c', null), s('a', null), s('b', null)], now = s('now', 120);
  const runs = Array.from({ length: 5 }, () => pickNext(part(songs), [...songs].reverse(), [], now)!.song.id);
  assert.deepEqual(new Set(runs).size, 1); assert.equal(runs[0], 'c', 'ties go to the earlier song in the set');
});

test('list sections keep the set order', () => {
  const songs = [s('x', 90), s('y', 124)], p: SetPart = { ...part(songs), order: 'list' };
  assert.equal(picker()(p, songs, [], s('now', 124))!.song.id, 'x');
});
