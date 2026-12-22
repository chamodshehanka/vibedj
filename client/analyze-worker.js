import { findBeat, outline } from './analysis.js';
import { findDrops } from './brain.js';
// Gets a song's channels, works out tempo, first beat, waveform and drops, then hands the channels back without copying.
self.onmessage = (e) => {
  const { L, R, sr, job } = e.data;
  try {
    let mix = L;
    if (R) { mix = new Float32Array(L.length); for (let i = 0; i < L.length; i++) mix[i] = (L[i] + R[i]) / 2; }
    const beat = findBeat(mix, sr), map = outline(L, sr), drops = findDrops(map, beat.bpm, beat.first);
    const move = [L.buffer, map.lo.buffer, map.mi.buffer, map.hi.buffer]; if (R) move.push(R.buffer);
    self.postMessage({ job, L, R, beat, map, drops }, move);
  } catch (err) { const move = [L.buffer]; if (R) move.push(R.buffer); self.postMessage({ job, L, R, error: String(err) }, move); }
};
