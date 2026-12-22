// One deck. Reads the song at any speed, forwards or backwards, so the jog wheel can scratch.
import type { PlayerInfo, PlayerMsg } from './types';

export class Player {
  L: Float32Array | null = null;
  R: Float32Array | null = null;
  /** Position in samples, and current speed. */
  p = 0;
  v = 0;
  rate = 1;
  on = false;
  /** Sample the jog wheel is holding, or null. */
  hold: number | null = null;
  loop: [number, number] | null = null;
  wrap = false;
  seq = 0;
  ended = false;

  constructor(readonly sr: number) {}

  msg(m: PlayerMsg, now?: number): void {
    if (m.free) { this.L = this.R = null; this.on = false; this.v = 0; }
    if (m.L) { this.L = m.L; this.R = m.R || m.L; this.wrap = !!m.wrap; this.p = 0; this.v = 0; this.on = false; this.loop = null; this.hold = null; }
    if (m.seek !== undefined) { this.p = (m.seek + (m.t && now ? Math.max(0, now - m.t) * this.rate : 0)) * this.sr; this.seq = m.seq ?? this.seq; this.ended = false; }
    if (m.rate !== undefined) this.rate = m.rate;
    if (m.on !== undefined) { this.on = m.on; this.ended = false; }
    if (m.loop !== undefined) this.loop = m.loop && [m.loop[0] * this.sr, m.loop[1] * this.sr];
    if (m.hold !== undefined) this.hold = m.hold === null ? null : m.hold * this.sr;
  }

  run(a: Float32Array, b: Float32Array): void {
    const L = this.L, R = this.R || this.L, n = a.length;
    if (!L || !R) { a.fill(0); b.fill(0); return; }
    const end = L.length - 2;
    for (let i = 0; i < n; i++) {
      let want: number, k: number;
      if (this.hold !== null) { want = Math.max(-6, Math.min(6, (this.hold - this.p) / (0.02 * this.sr))); k = 0.02; }
      else { want = this.on ? this.rate : 0; k = 0.008; }
      this.v += (want - this.v) * k;
      if (want === 0 && Math.abs(this.v) < 1e-3) { this.v = 0; a[i] = b[i] = 0; continue; }
      this.p += this.v;
      if (this.loop && this.hold === null && this.p >= this.loop[1]) this.p -= this.loop[1] - this.loop[0];
      if (this.p >= end) { if (this.wrap) this.p -= end; else { this.p = end; if (this.on) { this.on = false; this.ended = true; } } }
      if (this.p < 0) { if (this.wrap) this.p += end; else this.p = 0; }
      const j = this.p | 0, f = this.p - j, g = Math.min(1, Math.abs(this.v) * 8);
      a[i] = (L[j] + (L[j + 1] - L[j]) * f) * g; b[i] = (R[j] + (R[j + 1] - R[j]) * f) * g;
    }
  }

  info(t: number): PlayerInfo { return { t, p: this.p / this.sr, v: this.v, seq: this.seq, on: this.on, ended: this.ended }; }
}
