// Song analysis. Runs in a background worker so the console never freezes.
import type { Beat, WaveMap } from './types';

/** Tempo and first beat: fold the bass onsets over every candidate tempo and keep the one that stacks up best. */
export function findBeat(L: Float32Array, sr: number): Beat {
  const hop = Math.round(sr / 200), n = Math.floor(L.length / hop), flux = new Float32Array(n);
  let y = 0, z = 0, prev = 0;
  const k = 1 - Math.exp(-6.2832 * 150 / sr);
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) { y += (L[j] - y) * k; z += (y - z) * k; e += z * z; }
    e = Math.log(1 + 400 * Math.sqrt(e / hop)); flux[i] = Math.max(0, e - prev); prev = e;
  }
  const fps = sr / hop, B = 48, bins = new Float32Array(B);
  const score = (bpm: number, from: number, to: number): [number, number] => {
    bins.fill(0); const f = bpm / 60 / fps; let sum = 0, best = 0, at = 0;
    for (let i = from; i < to; i++) { const v = flux[i]; if (v) { const q = i * f; bins[((q - Math.floor(q)) * B) | 0] += v; sum += v; } }
    for (let i = 0; i < B; i++) { const v = bins[i] + 0.7 * (bins[(i + 1) % B] + bins[(i + B - 1) % B]); if (v > best) { best = v; at = i; } }
    return [best / (sum || 1), at];
  };
  const span = Math.min(n, Math.round(60 * fps)), from = Math.floor((n - span) / 2);
  let top = 0, bpm = 120;
  for (let c = 76; c < 168; c += 0.1) {
    const s = score(c, from, from + span), w = s[0] * Math.exp(-Math.pow(Math.log2(c / 122), 2) * 0.35);
    if (w > top) { top = w; bpm = c; }
  }
  let fine: [number, number] = [0, 0], out = bpm;
  const wide = Math.min(n, Math.round(240 * fps));
  for (let c = bpm - 0.15; c <= bpm + 0.15; c += 0.01) { const s = score(c, 0, wide); if (s[0] > fine[0]) { fine = s; out = c; } }
  if (Math.abs(out - Math.round(out)) < 0.04) { out = Math.round(out); fine = score(out, 0, wide); }
  return { bpm: Math.round(out * 100) / 100, first: ((fine[1] + 0.5) / B) * 60 / out, sure: fine[0] > 0.09 };
}

/** Three-band outline of the song for the deck screens, 150 points a second. */
export function outline(L: Float32Array, sr: number): WaveMap {
  const hop = Math.round(sr / 150), n = Math.floor(L.length / hop);
  const lo = new Uint8Array(n), mi = new Uint8Array(n), hi = new Uint8Array(n);
  let a = 0, b = 0, c = 0;
  const k1 = 1 - Math.exp(-6.2832 * 180 / sr), k2 = 1 - Math.exp(-6.2832 * 2500 / sr);
  for (let i = 0; i < n; i++) {
    let x = 0, y = 0, z = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) {
      const v = L[j]; a += (v - a) * k1; c += (a - c) * k1; b += (v - b) * k2;
      x = Math.max(x, Math.abs(c)); y = Math.max(y, Math.abs(b - a)); z = Math.max(z, Math.abs(v - b));
    }
    lo[i] = Math.min(255, x * 330); mi[i] = Math.min(255, y * 300); hi[i] = Math.min(255, z * 300);
  }
  return { lo, mi, hi, n, rate: sr / hop };
}

/** Integrated loudness in LUFS, as in ITU-R BS.1770: K-weighting, 400 ms blocks with 75% overlap, and the absolute
 *  (-70 LUFS) and relative (-10 LU) gates. Good enough to make songs sound equally loud. -70 for silence. */
export function loudness(L: Float32Array, R: Float32Array | null, sr: number): number {
  // The filters from BS.1770, worked out again for this sample rate.
  const shelf = (() => {
    const K = Math.tan(Math.PI * 1681.9744509555319 / sr), Q = 0.7071752369554196, Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
    return [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  })();
  const high = (() => {
    const K = Math.tan(Math.PI * 38.13547087602444 / sr), Q = 0.5003270373238773, a0 = 1 + K / Q + K * K;
    return [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  })();
  const step = Math.round(sr * 0.1), blocks = Math.floor(L.length / step), sums = new Float64Array(blocks);
  for (const X of R && R !== L ? [L, R] : [L]) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, u1 = 0, u2 = 0, z1 = 0, z2 = 0;
    const [b0, b1, b2, a1, a2] = shelf, [c0, c1, c2, d1, d2] = high;
    for (let k = 0; k < blocks; k++) {
      let e = 0;
      for (let i = k * step, n = i + step; i < n; i++) {
        const x = X[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y;
        const z = c0 * y + c1 * u1 + c2 * u2 - d1 * z1 - d2 * z2; u2 = u1; u1 = y; z2 = z1; z1 = z; e += z * z;
      }
      sums[k] += e;
    }
  }
  // 400 ms blocks are four 100 ms steps.
  const ms: number[] = [], lufs = (m: number) => -0.691 + 10 * Math.log10(m || 1e-12);
  for (let k = 0; k + 4 <= blocks; k++) ms.push((sums[k] + sums[k + 1] + sums[k + 2] + sums[k + 3]) / (4 * step));
  const gated = (from: number) => ms.filter((m) => lufs(m) > from), mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const abs = gated(-70); if (!abs.length) return -70;
  const rel = gated(lufs(mean(abs)) - 10);
  return Math.round(lufs(mean(rel.length ? rel : abs)) * 10) / 10;
}

/** The trim knob position that brings a song of this loudness to the target, leaving room for two decks together. */
export const TARGET_LUFS = -16;
export function trimFor(loud: number): number { return Math.max(0.15, Math.min(1, 0.5 * Math.pow(10, (TARGET_LUFS - loud) / 20))); }
