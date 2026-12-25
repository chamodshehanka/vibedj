import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loudness, trimFor } from './analysis';

const sine = (db: number, secs = 5, sr = 48000, hz = 997) => { const a = Math.pow(10, db / 20), x = new Float32Array(sr * secs); for (let i = 0; i < x.length; i++) x[i] = a * Math.sin(2 * Math.PI * hz * i / sr); return x; };

test('a full-scale 997 Hz sine in one channel is about -3 LUFS', () => {
  assert.ok(Math.abs(loudness(sine(0), null, 48000) + 3.01) < 0.2, String(loudness(sine(0), null, 48000)));
  assert.ok(Math.abs(loudness(sine(-20, 5, 44100), null, 44100) + 23.01) < 0.2);
});
test('two channels add up, and silence is -70', () => {
  const x = sine(-20); assert.ok(Math.abs(loudness(x, x.slice(), 48000) + 20) < 0.2);
  assert.equal(loudness(new Float32Array(48000 * 2), null, 48000), -70);
});
test('quiet songs are turned up and loud ones down, within the knob', () => {
  assert.equal(trimFor(-16), 0.5); assert.ok(trimFor(-22) > 0.9); assert.ok(trimFor(-8) < 0.25); assert.equal(trimFor(-40), 1); assert.equal(trimFor(5), 0.15);
});
