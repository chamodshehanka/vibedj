// The audio graph: two decks, three-band EQ, filter, faders, crossfader, master limiter and the headphone cue.
import { Player } from './player';
import type { DeckId, PlayerInfo, PlayerMsg, State } from './types';
export { findBeat, outline } from './analysis';

import { asset } from '../lib/site';
import { WORKLET } from './threads.gen';

export interface Channel {
  info: PlayerInfo;
  at: number;
  heard?: (i: PlayerInfo) => void;
  send: (m: PlayerMsg, move?: Transferable[]) => void;
  src: AudioNode;
  trim: GainNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  hi: BiquadFilterNode;
  lp: BiquadFilterNode;
  hp: BiquadFilterNode;
  fade: GainNode;
  meter: AnalyserNode;
  x: GainNode;
  pfl: GainNode;
}

interface Bus { cue: GainNode; room: GainNode; solo: GainNode; mr: GainNode; mc: GainNode; rl: GainNode; rr: GainNode; cl: GainNode; cr: GainNode }

export let ctx: AudioContext | null = null;
let master: GainNode, duckGain: GainNode, out: AnalyserNode, backupGain: GainNode, backupBuf: AudioBuffer | null = null, backupSrc: AudioBufferSourceNode | null = null, kind: '' | 'worklet' = '', bus: Bus;
export const chan: Partial<Record<DeckId, Channel>> = {};
/** "worklet" when decks play on the audio thread, "" for the older ScriptProcessor fallback. */
export const engine = () => kind;

export async function boot(): Promise<void> {
  if (ctx) { if (ctx.state !== 'running') void ctx.resume(); return; }
  const C = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const c0 = new C({ latencyHint: 'interactive' }); ctx = c0; void c0.resume();
  master = c0.createGain();
  const lim = c0.createDynamicsCompressor(); lim.threshold.value = -4; lim.ratio.value = 12; lim.attack.value = 0.002;
  // Ducking fades everything down for a speech. The meter listens to what the room hears, for the silence watchdog.
  duckGain = c0.createGain(); master.connect(duckGain); duckGain.connect(lim);
  out = c0.createAnalyser(); out.fftSize = 2048; lim.connect(out);
  backupGain = c0.createGain(); backupGain.gain.value = 0; backupGain.connect(master);
  // Outputs: the room mix, a headphone bus, and a split that puts one on each side of the jack.
  const G = (v = 0) => { const n = c0.createGain(); n.gain.value = v; return n; };
  const mono = () => { const n = G(1); n.channelCount = 1; n.channelCountMode = 'explicit'; return n; };
  bus = { cue: G(1), room: G(1), solo: G(0), mr: mono(), mc: mono(), rl: G(), rr: G(), cl: G(), cr: G() };
  const mg = c0.createChannelMerger(2), guard = c0.createDynamicsCompressor(); guard.threshold.value = -4; guard.ratio.value = 12; guard.attack.value = 0.002;
  lim.connect(bus.room); bus.room.connect(c0.destination); bus.cue.connect(guard); guard.connect(bus.solo); bus.solo.connect(c0.destination);
  lim.connect(bus.mr); guard.connect(bus.mc); bus.mr.connect(bus.rl); bus.mr.connect(bus.rr); bus.mc.connect(bus.cl); bus.mc.connect(bus.cr);
  bus.rl.connect(mg, 0, 0); bus.cl.connect(mg, 0, 0); bus.rr.connect(mg, 0, 1); bus.cr.connect(mg, 0, 1); mg.connect(c0.destination);
  if (c0.audioWorklet) {
    try { await c0.audioWorklet.addModule(asset('deck-worklet.js')); kind = 'worklet'; }
    catch { try { await c0.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))); kind = 'worklet'; } catch { kind = ''; } }
  }
  const f = (t: BiquadFilterType, hz: number, q?: number) => { const x = c0.createBiquadFilter(); x.type = t; x.frequency.value = hz; if (q) x.Q.value = q; return x; };
  for (const d of ['a', 'b'] as const) {
    let info: PlayerInfo = { p: 0, v: 0, seq: 0, t: 0 };
    let src: AudioNode, send: Channel['send'];
    const got = (i: PlayerInfo) => { c.info = i; c.at = performance.now(); c.heard?.(i); };
    if (kind) {
      const n = new AudioWorkletNode(c0, 'deck', { numberOfInputs: 0, outputChannelCount: [2] });
      n.port.onmessage = (e: MessageEvent<PlayerInfo>) => got(e.data);
      send = (m, move) => n.port.postMessage(m, move || []); src = n;
    } else {
      const n = c0.createScriptProcessor(1024, 1, 2), p = new Player(c0.sampleRate);
      n.onaudioprocess = (e) => { p.run(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1)); got(p.info(e.playbackTime + 1024 / c0.sampleRate)); };
      send = (m) => p.msg(m, c0.currentTime); src = n;
    }
    const c: Channel = {
      info, at: 0, send, src,
      trim: c0.createGain(), low: f('lowshelf', 200), mid: f('peaking', 1000, 0.6), hi: f('highshelf', 4000),
      lp: f('lowpass', 20000, 0.9), hp: f('highpass', 10, 0.9), fade: c0.createGain(), meter: c0.createAnalyser(), x: c0.createGain(), pfl: G(0),
    };
    chan[d] = c;
    c.meter.fftSize = 1024;
    const chain: AudioNode[] = [c.src, c.trim, c.low, c.mid, c.hi, c.lp, c.hp, c.meter, c.fade, c.x, master];
    chain.reduce((p, n) => (p.connect(n), n));
    c.meter.connect(c.pfl); c.pfl.connect(bus.cue);
  }
}

