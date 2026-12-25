// Gets a song's channels, works out tempo, first beat, waveform and drops, then hands the channels back without copying.
import { findBeat, loudness, outline } from './analysis';
import { findDrops } from './brain';
import type { AnalyzeJob } from './types';

const scope = self as unknown as { onmessage: ((e: MessageEvent<AnalyzeJob>) => void) | null; postMessage(m: unknown, transfer: Transferable[]): void };

scope.onmessage = (e) => {
  const { L, R, sr, job } = e.data;
  try {
    let mix = L;
    if (R) { mix = new Float32Array(L.length); for (let i = 0; i < L.length; i++) mix[i] = (L[i] + R[i]) / 2; }
    const beat = findBeat(mix, sr), map = outline(L, sr), drops = findDrops(map, beat.bpm, beat.first), loud = loudness(L, R, sr);
    const move: Transferable[] = [L.buffer, map.lo.buffer, map.mi.buffer, map.hi.buffer]; if (R) move.push(R.buffer);
    scope.postMessage({ job, L, R, beat, map, drops, loud }, move);
  } catch (err) {
    const move: Transferable[] = [L.buffer]; if (R) move.push(R.buffer);
    scope.postMessage({ job, L, R, error: String(err) }, move);
  }
};
