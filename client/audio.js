import { Player } from './player.js';
export { findBeat, outline } from './analysis.js';
export let ctx = null;
let master, kind = '', bus = {};
export const chan = {};
export const engine = () => kind;
export async function boot() {
  if (ctx) { if (ctx.state !== 'running') ctx.resume(); return; }
  const C = window.AudioContext || window.webkitAudioContext;
  ctx = new C({ latencyHint: 'interactive' }); ctx.resume();
  master = ctx.createGain(); const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -4; lim.ratio.value = 12; lim.attack.value = 0.002;
  master.connect(lim);
  // Outputs: the room mix, a headphone bus, and a split that puts one on each side of the jack.
  const G = (v = 0) => { const n = ctx.createGain(); n.gain.value = v; return n; }, mono = () => { const n = G(1); n.channelCount = 1; n.channelCountMode = 'explicit'; return n; };
  bus = { cue: G(1), room: G(1), solo: G(0), mr: mono(), mc: mono(), rl: G(), rr: G(), cl: G(), cr: G() };
  const mg = ctx.createChannelMerger(2), guard = ctx.createDynamicsCompressor(); guard.threshold.value = -4; guard.ratio.value = 12; guard.attack.value = 0.002;
  lim.connect(bus.room); bus.room.connect(ctx.destination); bus.cue.connect(guard); guard.connect(bus.solo); bus.solo.connect(ctx.destination);
  lim.connect(bus.mr); guard.connect(bus.mc); bus.mr.connect(bus.rl); bus.mr.connect(bus.rr); bus.mc.connect(bus.cl); bus.mc.connect(bus.cr);
  bus.rl.connect(mg, 0, 0); bus.cl.connect(mg, 0, 0); bus.rr.connect(mg, 0, 1); bus.cr.connect(mg, 0, 1); mg.connect(ctx.destination);
  if (ctx.audioWorklet) {
    try { await ctx.audioWorklet.addModule('deck-worklet.js'); kind = 'worklet'; }
    catch (e) { try { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))); kind = 'worklet'; } catch (e2) { kind = ''; } }
  }
  for (const d of ['a', 'b']) {
    const c = chan[d] = { info: { p: 0, v: 0, seq: 0, t: 0 }, at: 0 };
    const got = (i) => { c.info = i; c.at = performance.now(); c.heard && c.heard(i); };
    if (kind) {
      const n = new AudioWorkletNode(ctx, 'deck', { numberOfInputs: 0, outputChannelCount: [2] });
      n.port.onmessage = (e) => got(e.data); c.send = (m, move) => n.port.postMessage(m, move || []); c.src = n;
    } else {
      const n = ctx.createScriptProcessor(1024, 1, 2), p = new Player(ctx.sampleRate);
      n.onaudioprocess = (e) => { p.run(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1)); got(p.info(e.playbackTime + 1024 / ctx.sampleRate)); };
      c.send = (m) => p.msg(m, ctx.currentTime); c.src = n;
    }
    const f = (t, hz, q) => { const x = ctx.createBiquadFilter(); x.type = t; x.frequency.value = hz; if (q) x.Q.value = q; return x; };
    Object.assign(c, { trim: ctx.createGain(), low: f('lowshelf', 200), mid: f('peaking', 1000, 0.6), hi: f('highshelf', 4000), lp: f('lowpass', 20000, 0.9), hp: f('highpass', 10, 0.9), fade: ctx.createGain(), meter: ctx.createAnalyser(), x: ctx.createGain(), pfl: G(0) });
    c.meter.fftSize = 1024;
    [c.src, c.trim, c.low, c.mid, c.hi, c.lp, c.hp, c.meter, c.fade, c.x, master].reduce((p, n) => (p.connect(n), n));
    c.meter.connect(c.pfl); c.pfl.connect(bus.cue);
  }
}
export function apply(s) {
  if (!ctx) return;
  const t = ctx.currentTime, to = (p, v) => p.setTargetAtTime(v, t, 0.015), eq = (v) => (v < 0.5 ? -40 * Math.pow(1 - v * 2, 1.5) : 9 * (v * 2 - 1));
  to(master.gain, s.master * s.master * 1.6);
  const split = s.phones !== 'solo', swap = s.phones === 'splitR', any = s.a.pfl || s.b.pfl;
  to(bus.cue.gain, s.plevel * s.plevel * 1.6); to(bus.room.gain, split || any ? 0 : 1); to(bus.solo.gain, !split && any ? 1 : 0);
  to(bus.rl.gain, split && !swap ? 1 : 0); to(bus.rr.gain, split && swap ? 1 : 0); to(bus.cl.gain, split && swap ? 1 : 0); to(bus.cr.gain, split && !swap ? 1 : 0);
  for (const d of ['a', 'b']) {
    const c = chan[d], k = s[d];
    to(c.trim.gain, k.trim * 2); to(c.low.gain, eq(k.low)); to(c.mid.gain, eq(k.mid) * 0.8); to(c.hi.gain, eq(k.hi));
    to(c.lp.frequency, k.filter < 0.48 ? 120 * Math.pow(160, k.filter / 0.48) : 20000); to(c.hp.frequency, k.filter > 0.52 ? 12 * Math.pow(500, (k.filter - 0.52) / 0.48) : 10);
    to(c.fade.gain, k.vol * k.vol); to(c.pfl.gain, k.pfl ? 1 : 0);
    const x = s.xf; to(c.x.gain, d === 'a' ? Math.min(1, Math.cos(x * Math.PI / 2) * 1.414) : Math.min(1, Math.sin(x * Math.PI / 2) * 1.414));
  }
}
const tmp = new Float32Array(1024);
export function level(d) { if (!ctx) return 0; chan[d].meter.getFloatTimeDomainData(tmp); let m = 0; for (const v of tmp) m = Math.max(m, Math.abs(v)); return m; }

// Built-in demo loops, made from scratch so the console works before a song is loaded.
export function demo(which, sr) {
  const bpm = which === 'a' ? 122 : 124, spb = 60 / bpm, len = Math.round(sr * spb * 32) + 2, x = new Float32Array(len);
  const bass = which === 'a' ? [55, 55, 65.4, 49] : [82.4, 82.4, 65.4, 73.4], lead = which === 'a' ? [440, 523.3, 659.3, 523.3] : [329.6, 493.9, 392, 587.3];
  let r = 7; const rnd = () => ((r = (r * 16807) % 2147483647) / 1073741823.5 - 1);
  for (let i = 0; i < len; i++) {
    const t = i / sr, beat = t / spb, k = (beat % 1) * spb, bar = Math.floor(beat / 4) % 4, si = Math.floor(beat * 4), s = ((beat * 4) % 1) * spb / 4;
    let v = Math.sin(6.2832 * (48 * k + 4.2 * (1 - Math.exp(-k * 28)))) * Math.exp(-k * 8) * 0.85;
    if (si % 4 === 2) v += rnd() * Math.exp(-s * 45) * 0.2;
    if (which === 'b' && Math.floor(beat) % 2 === 1) v += rnd() * Math.exp(-k * 22) * 0.28;
    if (si % 4) v += (((bass[bar] * t) % 1) * 2 - 1) * Math.exp(-s * 10) * 0.2;
    if (beat >= 8 && (which === 'a' ? si % 3 === 0 : si % 8 === 3 || si % 8 === 6)) v += Math.sin(6.2832 * lead[(si + bar) % 4] * t) * Math.exp(-s * 14) * 0.17;
    x[i] = v * 0.65 * Math.min(1, i / 40);
  }
  return { L: x, R: x, bpm, first: 0, wrap: true };
}

