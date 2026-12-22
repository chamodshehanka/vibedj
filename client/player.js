// One deck. Reads the song at any speed, forwards or backwards, so the jog wheel can scratch.
export class Player {
  constructor(sr) { this.sr = sr; this.L = this.R = null; this.p = 0; this.v = 0; this.rate = 1; this.on = false; this.hold = null; this.loop = null; this.wrap = false; this.seq = 0; this.ended = false; }
  msg(m, now) {
    if (m.free) { this.L = this.R = null; this.on = false; this.v = 0; }
    if (m.L) { this.L = m.L; this.R = m.R || m.L; this.wrap = m.wrap; this.p = 0; this.v = 0; this.on = false; this.loop = null; this.hold = null; }
    if ('seek' in m) { this.p = (m.seek + (m.t && now ? Math.max(0, now - m.t) * this.rate : 0)) * this.sr; this.seq = m.seq; this.ended = false; }
    if ('rate' in m) this.rate = m.rate;
    if ('on' in m) { this.on = m.on; this.ended = false; }
    if ('loop' in m) this.loop = m.loop && [m.loop[0] * this.sr, m.loop[1] * this.sr];
    if ('hold' in m) this.hold = m.hold === null ? null : m.hold * this.sr;
  }
  run(a, b) {
    const L = this.L, R = this.R, n = a.length;
    if (!L) { a.fill(0); b.fill(0); return; }
    const end = L.length - 2;
    for (let i = 0; i < n; i++) {
      let want, k;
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
  info(t) { return { t, p: this.p / this.sr, v: this.v, seq: this.seq, on: this.on, ended: this.ended }; }
}