/** Pushes every knob and fader in the state to the audio graph, smoothly. */
export function apply(s: State): void {
  if (!ctx) return;
  const t = ctx.currentTime, to = (p: AudioParam, v: number) => p.setTargetAtTime(v, t, 0.015);
  const eq = (v: number) => (v < 0.5 ? -40 * Math.pow(1 - v * 2, 1.5) : 9 * (v * 2 - 1));
  to(master.gain, s.master * s.master * 1.6);
  const split = s.phones !== 'solo', swap = s.phones === 'splitR', any = s.a.pfl || s.b.pfl;
  to(bus.cue.gain, s.plevel * s.plevel * 1.6); to(bus.room.gain, split || any ? 0 : 1); to(bus.solo.gain, !split && any ? 1 : 0);
  to(bus.rl.gain, split && !swap ? 1 : 0); to(bus.rr.gain, split && swap ? 1 : 0); to(bus.cl.gain, split && swap ? 1 : 0); to(bus.cr.gain, split && !swap ? 1 : 0);
  for (const d of ['a', 'b'] as const) {
    const c = chan[d], k = s[d];
    if (!c) continue;
    to(c.trim.gain, k.trim * 2); to(c.low.gain, eq(k.low)); to(c.mid.gain, eq(k.mid) * 0.8); to(c.hi.gain, eq(k.hi));
    to(c.lp.frequency, k.filter < 0.48 ? 120 * Math.pow(160, k.filter / 0.48) : 20000);
    to(c.hp.frequency, k.filter > 0.52 ? 12 * Math.pow(500, (k.filter - 0.52) / 0.48) : 10);
    to(c.fade.gain, k.vol * k.vol); to(c.pfl.gain, k.pfl ? 1 : 0);
    const x = s.xf;
    to(c.x.gain, d === 'a' ? Math.min(1, Math.cos(x * Math.PI / 2) * 1.414) : Math.min(1, Math.sin(x * Math.PI / 2) * 1.414));
  }
}

const big = new Float32Array(2048);
/** Peak level of what the room hears right now, 0 to about 1. */
export function outLevel(): number {
  if (!ctx || !out) return 0;
  out.getFloatTimeDomainData(big);
  let m = 0; for (const v of big) m = Math.max(m, Math.abs(v)); return m;
}
/** Fades everything the room hears to `to` (0 to 1) over `secs`. */
export function duck(to: number, secs: number): void {
  if (!ctx) return; const g = duckGain.gain, t = ctx.currentTime;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(to, t + Math.max(0.01, secs));
}
/** Keeps a decoded song ready to play if the decks fail. It never goes through a deck, so it plays whatever they do. */
export function setBackup(buf: AudioBuffer | null): void { backupBuf = buf; if (!buf) backup(false, 0.5); }
export const hasBackup = () => !!backupBuf;
export const backupPlaying = () => !!backupSrc;
export function backup(on: boolean, secs = 2): void {
  if (!ctx) return; const g = backupGain.gain, t = ctx.currentTime;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
  if (on) {
    if (!backupBuf) return;
    if (!backupSrc) { const s = ctx.createBufferSource(); s.buffer = backupBuf; s.loop = true; s.connect(backupGain); s.start(); backupSrc = s; }
    g.linearRampToValueAtTime(0.8, t + secs);
  } else if (backupSrc) {
    const s = backupSrc; backupSrc = null; g.linearRampToValueAtTime(0, t + secs);
    setTimeout(() => { try { s.stop(); s.disconnect(); } catch { /* already stopped */ } }, secs * 1000 + 100);
  }
}

const tmp = new Float32Array(1024);
/** Peak level of a deck right now, 0 to about 1. */
export function level(d: DeckId): number {
  const c = chan[d];
  if (!ctx || !c) return 0;
  c.meter.getFloatTimeDomainData(tmp);
  let m = 0; for (const v of tmp) m = Math.max(m, Math.abs(v)); return m;
}

/** Built-in demo loops, made from scratch so the console works before a song is loaded. */
export function demo(which: DeckId, sr: number) {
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
