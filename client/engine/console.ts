// The VibeDJ console: a 3D two-deck controller with an AI that plans moves on the beat.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as AU from './audio';
import { clean, RULES, findDrops, digits } from './brain';
import { loudness, trimFor } from './analysis';
import { bus, lasts, type LyricStyle, type LyricsView, type PilotView } from './bus';
import { findMatches, lineAt, nextAfter, type LyricLine, type LyricMatch, type Lyrics } from './lyrics';
import { THEMES, applyCss, current } from './themes';
import type { CrowdPoll, StageMsg } from './stage-feed';
import { cleanRail, type Person, type Rail } from './wall';
import { DEFAULT_AUTO, VISUALS, isVisual, type VisualChoice, type VisualName } from './visual-names';
import type {
  AnalyzeResult, AutoMix, Control, ControlKey, Deck, DeckId, LibrarySong, PhonesMode, Plan, PlayerMsg,
  SavedAnalysis, Song, State, Step, WaveMap,
} from './types';

import { Autopilot, type Hands, type PlaySet, type SetSong } from './autopilot';
import { picker } from './picker';
import { CrowdRules, voteDue } from './crowdpilot';
import { Watchdog, QUIET } from './watchdog';
import { asset } from '../lib/site';
import qrcode from 'qrcode-generator';
import { ANALYZER } from './threads.gen';

declare global {
  interface Window {
    /** Present when the console runs inside a Claude artifact. */
    claude?: { use(what: 'sample'): Promise<{ json(messages: unknown[], opts: unknown): Promise<unknown> } | null> };
    __dj?: unknown;
  }
}

/* ---------- small helpers ---------- */
let hush = false;
const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const say = (t: string) => { if (!hush) $('say').textContent = t; };
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const still = matchMedia('(prefers-reduced-motion: reduce)').matches, FONT = '"Saira Semi Condensed", system-ui, sans-serif', REV = 1.8;
const THEME = current(); applyCss(THEME);
const COL: Record<DeckId, string> = THEME.deck;
const PADS = THEME.pads;
const DECKS = ['a', 'b'] as const;
const other = (d: DeckId): DeckId => (d === 'a' ? 'b' : 'a');
const isDeck = (v: unknown): v is DeckId => v === 'a' || v === 'b';
/** The audio clock, or 0 before audio has started. */
const clock = () => (AU.ctx ? AU.ctx.currentTime : 0);

/** A demo loop made into a full song, so every deck always has something loaded. */
function demoSong(d: DeckId): Song {
  const s = AU.demo(d, 44100);
  return { ...s, sr: 44100, len: s.L.length, map: AU.outline(s.L, 44100) };
}
const mk = (d: DeckId, name: string): Deck => ({
  d, name, trim: 0.5, hi: 0.5, mid: 0.5, low: 0.5, filter: 0.5, vol: 0.85, tempo: 0, on: false, pos: 0, seq: 0, cue: 0, beats: 4,
  loop: null, hot: Array<number | null>(8).fill(null), tags: [], song: demoSong(d), hold: false, lvl: 0, ready: false, pfl: false,
});
const S: State = { a: mk('a', 'Demo loop one'), b: mk('b', 'Demo loop two'), xf: 0.5, master: 0.75, auto: null, phones: 'solo', plevel: 0.75 };
/** Set when something changed and the scene needs drawing again. */
let dirty = true;

/* ---------- transport ---------- */
const bpm = (k: Deck) => k.song.bpm * (1 + k.tempo / 100);
const beatAt = (k: Deck) => (k.pos - k.song.first) * k.song.bpm / 60;
const dur = (k: Deck) => k.song.len / k.song.sr;
const send = (k: Deck, m: PlayerMsg) => { if (AU.ctx && k.ready) AU.chan[k.d]?.send(m); };
function seek(k: Deck, t: number) {
  const D = dur(k); t = k.song.wrap ? ((t % D) + D) % D : clamp(t, 0, D - 0.05);
  k.pos = t; k.seq++; send(k, { seek: t, seq: k.seq }); dirty = true;
}
/** Where deck k is right now, worked out from the last report of its player and the audio clock. */
function fresh(k: Deck): number {
  const c = AU.ctx && AU.chan[k.d]; if (!c || !k.ready || c.info.seq !== k.seq) return k.pos;
  const D = dur(k); let p = c.info.p + clamp(clock() - c.info.t, -0.1, 5) * c.info.v;
  if (k.loop && !k.hold && p > k.loop[1]) p = k.loop[0] + (p - k.loop[0]) % (k.loop[1] - k.loop[0]);
  return k.song.wrap ? ((p % D) + D) % D : clamp(p, 0, D);
}
/** Put deck k on the same beat as deck o, to the nearest g beats, timed against the audio clock. */
function align(k: Deck, o: Deck, g: number) {
  const t = clock(), sp = 60 / k.song.bpm; o.pos = fresh(o); k.pos = fresh(k);
  let diff = (beatAt(o) - beatAt(k)) % g; if (diff > g / 2) diff -= g; if (diff < -g / 2) diff += g;
  let p = k.pos + diff * sp; if (p < 0) p += g * sp; k.pos = p; k.seq++; send(k, { seek: p, seq: k.seq, t });
}
let booting: Promise<void> | null = null;
const wake = () => booting || (booting = AU.boot().then(() => {
  for (const d of DECKS) {
    const k = S[d], c = AU.chan[d];
    // Each report from the audio thread also moves the timed moves on, so they keep the beat in a hidden tab.
    if (c) c.heard = (i) => { if (i.ended && k.on) { k.on = false; dirty = true; if (pilot.state !== 'on') say('Deck ' + d.toUpperCase() + ' reached the end of the song.'); } logic(); };
    give(k);
  }
  AU.apply(S);
}));
const awake = () => { if (AU.ctx && AU.ctx.state !== 'running') void AU.ctx.resume(); return wake(); };
/** Hand the song's audio to the deck's audio thread. With an AudioWorklet the arrays are moved, not copied,
 *  and this page keeps no copy of its own, so each song sits in memory once. */
function give(k: Deck) {
  const c = AU.chan[k.d];
  if (!AU.ctx || !c) return; k.ready = true; const s = k.song;
  if (s.L) {
    const R = s.R === s.L ? null : s.R, move = AU.engine() === 'worklet' ? [s.L.buffer, ...(R ? [R.buffer] : [])] : undefined;
    c.send({ L: s.L, R, wrap: s.wrap }, move); s.L = s.R = null;
  }
  send(k, { rate: 1 + k.tempo / 100, seek: k.pos, seq: ++k.seq, on: k.on, loop: k.loop });
}
async function setOn(k: Deck, on: boolean) { await awake(); k.on = on; send(k, { on }); dirty = true; }
const play = (k: Deck) => {
  if (!k.on && !k.song.wrap && k.pos > dur(k) - 0.2) seek(k, k.cue);
  const o = S[other(k.d)];
  return setOn(k, !k.on).then(() => { if (k.on && k.synced && o.on) align(k, o, 1); });
};
const atCue = (k: Deck) => Math.abs(k.pos - k.cue) < 0.02;
async function cueDown(k: Deck) {
  await awake();
  if (k.on) { k.on = false; send(k, { on: false }); seek(k, k.cue); }
  else if (atCue(k)) { k.preview = true; send(k, { on: true }); }
  else { k.cue = k.pos; say('Cue point set on deck ' + k.d.toUpperCase() + '.'); }
  dirty = true;
}
function cueUp(k: Deck) { if (k.preview) { k.preview = false; if (!k.on) { send(k, { on: false }); seek(k, k.cue); } } }
function setTempo(k: Deck, v: number) { k.tempo = clamp(v, -8, 8); send(k, { rate: 1 + k.tempo / 100 }); dirty = true; }
function setLoop(k: Deck, on: boolean) {
  const sp = 60 / k.song.bpm;
  if (on) {
    const s = Math.max(0, k.loop ? k.loop[0] : k.song.first + Math.floor(beatAt(k) + 0.02) * sp);
    k.loop = [s, Math.min(s + k.beats * sp, dur(k) - 0.01)];
    if (k.pos > k.loop[1]) seek(k, s + ((k.pos - s) % (k.beats * sp)));
  } else k.loop = null;
  send(k, { loop: k.loop }); dirty = true;
}
function loopSize(k: Deck, f: number) { k.beats = clamp(k.beats * f, 0.25, 32); if (k.loop) setLoop(k, true); say('Loop length: ' + k.beats + (k.beats === 1 ? ' beat' : ' beats') + '.'); dirty = true; }
function sync(k: Deck, bars?: boolean): boolean {
  const o = S[other(k.d)], want = bpm(o); let best = 99;
  for (const m of [1, 2, 0.5]) { const t = (want * m / k.song.bpm - 1) * 100; if (Math.abs(t) < Math.abs(best)) best = t; }
  setTempo(k, best);
  if (Math.abs(best) > 8) { say('The tempos are too far apart to sync. Pick songs within 8%.'); return false; }
  k.synced = true; if (o.on && k.on) align(k, o, bars ? 4 : 1);
  say('Deck ' + k.d.toUpperCase() + ' matched to ' + bpm(k).toFixed(1) + ' BPM.'); return true;
}
async function autoMix() {
  await awake();
  if (pilot.state === 'on') pilot.pause('You started Auto mix, so autopilot is paused. The music keeps playing.');
  if (plan) stopPlan(); cancelLyric();
  if (S.auto) { endAuto('stopped', 'You have every control.'); say('Auto mix stopped. You have every control.'); dirty = true; return; }
  const from = S.a.on && !S.b.on ? S.a : S.b.on && !S.a.on ? S.b : S.xf <= 0.5 ? S.a : S.b, to = from === S.a ? S.b : S.a;
  if (!from.on) await setOn(from, true);
  S.xf = from === S.a ? 0 : 1; from.low = 0.5; to.low = 0; to.vol = Math.max(to.vol, 0.85);
  AU.apply(S); if (!to.on) await setOn(to, true); const ok = sync(to, true);
  const auto: AutoMix = { from, to, t0: clock(), own: new Set(['xf', 'la', 'lb']) }; S.auto = auto;
  const low = (d: DeckId) => (d + '.low') as ControlKey;
  const steps: Step[] = [{ do: 'play', deck: to.d, beat: 0 }, { do: 'set', key: 'xf', to: to === S.b ? 1 : 0, beat: 0, over: 32 }, { do: 'set', key: low(from.d), to: 0, beat: 16, over: 0 }, { do: 'set', key: low(to.d), to: 0.5, beat: 16, over: 0 }, { do: 'pause', deck: from.d, beat: 32 }];
  autoJob = bus.start({ who: 'Auto mix', text: 'Blend into deck ' + to.d.toUpperCase(), stage: 'playing', say: ok ? '8 bars, with a bass swap halfway.' : 'The tempos are more than 8% apart, so the beats will not line up.', steps, beats: 32, stop: () => void autoMix() });
  say(ok ? 'Auto mix: 8 bars, bass swaps halfway. Touch a moving control to take it back.' : 'Auto mix without beat sync: the tempos are more than 8% apart.');
  AU.apply(S); dirty = true;
}
/** Auto mix names its two bass controls "la" and "lb". */
const autoName = (id: string) => ({ 'a.low': 'la', 'b.low': 'lb' } as Record<string, string>)[id] || id;
/** The DJ touched a control: take it back from the running plan or auto mix. */
const grab = (id: string) => {
  if (lyrArm && lyrArm.phase === 'mixing') { if (id === 'xf') lyrArm.ownXf = false; if (id === lyrArm.from.d + '.low') lyrArm.ownLowF = false; if (id === lyrArm.to.d + '.low') lyrArm.ownLowT = false; }
  if (plan) { plan.taken.add(id); ramps.delete(id as ControlKey); }
  if (S.auto && S.auto.own.delete(autoName(id)) && !S.auto.own.size) { endAuto('stopped', 'You have every control.'); say('You have every control.'); }
};
const owned = (id: string) => ramps.has(id as ControlKey) || !!(S.auto && S.auto.own.has(autoName(id)));

/* ---------- plans from the AI ---------- */
interface Ramp { from: number; to: number; b: number; n: number }
interface Running extends Plan { i: number; beat: number; run: boolean; taken: Set<string>; bpm: number; ct: number }
const ramps = new Map<ControlKey, Ramp>(); let plan: Running | null = null;
const deckKey = (key: Exclude<ControlKey, 'xf'>): [Deck, Control] => [S[key[0] as DeckId], key.slice(2) as Control];
const read = (key: ControlKey): number => { if (key === 'xf') return S.xf; const [k, c] = deckKey(key); return k[c]; };
const write = (key: ControlKey, v: number) => {
  if (key === 'xf') { S.xf = v; return; }
  const [k, c] = deckKey(key); if (c === 'tempo') setTempo(k, v); else k[c] = v;
};
/** The deck the room is mostly hearing, or null when nothing plays. */
const lead = (): Deck | null => { const A = S.a.on, B = S.b.on; return A && B ? (S.xf <= 0.5 ? S.a : S.b) : A ? S.a : B ? S.b : null; };
function showPlan() { $('go').hidden = !(plan && !plan.run); $('stop').hidden = !plan; }
/** The job on the progress card that the plan, or Auto mix, belongs to. */
let planJob = 0, autoJob = 0;
bus.beat = () => (S.auto ? clamp((clock() - S.auto.t0) * bpm(S.auto.from) / 60 / 32) * 32 : plan && plan.run ? plan.beat : 0);
function endAuto(stage: 'done' | 'stopped', words: string) { S.auto = null; bus.update(autoJob, { stage, say: words }); autoJob = 0; }
function stopPlan(msg?: string, stage: 'done' | 'stopped' = 'stopped') {
  if (plan) bus.update(planJob, { stage, say: msg || 'Stopped. You have every control.' });
  plan = null; ramps.clear(); showPlan(); if (msg) say(msg); dirty = true; }
async function arm(p: Plan, job = 0, byPilot = false) {
  if (!byPilot && pilot.state === 'on') pilot.pause('A move from someone else took over, so autopilot is paused. The music keeps playing.');
  if (S.auto) endAuto('stopped', 'A new plan took over.'); if (plan) stopPlan(undefined, 'stopped'); cancelLyric(); ramps.clear(); planJob = job;
  bus.update(job, { stage: p.steps.length ? 'ready' : 'done', say: p.say, steps: p.steps, beats: lasts(p.steps), go: () => void go(true), stop: () => stopPlan('Stopped. You have every control.') });
  plan = p.steps.length ? { ...p, i: 0, beat: 0, run: false, taken: new Set(), bpm: 120, ct: 0 } : null; showPlan();
  if (plan && !plan.wait) await go(false);
}
/** Start the waiting plan on the next beat (by hand) or the next bar. */
async function go(byHand: boolean) {
  if (!plan || plan.run) return; const p = plan; await awake(); if (plan !== p) return;
  const m = lead(), ct = clock(), g = byHand ? 1 : 4; p.bpm = bpm(m || S.a); let wait = 0.05 * p.bpm / 60;
  if (m) { m.pos = fresh(m); const b = beatAt(m); wait = Math.ceil((b + 0.08) / g) * g - b; }
  p.beat = -wait; p.ct = ct; p.run = true; bus.update(planJob, { stage: 'playing' }); showPlan(); dirty = true;
}
/** Run one step. t is the audio time it should have run at, so late steps catch up. */
function move(p: Running, s: Step, t: number) {
  if (s.do === 'set') {
    const key = s.key, to = s.to;
    if (!key || to === null || to === undefined || p.taken.has(key)) return;
    if ((s.over ?? 0) < 0.25) { ramps.delete(key); write(key, to); } else ramps.set(key, { from: read(key), to, b: s.beat, n: s.over ?? 0 });
    AU.apply(S); return;
  }
  if (!s.deck) return;
  const k = S[s.deck], o = S[other(k.d)];
  if (s.do === 'pause') { if (k.on) { k.on = false; send(k, { on: false }); } }
  if (s.do === 'sync') sync(k);
  if (s.do === 'loop') { k.beats = s.beats ?? 4; k.pos = fresh(k); if (k.loop) k.loop = null; setLoop(k, true); }
  if (s.do === 'loop_off' && k.loop) setLoop(k, false);
  if (s.do === 'play' || s.do === 'pad') {
    const was = k.on; let at: number | null = null;
    if (s.do === 'pad') { const h = k.hot[(s.pad ?? 1) - 1]; if (h === null || h === undefined) return; at = h; } else if (!was) at = fresh(k);
    if (at === null) return; if (s.do === 'pad' && k.loop) setLoop(k, false);
    k.on = true; send(k, { on: true });
    const late = Math.max(0, clock() - t) * (1 + k.tempo / 100); k.pos = Math.min(at + late, dur(k) - 0.05); k.seq++; send(k, { seek: k.pos, seq: k.seq, t: clock() });
    if (o.on && k.synced) align(k, o, 1);
  }
}
function runPlan(p: Running) {
  const ct = clock(), m = lead(); if (m) p.bpm = bpm(m); p.beat += (ct - p.ct) * p.bpm / 60; p.ct = ct; hush = true;
  while (p.i < p.steps.length && p.steps[p.i].beat <= p.beat + 0.01) { const s = p.steps[p.i++]; move(p, s, ct - (p.beat - s.beat) * 60 / p.bpm); }
  hush = false;
  for (const [key, q] of ramps) { const u = clamp((p.beat - q.b) / q.n); write(key, q.from + (q.to - q.from) * u); if (u >= 1) ramps.delete(key); }
  AU.apply(S);
  if (p.i >= p.steps.length && !ramps.size) { const l = lead(); stopPlan('Done. ' + (l ? 'Deck ' + l.d.toUpperCase() + ' is leading.' + (pilot.state === 'on' ? '' : ' What next?') : 'Nothing is playing now.'), 'done'); }
}
/** What the AI sees: a short summary of both decks. */
function facts() {
  const r = (v: number) => Math.round(v * 100) / 100;
  const f = (k: Deck) => {
    k.pos = fresh(k); const b = beatAt(k), left = (dur(k) - k.song.first) * k.song.bpm / 60 - b;
    const pads: Record<number, { beat: number; is?: string }> = {};
    k.hot.forEach((t, i) => { if (t !== null) pads[i + 1] = { beat: Math.round((t - k.song.first) * k.song.bpm / 60), ...(k.tags[i] ? { is: k.tags[i] } : {}) }; });
    return {
      song: k.name.slice(0, 80), playing: k.on, originalBpm: k.song.bpm, bpmNow: r(bpm(k)), atBeat: Math.round(b),
      beatsLeft: k.song.wrap ? 'repeats forever' : Math.round(left), loopBeats: k.loop ? k.beats : null, pads,
      ...digits(k.song.map, k.song.bpm, k.song.first),
      low: r(k.low), mid: r(k.mid), hi: r(k.hi), filter: r(k.filter), vol: r(k.vol), trim: r(k.trim), tempo: r(k.tempo),
    };
  };
  return { a: f(S.a), b: f(S.b), xf: Math.round(S.xf * 100) / 100 };
}

/* ---------- the AI ---------- */
interface Brain { label(): string; plan(text: string, signal: AbortSignal): Promise<unknown> }
interface ApiError extends Error { status?: number; code?: string }
interface Provider { id: string; label: string; model: string; ready: boolean }
let brain: Brain | null = null, asking: AbortController | null = null; const past: { dj: string; you: string }[] = [];
/** True when the page comes from the vibedj server on this computer, rather than a demo or an artifact. */
const LOCAL = /^https?:$/.test(location.protocol) && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
/** Calls the local vibedj server. A body makes it a POST. */
async function api<R>(p: string, b?: unknown, signal?: AbortSignal): Promise<R> {
  const r = await fetch(p, b === undefined ? { signal } : { method: 'POST', headers: { 'content-type': 'application/json', 'x-vibedj': '1' }, body: JSON.stringify(b), signal });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j as { error?: string }).error || r.statusText), { status: r.status });
  return j as R;
}
const noAI = (why: string) => {
  $<HTMLInputElement>('vibe').placeholder = why + '. Type screen: to show a message on the stage';
  for (const b of $('chips').children) (b as HTMLButtonElement).disabled = true;
};
void (async () => {
  if (LOCAL) {
    try {
      const info = await api<{ ai: { providers: Provider[]; current: string | null } }>('/api/info');
      const ready = info.ai.providers.filter((p) => p.ready), sel = $<HTMLSelectElement>('model');
      for (const p of ready) { const o = document.createElement('option'); o.value = p.id; o.textContent = p.label + ', ' + p.model; sel.append(o); }
      if (!ready.length) return noAI('No AI set up. Run vibedj --help to add one');
      sel.value = info.ai.current || ready[0].id; $('aiwrap').hidden = ready.length < 2;
      const b: Brain = {
        label: () => (sel.selectedOptions[0]?.textContent || '').split(',')[0],
        plan: (text, signal) => api<{ plan: unknown }>('/api/plan', { provider: sel.value, state: facts(), request: text, past: past.slice(-4) }, signal).then((r) => r.plan),
      };
      brain = b;
      // Ideas take turns in the empty prompt box, and hold still while the DJ is in it.
      const ideas = ['build tension for 16 beats, then drop into deck B', 'slow, dreamy blend into the other deck', 'cut the bass, then bring it back on the drop', 'get a drop ready on my go'], v = $<HTMLInputElement>('vibe'); let turn = -1;
      const hint = () => { v.placeholder = turn < 0 ? 'Tell ' + b.label() + ' the vibe' : 'Try: ' + ideas[turn]; }; sel.addEventListener('change', () => { turn = -1; hint(); });
      hint(); if (!still) setInterval(() => { if (v.value || document.activeElement === v || document.hidden) return; turn = turn + 1 >= ideas.length ? -1 : turn + 1; hint(); }, 6000);
    } catch { noAI('The VibeDJ server is not answering'); }
    return;
  }
  try {
    const c = window.claude && window.claude.use ? await window.claude.use('sample') : null;
    if (c) brain = {
      label: () => 'Claude',
      plan: (text, signal) => c.json([{ role: 'user', content: RULES + '\n\nEarlier requests tonight: ' + JSON.stringify(past.slice(-4)) + '\nConsole state now: ' + JSON.stringify(facts()) + '\n\nThe DJ says: ' + JSON.stringify(text.slice(0, 500)) }], { signal, cache: false, modelTier: 'quick' }),
    };
  } catch { brain = null; }
  if (!brain) noAI('AI prompts work when you run vibedj on your computer. Mixing works here.');
})();
/** Gives up on the AI's answer. Whatever is playing carries on. */
function cancelAsk() {
  if (!asking) return; asking.abort(); asking = null; $('send').textContent = 'Send';
  const j = bus.job(); if (j && j.stage === 'asking') bus.update(j.id, { stage: 'stopped', say: 'Cancelled. Nothing was changed.' });
  say('Cancelled. Nothing was changed.');
}
async function ask(text: string) {
  text = text.trim(); if (!text) return;
  if (/^(go|now|drop it)[.!]*$/i.test(text) && plan && !plan.run) { void go(true); return; }
  if (/^stop[.!]*$/i.test(text)) { stopPlan('Stopped. You have every control.'); return; }
  if (/^(?:screen|stage)\s*:?\s*clear$/i.test(text)) { stageMessage('', false); return; }
  const shout = /^(?:screen|stage)\s*:\s*([\s\S]+)$/i.exec(text);
  if (shout) { stageMessage(shout[1], false); return; }
  const look = /^visuals?\s*:?\s*(lasers?|tunnel|core|city|symbols|landmarks?|wildlife|surf|food|island|comic|auto|off)$/i.exec(text);
  if (look) { chooseVisual(look[1].toLowerCase().replace(/^(laser|landmark)$/, '$1s') as VisualChoice); return; }
  if (!brain) { bus.toast({ id: 'ai', kind: 'warn', title: 'No AI is set up', text: LOCAL ? 'Set a key such as GEMINI_API_KEY, then restart vibedj. Auto mix works without one.' : 'Prompts work when you run vibedj on your computer. Auto mix works here.', action: { label: 'Auto mix', run: () => void autoMix() } }); say('No AI is set up. Start a message with screen: to show it on the stage screen.'); return; }
  void awake(); if (asking) asking.abort();
  const ac = asking = new AbortController(), who = brain.label(); $('send').textContent = 'Wait'; say(who + ' is planning the move.');
  const job = bus.start({ who, text, stage: 'asking', cancel: () => cancelAsk(), retry: () => void ask(text) }), t0 = performance.now();
  try {
    const raw = await brain.plan(text, ac.signal);
    if (ac !== asking) return; const p = clean(raw); past.push({ dj: text.slice(0, 200), you: p.say });
    bus.update(job, { took: performance.now() - t0 });
    await arm(p, job);
    const waiting = plan as Running | null;
    say((p.say || (p.steps.length ? 'On it.' : 'Nothing to change.')) + (waiting && !waiting.run ? ' Press Go (space bar) on the beat.' : ''));
  } catch (err) {
    if (ac !== asking) return;
    const e = err as ApiError | undefined;
    const words = e && e.code === 'not_granted' ? who + ' needs your permission to plan moves. Send it again and allow it.'
      : e && (e.code === 'rate_limited' || e.status === 429) ? who + ' is at its limit for now. Try again soon, or use Auto mix.'
      : e && (e.status === 503 || e.status === 504) ? e.message
      : who + ' could not plan that one. ' + (e && e.status ? 'The provider said: ' + String(e.message).slice(0, 140) : 'Try saying it another way.');
    say(words); bus.update(job, { stage: 'failed', error: words });
  } finally { if (ac === asking) { asking = null; $('send').textContent = 'Send'; } }
}
$('ask').addEventListener('submit', (e) => { e.preventDefault(); const v = $<HTMLInputElement>('vibe'), t = v.value.trim(); v.value = ''; if (t && t !== typed[typed.length - 1]) typed.push(t); at = typed.length; void ask(t); });
/** Up and Down go through what was typed before, as in a terminal. */
const typed: string[] = []; let at = 0;
$('vibe').addEventListener('keydown', (e) => {
  const v = e.currentTarget as HTMLInputElement;
  if (e.key === 'Escape') { if (asking) cancelAsk(); canvas.focus({ preventScroll: true }); return; }
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' || !typed.length) return;
  e.preventDefault(); at = Math.max(0, Math.min(typed.length, at + (e.key === 'ArrowUp' ? -1 : 1))); v.value = typed[at] || '';
  requestAnimationFrame(() => v.setSelectionRange(v.value.length, v.value.length));
});
$('chips').addEventListener('click', (e) => { const p = (e.target as HTMLElement).dataset.p; if (p) void ask(p); });
$('go').onclick = () => void go(true); $('stop').onclick = () => stopPlan('Stopped. You have every control.');

/* ---------- headphones ---------- */
function phones(k: Deck) {
  k.pfl = !k.pfl; AU.apply(S); const D = k.d.toUpperCase(), any = S.a.pfl || S.b.pfl;
  say(!any ? 'Headphone cue off.'
    : S.phones === 'solo' ? (k.pfl ? 'Solo: you hear only deck ' + D + ' now, and so does the room. Press again to go back.' : 'Solo off for deck ' + D + '.')
    : 'Deck ' + D + (k.pfl ? ' is in your headphones.' + (k.on ? '' : ' Press Play on it to listen.') : ' is out of your headphones.'));
  dirty = true;
}
$('phones').addEventListener('change', (e) => {
  S.phones = (e.target as HTMLSelectElement).value as PhonesMode; AU.apply(S);
  say(S.phones === 'solo' ? 'Solo mode: the headphone buttons play one deck everywhere. Use it before your set.' : 'Split mode: speakers on the ' + (S.phones === 'splitL' ? 'left' : 'right') + ' side, headphones on the other. Needs a DJ splitter cable.');
});

/* ---------- songs ---------- */
type NewSong = Omit<Song, 'len' | 'map'> & Partial<Pick<Song, 'len' | 'map'>>;
/** Put a song on a deck: set the cue, lay out hot cues around the drops, and hand the audio over. */
function adopt(k: Deck, input: NewSong, name: string) {
  const L = input.L;
  const song: Song = { ...input, len: input.len || (L ? L.length : 0), map: input.map || AU.outline(L || new Float32Array(0), input.sr) };
  Object.assign(k, { song, name, pos: 0, cue: 0, loop: null, on: false, preview: false });
  const sp = 60 / song.bpm, D = song.len / song.sr;
  k.cue = k.pos = Math.max(0, song.first);
  k.hot = k.hot.map((_, i) => { if (i > 3) return null; const b = Math.round(D / sp * i / 4 / (song.wrap ? 4 : 16)) * (song.wrap ? 4 : 16); return song.first + b * sp; });
  k.tags = []; const dr = song.wrap ? [] : song.drops || findDrops(song.map, song.bpm, song.first); song.drops = dr;
  if (dr.length) {
    const at = (b: number) => song.first + b * sp, last = Math.floor((D - song.first) / sp / 4) * 4 - 64;
    k.hot = [at(0), at(dr[0] - 16), at(dr[0]), dr[1] ? at(dr[1]) : last > 0 ? at(last) : null, null, null, null, null];
    k.tags = ['start', '16 beats before the drop', 'drop', dr[1] ? 'second drop' : 'last 64 beats'];
  }
  k.over = null; $('n' + k.d).textContent = name; $<HTMLInputElement>('b' + k.d).value = String(song.bpm); give(k); dirty = true;
}
/* Song analysis runs on a background thread, so the console keeps moving while a song loads. */
let worker: Worker | false | null = null, jobs = 0; const waiting = new Map<number, (r: AnalyzeResult) => void>();
function analyse(L: Float32Array, R: Float32Array | null, sr: number): Promise<AnalyzeResult> {
  if (worker === null) {
    try {
      const w = new Worker(URL.createObjectURL(new Blob([ANALYZER], { type: 'text/javascript' })));
      w.onmessage = (e: MessageEvent<AnalyzeResult>) => { const ok = waiting.get(e.data.job); if (ok) { waiting.delete(e.data.job); ok(e.data); } };
      worker = w;
    } catch { worker = false; }
  }
  if (!worker) { // No workers here: do it on this thread instead.
    let mix = L; if (R) { mix = new Float32Array(L.length); for (let i = 0; i < L.length; i++) mix[i] = (L[i] + R[i]) / 2; }
    const beat = AU.findBeat(mix, sr), map = AU.outline(L, sr);
    return Promise.resolve({ job: 0, L, R, beat, map, drops: findDrops(map, beat.bpm, beat.first), loud: loudness(L, R, sr) });
  }
  const w = worker, job = ++jobs;
  return new Promise((ok) => { waiting.set(job, ok); w.postMessage({ L, R, sr, job }, [L.buffer, ...(R ? [R.buffer] : [])]); });
}
const b64 = (u8: Uint8Array) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (t: string) => { const s = atob(t), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
const packMap = (m: WaveMap): SavedAnalysis['map'] => ({ rate: m.rate, n: m.n, lo: b64(m.lo), mi: b64(m.mi), hi: b64(m.hi) });
function unpackMap(m: SavedAnalysis['map']): WaveMap {
  const lo = unb64(m.lo), mi = unb64(m.mi), hi = unb64(m.hi);
  if (lo.length !== m.n || mi.length !== m.n || hi.length !== m.n) throw Error('bad map');
  return { rate: m.rate, n: m.n, lo, mi, hi };
}
/** Sets each song's trim from its measured loudness, so songs from different years sound about as loud. On by default. */
let matchLoud = true;
try { matchLoud = localStorage.getItem('vibedj.loud') !== 'off'; } catch { /* storage blocked */ }
{
  const box = $<HTMLInputElement>('loudmatch'); box.checked = matchLoud;
  box.addEventListener('change', () => { matchLoud = box.checked; try { localStorage.setItem('vibedj.loud', matchLoud ? 'on' : 'off'); } catch { /* storage blocked */ } say(matchLoud ? 'Loudness matching on: each song you load gets its trim set.' : 'Loudness matching off. Trim stays where you put it.'); });
}
/** Counts loads per deck, so a slow load that finishes after a newer one is dropped. */
const loading: Record<DeckId, number> = { a: 0, b: 0 };
function busyDeck(k: Deck) {
  const D = k.d.toUpperCase(); say('Deck ' + D + ' is playing. Pause it first, or load onto the other deck.');
  bus.toast({ id: 'load-' + k.d, kind: 'warn', title: 'Deck ' + D + ' is playing', text: 'Pause it first, or load onto the other deck.' });
}
interface AudioFile { name: string; arrayBuffer(): Promise<ArrayBuffer> }
async function load(k: Deck, file: AudioFile | undefined, from?: LibrarySong, saved?: SavedAnalysis | null): Promise<boolean> {
  if (!file) return false;
  if (k.on) { busyDeck(k); return false; }
  const D = k.d.toUpperCase(), mine = ++loading[k.d];
  const tid = 'load-' + k.d; say('Reading ' + file.name + '.'); bus.toast({ id: tid, kind: 'busy', title: file.name, text: 'Reading the song for deck ' + D });
  try {
    await awake();
    const ctx = AU.ctx; if (!ctx) throw Error('no audio');
    let buf: AudioBuffer | null = await ctx.decodeAudioData(await file.arrayBuffer());
    if (buf.duration < 5) throw Error('short');
    // Take our own copy of each channel and let the decoded buffer go, so nothing else holds the song.
    const sr = buf.sampleRate, len = buf.length, duration = buf.duration, L = new Float32Array(len); buf.copyFromChannel(L, 0);
    let R: Float32Array<ArrayBuffer> | null = null; if (buf.numberOfChannels > 1) { R = new Float32Array(len); buf.copyFromChannel(R, 1); } buf = null;
    let a: AnalyzeResult | null = null;
    // Analyses saved before loudness matching are done again once, to measure it.
    if (saved && saved.loud !== undefined) {
      try {
        const map = unpackMap(saved.map);
        if (Math.abs(map.n / map.rate - duration) < 1) a = { job: 0, L, R, beat: { bpm: saved.bpm, first: saved.first, sure: saved.sure !== false }, map, drops: saved.drops || [], loud: saved.loud, cached: true };
      } catch { a = null; }
    }
    if (!a) { bus.toast({ id: tid, kind: 'busy', title: file.name, text: 'Finding the beat and the drops. You can keep mixing.' }); say('Finding the beat in ' + file.name + '. You can keep mixing.'); a = await analyse(L, R, sr); if (a.error) throw Error(a.error); }
    if (mine !== loading[k.d]) return false; if (k.on) { busyDeck(k); return false; } // Another song was asked for meanwhile, or the deck started playing.
    if (S.auto && (S.auto.from === k || S.auto.to === k)) endAuto('stopped', 'A new song was loaded.'); if (plan) stopPlan();
    if (lyrArm && (lyrArm.from === k || lyrArm.to === k)) cancelLyric('A new song was loaded, so the lyric drop is off.');
    const known = from && from.bpm && Math.abs(from.bpm / a.beat.bpm - 1) < 0.2 ? from.bpm : a.beat.bpm;
    if (AU.chan[k.d]) send(k, { free: true }); // Let the old song go before handing over the new one.
    adopt(k, { L: a.L, R: a.R, len, sr, bpm: known, first: a.beat.first, wrap: false, map: a.map, drops: a.drops, sure: a.beat.sure }, file.name.replace(/\.[^.]+$/, ''));
    k.libId = from ? from.id : null; k.prompt = from && from.tags && from.tags.length ? from.tags : undefined; void lyricsFor(k);
    if (from && LOCAL) {
      api('/api/meta', { id: from.id, bpm: known, duration }).catch(() => {});
      if (!a.cached) api('/api/analysis/' + encodeURIComponent(from.id), { bpm: a.beat.bpm, first: a.beat.first, sure: a.beat.sure, drops: a.drops, loud: a.loud, map: packMap(a.map) }).catch(() => {});
    }
    k.synced = false; setTempo(k, 0);
    if (matchLoud && a.loud !== undefined && a.loud > -60) { k.trim = trimFor(a.loud); AU.apply(S); }
    const guess = k.tags[2] === 'drop' ? ' Pad 3 is my best guess at the drop.' : '';
    say('Deck ' + D + ' is ready at ' + known + ' BPM.' + guess + (a.beat.sure ? '' : ' The beat is hard to hear, so check the BPM.'));
    bus.toast({ id: tid, kind: a.beat.sure ? 'ok' : 'warn', title: 'Deck ' + D + ' is ready', text: k.name + ', ' + known + ' BPM' + (guess ? '. Drop on pad 3.' : '.') + (a.beat.sure ? '' : ' The beat is hard to hear, so check the BPM.') });
    return true;
  } catch { if (mine === loading[k.d]) bus.toast({ id: tid, kind: 'error', title: 'Could not load ' + file.name, text: 'Use an unprotected MP3, M4A or WAV file longer than 5 seconds.' }); if (mine === loading[k.d]) say('Could not load ' + file.name + '. Use an unprotected MP3, M4A or WAV file longer than 5 seconds.'); return false; }
}
async function fromLibrary(k: Deck, song: LibrarySong): Promise<boolean> {
  if (k.on) { busyDeck(k); return false; }
  const name = (song.artist ? song.artist + ' - ' : '') + song.title; say('Loading ' + name + ' onto deck ' + k.d.toUpperCase() + '.'); bus.toast({ id: 'load-' + k.d, kind: 'busy', title: name, text: 'Loading onto deck ' + k.d.toUpperCase() });
  try {
    const [r, saved] = await Promise.all([fetch('/api/song/' + encodeURIComponent(song.id)), api<SavedAnalysis>('/api/analysis/' + encodeURIComponent(song.id)).catch(() => null)]);
    if (!r.ok) throw Error(); const buf = await r.arrayBuffer();
    return load(k, { name, arrayBuffer: async () => buf }, song, saved);
  } catch { bus.toast({ id: 'load-' + k.d, kind: 'error', title: 'Could not read ' + name, text: 'Is VibeDJ still running, and the song still in the folder?' }); say('Could not read ' + name + ' from the music folder.'); return false; }
}
for (const d of DECKS) {
  $('f' + d).addEventListener('change', (e) => { const f = e.target as HTMLInputElement; void load(S[d], f.files?.[0]); f.value = ''; });
  $('b' + d).addEventListener('change', (e) => {
    const f = e.target as HTMLInputElement, v = +f.value, k = S[d];
    if (v >= 50 && v <= 220) {
      k.song.bpm = v; if (k.libId && LOCAL) api('/api/meta', { id: k.libId, bpm: v }).catch(() => {});
      if (k.loop) setLoop(k, true); say('Deck ' + d.toUpperCase() + ' BPM set to ' + v + '.'); dirty = true;
    } else f.value = String(k.song.bpm);
  });
}
const dropAt = (e: DragEvent) => (e.clientX < innerWidth / 2 ? 'a' : 'b');
const dropMark = (v: DeckId | '') => { document.documentElement.dataset.drop = v; };
addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer?.types.includes('Files')) dropMark(dropAt(e)); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) dropMark(''); });
addEventListener('drop', (e) => { e.preventDefault(); dropMark(''); void load(S[dropAt(e)], e.dataTransfer?.files[0]); });

/* ---------- scene ---------- */
const canvas = $<HTMLCanvasElement>('c'); let gl: T.WebGLRenderer;
try { gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
catch (e) { $('wait').textContent = 'This browser has 3D graphics turned off, so the console cannot be drawn. Try Chrome or Safari on your laptop.'; throw e; }
gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap; gl.toneMapping = T.NeutralToneMapping; gl.toneMappingExposure = 1.05;
const scene = new T.Scene(), cam = new T.PerspectiveCamera(30, 1, 0.5, 200); scene.background = new T.Color(THEME.room); scene.fog = new T.Fog(THEME.room, 48, 110);
{ const p = new T.PMREMGenerator(gl); scene.environment = p.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.42; }
const key = new T.DirectionalLight('#fff4e6', 2.1); key.position.set(-9, 22, -9); key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -15, right: 15, top: 11, bottom: -11, near: 5, far: 50 }); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03; scene.add(key);
const wash = {} as Record<DeckId, T.PointLight>;
for (const [d, x] of [['a', -15], ['b', 15]] as const) { const l = new T.PointLight(COL[d], 60, 40, 1.6); l.position.set(x, 7, -8); scene.add(l); wash[d] = l; }
const M = (c: string, r = 0.5, m = 0.1, o: T.MeshStandardMaterialParameters = {}) => new T.MeshStandardMaterial({ color: c, roughness: r, metalness: m, ...o });
const mat = { table: M(THEME.mode === 'light' ? '#c4c7cc' : '#17171a', 0.72, 0.1), body: M('#1b1c1f', 0.55, 0.45), face: M('#232427', 0.62, 0.5), trim: M('#8b8d91', 0.28, 0.95), rubber: M('#101012', 0.85, 0), knob: M('#2c2d31', 0.42, 0.3), white: M('#f4f3ef', 0.5, 0), cap: M('#d9d9d6', 0.35, 0.5), slot: M('#050506', 0.9, 0) };
function add<Mat extends T.Material>(g: T.BufferGeometry, m: Mat, x: number, y: number, z: number, p: T.Object3D = scene, sh = true): T.Mesh<T.BufferGeometry, Mat> {
  const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = sh; o.receiveShadow = true; p.add(o); return o;
}
const rb = (w: number, h: number, d: number, r = 0.08) => new RoundedBoxGeometry(w, h, d, 3, r);
const cyl = (a: number, b: number, h: number, n = 48) => new T.CylinderGeometry(a, b, h, n);
const table = add(new T.PlaneGeometry(200, 120), mat.table, 0, -1.25, 0, scene, false); table.rotation.x = -Math.PI / 2;
add(rb(8.3, 1.1, 10.6, 0.16), mat.body, -7.05, -0.6, 0); add(rb(8.3, 1.1, 10.6, 0.16), mat.body, 7.05, -0.6, 0); add(rb(5.7, 1.1, 10.6, 0.16), mat.body, 0, -0.6, 0);
for (const [x, w] of [[-7.05, 8.05], [7.05, 8.05], [0, 5.45]]) add(rb(w, 0.08, 10.34, 0.04), mat.face, x, -0.04, 0, scene, false);
for (const x of [-10.6, -3.5, 3.5, 10.6]) for (const z of [-4.7, 4.7]) add(cyl(0.4, 0.45, 0.2), mat.rubber, x, -1.2, z);
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!, r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,.75)'); r.addColorStop(0.4, 'rgba(255,255,255,.2)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new T.CanvasTexture(c);
})();
function glow(c: string, x: number, z: number, s: number, p: T.Object3D = scene, y = 0.03) {
  const m = new T.Mesh(new T.PlaneGeometry(s, s), new T.MeshBasicMaterial({ map: glowTex, color: c, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0 }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); p.add(m); return m;
}
const led = (c: string) => new T.MeshStandardMaterial({ color: '#191a1c', emissive: c, emissiveIntensity: 0.1, roughness: 0.45 });

/* printed labels, drawn onto one big texture */
type Mark = [text: string, x: number, z: number, size: number, color: string, align: CanvasTextAlign] | [text: null, x: number, z: number, x2: number, z2: number, color: string, width: number];
const LW = 22.6, LD = 10.6, lc = document.createElement('canvas'); lc.width = 4096; lc.height = Math.round(4096 * LD / LW);
const lt = new T.CanvasTexture(lc); lt.colorSpace = T.SRGBColorSpace; lt.anisotropy = 8; const marks: Mark[] = [];
const print = (t: string, x: number, z: number, s = 0.24, c = '#e9e7e2', al: CanvasTextAlign = 'center') => marks.push([t, x, z, s, c, al]);
const line = (x: number, z: number, x2: number, z2: number, c = '#85868a', w = 0.025) => marks.push([null, x, z, x2, z2, c, w]);
function ink() {
  const g = lc.getContext('2d')!, k = 4096 / LW, X = (x: number) => (x + LW / 2) * k, Z = (z: number) => (z + LD / 2) * k;
  g.clearRect(0, 0, lc.width, lc.height); g.textBaseline = 'middle';
  for (const m of marks) {
    if (m[0] === null) { g.strokeStyle = m[5]; g.lineWidth = m[6] * k; g.beginPath(); g.moveTo(X(m[1]), Z(m[2])); g.lineTo(X(m[3]), Z(m[4])); g.stroke(); }
    else { g.font = `600 ${m[3] * k}px ${FONT}`; g.fillStyle = m[4]; g.textAlign = m[5]; g.fillText(m[0], X(m[1]), Z(m[2])); }
  }
  lt.needsUpdate = true; dirty = true;
}
{ const p = new T.Mesh(new T.PlaneGeometry(LW, LD), new T.MeshBasicMaterial({ map: lt, transparent: true, depthWrite: false, toneMapped: false })); p.rotation.x = -Math.PI / 2; p.position.y = 0.008; p.renderOrder = 1; scene.add(p); }

/* ---------- controls ---------- */
interface Dial { name: string; id?: ControlKey; c?: string | null; def: number; get(): number; set(v: number): void; text(): string }
interface FaderOpts extends Dial { w?: number; flip?: boolean }
interface ButtonOpts { name: string; c: string; w?: number; h?: number; r?: number; lit(): number; color?(): string; down(): unknown; up?(): void; long?(): void }
type Hit =
  | (Dial & { kind: 'knob'; axis?: undefined; flip?: undefined })
  | (FaderOpts & { kind: 'fader'; axis: 'x' | 'z'; x: number; z: number; len: number })
  | (ButtonOpts & { kind: 'button'; push: number })
  | { kind: 'jog'; k: Deck; x: number; z: number; name: string }
  | { kind: 'screen'; k: Deck; name: string };
const hits: T.Mesh[] = [], view: (() => void)[] = [];
/** Named controls, so the keyboard can show their value. */
const ctl: Partial<Record<ControlKey, Dial>> = {};
const ghost = new T.MeshBasicMaterial({ visible: false });
const hitOf = (o: T.Object3D) => o.userData as Hit;
function hit(g: T.BufferGeometry, x: number, y: number, z: number, c: Hit, p: T.Object3D = scene) { const h = new T.Mesh(g, ghost); h.position.set(x, y, z); h.userData = c; p.add(h); hits.push(h); return h; }
function knob(x: number, z: number, r: number, o: Dial) {
  const G = new T.Group(); G.position.set(x, 0, z); scene.add(G);
  add(cyl(r * 1.16, r * 1.2, 0.08), mat.slot, 0, 0.04, 0, G, false); add(cyl(r * 0.92, r, 0.42, 28), mat.knob, 0, 0.28, 0, G);
  add(cyl(r * 0.74, r * 0.8, 0.24), M(o.c || '#3b3c41', 0.35, 0.5), 0, 0.58, 0, G); add(rb(r * 0.14, 0.04, r * 0.72, 0.015), mat.white, 0, 0.71, -r * 0.4, G, false);
  for (let i = 0; i < 11; i++) { const a = (-135 + i * 27) * Math.PI / 180; line(x + Math.sin(a) * r * 1.36, z - Math.cos(a) * r * 1.36, x + Math.sin(a) * r * 1.55, z - Math.cos(a) * r * 1.55, i === 5 ? '#f3f2ef' : '#85868a', 0.035); }
  const ring = add(new T.TorusGeometry(r * 1.2, 0.035, 8, 48), led('#4f93ff'), 0, 0.07, 0, G, false); ring.rotation.x = Math.PI / 2; ring.visible = false;
  hit(cyl(r * 1.35, r * 1.35, 0.8, 16), x, 0.4, z, { kind: 'knob', ...o }); if (o.id) ctl[o.id] = o;
  view.push(() => { G.rotation.y = -(o.get() - 0.5) * 270 * Math.PI / 180; ring.visible = !!(o.id && owned(o.id)); ring.material.emissiveIntensity = 1.5; });
}
function fader(x: number, z: number, len: number, dir: 'x' | 'z', o: FaderOpts) {
  const h = dir === 'x', G = new T.Group(); G.position.set(x, 0, z); scene.add(G);
  add(rb(h ? len + 0.5 : 0.16, 0.05, h ? 0.16 : len + 0.5, 0.02), mat.slot, 0, 0.005, 0, G, false);
  const C = new T.Group(); G.add(C);
  add(rb(h ? 0.42 : o.w || 0.84, 0.3, h ? 0.86 : 0.46, 0.06), mat.cap, 0, 0.3, 0, C);
  add(rb(h ? 0.05 : (o.w || 0.84) - 0.06, 0.02, h ? 0.8 : 0.05, 0.005), M(o.c || '#111', 0.5), 0, 0.456, 0, C, false);
  add(rb(0.12, 0.3, 0.12, 0.02), mat.slot, 0, 0.1, 0, C, false);
  const ring = add(rb(h ? 0.56 : 1, 0.04, h ? 1 : 0.6, 0.015), led('#4f93ff'), 0, 0.16, 0, C, false);
  hit(new T.BoxGeometry(h ? len + 1 : 1.05, 0.6, h ? 1.1 : len + 0.8), x, 0.3, z, { kind: 'fader', axis: dir, x, z, len, ...o }); if (o.id) ctl[o.id] = o;
  view.push(() => { const v = (o.get() - 0.5) * len; if (h) C.position.x = v; else C.position.z = o.flip ? v : -v; ring.visible = !!(o.id && owned(o.id)); ring.material.emissiveIntensity = 1.5; });
}
function button(x: number, z: number, o: ButtonOpts) {
  const r = o.r, G = new T.Group(); G.position.set(x, 0, z); scene.add(G);
  const w = o.w || 0.8, d = o.h || 0.42, m = led(o.c);
  const cap = r ? add(cyl(r * 0.82, r * 0.86, 0.2), mat.knob, 0, 0.14, 0, G) : add(rb(w, 0.2, d, 0.06), m, 0, 0.1, 0, G);
  if (r) { add(cyl(r * 1.1, r * 1.14, 0.1), mat.trim, 0, 0.04, 0, G, false); const t = add(new T.TorusGeometry(r * 0.95, 0.06, 10, 56), m, 0, 0.13, 0, G, false); t.rotation.x = Math.PI / 2; }
  const gl0 = glow(o.c, x, z, r ? r * 4.4 : Math.max(w, d) * 2.4), y0 = cap.position.y;
  const c: Hit & { kind: 'button' } = { kind: 'button', ...o, push: 0 };
  hit(r ? cyl(r * 1.15, r * 1.15, 0.5, 20) : new T.BoxGeometry(w + 0.12, 0.5, Math.max(d + 0.12, 0.5)), x, 0.2, z, c);
  view.push(() => {
    const on = +o.lit(), cc = o.color && o.color();
    if (cc) { m.emissive.set(cc); gl0.material.color.set(cc); }
    m.emissiveIntensity = 0.1 + on * 0.95; gl0.material.opacity = on * 0.4; cap.position.y = y0 - c.push * 0.07;
  });
}
/** The play and pause symbol printed on the Play button. */
function glyph(x: number, z: number, s: number) {
  const sh = new T.Shape(); sh.moveTo(-0.5 * s, 0.55 * s); sh.lineTo(0.15 * s, 0); sh.lineTo(-0.5 * s, -0.55 * s);
  const m = new T.Mesh(new T.ShapeGeometry(sh), new T.MeshBasicMaterial({ color: '#f4f3ef' })); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.25, z); scene.add(m);
  for (const k of [0.32, 0.6]) { const b = new T.Mesh(new T.PlaneGeometry(0.14 * s, 1.1 * s), m.material); b.rotation.x = -Math.PI / 2; b.position.set(x + k * s, 0.25, z); scene.add(b); }
}
const pct = (v: number) => Math.round(v * 100) + '%';

async function padDown(k: Deck, i: number) {
  await awake(); const D = k.d.toUpperCase(), h = k.hot[i];
  if (h === null) { k.pos = fresh(k); k.hot[i] = k.pos; k.tags[i] = ''; say('Hot cue ' + (i + 1) + ' saved on deck ' + D + '.'); }
  else { if (k.loop) setLoop(k, false); seek(k, h); if (!k.on) await setOn(k, true); }
  dirty = true;
}
function padClear(k: Deck, i: number) { k.hot[i] = null; say('Hot cue ' + (i + 1) + ' cleared on deck ' + k.d.toUpperCase() + '.'); dirty = true; }
function deck(k: Deck, cx: number) {
  const D = k.d.toUpperCase(), c = COL[k.d];
  /* screen */
  const sc = document.createElement('canvas'); sc.width = 1024; sc.height = 400; const tx = new T.CanvasTexture(sc); tx.colorSpace = T.SRGBColorSpace; tx.anisotropy = 8;
  const H = new T.Group(); H.position.set(cx, 0.66, -3.85); H.rotation.x = 0.42; scene.add(H);
  add(rb(7.5, 0.5, 3.06, 0.12), mat.body, 0, -0.1, 0, H); add(rb(7.2, 0.04, 2.84, 0.02), mat.slot, 0, 0.16, 0, H, false);
  const P = new T.Mesh(new T.PlaneGeometry(6.96, 2.72), new T.MeshBasicMaterial({ map: tx, toneMapped: false })); P.rotation.x = -Math.PI / 2; P.position.y = 0.19; H.add(P);
  const sh: Hit = { kind: 'screen', k, name: 'Deck ' + D + ' screen' }; P.userData = sh; hits.push(P); k.screen = { g: sc.getContext('2d')!, tx };
  add(rb(7.1, 1, 1.6, 0.1), mat.body, cx, 0.3, -4.4);
  /* jog */
  const jx = cx + 0.05, jz = 1.6, R = 2.4, J = new T.Group(); J.position.set(jx, 0, jz); scene.add(J);
  add(cyl(R + 0.16, R + 0.22, 0.16, 96), mat.trim, 0, 0.06, 0, J); add(cyl(R, R + 0.06, 0.34, 96), mat.rubber, 0, 0.25, 0, J);
  const spin = new T.Group(); J.add(spin);
  const notch = new T.InstancedMesh(cyl(0.085, 0.085, 0.05, 12), mat.knob, 60), mx = new T.Matrix4();
  for (let i = 0; i < 60; i++) { const a = i / 60 * 6.2832; mx.setPosition(Math.cos(a) * (R - 0.2), 0.43, Math.sin(a) * (R - 0.2)); notch.setMatrixAt(i, mx); }
  spin.add(notch);
  add(cyl(R - 0.46, R - 0.42, 0.1, 96), M('#4b4d52', 0.46, 0.9), 0, 0.46, 0, spin);
  for (let i = 1; i < 6; i++) { const t = add(new T.TorusGeometry(R - 0.55 - i * 0.16, 0.008, 4, 96), mat.rubber, 0, 0.512, 0, spin, false); t.rotation.x = Math.PI / 2; }
  add(rb(0.09, 0.02, 0.8, 0.008), mat.white, 0, 0.52, -(R - 0.92), spin, false);
  const ringM = led(c), ring = add(new T.TorusGeometry(R - 0.42, 0.045, 10, 120), ringM, 0, 0.47, 0, J, false); ring.rotation.x = Math.PI / 2;
  add(cyl(0.78, 0.78, 0.08, 64), mat.slot, 0, 0.52, 0, J, false);
  const jc = document.createElement('canvas'); jc.width = jc.height = 256; const jt = new T.CanvasTexture(jc); jt.colorSpace = T.SRGBColorSpace;
  const jp = new T.Mesh(new T.CircleGeometry(0.72, 48), new T.MeshBasicMaterial({ map: jt, toneMapped: false })); jp.rotation.x = -Math.PI / 2; jp.position.y = 0.566; J.add(jp); k.hub = { g: jc.getContext('2d')!, jt };
  const jg = glow(c, jx, jz, 8.2);
  hit(cyl(R, R, 0.5, 48), jx, 0.28, jz, { kind: 'jog', k, x: jx, z: jz, name: 'Deck ' + D + ' jog wheel' });
  view.push(() => { spin.rotation.y = -(k.pos / REV) * 6.2832; ringM.emissiveIntensity = k.hold ? 1.8 : k.on ? 0.95 + k.lvl * 0.5 : 0.3; jg.material.opacity = k.on ? 0.1 + k.lvl * 0.16 : 0.04; });
  /* pads */
  for (let i = 0; i < 8; i++) {
    const x = cx - 3.32 + i * 0.949;
    button(x, -1.72, { name: 'Deck ' + D + ' hot cue ' + (i + 1), w: 0.82, h: 0.6, c: PADS[i], lit: () => (k.hot[i] === null ? 0 : 0.75), down: () => padDown(k, i), long: () => padClear(k, i) });
    print(String(i + 1), x, -1.24, 0.2);
  }
  /* left column */
  const lx = cx - 3.4;
  button(lx, -0.62, { name: 'Deck ' + D + ' loop', w: 1, h: 0.46, c: '#46d17c', lit: () => (k.loop ? 1 : 0.12), down: () => { void awake(); setLoop(k, !k.loop); } }); print('Loop', lx, -0.2, 0.23);
  button(lx - 0.27, 0.24, { name: 'Deck ' + D + ' halve loop', w: 0.46, h: 0.42, c: '#f4f3ef', lit: () => 0.12, down: () => loopSize(k, 0.5) });
  button(lx + 0.27, 0.24, { name: 'Deck ' + D + ' double loop', w: 0.46, h: 0.42, c: '#f4f3ef', lit: () => 0.12, down: () => loopSize(k, 2) });
  print('½', lx - 0.27, 0.62, 0.24); print('2×', lx + 0.27, 0.62, 0.24);
  button(lx, 2.62, { name: 'Deck ' + D + ' cue', r: 0.5, c: '#ff9a1f', lit: () => (k.on ? 0.25 : atCue(k) ? 1 : 0.5), down: () => cueDown(k), up: () => cueUp(k) }); print('Cue', lx, 1.86, 0.26);
  button(lx, 4.32, { name: 'Deck ' + D + ' play', r: 0.54, c: '#3ddc6e', lit: () => (k.on ? 1 : 0.3), down: () => play(k) }); print('Play', lx, 3.5, 0.26); glyph(lx, 4.32, 0.36);
  /* right column */
  const rx = cx + 3.4;
  button(rx, -0.62, { name: 'Deck ' + D + ' sync', w: 1, h: 0.46, c: THEME.palette[0], lit: () => (Math.abs(bpm(S.a) - bpm(S.b)) < 0.02 ? 1 : 0.12), down: async () => { await awake(); sync(k); } }); print('Sync', rx, -0.2, 0.23);
  fader(rx, 2.4, 3.3, 'z', {
    name: 'Deck ' + D + ' tempo', id: `${k.d}.tempo`, w: 0.8, c, flip: true, def: 0.5, get: () => (k.tempo + 8) / 16,
    set: (v) => { k.synced = false; setTempo(k, Math.abs(v - 0.5) < 0.012 ? 0 : v * 16 - 8); },
    text: () => (k.tempo > 0 ? '+' : '') + k.tempo.toFixed(1) + '%, ' + bpm(k).toFixed(1) + ' BPM',
  });
  print('Tempo', rx, 0.3, 0.23);
  for (let i = 0; i < 9; i++) { const z = 0.75 + i * 3.3 / 8; line(rx + 0.5, z, rx + (i === 4 ? 0.74 : 0.64), z, i === 4 ? '#f3f2ef' : '#85868a'); }
  print('-', rx + 0.66, 0.5, 0.26); print('+', rx + 0.66, 4.34, 0.26);
  print(D, cx - 2.35, 4.72, 0.5, c);
}
adopt(S.a, S.a.song, S.a.name); adopt(S.b, S.b.song, S.b.name);
deck(S.a, -7.05); deck(S.b, 7.05);

/* mixer */
const db = (v: number) => (v < 0.5 ? (-40 * Math.pow(1 - v * 2, 1.5)).toFixed(0) : '+' + (9 * (v * 2 - 1)).toFixed(0)) + ' dB';
const segs = {} as Record<DeckId, T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>[]>;
const EQ: [Exclude<Control, 'vol' | 'tempo'>, string][] = [['trim', 'Trim'], ['hi', 'High'], ['mid', 'Mid'], ['low', 'Low'], ['filter', 'Filter']];
for (const [k, x] of [[S.a, -1.75], [S.b, 1.75]] as const) {
  const D = k.d.toUpperCase(), set = (p: Control) => (v: number) => { k[p] = v; AU.apply(S); };
  EQ.forEach(([p, n], i) => {
    const z = -4.35 + i * 1.2;
    knob(x, z, p === 'filter' ? 0.36 : 0.32, {
      name: 'Channel ' + D + ' ' + n.toLowerCase(), id: `${k.d}.${p}`, c: p === 'filter' ? COL[k.d] : null, def: 0.5, get: () => k[p], set: set(p),
      text: () => (p === 'trim' ? pct(k[p] * 2) : p === 'filter' ? (k[p] < 0.48 ? 'low pass' : k[p] > 0.52 ? 'high pass' : 'off') : db(k[p])),
    });
    print(n, x < 0 ? -0.86 : 0.86, z, 0.21);
  });
  fader(x, 2.25, 1.9, 'z', { name: 'Channel ' + D + ' volume', id: `${k.d}.vol`, c: COL[k.d], def: 0.85, get: () => k.vol, set: set('vol'), text: () => pct(k.vol) });
  for (let i = 0; i < 11; i++) { const z = 1.3 + i * 0.19; for (const s of [-1, 1]) line(x + s * 0.5, z, x + s * (i % 5 ? 0.6 : 0.68), z); }
  button(x, 3.74, { name: 'Headphone cue ' + D, w: 0.86, h: 0.36, c: COL[k.d], lit: () => (k.pfl ? 1 : 0.15), down: async () => { await awake(); phones(k); } }); print('Phones', x < 0 ? -0.9 : 0.9, 3.74, 0.19);
  segs[k.d] = Array.from({ length: 15 }, (_, i) => add(rb(0.3, 0.05, 0.14, 0.015), led(i > 12 ? '#ff4a3d' : i > 9 ? '#ffb02e' : '#3ddc6e'), x < 0 ? -0.32 : 0.32, 0.03, -1.1 - i * 0.2, scene, false));
}
knob(0, 0.45, 0.34, { name: 'Master volume', def: 0.75, get: () => S.master, set: (v) => { S.master = v; AU.apply(S); }, text: () => pct(S.master) }); print('Master', 0, 1.08, 0.2);
button(0, 2.1, { name: 'Auto mix', w: 1.2, h: 0.62, c: '#4f93ff', lit: () => (S.auto ? 1 : 0.35), down: autoMix }); print('Auto mix', 0, 2.62, 0.24);
knob(0, 3.36, 0.25, { name: 'Headphone level', def: 0.75, get: () => S.plevel, set: (v) => { S.plevel = v; AU.apply(S); }, text: () => pct(S.plevel) });
fader(0, 4.35, 2.7, 'x', { name: 'Crossfader', id: 'xf', def: 0.5, get: () => S.xf, set: (v) => { S.xf = v; AU.apply(S); }, text: () => (S.xf < 0.02 ? 'deck A only' : S.xf > 0.98 ? 'deck B only' : pct(S.xf) + ' towards B') });
print('A', -2.1, 4.35, 0.3, COL.a); print('B', 2.1, 4.35, 0.3, COL.b);

/* ---------- deck screens ---------- */
const mmss = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
/** The whole-song strip along the bottom of the screen. Drawn once per song. */
function overview(k: Deck) {
  const c = document.createElement('canvas'); c.width = 984; c.height = 64; const g = c.getContext('2d')!, m = k.song.map;
  for (let x = 0; x < 984; x++) {
    const a = Math.floor(x / 984 * m.n), b = Math.max(a + 1, Math.floor((x + 1) / 984 * m.n)); let l = 0, h = 0;
    for (let i = a; i < b; i += Math.max(1, (b - a) >> 5)) { l = Math.max(l, m.lo[i]); h = Math.max(h, m.mi[i], m.hi[i]); }
    g.fillStyle = COL[k.d]; g.globalAlpha = 0.55; const y = Math.max(l, h) / 255 * 60; g.fillRect(x, 64 - y, 1, y);
    g.globalAlpha = 1; g.fillStyle = '#fff'; g.fillRect(x, 64 - h / 255 * 30, 1, h / 255 * 30);
  }
  return c;
}
function paint(k: Deck) {
  if (!k.screen || !k.hub) return;
  const { g, tx } = k.screen, m = k.song.map, W = 1024, mid = 222, sp = 60 / k.song.bpm, D = dur(k), px = 150 / sp * 0.9, col = COL[k.d];
  g.fillStyle = '#060708'; g.fillRect(0, 0, W, 400); g.textBaseline = 'alphabetic';
  g.fillStyle = col; g.fillRect(0, 0, 70, 84); g.fillStyle = '#0b0b0d'; g.font = `700 60px ${FONT}`; g.textAlign = 'center'; g.fillText(k.d.toUpperCase(), 35, 63);
  g.textAlign = 'right'; g.fillStyle = '#fff'; g.font = `700 58px ${FONT}`; g.fillText(bpm(k).toFixed(1), 1004, 60);
  g.font = `600 40px ${FONT}`; g.fillText(k.song.wrap ? mmss(k.pos) : '-' + mmss(Math.max(0, D - k.pos)), 820, 56);
  g.save(); g.beginPath(); g.rect(84, 0, 590, 84); g.clip(); g.textAlign = 'left'; g.fillText(k.name, 92, 56); g.restore();
  g.fillStyle = '#101214'; g.fillRect(0, 96, W, 252 - 4);
  if (k.loop) { g.fillStyle = 'rgba(70,209,124,.28)'; g.fillRect(512 + (k.loop[0] - k.pos) * px, 96, (k.loop[1] - k.loop[0]) * px, 248); }
  const b0 = Math.ceil((k.pos - 512 / px - k.song.first) / sp), b1 = (k.pos + 512 / px - k.song.first) / sp;
  for (let b = b0; b <= b1; b++) { const x = 512 + (k.song.first + b * sp - k.pos) * px; g.fillStyle = b % 4 ? '#3b3e42' : '#8f9296'; g.fillRect(x - 1, 96, b % 4 ? 2 : 4, 248); }
  const wr = k.song.wrap;
  const bands: [Uint8Array, string, number][] = [[m.lo, col, 112], [m.mi, k.d === 'a' ? '#ffd0a6' : '#c3dbff', 84], [m.hi, '#ffffff', 60]];
  for (const [arr, c, s] of bands) {
    g.fillStyle = c; g.beginPath();
    for (let x = 0; x < W; x += 3) {
      const t0 = k.pos + (x - 512) / px; let i = Math.round(t0 * m.rate); if (wr) i = ((i % m.n) + m.n) % m.n; if (i < 0 || i >= m.n) continue;
      const h = Math.max(arr[i], arr[i + 1] || 0) / 255 * s; g.rect(x, mid - h, 2, h * 2);
    }
    g.fill();
  }
  k.hot.forEach((t, i) => {
    if (t === null) return; let x = (t - k.pos) * px; if (wr) { const w = D * px; x = ((x + w / 2) % w + w) % w - w / 2; } x += 512; if (x < -30 || x > W + 30) return;
    g.fillStyle = PADS[i]; g.fillRect(x - 2, 96, 4, 248); g.fillRect(x - 2, 96, 34, 34); g.fillStyle = '#0b0b0d'; g.font = `700 28px ${FONT}`; g.textAlign = 'center'; g.fillText(String(i + 1), x + 15, 123);
  });
  g.fillStyle = '#ff3b30'; g.fillRect(510, 92, 5, 256);
  k.over ||= overview(k); g.drawImage(k.over, 0, 0, 984, 64, 20, 350, 984, 48);
  const q = 20 + k.pos / D * 984; g.fillStyle = 'rgba(6,7,8,.62)'; g.fillRect(20, 350, q - 20, 48); g.fillStyle = '#ff3b30'; g.fillRect(q - 2, 346, 5, 54);
  k.hot.forEach((t, i) => { if (t !== null) { g.fillStyle = PADS[i]; g.fillRect(20 + t / D * 984 - 3, 344, 8, 9); } }); tx.needsUpdate = true;
  const h = k.hub.g;
  h.fillStyle = '#060708'; h.fillRect(0, 0, 256, 256); h.strokeStyle = '#2b2e32'; h.lineWidth = 16; h.beginPath(); h.arc(128, 128, 108, 0, 6.2832); h.stroke();
  h.strokeStyle = col; h.beginPath(); h.arc(128, 128, 108, -1.5708, -1.5708 + k.pos / D * 6.2832); h.stroke();
  h.fillStyle = '#fff'; h.textAlign = 'center'; h.font = `700 66px ${FONT}`; h.fillText(bpm(k).toFixed(1), 128, 142);
  h.font = `600 34px ${FONT}`; h.fillStyle = k.loop ? '#46d17c' : '#b3b1ac'; h.fillText(k.loop ? 'loop ' + k.beats : 'BPM', 128, 184); k.hub.jt.needsUpdate = true;
}

/* ---------- camera ---------- */
type View = 'all' | 'a' | 'mix' | 'b';
const V: Record<View, [x: number, z: number, w: number, d: number]> = { all: [0, 0.1, 22.9, 10.6], a: [-7.05, 0, 8.7, 10.7], mix: [0, 0, 6.2, 10.7], b: [7.05, 0, 8.7, 10.7] };
let vw: View = 'all', az = 0, el = 1.02, zoom = 1; const cur = { x: 0, z: 0.1, w: 22.9, d: 10.6 };
function place() {
  const asp = cam.aspect, t = Math.tan(cam.fov * Math.PI / 360), hd = cur.d * Math.sin(el) + 1.4;
  const dist = (Math.max(cur.w / 2 / (t * asp), hd / 2 / t) * 1.02 + cur.d * 0.5 * Math.cos(el) * 0.8) * zoom;
  cam.position.set(cur.x + Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, cur.z + Math.cos(az) * Math.cos(el) * dist); cam.lookAt(cur.x, 0, cur.z); cam.updateMatrixWorld();
}
function size() {
  const parent = canvas.parentElement; if (!parent) return; const r = parent.getBoundingClientRect(); if (!r.width || !r.height) return;
  gl.setPixelRatio(Math.min(devicePixelRatio, 1.75)); gl.setSize(r.width, r.height, false); cam.aspect = r.width / r.height; cam.updateProjectionMatrix(); dirty = true;
}
if (canvas.parentElement) new ResizeObserver(size).observe(canvas.parentElement); size();
$('views').addEventListener('click', (e) => {
  const v = (e.target as HTMLElement).dataset.v; if (!v || !(v in V)) return;
  vw = v as View; az = 0; el = v === 'all' ? 1.02 : 1.16; zoom = 1;
  for (const b of $('views').children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.v === v));
  dirty = true;
});
const dlg = $<HTMLDialogElement>('dlg');
$('help').onclick = () => { dlg.showModal(); dlg.scrollTop = 0; $('shut').blur(); }; $('shut').onclick = () => dlg.close();

/* ---------- pointer ---------- */
interface Touch { c: Hit | null; x: number; y: number; az?: number; el?: number; v?: number; p?: number; a?: number; t?: number; timer?: ReturnType<typeof setTimeout>; done?: boolean }
const ray = new T.Raycaster(), pt = new T.Vector2(), plane = new T.Plane(new T.Vector3(0, 1, 0), -0.45), P3 = new T.Vector3(), live = new Map<number, Touch>();
let lastTap: { c: Hit | null; t: number } = { c: null, t: 0 };
const aim = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); pt.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(pt, cam); };
/** The control under the pointer. Buttons win over larger controls just behind them. */
const pick = () => { const L = ray.intersectObjects(hits, false); return L.find((h) => hitOf(h.object).kind === 'button' && h.distance - L[0].distance < 1.2) || L[0]; };
const onPlane = () => ray.ray.intersectPlane(plane, P3);
const told = (c: Dial) => say(c.name + ': ' + c.text());
canvas.addEventListener('pointerdown', (e) => {
  if (e.button) return; canvas.focus({ preventScroll: true }); aim(e);
  const h = pick(), c = h ? hitOf(h.object) : null; canvas.setPointerCapture(e.pointerId);
  const L: Touch = { c, x: e.clientX, y: e.clientY }; live.set(e.pointerId, L); dirty = true; void awake();
  if (!c) { L.az = az; L.el = el; return; }
  if (c.kind === 'knob' || c.kind === 'fader') {
    const n = performance.now(); if (c.id) grab(c.id);
    if (lastTap.c === c && n - lastTap.t < 350) { c.set(c.def); told(c); } lastTap = { c, t: n };
    L.v = c.get(); onPlane(); L.p = c.axis === 'x' ? P3.x : P3.z;
  }
  if (c.kind === 'button') { const b = c; b.push = 1; if (b.long) { const long = b.long; L.timer = setTimeout(() => { long(); L.done = true; dirty = true; }, 650); } void b.down(); }
  if (c.kind === 'jog') { onPlane(); L.a = Math.atan2(P3.z - c.z, P3.x - c.x); c.k.hold = true; L.t = c.k.pos; send(c.k, { hold: L.t }); if (c.k.loop) setLoop(c.k, false); }
  if (c.kind === 'screen' && h?.uv && h.uv.y < 0.16) seek(c.k, clamp((h.uv.x * 1024 - 20) / 984) * dur(c.k));
});
canvas.addEventListener('pointermove', (e) => {
  const L = live.get(e.pointerId);
  if (!L) {
    if (e.pointerType === 'mouse') { aim(e); const h = pick(), k = h && hitOf(h.object).kind; canvas.style.cursor = !k ? 'default' : k === 'button' ? 'pointer' : k === 'knob' ? 'ns-resize' : 'grab'; }
    return;
  }
  const c = L.c; dirty = true;
  if (!c) { if (live.size === 1) { az = clamp((L.az ?? 0) - (e.clientX - L.x) * 0.005, -0.9, 0.9); el = clamp((L.el ?? 1) + (e.clientY - L.y) * 0.005, 0.45, 1.54); } return; }
  if (c.kind === 'knob') { c.set(clamp((L.v ?? 0) + (L.y - e.clientY + (e.clientX - L.x) * 0.4) / 170)); told(c); }
  if (c.kind === 'fader') { aim(e); if (onPlane()) { const q = ((c.axis === 'x' ? P3.x : P3.z) - (L.p ?? 0)) / c.len; c.set(clamp((L.v ?? 0) + (c.axis === 'x' || c.flip ? q : -q))); told(c); } }
  if (c.kind === 'jog') {
    aim(e);
    if (onPlane()) {
      const a = Math.atan2(P3.z - c.z, P3.x - c.x); let q = a - (L.a ?? a); if (q > Math.PI) q -= 6.28319; if (q < -Math.PI) q += 6.28319;
      L.a = a; let t = (L.t ?? 0) + q / 6.28319 * REV;
      const D = dur(c.k); t = c.k.song.wrap ? clamp(t, 0.05, D - 0.05) : clamp(t, 0, D - 0.05);
      L.t = t; send(c.k, { hold: t });
    }
  }
});
const drop = (e: PointerEvent) => {
  const L = live.get(e.pointerId); if (!L) return; live.delete(e.pointerId); clearTimeout(L.timer); const c = L.c; dirty = true; if (!c) return;
  if (c.kind === 'button') { c.push = 0; c.up?.(); }
  if (c.kind === 'jog') { c.k.hold = false; send(c.k, { hold: null }); }
};
canvas.addEventListener('pointerup', drop); canvas.addEventListener('pointercancel', drop);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom = clamp(zoom * Math.exp(e.deltaY * 0.001), 0.4, 1.4); dirty = true; }, { passive: false });

/* ---------- keyboard ----------
   Hold any number of keys at once: EQ, filter, volume, tempo and crossfader keys move while held.
   Shift with a "down" key kills that band; Shift with an "up" key resets it. Keys use e.code, so the
   layout is the same on any keyboard language. */
const HOLD: Record<string, [ControlKey, 1 | -1]> = {
  KeyQ: ['a.hi', 1], KeyA: ['a.hi', -1], KeyW: ['a.mid', 1], KeyS: ['a.mid', -1], KeyE: ['a.low', 1], KeyD: ['a.low', -1], KeyR: ['a.filter', 1], KeyF: ['a.filter', -1], KeyT: ['a.vol', 1], KeyG: ['a.vol', -1], Digit6: ['a.tempo', 1], Digit5: ['a.tempo', -1],
  KeyU: ['b.hi', 1], KeyJ: ['b.hi', -1], KeyI: ['b.mid', 1], KeyK: ['b.mid', -1], KeyO: ['b.low', 1], KeyL: ['b.low', -1], KeyP: ['b.filter', 1], Semicolon: ['b.filter', -1], KeyY: ['b.vol', 1], KeyH: ['b.vol', -1], Equal: ['b.tempo', 1], Minus: ['b.tempo', -1],
  ArrowRight: ['xf', 1], ArrowLeft: ['xf', -1],
};
/** Units a second while a key is held. Everything else moves 1.2 a second. */
const RATE: Record<string, number> = { tempo: 4, xf: 1.4 };
const RESET: Record<string, number> = { vol: 0.85, tempo: 0, xf: 0.5 };
const loopKey = (k: Deck, e?: KeyboardEvent) => (e?.shiftKey ? loopSize(k, 0.5) : e?.altKey ? loopSize(k, 2) : setLoop(k, !k.loop));
type Press = [down: (k: Deck, e?: KeyboardEvent) => unknown, deck: DeckId, up?: (k: Deck) => void];
const PRESS: Record<string, Press> = {
  KeyZ: [cueDown, 'a', cueUp], KeyX: [play, 'a'], KeyC: [(k) => sync(k), 'a'], KeyV: [loopKey, 'a'], Backquote: [phones, 'a'],
  KeyN: [cueDown, 'b', cueUp], KeyM: [play, 'b'], Comma: [(k) => sync(k), 'b'], Period: [loopKey, 'b'], Slash: [phones, 'b'],
};
const PADKEY: Record<string, [DeckId, number]> = { Digit1: ['a', 0], Digit2: ['a', 1], Digit3: ['a', 2], Digit4: ['a', 3], Digit7: ['b', 0], Digit8: ['b', 1], Digit9: ['b', 2], Digit0: ['b', 3] };
const held = new Map<string, [ControlKey, number]>(), padHold = new Map<string, ReturnType<typeof setTimeout>>();
const typing = (e: KeyboardEvent) => /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) || dlg.open || e.metaKey || e.ctrlKey;
const part = (id: ControlKey) => (id === 'xf' ? 'xf' : id.slice(2));
function nudge(id: ControlKey, v: number) { write(id, v); AU.apply(S); const c = ctl[id]; if (c) say(c.name + ': ' + c.text()); dirty = true; }
addEventListener('keydown', (e) => {
  if (typing(e)) return; const c = e.code;
  if ((e.target as HTMLElement).tagName === 'BUTTON' && (c === 'Space' || c === 'Enter')) return;
  const hold = HOLD[c];
  if (hold) {
    e.preventDefault(); if (e.repeat) return; const [id, dir] = hold; void awake(); grab(id);
    if (e.shiftKey) { const p = part(id), v = id === 'xf' ? (dir > 0 ? 1 : 0) : p === 'tempo' || p === 'filter' || dir > 0 ? RESET[p] ?? 0.5 : 0; nudge(id, v); return; }
    held.set(c, [id, dir]); return;
  }
  if (e.repeat) return;
  const press = PRESS[c];
  if (press) { e.preventDefault(); const [f, d] = press; void awake().then(() => f(S[d], e)); dirty = true; return; }
  const pad = PADKEY[c];
  if (pad) {
    e.preventDefault(); const [d, i] = pad, n = i + (e.shiftKey ? 4 : 0);
    padHold.set(c, setTimeout(() => { padHold.delete(c); padClear(S[d], n); }, 650)); void padDown(S[d], n); return;
  }
  if (c === 'Space') { e.preventDefault(); if (plan && !plan.run) void go(true); else say(plan ? 'A plan is already running. Esc stops it.' : 'Nothing is waiting for Go. Ask for a move "on my go" first.'); return; }
  if (c === 'Enter' && e.shiftKey) { e.preventDefault(); void pilotButton(); return; }
  if (c === 'Enter') { e.preventDefault(); void autoMix(); return; }
  if (c === 'Escape' && !$('lib').hidden) { toggleLib(false); return; }
  if (c === 'Escape' && asking) { cancelAsk(); return; }
  if (c === 'Escape' && lyrArm) { cancelLyric('Lyric drop cancelled. You have every control.'); return; }
  if (c === 'Escape' && pilot.state === 'on') { takeOver(); return; }
  if (c === 'Escape' && S.auto) { void autoMix(); return; }
  if (c === 'Escape' && plan) { stopPlan('Stopped. You have every control.'); return; }
  if (c === 'ArrowDown') { e.preventDefault(); grab('xf'); nudge('xf', 0.5); return; }
  if (c === 'Backslash' && LOCAL) { e.preventDefault(); toggleLib(); return; }
  if (c === 'KeyB') { e.preventDefault(); $('vibe').focus(); }
});
addEventListener('keyup', (e) => {
  held.delete(e.code);
  const t = padHold.get(e.code); if (t !== undefined) { clearTimeout(t); padHold.delete(e.code); }
  const q = PRESS[e.code]; if (q && q[2]) q[2](S[q[1]]);
});
addEventListener('blur', () => { held.clear(); for (const t of padHold.values()) clearTimeout(t); padHold.clear(); });
function holdKeys(dt: number): boolean {
  if (!held.size) return false;
  for (const [id, dir] of held.values()) {
    const p = part(id);
    if (p === 'tempo') nudge(id, clamp(read(id) + dir * RATE.tempo * dt, -8, 8));
    else nudge(id, clamp(read(id) + dir * (RATE[p] || 1.2) * dt));
  }
  return true;
}

/* ---------- music library and the MCP link (local app only) ---------- */
let songs: LibrarySong[] = [];
const fmt = (t: number | null) => (t ? Math.floor(t / 60) + ':' + String(Math.round(t % 60)).padStart(2, '0') : '');
async function getSongs(refresh?: boolean) {
  try { songs = await api<LibrarySong[]>('/api/songs' + (refresh ? '?refresh=1' : '')); $('lcount').textContent = songs.length + ' songs'; drawLib(); }
  catch { $('lcount').textContent = 'Could not read the music folder'; }
}
function drawLib() {
  const q = $<HTMLInputElement>('lq').value.toLowerCase().split(/\s+/).filter(Boolean), near = $<HTMLInputElement>('lmatch').checked && lead();
  let list = songs.filter((s) => q.every((w) => (s.artist + ' ' + s.title + ' ' + s.folder).toLowerCase().includes(w)));
  if (near) {
    const b = bpm(near), gap = (s: LibrarySong) => (s.bpm ? Math.min(...[1, 2, 0.5].map((m) => Math.abs((s.bpm ?? 0) * m / b - 1))) : 9);
    list = list.filter((s) => gap(s) < 0.08).sort((x, y) => gap(x) - gap(y));
  }
  const box = $('llist'); box.textContent = '';
  const el = (cls: string, text: string, tag = 'div') => { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
  for (const s of list.slice(0, 300)) {
    const row = el('row', ''); row.setAttribute('role', 'listitem');
    const info = el('info', ''); info.append(el('tt', s.title), el('meta', [s.artist, s.folder].filter(Boolean).join(' · ')));
    row.append(info, el('num', [s.bpm ? s.bpm.toFixed(1) + ' BPM' : '', s.key || '', fmt(s.duration)].filter(Boolean).join('  ')));
    for (const d of DECKS) {
      const b = document.createElement('button'); b.className = 'to' + d; b.textContent = d.toUpperCase();
      b.setAttribute('aria-label', 'Load ' + s.title + ' onto deck ' + d.toUpperCase()); b.onclick = () => void fromLibrary(S[d], s); row.append(b);
    }
    box.append(row);
  }
  if (list.length > 300) box.append(el('meta', (list.length - 300) + ' more. Search to narrow it down.', 'p'));
  if (!list.length) box.append(el('meta', songs.length ? 'No songs match.' : 'No audio files in the music folder yet. Add MP3s and press Rescan.', 'p'));
}
function toggleLib(open = $('lib').hidden) { $('lib').hidden = !open; if (open) { void getSongs(); $('lq').focus(); } else canvas.focus({ preventScroll: true }); }

/** Commands from an AI agent, sent by "vibedj mcp" through the local server. */
type AgentCmd =
  | { t: 'plan'; cid: number; plan: unknown }
  | { t: 'load'; cid: number; deck: string; id: string }
  | { t: 'go' | 'stop' | 'automix'; cid: number }
  | { t: 'autopilot'; cid: number; action: string; set?: string; section?: string; song?: string }
  | { t: 'preflight'; cid: number; set: string }
  | { t: 'master'; cid: number; value: number }
  | { t: 'say'; cid: number; text: string }
  | { t: 'crowd'; cid?: undefined; poll: CrowdPoll | null; reactions?: number[]; final?: boolean; url?: string }
  /** From the DJ remote. Control moves come without a cid: nobody waits for them. */
  | { t: 'dj'; cid?: number; a: DJAction }
  | { t: 'checkin'; cid?: undefined; people: Person[]; removed: string[]; total: number; reset?: boolean };
if (LOCAL) {
  $('libbtn').hidden = false; $('libbtn').onclick = () => toggleLib(); $('lclose').onclick = () => toggleLib(false); $('lrescan').onclick = () => void getSongs(true);
  $('lq').addEventListener('input', drawLib); $('lmatch').addEventListener('change', drawLib);
  $('lq').addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleLib(false); });
  let lost = false, ev: EventSource;
  const heard = async (m: MessageEvent<string>) => {
    let c: AgentCmd; try { c = JSON.parse(m.data) as AgentCmd; } catch { return; }
    if (c.t === 'crowd') { crowdEvent(c); return; }
    if (c.t === 'checkin') { checkinEvent(c); return; }
    const ack = (ok: boolean, msg: string) => { api('/api/ack', { cid: c.cid, ok, msg }).catch(() => {}); };
    if (c.t === 'dj') { const r = await djDo(c.a).catch((e: Error) => ({ ok: false, msg: e.message })); if (c.cid) ack(r.ok, r.msg); return; }
    if (c.t === 'plan') {
      const p = clean(c.plan); if (!p.steps.length) return ack(false, 'The plan had no steps the console could use.');
      await arm(p, bus.start({ who: 'Your agent', text: p.say || 'A move from your agent', stage: 'ready' })); const w = plan as Running | null, waits = !!(w && !w.run);
      say((p.say || 'Your agent sent a move.') + (waits ? ' Press Go (space bar) on the beat.' : ''));
      ack(true, waits ? 'Ready. The DJ presses Go to fire it.' : 'Running ' + p.steps.length + ' steps.');
    }
    if (c.t === 'load') { const r = await loadSong(c.deck, c.id, ' Its BPM and drop pads appear in get_state in a few seconds.'); ack(r.ok, r.msg); }
    // Typed in the terminal: the same as typing it in the prompt box here. The answer is what this page says.
    if (c.t === 'say') { await ask(String(c.text).slice(0, 500)); ack(true, $('say').textContent || 'Done.'); }
    if (c.t === 'go') { if (plan && !plan.run) { void go(true); ack(true, 'Fired on the next beat.'); } else ack(false, 'No plan is waiting for Go.'); }
    if (c.t === 'stop') { stopPlan('Your agent stopped the plan. You have every control.'); ack(true, 'Stopped.'); }
    if (c.t === 'automix') { void autoMix(); ack(true, 'Auto mix started.'); }
    if (c.t === 'preflight') { if (checking) return ack(false, 'A check is already running.'); ack(true, 'Checking every song of ' + c.set + '.'); void preflight(c.set); }
    if (c.t === 'autopilot') { const r = c.action === 'queue' ? queueSong(c.song) : await pilotDo(c.action, c.set, c.section); ack(r.ok, r.msg); }
    if (c.t === 'master') {
      // From the phone remote. It sets a level rather than nudging it, so a repeat does no harm.
      const v = Number(c.value); if (!Number.isFinite(v)) return ack(false, 'Give a volume from 0 to 1.');
      S.master = Math.max(0, Math.min(1, v)); AU.apply(S); ack(true, 'Master volume ' + pct(S.master) + '.');
    }
  };
  // The server can stop while a song plays. Say so, and connect again when it is back.
  const listen = () => {
    ev = new EventSource('/api/events'); ev.onmessage = (m) => void heard(m);
    ev.onopen = () => { if (lost) { lost = false; bus.toast({ id: 'link', kind: 'ok', title: 'Connected again', text: 'If you updated VibeDJ, reload this page between songs.' }); } };
    ev.onerror = () => {
      if (!lost) { lost = true; bus.toast({ id: 'link', kind: 'error', title: 'VibeDJ stopped in the terminal', text: 'Your songs keep playing. The library, AI and voting come back when you start vibedj again.', ms: 0 }); }
      if (ev.readyState === EventSource.CLOSED) setTimeout(listen, 2000);
    };
  };
  listen();
  setInterval(() => { if (document.visibilityState !== 'hidden' || S.a.on || S.b.on) api('/api/state', { ...facts(), autopilot: pilot.state === 'off' ? null : { ...pilot.status(), speech: !!speech }, master: S.master }).catch(() => {}); }, 1500);
}

/** Loads a library song onto a deck that is not playing, for agents and the DJ remote. */
async function loadSong(deck: string, id: string, more = ''): Promise<{ ok: boolean; msg: string }> {
  if (!isDeck(deck)) return { ok: false, msg: 'Use deck a or b.' };
  const k = S[deck];
  if (k.on) return { ok: false, msg: 'Deck ' + deck.toUpperCase() + ' is playing. Load onto the other deck, or pause this one first.' };
  if (!songs.length) await getSongs(); const s = songs.find((x) => x.id === id); if (!s) return { ok: false, msg: 'That song is not in the library.' };
  void fromLibrary(k, s); return { ok: true, msg: 'Loading ' + s.title + ' onto deck ' + deck.toUpperCase() + '.' + more };
}

/* ---------- crowd voting (vibedj --crowd) ---------- */
/** What each crowd choice asks the AI for. Phones only ever see the labels. */
const CROWD: { label: string; prompt: string }[] = [
  { label: 'Hype it up', prompt: 'The crowd voted to hype it up: build energy on the playing deck for 16 beats with filter and shorter loops, then release back into the song at full energy.' },
  { label: 'Keep it chill', prompt: 'The crowd voted to keep it chill: soften the highs, gentle filter, calm and deep for the next 32 beats, then back to neutral.' },
  { label: 'Drop it!', prompt: "The crowd voted for a drop: get a drop ready into the other deck's drop pad with an 8 beat build. Wait for my go." },
  { label: 'Next song', prompt: 'The crowd wants the next song: a smooth 32 beat blend into the other deck.' },
];
let crowdOn = false, crowdEmojis: string[] = [], crowdPoll: CrowdPoll | null = null;
function crowdEvent(c: Extract<AgentCmd, { t: 'crowd' }>) {
  if (c.url) crowdUrl = c.url;
  if (c.poll) crowdPoll = c.poll;
  stage?.postMessage({ kind: 'crowd', poll: c.poll ?? null, reactions: c.reactions, final: c.final, emojis: crowdEmojis } satisfies StageMsg);
  showCrowd();
  if (c.final && c.poll) {
    const w = c.poll.winner, total = c.poll.counts.reduce((a, b) => a + b, 0);
    if (w < 0) { bus.toast({ id: 'vote', kind: 'info', title: 'Nobody voted' }); say('Nobody voted. Try again, or keep mixing.'); return; }
    if (pilot.state !== 'off') { crowdPilot(c.poll.labels[w], c.poll.counts[w] + ' of ' + total + (total === 1 ? ' vote' : ' votes')); return; }
    const pick = CROWD.find((o) => o.label === c.poll!.labels[w]);
    bus.toast({ id: 'vote', kind: 'ok', title: 'The crowd picked: ' + c.poll.labels[w], text: c.poll.counts[w] + ' of ' + total + (total === 1 ? ' vote' : ' votes') });
    say('The crowd picked ' + c.poll.labels[w] + ' (' + c.poll.counts[w] + ' of ' + total + ' votes).' + (brain && pick ? ' Planning it now.' : ''));
    if (brain && pick) setTimeout(() => void ask(pick.prompt), 600);
  }
}
let crowdTimer = 0;
function showCrowd() {
  const b = $<HTMLButtonElement>('crowdbtn'); clearInterval(crowdTimer);
  const p = crowdPoll;
  if (p && p.running) {
    const end = Date.now() + p.endsIn * 1000;
    const tick = () => { const left = Math.max(0, Math.ceil((end - Date.now()) / 1000)); b.textContent = 'End vote (' + left + 's)'; };
    tick(); crowdTimer = window.setInterval(tick, 500);
  } else b.textContent = 'Crowd vote';
}
if (LOCAL) {
  api<{ enabled: boolean; urls?: string[]; poll?: CrowdPoll; emojis?: string[] }>('/api/crowd').then((r) => {
    if (!r.enabled) return;
    crowdOn = true; crowdUrl = r.urls?.[0] || null; crowdEmojis = r.emojis || []; crowdPoll = r.poll || null;
    const b = $<HTMLButtonElement>('crowdbtn'); b.hidden = false; showCrowd();
    b.onclick = async () => {
      if (crowdPoll && crowdPoll.running) { await api('/api/crowd/close', {}).catch(() => {}); return; }
      await openVote(45);
    };
  }).catch(() => {});
}
/** Opens a crowd vote with the usual four choices. */
async function openVote(seconds: number) {
  try {
    crowdPoll = await api<CrowdPoll>('/api/crowd/poll', { labels: CROWD.map((o) => o.label), seconds });
    showCrowd(); bus.toast({ id: 'vote', kind: 'info', title: 'Vote open for ' + seconds + ' seconds', text: 'The stage screen shows the QR code.' }); say('Vote open for ' + seconds + ' seconds. The stage screen shows the QR code.' + (crowdUrl ? ' Phones open ' + crowdUrl : ''));
  } catch (e) { bus.toast({ id: 'vote', kind: 'error', title: 'Could not start the vote', text: String((e as Error).message) }); say('Could not start the vote: ' + String((e as Error).message)); }
}
/** While autopilot plays, a vote's result acts on autopilot instead of going to the AI. */
function crowdPilot(label: string, count: string) {
  const st = pilot.status(), part = pilot.set?.sections.find((x) => x.id === st.section), k = st.deck ? S[st.deck] : null;
  const e = crowdRules.apply(label, clock(), pilot.played.length, k ? fresh(k) : 0, part?.votes !== false);
  if (e.skip) pilot.skip();
  bus.toast({ id: 'vote', kind: e.ok ? 'ok' : 'info', title: 'The crowd picked: ' + label, text: count + '. ' + e.text });
  note(e.ok ? 'info' : 'warn', 'Crowd vote: ' + label + ' (' + count + '). ' + e.text);
  publishPilot();
}
let lastVoteAt = 0;

/* The AI director: between songs, an AI model may reorder the next few songs of an "auto" section. It is only a
   suggestion: ids outside the set are dropped, the DJ's locks stay first, and a late answer is ignored. */
let directorOn = false, directedFor: string | null = null, directorGone = false;
if (LOCAL) void api<{ enabled: boolean }>('/api/direct').then((r) => { directorOn = r.enabled; }).catch(() => {});
async function direct() {
  const st = pilot.status(), set = pilot.set, song = st.song;
  if (!directorOn || directorGone || pilot.state !== 'on' || !set || !song || song.id === directedFor) return;
  directedFor = song.id;
  const part = set.sections.find((x) => x.id === st.section); if (!part || part.order !== 'auto') return;
  const facts = (x: SetSong) => ({ id: x.id, title: x.title, artist: x.artist, bpm: x.bpm, key: x.key });
  const candidates = part.songs.filter((x) => x.id !== song.id && !pilot.played.includes(x.id) && !pilot.failed.has(x.id) && !pilot.skipped.has(x.id)).slice(0, 30).map(facts);
  if (candidates.length < 2) return;
  const byId = new Map(set.sections.flatMap((x) => x.songs).map((x) => [x.id, x]));
  const history = pilot.played.slice(-8).map((id) => byId.get(id)).filter((x): x is SetSong => !!x).map(facts);
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const lean = crowdRules.leaning(pilot.played.length);
    const r = await api<{ queue: string[]; say: string; spent: number; budget: number }>('/api/direct', { set: set.name, section: part.id, vibe: lean?.vibe ?? part.vibe ?? 'steady', lean: lean?.why, playing: facts(song), history, candidates }, ctl.signal);
    // Too late: the song has changed, or autopilot was stopped or paused, while the model thought.
    if (pilot.state !== 'on' || pilot.status().song?.id !== song.id) return;
    const locked = pilot.front.filter((id) => pilot.locked.has(id));
    const ids = r.queue.filter((id) => byId.has(id) && !locked.includes(id));
    if (!ids.length) return;
    pilot.reorder([...locked, ...ids]);
    note('info', 'AI director: ' + (r.say || 'reordered the next songs') + ' (spent $' + r.spent.toFixed(2) + ' of $' + r.budget.toFixed(2) + ')');
    publishPilot();
  } catch (e) {
    const m = (e as Error).message || '';
    if (/budget/i.test(m)) { directorGone = true; note('warn', m); }
    // Anything else (no network, a slow model): autopilot simply goes on picking by itself.
  } finally { clearTimeout(timer); }
}
/** Opens a vote by itself every so many songs, if the set asks for it. */
function autoVote() {
  const v = pilot.set?.votes; if (!crowdOn || !v || pilot.state !== 'on' || (crowdPoll && crowdPoll.running)) return;
  const part = pilot.set!.sections.find((x) => x.id === pilot.status().section);
  if (voteDue(pilot.played.length, v.every, lastVoteAt, part?.votes !== false)) { lastVoteAt = pilot.played.length; void openVote(v.seconds); }
}
void crowdOn;

/* ---------- autopilot ---------- */
/* Plays a whole set by itself. The decisions are in autopilot.ts; these are its hands on the console. */
let pilotJob = 0;
/** A rehearsal's report: what played, how each mix went, and anything that went wrong. */
interface Rehearsal { set: string; running: boolean; songs: number; total: number; mixes: { to: string; how: string }[]; rescues: number; longestSilence: number; silence: number; peak: number; failed: string[]; at: number }
let rehearsal: Rehearsal | null = null, lastSong: string | null = null;
const hows = new Map<string, string>();
function postRehearsal() { if (rehearsal) { rehearsal.at = Date.now(); postInOrder('/api/rehearsal', rehearsal); } }
/** Follows a rehearsal from logic(): counts mixes, keeps the loudest moment, and ends once every song has played. */
function followRehearsal() {
  const r = rehearsal; if (!r || !r.running) return;
  r.peak = Math.max(r.peak, AU.outLevel());
  const st = pilot.status(), id = st.song ? st.song.id : null;
  if (st.next && st.transition) hows.set(st.next.id, st.transition);
  r.rescues = dog.rescues; r.longestSilence = dog.longest; r.silence = dog.total; r.failed = st.failed;
  if (id && id !== lastSong && pilot.played.length <= r.total) {
    if (lastSong) r.mixes.push({ to: st.song!.rel || st.song!.title, how: hows.get(id) || 'started after the song before' });
    lastSong = id; r.songs = Math.min(pilot.played.length, r.total); postRehearsal();
  }
  if (Date.now() - r.at > 10000) postRehearsal(); // so the waiting command line knows the console is still there
  if (pilot.played.length > r.total || pilot.state === 'off') {
    r.running = false; r.songs = Math.min(pilot.played.length, r.total);
    pilot.stop(); pilot.rehearse = false; void setOn(S.a, false); void setOn(S.b, false); postRehearsal();
    bus.toast({ id: 'pilot', kind: r.rescues || r.failed.length || r.longestSilence > 2 ? 'warn' : 'ok', title: 'Rehearsal of ' + r.set + ' done', text: r.mixes.length + ' mixes, ' + r.rescues + ' rescues, longest silence ' + r.longestSilence.toFixed(1) + ' s, peak ' + (20 * Math.log10(Math.max(r.peak, 1e-6))).toFixed(1) + ' dBFS.', ms: 0 });
  }
}

const hands: Hands = {
  now: clock,
  minutes: () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; },
  deck: (d) => {
    const k = S[d]; k.pos = fresh(k); const b = beatAt(k);
    return {
      d, on: k.on, song: k.libId ?? null, beat: b,
      // A demo loop never ends, so mix out of it soon.
      endBeat: k.song.wrap ? b + 64 : (dur(k) - k.song.first) * k.song.bpm / 60,
      facts: { d, bpm: k.song.bpm, tempo: k.tempo, sure: k.song.sure !== false, dropPad: k.tags[2] === 'drop' },
    };
  },
  load: (d, x) => fromLibrary(S[d], { id: x.id, rel: x.rel, title: x.title, artist: x.artist, folder: '', duration: x.duration, bpm: x.bpm, key: x.key }),
  run: (t) => { pilotJob = bus.start({ who: 'Autopilot', text: t.reason, stage: 'ready' }); void arm(t.plan, pilotJob, true); },
  moving: () => !!plan,
  say,
  seek: (d, beat) => { const k = S[d]; seek(k, Math.max(0, k.song.first + beat * 60 / k.song.bpm)); },
};
const crowdRules = new CrowdRules();
const pilot: Autopilot = new Autopilot(hands, picker(() => crowdRules.leaning(pilot.played.length)));
pilot.lean = () => crowdRules.leaning(pilot.played.length);
function showPilot() {
  const b = $<HTMLButtonElement>('apbtn'), st = pilot.state;
  b.textContent = st === 'on' ? 'Autopilot on' : st === 'paused' ? 'Autopilot paused' : 'Autopilot';
  b.setAttribute('aria-pressed', String(st === 'on'));
  b.title = st === 'off' ? 'Play the chosen set by itself (Shift+Enter)' : st === 'on' ? 'Pause autopilot. The music keeps playing (Shift+Enter)' : 'Carry on with the set (Shift+Enter)';
}
pilot.onChange = () => { showPilot(); void keepAwake(); publishPilot(); };
/** Sends autopilot's state to the panel. */
function publishPilot() {
  if (pilot.state === 'off') { if (bus.pilot()) bus.setPilot(null); return; }
  const st = pilot.status(), k = st.deck ? S[st.deck] : null;
  bus.setPilot({
    status: st, upcoming: pilot.upcoming(8), speech: !!speech, incidents, lean: crowdRules.leaning(pilot.played.length)?.why ?? null,
    left: k && !k.song.wrap ? Math.max(0, dur(k) - fresh(k)) : null,
    mixIn: k && st.mixIn !== null ? st.mixIn * 60 / bpm(k) : null,
    act: (a, id, to) => {
      if (a === 'takeover') takeOver();
      else if (a === 'skip' && id) pilot.skipSong(id);
      else if ((a === 'lock' || a === 'unlock') && id) pilot.lock(id, a === 'lock');
      else if (a === 'move' && id) pilot.move(id, to ?? 0);
      else void pilotDo(a);
      publishPilot();
    },
  });
}
let lastPublish = 0;
/** The set file autopilot plays, by name. */
let pilotFile = '';
/** Fetches a set from the server, with its songs found in the music folder. */
async function getSet(name: string): Promise<PlaySet> {
  const r = await fetch('/api/set/' + encodeURIComponent(name)), j = await r.json().catch(() => ({})) as { set?: PlaySet; error?: string; problems?: { section?: string; song?: string; msg: string }[] };
  if (r.ok && j.set) return j.set;
  const ps = (j.problems || []).map((p) => [p.section && 'section ' + p.section, p.song && 'song ' + p.song].filter(Boolean).join(', ') + (p.section || p.song ? ': ' : '') + p.msg);
  throw Error(ps.length ? ps.slice(0, 3).join('. ') + (ps.length > 3 ? '. And ' + (ps.length - 3) + ' more: run vibedj set check ' + name : '') : j.error || 'Could not read the set');
}
/** What the button, the keyboard and agents ask autopilot to do. */
async function pilotDo(action: string, name?: string, section?: string, played: string[] = []): Promise<{ ok: boolean; msg: string }> {
  switch (action) {
    case 'rehearse':
    case 'start': {
      const n = name || $<HTMLSelectElement>('apset').value;
      if (!n) return { ok: false, msg: 'There are no sets yet. Make one in ' + 'the sets folder; run vibedj set to see where.' };
      let set: PlaySet;
      try { set = await getSet(n); } catch (e) { bus.toast({ id: 'pilot', kind: 'error', title: 'Set ' + n + ' has problems', text: (e as Error).message, ms: 0 }); return { ok: false, msg: (e as Error).message }; }
      await awake();
      const at = section ? Math.max(0, set.sections.findIndex((x) => x.id === section)) : 0;
      if (S.auto) endAuto('stopped', 'Autopilot took over.'); if (plan) stopPlan();
      pilot.rehearse = action === 'rehearse'; rehearsal = null;
      if (pilot.rehearse) {
        // Every section follows the one before, so one run hears every transition of the set.
        set = { ...set, sections: set.sections.map((x) => ({ ...x, start: 'after' as const })) };
        rehearsal = { set: n, running: true, songs: 0, total: new Set(set.sections.flatMap((x) => x.songs.map((y) => y.id))).size, mixes: [], rescues: 0, longestSilence: 0, silence: 0, peak: 0, failed: [], at: Date.now() };
        lastSong = null; hows.clear(); postRehearsal();
      }
      crowdRules.reset(); lastVoteAt = played.length; bus.drop('carry');
      cancelLyric(); pilot.start(set, at, played); pilotFile = pilot.rehearse ? '' : n; dog.reset(); void loadBackup(set); void onBattery();
      bus.toast({ id: 'pilot', kind: 'ok', title: 'Autopilot is playing ' + (set.name || n), text: 'Touch any control to take it back. Esc takes over, and the music keeps playing.' });
      return { ok: true, msg: AU.ctx && AU.ctx.state !== 'running' ? 'Started, but the browser is holding the sound back: click the console once.' : 'Autopilot is playing ' + (set.name || n) + '.' };
    }
    case 'pause': pilot.pause(); return { ok: true, msg: 'Paused. The music keeps playing.' };
    case 'speech': return speechPause();
    case 'resume-music': return speechResume();
    case 'resume': if (speech) return speechResume(); cancelLyric(); pilot.resume(); return { ok: pilot.state === 'on', msg: pilot.state === 'on' ? 'Autopilot is back on.' : 'Autopilot is not running. Start a set first.' };
    case 'next': if (pilot.state !== 'on') return { ok: false, msg: 'Autopilot is not on.' }; pilot.skip(); return { ok: true, msg: 'Mixing into the next song soon.' };
    case 'section': return section && pilot.section(section) ? { ok: true, msg: 'Starting ' + section + ' at the next phrase.' } : { ok: false, msg: 'No section with that id in this set.' };
    case 'stop': pilot.stop(); AU.setBackup(null); try { localStorage.removeItem('vibedj.progress'); } catch { /* storage blocked */ } if (LOCAL) api('/api/autopilot/progress', { file: '', at: 0 }).catch(() => {}); return { ok: true, msg: 'Autopilot is off. The music keeps playing.' };
    case 'status': return { ok: true, msg: JSON.stringify(pilot.state === 'off' ? { state: 'off', sets: [...$<HTMLSelectElement>('apset').options].map((o) => o.value) } : { ...pilot.status(), queue: pilot.upcoming(8).map((u) => ({ id: u.song.id, title: u.song.title, artist: u.song.artist, bpm: u.song.bpm, section: u.section, locked: u.locked })) }) };
  }
  return { ok: false, msg: 'Use start, pause, resume, next, section, stop or status.' };
}
/** From an agent: play a song of the set next. Songs outside the set are refused. */
function queueSong(id?: string): { ok: boolean; msg: string } {
  if (pilot.state === 'off' || !pilot.set) return { ok: false, msg: 'Autopilot is not on.' };
  const x = pilot.set.sections.flatMap((p) => p.songs).find((y) => y.id === id);
  if (!x) return { ok: false, msg: 'That song is not in the set. Use an id from get_set.' };
  if (pilot.status().song?.id === x.id) return { ok: false, msg: x.title + ' is playing now.' };
  pilot.move(x.id, pilot.next ? 1 : 0); publishPilot();
  return { ok: true, msg: x.title + ' plays ' + (pilot.next ? 'after the song that is ready' : 'next') + '.' };
}
function pilotButton() {
  if (pilot.state === 'on') return pilotDo('pause');
  if (pilot.state === 'paused') return pilotDo('resume');
  return pilotDo('start');
}
/* ---------- silence watchdog, speeches and the log ---------- */
interface Incident { at: number; kind: 'ok' | 'warn' | 'error' | 'info'; text: string }
/** What went wrong tonight, and what was done about it. Shown in the panel and written to the log. */
const incidents: Incident[] = [];
function note(kind: Incident['kind'], text: string) {
  incidents.unshift({ at: Date.now(), kind, text }); incidents.length = Math.min(incidents.length, 30);
  bus.toast({ id: 'dog', kind: kind === 'error' ? 'error' : kind === 'warn' ? 'warn' : kind === 'ok' ? 'ok' : 'info', title: text, ms: kind === 'error' ? 0 : undefined });
  if (LOCAL) api('/api/log', { kind, text }).catch(() => {});
  pilot.onChange();
}
/** Decks paused for a speech, to start again after it. Null when there is no speech. */
let speech: DeckId[] | null = null;
function speechPause(): { ok: boolean; msg: string } {
  if (speech) return { ok: true, msg: 'Already paused for a speech.' };
  const on = DECKS.filter((d) => S[d].on); speech = on;
  if (pilot.state === 'on') pilot.pause('Paused for a speech. Press Resume to bring the music back.');
  AU.duck(0, 2); setTimeout(() => { if (speech === on) for (const d of on) { const k = S[d]; k.on = false; send(k, { on: false }); } }, 2100);
  note('info', 'Paused for a speech.'); return { ok: true, msg: 'The music fades out for the speech.' };
}
function speechResume(): { ok: boolean; msg: string } {
  if (!speech) return { ok: true, msg: 'The music is already playing.' };
  const on = speech; speech = null;
  for (const d of on) { const k = S[d]; if (!k.on) { k.on = true; k.pos = fresh(k); send(k, { on: true }); } }
  AU.duck(1, 2); if (pilot.state === 'paused') pilot.resume();
  note('info', 'The music is back after the speech.'); return { ok: true, msg: 'The music fades back in.' };
}
const dog = new Watchdog({
  now: () => performance.now() / 1000,
  level: () => (AU.ctx && AU.ctx.state === 'running' ? AU.outLevel() : 0),
  expect: () => (speech ? 'quiet' : pilot.state === 'on' ? 'music' : 'off'),
  decksHeard: () => DECKS.some((d) => S[d].on && AU.level(d) > QUIET),
  startDeck: () => pilot.rescue(),
  backup: (on) => AU.backup(on),
  backupOn: AU.backupPlaying,
  tell: (kind, text) => note(kind, text),
});
/** Decodes the set's backup song once, at the start, and keeps it ready outside the decks. */
async function loadBackup(set: PlaySet) {
  const b = set.backup[0]; if (!b || !AU.ctx) { if (!b) note('warn', 'This set has no backup music. Add "backup" to the set file.'); return; }
  try {
    const r = await fetch('/api/song/' + encodeURIComponent(b.id)); if (!r.ok) throw Error();
    AU.setBackup(await AU.ctx.decodeAudioData(await r.arrayBuffer()));
  } catch { note('warn', 'The backup song ' + b.title + ' could not be read, so there is no backup music.'); }
}
let ctxWatched = false;
/** Notices when the browser suspends the audio, or the speakers or headphones change. */
function watchOutput() {
  if (ctxWatched || !AU.ctx) return; ctxWatched = true; const c = AU.ctx;
  c.addEventListener('statechange', () => {
    if (c.state !== 'running' && pilot.state === 'on') { note('error', 'The browser stopped the audio (' + c.state + '). Starting it again.'); void c.resume(); }
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (pilot.state === 'on') note('warn', 'The audio outputs changed. Check that the speakers are still connected.'); });
}

/* ---------- staying awake, and carrying on after a reload ---------- */
type Lock = { release(): Promise<void>; released: boolean };
let lock: Lock | null = null, lockWarned = false;
/** Holds a screen wake lock while autopilot runs, and takes it again when the page comes back. */
async function keepAwake() {
  const want = pilot.state !== 'off', wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<Lock> } }).wakeLock;
  if (!want) { if (lock) { void lock.release(); lock = null; } return; }
  if (lock && !lock.released) return;
  if (!wl) { if (!lockWarned) { lockWarned = true; note('warn', 'This browser cannot keep the screen on. Turn off sleep in the system settings (see the README).'); } return; }
  try { lock = await wl.request('screen'); } catch { if (!lockWarned && document.visibilityState === 'visible') { lockWarned = true; note('warn', 'The browser would not keep the screen on. Turn off sleep in the system settings.'); } }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void keepAwake(); });
type Battery = { charging: boolean; addEventListener(t: 'chargingchange', f: () => void): void };
let batteryWatched = false;
/** Warns when the laptop runs on battery, where the browser can tell. */
async function onBattery() {
  const get = (navigator as Navigator & { getBattery?: () => Promise<Battery> }).getBattery; if (!get) return;
  try {
    const b = await get.call(navigator); const tell = () => { if (!b.charging && pilot.state !== 'off') note('warn', 'The laptop is on battery. Plug it in for a long set.'); };
    tell(); if (!batteryWatched) { batteryWatched = true; b.addEventListener('chargingchange', tell); }
  } catch { /* not allowed here */ }
}
/** Where autopilot has got to, saved every few seconds so a reload or a crash can carry on from there. */
interface Progress { file: string; part: number; played: string[]; song: string | null; deck: DeckId | null; pos: number; at: number }
let lastSave = 0;
function saveProgress(now: number) {
  if (pilot.state === 'off' || !pilotFile || now - lastSave < 5000) return; lastSave = now;
  const st = pilot.status(), k = st.deck ? S[st.deck] : null;
  const p: Progress = { file: pilotFile, part: pilot.part, played: pilot.played, song: st.song ? st.song.id : null, deck: st.deck, pos: k ? fresh(k) : 0, at: Date.now() };
  try { localStorage.setItem('vibedj.progress', JSON.stringify(p)); } catch { /* storage blocked */ }
  if (LOCAL) api('/api/autopilot/progress', p).catch(() => {});
}
/** Loads the song autopilot was playing, starts it where it was, and carries on with the set. */
/** Where autopilot was, if it was playing in the last 12 hours. */
async function lastProgress(): Promise<Progress | null> {
  let p: Progress | null = null;
  try { p = JSON.parse(localStorage.getItem('vibedj.progress') || 'null') as Progress | null; } catch { p = null; }
  const server = await api<Progress>('/api/autopilot/progress').catch(() => null);
  if (server && (!p || server.at > p.at)) p = server;
  return p && p.file && Date.now() - p.at <= 12 * 3600e3 ? p : null;
}
async function carryOn(p: Progress) {
  let set: PlaySet; try { set = await getSet(p.file); } catch (e) { note('error', 'Could not carry on: ' + (e as Error).message); return; }
  await awake();
  const x = set.sections.flatMap((s) => s.songs).find((s) => s.id === p.song), k = S.a;
  if (x && !S.a.on && !S.b.on && await fromLibrary(k, { id: x.id, rel: x.rel, title: x.title, artist: x.artist, folder: '', duration: x.duration, bpm: x.bpm, key: x.key })) {
    seek(k, Math.max(0, p.pos - 2)); S.xf = 0; k.vol = 0.85; AU.apply(S); await setOn(k, true);
  }
  $<HTMLSelectElement>('apset').value = p.file;
  await pilotDo('start', p.file, set.sections[p.part]?.id, p.played);
}
if (LOCAL) {
  void (async () => {
    const p = await lastProgress(); if (!p) return;
    const mins = Math.round((Date.now() - p.at) / 60000), cp = p;
    bus.toast({ id: 'carry', kind: 'info', ms: 0, title: 'Carry on with ' + p.file + '?', text: 'Autopilot was playing it ' + (mins < 1 ? 'just now' : mins + (mins === 1 ? ' minute' : ' minutes') + ' ago') + '. One click starts the same song where it was, with the same history.', action: { label: 'Carry on', run: () => void carryOn(cp) } });
  })();
}

/** Posts reports one after another, so the last one sent is the last one the server keeps. */
const chains = new Map<string, Promise<unknown>>();
function postInOrder(path: string, body: unknown) {
  if (!LOCAL) return;
  const copy = JSON.parse(JSON.stringify(body)) as unknown;
  chains.set(path, (chains.get(path) || Promise.resolve()).then(() => api(path, copy)).catch(() => {}));
}

/* ---------- the host's phone remote ---------- */
/** Shows the remote's QR code. The key is in the address's fragment; this is the only place it is shown. */
async function showRemote(revoke = false) {
  const r = await api<{ enabled: boolean; urls?: string[] }>(revoke ? '/api/remote-link/revoke' : '/api/remote-link', {}).catch(() => null);
  if (!r || !r.enabled || !r.urls || !r.urls.length) { say('The remote is off. Start VibeDJ with --remote.'); return; }
  const url = r.urls[0], q = qrcode(0, 'M'); q.addData(url); q.make();
  $('remqr').innerHTML = q.createSvgTag({ cellSize: 6, margin: 3, scalable: true });
  $('remurl').textContent = url.replace(/#.*/, '') + (r.urls.length > 1 ? ' (other addresses: ' + r.urls.slice(1).map((u) => u.replace(/#.*/, '')).join(', ') + ')' : '');
  const d = $<HTMLDialogElement>('remdlg'); if (!d.open) d.showModal();
  if (revoke) bus.toast({ id: 'remote', kind: 'ok', title: 'New remote code', text: 'Phones with the old one no longer work.' });
}
if (LOCAL) {
  void api<{ enabled: boolean }>('/api/remote-link', {}).then((r) => {
    if (!r.enabled) return;
    $('remote').hidden = false; $('remote').onclick = () => void showRemote();
    $('remnew').onclick = () => void showRemote(true); $('remshut').onclick = () => $<HTMLDialogElement>('remdlg').close();
  }).catch(() => {});
}

/* ---------- preflight: prove every song of a set will play ---------- */
interface Check { set: string; total: number; done: number; running: boolean; problems: { song: string; msg: string }[]; unsure: string[]; cached: number; at: number }
let checking = false;
/** Reads, decodes and analyses every song of a set, one at a time, and saves what it finds, so loading is instant later.
 *  It runs beside the music and keeps only one song in memory. */
async function preflight(name: string): Promise<Check | null> {
  if (checking) return null; checking = true;
  const r: Check = { set: name, total: 0, done: 0, running: true, problems: [], unsure: [], cached: 0, at: Date.now() };
  const tell = () => { r.at = Date.now(); postInOrder('/api/preflight', r); bus.toast({ id: 'check', kind: r.running ? 'busy' : r.problems.length ? 'error' : r.unsure.length ? 'warn' : 'ok', title: r.running ? 'Checking ' + name + ': ' + r.done + ' of ' + r.total : r.problems.length ? name + ': ' + r.problems.length + ' songs will not play' : name + ': every song plays', text: r.running ? 'The music keeps playing.' : [...r.problems.slice(0, 3).map((p) => p.song + ': ' + p.msg), r.unsure.length ? 'Check the BPM of: ' + r.unsure.slice(0, 3).join(', ') + (r.unsure.length > 3 ? ' and ' + (r.unsure.length - 3) + ' more' : '') : ''].filter(Boolean).join('. '), ms: r.running ? 0 : 20000 }); };
  try {
    let set: PlaySet; try { set = await getSet(name); } catch (e) { r.problems.push({ song: name, msg: (e as Error).message }); return r; }
    const all = [...set.sections.flatMap((s) => s.songs), ...set.backup].filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i);
    r.total = all.length; tell();
    // Decoding needs no sound, so it uses its own offline context and works before anyone clicks the page.
    const dec = new OfflineAudioContext(2, 1, 44100);
    for (const x of all) {
      try {
        const [res, saved] = await Promise.all([fetch('/api/song/' + encodeURIComponent(x.id)), api<SavedAnalysis>('/api/analysis/' + encodeURIComponent(x.id)).catch(() => null)]);
        if (!res.ok) throw Error('the file could not be read');
        let buf: AudioBuffer | null = await dec.decodeAudioData(await res.arrayBuffer()).catch(() => { throw Error('it could not be decoded: use an unprotected MP3, M4A or WAV file'); });
        if (buf.duration < 5) throw Error('it is shorter than 5 seconds');
        const duration = buf.duration;
        if (saved && saved.loud !== undefined) { r.cached++; if (saved.sure === false) r.unsure.push(x.rel); }
        else {
          const L = new Float32Array(buf.length); buf.copyFromChannel(L, 0); let R: Float32Array<ArrayBuffer> | null = null;
          if (buf.numberOfChannels > 1) { R = new Float32Array(buf.length); buf.copyFromChannel(R, 1); } buf = null;
          const a = await analyse(L, R, 44100); if (a.error) throw Error('the analysis failed');
          if (!a.beat.sure) r.unsure.push(x.rel);
          if (a.loud !== undefined && a.loud <= -60) throw Error('it is silent');
          await api('/api/analysis/' + encodeURIComponent(x.id), { bpm: a.beat.bpm, first: a.beat.first, sure: a.beat.sure, drops: a.drops, loud: a.loud, map: packMap(a.map) }).catch(() => {});
          await api('/api/meta', { id: x.id, bpm: x.bpm && Math.abs(x.bpm / a.beat.bpm - 1) < 0.2 ? x.bpm : a.beat.bpm, duration }).catch(() => {});
        }
        if (saved) await api('/api/meta', { id: x.id, bpm: 0, duration }).catch(() => {});
      } catch (e) { r.problems.push({ song: x.rel, msg: (e as Error).message || 'it would not play' }); }
      r.done++; tell();
    }
    return r;
  } finally { r.running = false; checking = false; tell(); }
}

/** Esc while autopilot runs: stop its move, pause it, and leave the music playing. */
function takeOver() {
  if (plan && planJob === pilotJob) stopPlan('You have every control.');
  pilot.pause('You took over. Autopilot is paused, and the music keeps playing.');
}
if (LOCAL) {
  $('apwrap').hidden = false; $('apbtn').hidden = false; showPilot();
  $('apbtn').onclick = () => void pilotButton();
  $('apcheck').hidden = false; $('apcheck').onclick = () => { const n = $<HTMLSelectElement>('apset').value; if (n) void preflight(n); else say('There are no sets yet. Run vibedj set to see where they go.'); };
  const sel = $<HTMLSelectElement>('apset');
  api<string[]>('/api/sets').then((names) => {
    let saved = ''; try { saved = localStorage.getItem('vibedj.set') || ''; } catch { /* storage blocked */ }
    for (const n of names) { const o = document.createElement('option'); o.value = o.textContent = n; sel.append(o); }
    if (!names.length) { const o = document.createElement('option'); o.value = ''; o.textContent = 'No sets yet'; sel.append(o); }
    if (names.includes(saved)) sel.value = saved;
  }).catch(() => {});
  sel.addEventListener('change', () => { try { localStorage.setItem('vibedj.set', sel.value); } catch { /* storage blocked */ } });
}

/* ---------- frame ---------- */
/* ---------- stage screen ---------- */
/* The stage page (/stage/) listens on this channel. Same computer, same browser, no server and no AI tokens. */
const stage = 'BroadcastChannel' in window ? new BroadcastChannel('vibedj-stage') : null;
let shoutNow = '', shoutBig = false, crowdUrl: string | null = null;
/** Puts the DJ's words on the stage screen, as a banner or full screen. Empty text takes them down. */
function stageMessage(text: string, big: boolean) {
  shoutNow = text.trim().slice(0, 280); shoutBig = big && !!shoutNow; sendStage(); publishStage();
  if (shoutNow) { bus.toast({ id: 'stage', kind: 'ok', title: big ? 'On the stage screen, full screen' : 'On the stage screen', text: shoutNow }); say('On the stage screen: ' + shoutNow); }
  else say('Stage message cleared.');
}
let lastStage = 0;
/** How loud each band of the song is right here, from its saved outline. */
function bands(k: Deck): [number, number, number] {
  const m = k.song.map; if (!k.on || !m.n) return [0, 0, 0];
  const at = Math.min(m.n - 1, Math.max(0, Math.floor(k.pos * m.rate))), top = (a: Uint8Array) => { let v = 0; for (let i = at; i < Math.min(m.n, at + 8); i++) v = Math.max(v, a[i]); return Math.round(v / 2.55) / 100; };
  return [top(m.lo) * Math.min(1, k.low * 2), top(m.mi) * Math.min(1, k.mid * 2), top(m.hi) * Math.min(1, k.hi * 2)];
}
/** The beat people hear right now: the player's exact position, less the time sound takes to leave this computer. */
function heardBeat(k: Deck): number {
  const late = k.on && AU.ctx ? (AU.ctx.outputLatency || AU.ctx.baseLatency || 0) * (1 + k.tempo / 100) : 0;
  return (fresh(k) - late - k.song.first) * k.song.bpm / 60;
}
let visualNow: VisualChoice = 'auto';
/* What the stage screen goes through in auto mode, chosen in the console and kept for next time. Empty: the theme's. */
const CAN: VisualName[] = VISUALS.filter((n) => n !== 'symbols' || !!THEME.symbols?.length);
const THEME_AUTO: VisualName[] = (THEME.visuals?.length ? THEME.visuals : DEFAULT_AUTO).filter((n) => CAN.includes(n));
let autoNow: VisualName[] = [], everyNow = 16, showing: VisualName | 'off' | null = null, showingAt = -1e9;
try {
  const o = JSON.parse(localStorage.getItem('vibedj.stage') || '{}') as { auto?: unknown[]; every?: number; known?: unknown[] };
  autoNow = (o.auto || []).filter(isVisual).filter((n) => CAN.includes(n));
  // Scenes added in a newer version join a list chosen before they existed, where the theme shows them. A list saved
  // before this was kept knew the first nine scenes.
  const known = Array.isArray(o.known) ? o.known : VISUALS.slice(0, 9);
  if (autoNow.length) for (const n of THEME_AUTO) if (!known.includes(n) && !autoNow.includes(n)) autoNow.push(n);
  if ([4, 8, 16, 32, 64].includes(Number(o.every))) everyNow = Number(o.every);
} catch { /* storage blocked */ }
/** The check-in wall beside the visuals, kept for next time. */
let railNow: Rail = cleanRail(null);
try { railNow = cleanRail(JSON.parse(localStorage.getItem('vibedj.rail') || 'null')); } catch { /* storage blocked */ }
function setRail(r: Partial<Rail>) {
  railNow = cleanRail({ ...railNow, ...r }); try { localStorage.setItem('vibedj.rail', JSON.stringify(railNow)); } catch { /* storage blocked */ }
  sendStage(); publishStage(); say(railNow.on ? 'Check-in wall on the ' + railNow.side + ', ' + Math.round(railNow.width * 100) + '% of the stage screen.' : 'Check-in wall off.');
}
/* Who has checked in, as the registration desk sends it through the cloud service. Only names, in memory. */
let wallPeople: Person[] = [], wallTotal = 0, wallOn = false;
function checkinEvent(c: { people: Person[]; removed: string[]; total: number; reset?: boolean }) {
  wallOn = true;
  const gone = new Set(c.removed);
  wallPeople = (c.reset ? c.people : [...wallPeople, ...c.people]).filter((p) => !gone.has(p.id)).slice(-40);
  if (c.total >= 0) wallTotal = c.total;
  stage?.postMessage({ kind: 'checkins', people: c.people, removed: c.removed, total: wallTotal, reset: c.reset } satisfies StageMsg);
  if (!c.reset && c.people.length === 1 && railNow.on) say('Checked in: ' + c.people[0].name + ' (' + wallTotal + ' in the room).');
  publishStage();
}
if (LOCAL) api<{ enabled: boolean; people?: Person[]; total?: number }>('/api/checkins').then((r) => { if (r.enabled) checkinEvent({ people: r.people || [], removed: [], total: r.total || 0, reset: true }); }).catch(() => {});
const keepStage = () => { try { localStorage.setItem('vibedj.stage', JSON.stringify({ auto: autoNow, every: everyNow, known: VISUALS })); } catch { /* storage blocked */ } };
function chooseVisual(c: VisualChoice) {
  visualNow = c; sendStage(); publishStage();
  bus.toast({ id: 'stage', kind: 'ok', title: 'Stage visuals: ' + c }); say('Stage visuals: ' + c + '.');
}
function openStage() { window.open(asset('stage/') + location.search, 'vibedj-stage', 'popup,width=1280,height=720'); say('Drag the stage window to the projector, then press F there for full screen.'); }
function publishStage() {
  bus.setStage({
    choice: visualNow, showing: performance.now() - showingAt < 5000 ? showing : null, available: CAN, auto: autoNow.length ? autoNow : THEME_AUTO, themeAuto: THEME_AUTO,
    every: everyNow, message: shoutNow, big: shoutBig, rail: railNow,
    checkins: { on: wallOn, total: wallTotal, latest: wallPeople.slice(-5).reverse().map((p) => p.name) },
    act: {
      rail: setRail,
      choose: chooseVisual,
      auto(list) { autoNow = list.filter((n) => CAN.includes(n)); if (autoNow.join() === THEME_AUTO.join()) autoNow = []; keepStage(); sendStage(); publishStage(); },
      every(bars) { everyNow = bars; keepStage(); sendStage(); publishStage(); },
      message: stageMessage,
      drop() { stage?.postMessage({ kind: 'drop' } satisfies StageMsg); say('Drop on the stage screen.'); },
      open: openStage,
    },
  });
}
publishStage();
// The stage screen counts as closed when it has been quiet for 5 seconds.
setInterval(() => { if (showing !== null && performance.now() - showingAt > 5000) { showing = null; publishStage(); } }, 2000);
function sendStage() {
  if (!stage) return;
  const d = (k: Deck) => ({ name: k.name, on: k.on, bpm: Math.round(bpm(k) * 100) / 100, beat: heardBeat(k), lvl: k.lvl, vol: k.vol, prompt: k.prompt || null, drops: k.song.wrap ? [] : k.song.drops || [], bands: bands(k) });
  const l = lead(), m: StageMsg = { kind: 'state', t: Date.now(), theme: THEME.id, a: d(S.a), b: d(S.b), xf: S.xf, lead: l ? l.d : null, plan: plan ? (plan.run ? 'running' : 'waiting') : null, shout: shoutNow, big: shoutBig, visual: visualNow, crowdUrl, auto: autoNow, every: everyNow, v: process.env.NEXT_PUBLIC_VERSION, rail: railNow };
  stage.postMessage(m);
}
if (stage) stage.onmessage = (e: MessageEvent<StageMsg>) => {
  const m = e.data; if (!m) return;
  if (m.kind === 'hello') { sendStage(); if (wallOn) stage.postMessage({ kind: 'checkins', people: wallPeople, removed: [], total: wallTotal, reset: true } satisfies StageMsg); }
  if (m.kind === 'showing') { const was = showing; showing = m.scene; showingAt = performance.now(); if (was !== m.scene) publishStage(); }
};
/* theme menu */
{
  const sel = $<HTMLSelectElement>('theme'), add = (id: string, name: string) => { const o = document.createElement('option'); o.value = id; o.textContent = name; sel.append(o); };
  // On the website, the built-in themes. Run locally, the server's list, which leaves out a built-in theme when a theme
  // file customises it, so DevFest is not there twice.
  for (const t of Object.values(THEMES)) add(t.id, t.name);
  if (!THEMES[THEME.id]) add(THEME.id, THEME.name);
  if (LOCAL) api<{ id: string; name: string }[]>('/api/themes').then((list) => {
    if (!list.length) return;
    sel.textContent = ''; for (const t of list) add(t.id, t.name);
    if (![...sel.options].some((o) => o.value === THEME.id)) add(THEME.id, THEME.name);
    sel.value = THEME.id;
  }).catch(() => {});
  sel.value = THEME.id;
  sel.addEventListener('change', async () => {
    try { localStorage.setItem('vibedj.theme', sel.value); } catch { /* storage blocked */ }
    if (LOCAL) await api('/api/theme', { id: sel.value }).catch(() => {});
    const u = new URL(location.href); u.searchParams.delete('theme'); location.replace(u.href);
  });
}
/* ---------- lyric match ---------- */
// Both decks' timed lyrics, the phrases they share, and a drop that waits for the playing song to reach its line,
// then starts the other song at the same line, so the words carry on from one song into the next.
interface DeckLyrics { state: 'off' | 'loading' | 'ready' | 'none'; source?: 'file' | 'lrclib'; why?: string; lines: LyricLine[]; id: string | null }
interface LyricArm {
  from: Deck; to: Deck; phrase: string; style: LyricStyle;
  /** The line's time in each song, and how long before it the other song starts, in seconds of real time. */
  aT: number; bT: number; lead: number;
  phase: 'armed' | 'mixing'; inSecs: number; t0: number; end: number; xf0: number; ownXf: boolean; ownLowF: boolean; ownLowT: boolean; swapped: boolean;
}
const lyr: Record<DeckId, DeckLyrics> = { a: { state: 'off', lines: [], id: null }, b: { state: 'off', lines: [], id: null } };
let lyrMatches: LyricMatch[] = [], lyrArm: LyricArm | null = null, lyrStyle: LyricStyle = 'cut', lyrNudge = 0, lastLyrics = 0, lyrSent = '';
try { lyrStyle = localStorage.getItem('vibedj.lyricstyle') === 'blend' ? 'blend' : 'cut'; lyrNudge = clamp(+(localStorage.getItem('vibedj.lyricnudge') || 0) || 0, -0.5, 0.5); } catch { /* storage blocked */ }
/** A cut starts the next song this long before its line, so the first word is never clipped. */
const CUT_LEAD = 0.12;
const rate = (k: Deck) => 1 + k.tempo / 100;
/** A next song's line moved sooner starts that much earlier too, so its first word is still not clipped. */
const leadFor = (style: LyricStyle, f: Deck) => (style === 'cut' ? CUT_LEAD + Math.max(0, -lyrNudge) : 4 * 60 / bpm(f));
/** The next song's speed once the drop is set: matched to the playing song for a blend, its own for a cut. */
function rateFor(f: Deck, t: Deck, style: LyricStyle) {
  if (style === 'cut') return 1;
  let best = 99; for (const m of [1, 2, 0.5]) { const x = (bpm(f) * m / t.song.bpm - 1) * 100; if (Math.abs(x) < Math.abs(best)) best = x; }
  return 1 + clamp(best, -8, 8) / 100;
}
/** The style a drop between these decks really gets: a blend needs tempos within 8%. */
const styleFor = (f: Deck, t: Deck): LyricStyle => (lyrStyle === 'blend' && closeTempo(f, t) ? 'blend' : 'cut');
/** Close enough in tempo for a blend, at the same, double or half speed. */
const closeTempo = (f: Deck, t: Deck) => [1, 2, 0.5].some((m) => Math.abs(bpm(f) * m / t.song.bpm - 1) <= 0.08);
async function lyricsFor(k: Deck) {
  const L = lyr[k.d], id = k.libId ?? null;
  Object.assign(L, { id, lines: [], source: undefined, why: id ? undefined : 'Load songs from the library to use their lyrics.', state: id && LOCAL ? 'loading' : 'off' });
  rematch();
  if (!id || !LOCAL) return;
  try {
    const r = await api<Lyrics>('/api/lyrics/' + encodeURIComponent(id) + '?d=' + dur(k).toFixed(1)); if (L.id !== id) return; // The length picks the right version.
    L.lines = r.lines || []; L.source = r.source === 'none' ? undefined : r.source; L.why = r.why; L.state = L.lines.some((l) => l.text) ? 'ready' : 'none';
  } catch { if (L.id !== id) return; L.state = 'none'; L.why = 'VibeDJ could not get the lyrics.'; }
  rematch();
}
function rematch() { lyrMatches = lyr.a.state === 'ready' && lyr.b.state === 'ready' ? findMatches(lyr.a.lines, lyr.b.lines) : []; publishLyrics(true); }
/** Where the drop would happen now: the playing song's next time on the line, and the other song's first time
 *  on it with enough song before it for the lead in. */
function lyricWhen(m: LyricMatch, f: Deck, style: LyricStyle) {
  const t = S[other(f.d)], ld = leadFor(style, f), pos = fresh(f), rt = rateFor(f, t, style);
  const at = nextAfter(f.d === 'a' ? m.a : m.b, pos + (ld + 0.4) * rate(f));
  const to = (t.d === 'a' ? m.a : m.b).find((x) => x >= (ld + lyrNudge) * rt) ?? null;
  return { at, to, inSecs: at === null ? null : (at - pos) / rate(f) - ld };
}
function armLyric(i: number) {
  const m = lyrMatches[i], f = lead();
  if (!m) return; if (!f) { say('Play the song you want to leave first, then pick the line.'); return; }
  const t = S[other(f.d)], D = f.d.toUpperCase(), E = t.d.toUpperCase();
  if (!t.ready || lyr[t.d].state !== 'ready') { say('Load the next song onto deck ' + E + ' first.'); return; }
  const style = styleFor(f, t);
  if (style !== lyrStyle) say('The tempos are more than 8% apart, so this one is a cut, not a blend.');
  if (pilot.state === 'on') pilot.pause('You set up a lyric drop, so autopilot is paused. The music keeps playing.');
  if (S.auto) endAuto('stopped', 'A lyric drop took over.'); if (plan) stopPlan();
  if (t.on) { t.on = false; send(t, { on: false }); }
  if (t.loop) setLoop(t, false);
  if (style === 'blend') sync(t); else { t.synced = false; setTempo(t, 0); }
  const w = lyricWhen(m, f, style);
  if (w.at === null || w.to === null) { say(w.at === null ? 'Deck ' + D + ' does not sing "' + m.phrase + '" again.' : 'Deck ' + E + ' sings "' + m.phrase + '" too early to lead in.'); publishLyrics(true); return; }
  const ld = leadFor(style, f); let bT = w.to;
  if (style === 'blend' && Math.abs(bpm(f) / bpm(t) - 1) < 0.01) {
    // Lyric times are only roughly on the beat. If moving the other song's line by up to a quarter beat lines the
    // two beats up, do that, so the lead in does not clash.
    const ph = (x: number, k: Deck) => (((x - k.song.first) * k.song.bpm / 60) % 1 + 1) % 1;
    let d = ph(w.at, f) - ph(bT, t); if (d > 0.5) d -= 1; if (d < -0.5) d += 1;
    if (Math.abs(d) <= 0.25) bT = Math.max(0, bT + d * 60 / t.song.bpm);
  }
  seek(t, Math.max(0, bT - (ld + lyrNudge) * rate(t))); // Ready and waiting at the right place.
  lyrArm = { from: f, to: t, phrase: m.phrase, style, aT: w.at, bT, lead: ld, phase: 'armed', inSecs: w.inSecs ?? 0, t0: 0, end: 0, xf0: S.xf, ownXf: true, ownLowF: true, ownLowT: true, swapped: false };
  say('Lyric drop set: deck ' + E + ' comes in on "' + m.phrase + '" in ' + Math.round(w.inSecs ?? 0) + ' seconds. Esc cancels.');
  publishLyrics(true); dirty = true;
}
function cancelLyric(words?: string) {
  const L = lyrArm; if (!L) return; lyrArm = null;
  // A blend that has started cut the next song's bass; give it back. The crossfader stays where it is.
  if (L.phase === 'mixing' && L.style === 'blend' && !L.swapped && L.ownLowT) { L.to.low = 0.5; AU.apply(S); }
  if (words) say(words); publishLyrics(true); dirty = true;
}
/** Runs on every logic tick while a drop is set: waits for the line, then hands over to the other song. */
function lyricStep() {
  const L = lyrArm; if (!L) return; const f = L.from, t = L.to;
  if (L.phase === 'armed') {
    if (!f.on) { cancelLyric('Deck ' + f.d.toUpperCase() + ' stopped, so the lyric drop is off.'); return; }
    f.pos = fresh(f); const wait = (L.aT - f.pos) / rate(f) - L.lead;
    if (wait < -0.3) { cancelLyric('Deck ' + f.d.toUpperCase() + ' went past the line, so the lyric drop is off.'); return; }
    L.inSecs = Math.max(0, wait); if (wait > 0.012) return;
    // Where the other song has to be at this instant for its line to land with this one's, early or late tick included.
    const start = Math.max(0, L.bT - (L.lead + wait + lyrNudge) * rate(t));
    t.on = true; send(t, { on: true }); t.pos = start; t.seq++; send(t, { seek: start, seq: t.seq, t: clock() });
    t.vol = Math.max(t.vol, 0.85); L.phase = 'mixing'; L.t0 = clock(); L.xf0 = S.xf;
    if (L.style === 'cut') { S.xf = t.d === 'b' ? 1 : 0; L.end = L.t0 + 0.4; }
    else { t.low = 0; L.xf0 = S.xf = f.d === 'a' ? 0 : 1; L.end = L.t0 + L.lead + 8 * 60 / bpm(f); } // The next song fades in from silent.
    AU.apply(S); publishLyrics(true); dirty = true; return;
  }
  const e = clock() - L.t0;
  if (L.style === 'blend') {
    const u = clamp(e / L.lead), s = u * u * (3 - 2 * u);
    if (L.ownXf) S.xf = L.xf0 + ((t.d === 'b' ? 1 : 0) - L.xf0) * s;
    if (e >= L.lead && !L.swapped) { L.swapped = true; if (L.ownLowF) f.low = 0; if (L.ownLowT) t.low = 0.5; }
    AU.apply(S);
  }
  if (clock() >= L.end) {
    if (f.on) { f.on = false; send(f, { on: false }); }
    if (L.style === 'blend') { if (L.ownLowF) f.low = 0.5; if (L.ownLowT) t.low = 0.5; } AU.apply(S); // Only what the blend moved goes back.
    lyrArm = null; say('Lyric drop done: deck ' + t.d.toUpperCase() + ' took over on "' + L.phrase + '". Deck ' + f.d.toUpperCase() + ' is free.');
    publishLyrics(true); dirty = true;
  }
}
const lyricAct: LyricsView['act'] = {
  arm: armLyric,
  cancel: () => cancelLyric('Lyric drop cancelled. You have every control.'),
  style(st) { lyrStyle = st; try { localStorage.setItem('vibedj.lyricstyle', st); } catch { /* storage blocked */ } publishLyrics(true); },
  nudge(v) { lyrNudge = clamp(Math.round(v * 100) / 100, -0.5, 0.5); try { localStorage.setItem('vibedj.lyricnudge', String(lyrNudge)); } catch { /* storage blocked */ } publishLyrics(true); },
};
function publishLyrics(force = false) {
  const f = lyrArm ? lyrArm.from : lead(), t = f ? S[other(f.d)] : null;
  const deck = (d: DeckId) => { const L = lyr[d], k = S[d]; return { state: L.state, source: L.source, why: L.why, lines: L.lines.length, now: L.state === 'ready' && k.on ? lineAt(L.lines, k.pos) : '' }; };
  const view: Omit<LyricsView, 'act'> = {
    decks: { a: deck('a'), b: deck('b') }, from: f ? f.d : null, style: lyrStyle, nudge: lyrNudge, canBlend: !!(f && t && closeTempo(f, t)),
    matches: lyrMatches.map((m) => {
      const w = f && t && !lyrArm ? lyricWhen(m, f, styleFor(f, t)) : null;
      return { phrase: m.phrase, whole: m.whole, times: m.a.length + m.b.length, at: w ? w.at : null, inSecs: w && w.inSecs !== null ? Math.round(w.inSecs) : null, to: w ? w.to : null };
    }),
    armed: lyrArm ? { phrase: lyrArm.phrase, inSecs: Math.round(lyrArm.inSecs), style: lyrArm.style, mixing: lyrArm.phase === 'mixing', from: lyrArm.from.d } : null,
  };
  const key = JSON.stringify(view); if (!force && key === lyrSent) return; lyrSent = key;
  bus.setLyrics({ ...view, act: lyricAct });
}

/* ---------- the DJ remote: the whole console on an iPad or phone (vibedj --dj-remote) ----------
   Presses arrive from the server like an agent's commands. Control moves set a value, so the newest one wins, and
   the remote takes that control back from a plan, Auto mix or autopilot, as a touch here would. While a DJ page is
   open, the decks go to it ten times a second, and each song's outline once. */
interface DJAction { action: string; deck?: DeckId; key?: string; value?: number; arg?: string; nonce?: string }
const DJ_CTL = /^(xf|master|[ab]\.(low|mid|hi|filter|vol|trim|tempo))$/;
let djOn = false, djWant = false, djBusy = false, djLast = 0, djSaid = 0;
const djWaves: Record<DeckId, string> = { a: '', b: '' };
const okMsg = (msg: string) => ({ ok: true, msg }), noMsg = (msg: string) => ({ ok: false, msg });
async function djDo(a: DJAction): Promise<{ ok: boolean; msg: string }> {
  const v = Number(a.value ?? 0), k = a.deck && isDeck(a.deck) ? S[a.deck] : null, D = k ? 'Deck ' + k.d.toUpperCase() : '';
  if (a.action === 'ctl') {
    const id = String(a.key || ''); if (!DJ_CTL.test(id) || !Number.isFinite(v)) return noMsg('Unknown control.');
    void awake();
    if (id === 'master') S.master = clamp(v);
    else { grab(id); write(id as ControlKey, id.endsWith('.tempo') ? clamp(v, -8, 8) : clamp(v)); }
    AU.apply(S); dirty = true;
    const c = ctl[id as ControlKey], now = performance.now();
    if (c && now - djSaid > 250) { djSaid = now; say('DJ remote: ' + c.name + ' ' + c.text()); }
    return okMsg('');
  }
  if (k && !k.ready && a.action !== 'load') return noMsg(D + ' has no song yet. Load one from the library.');
  switch (a.action) {
    case 'play': if (k!.on !== (v === 1)) await play(k!); return okMsg(D + (k!.on ? ' is playing.' : ' is paused.'));
    case 'cue': await cueDown(k!); cueUp(k!); return okMsg(D + (k!.on ? ' is playing.' : ' is at its cue point.'));
    case 'seek': if (k!.song.wrap) return noMsg('The demo loop has no start or end.'); seek(k!, clamp(v) * dur(k!)); dirty = true; return okMsg('');
    case 'sync': { const ok = sync(k!); return { ok, msg: $('say').textContent || '' }; }
    case 'loop': setLoop(k!, v === 1); return okMsg(D + (k!.loop ? ' loops ' + k!.beats + ' beats.' : ' loop off.'));
    case 'loopsize': k!.beats = clamp(v, 0.25, 32); if (k!.loop) setLoop(k!, true); dirty = true; return okMsg('Loop length ' + k!.beats + ' beats.');
    case 'hot': await padDown(k!, v - 1); return okMsg($('say').textContent || '');
    case 'hotclear': padClear(k!, v - 1); return okMsg('Hot cue ' + v + ' cleared.');
    case 'load': return loadSong(a.deck || '', a.key || '');
    case 'automix': void autoMix(); return okMsg('Auto mix started.');
    case 'go': if (plan && !plan.run) { void go(true); return okMsg('Fired on the next beat.'); } return noMsg('No plan is waiting for Go.');
    case 'stop': if (!plan) return noMsg('No plan is running.'); stopPlan('The DJ remote stopped the plan. You have every control.'); return okMsg('Stopped.');
    case 'say': if (!brain) return noMsg('No AI is set up on the laptop.'); await ask(String(a.arg || '').slice(0, 500)); return okMsg($('say').textContent || 'Done.');
    case 'speech': return speechPause();
    case 'resume-music': return speechResume();
    case 'carryon': { if (pilot.state !== 'off') return noMsg('Autopilot is already on.'); const p = await lastProgress(); if (!p) return noMsg('There is no set to carry on with.'); await carryOn(p); return okMsg('Carrying on with ' + p.file + '.'); }
    case 'autopilot': {
      const sub = String(a.arg || '');
      if (sub === 'queue') return queueSong(a.key);
      if (['skip', 'lock', 'unlock', 'move', 'takeover'].includes(sub)) {
        const pv = bus.pilot(); if (!pv || pilot.state === 'off') return noMsg('Autopilot is not on.');
        pv.act(sub as Parameters<PilotView['act']>[0], a.key, v); return okMsg('Done.');
      }
      if (sub === 'start' || sub === 'rehearse') { if (a.key) $<HTMLSelectElement>('apset').value = a.key; return pilotDo(sub, a.key); }
      if (sub === 'section') return pilotDo('section', undefined, a.key);
      return pilotDo(sub);
    }
    case 'stage': {
      const sub = String(a.arg || '');
      if (sub === 'scene') { if (!CAN.includes(a.key as VisualName)) return noMsg('This theme has no scene called ' + a.key + '.'); chooseVisual(a.key as VisualName); return okMsg('Stage: ' + a.key + '.'); }
      if (sub === 'auto' || sub === 'off') { chooseVisual(sub); return okMsg('Stage: ' + sub + '.'); }
      if (sub === 'drop') { stage?.postMessage({ kind: 'drop' } satisfies StageMsg); return okMsg('Drop on the stage screen.'); }
      if (sub === 'message') { stageMessage(a.key || '', v === 1); return okMsg(a.key ? 'On the stage screen.' : 'Message taken down.'); }
      if (sub === 'rail') { setRail(a.key === 'on' || a.key === 'off' ? { on: a.key === 'on', ...(v ? { width: v } : {}) } : { side: a.key as Rail['side'], ...(v ? { width: v } : {}) }); return okMsg($('say').textContent || ''); }
      return noMsg('Unknown stage action.');
    }
    case 'vote': {
      if (!crowdOn) return noMsg('Phone voting is off on the laptop.');
      if (a.arg === 'close') { await api('/api/crowd/close', {}); return okMsg('Vote closed.'); }
      if (crowdPoll?.running) return noMsg('A vote is already open.');
      await openVote(clamp(Math.round(v), 15, 180)); return okMsg('Vote open for ' + Math.round(v) + ' seconds.');
    }
  }
  return noMsg('Unknown action.');
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;
function djDeck(k: Deck) {
  return {
    name: k.name, id: k.libId || null, ready: k.ready, wk: k.ready ? (k.libId || k.name) + ':' + k.song.len : '', on: k.on, pos: r3(fresh(k)), len: r3(dur(k)), bpm: k.song.bpm, now: r3(bpm(k)), first: r3(k.song.first), wrap: k.song.wrap,
    low: r3(k.low), mid: r3(k.mid), hi: r3(k.hi), filter: r3(k.filter), vol: r3(k.vol), trim: r3(k.trim), tempo: r3(k.tempo), lvl: Math.round(k.lvl * 100) / 100,
    cue: r3(k.cue), hot: k.hot.map((t) => (t === null ? null : r3(t))), loop: !!k.loop, beats: k.beats, synced: !!k.synced, drops: k.song.wrap ? [] : k.song.drops || [],
    owned: (['low', 'mid', 'hi', 'filter', 'vol', 'tempo'] as const).filter((c) => owned(k.d + '.' + c)),
  };
}
/** A song's outline in 800 columns of three bands, as base64, small enough to send once per song. */
function djWave(k: Deck): string {
  const m = k.song.map, n = 800, out = new Uint8Array(n * 3);
  if (m.n) for (let x = 0; x < n; x++) {
    const a = Math.floor(x / n * m.n), b = Math.max(a + 1, Math.floor((x + 1) / n * m.n)); let l = 0, md = 0, h = 0;
    for (let i = a; i < b && i < m.n; i++) { l = Math.max(l, m.lo[i]); md = Math.max(md, m.mi[i]); h = Math.max(h, m.hi[i]); }
    out[x * 3] = l; out[x * 3 + 1] = md; out[x * 3 + 2] = h;
  }
  let bin = ''; for (let i = 0; i < out.length; i += 4096) bin += String.fromCharCode(...out.subarray(i, i + 4096));
  return btoa(bin);
}
function djLive() {
  const job = bus.job(), sel = $<HTMLSelectElement>('apset');
  return {
    t: Date.now(), v: process.env.NEXT_PUBLIC_VERSION, a: djDeck(S.a), b: djDeck(S.b), xf: r3(S.xf), master: r3(S.master),
    plan: plan ? (plan.run ? 'running' : 'waiting') : null, job: job ? { who: job.who, text: job.text, stage: job.stage, say: job.say || '' } : null,
    pilot: pilot.state === 'off' ? null : { ...pilot.status(), speech: !!speech, upcoming: pilot.upcoming(8).map((u) => ({ id: u.song.id, title: u.song.title, artist: u.song.artist, bpm: u.song.bpm, section: u.section, locked: u.locked })) },
    sets: [...sel.options].map((o) => o.value), set: sel.value,
    stage: { choice: visualNow, showing: performance.now() - showingAt < 5000 ? showing : null, available: CAN, message: shoutNow, big: shoutBig, rail: railNow },
    crowd: crowdOn ? { poll: crowdPoll } : null, checkins: wallOn ? { total: wallTotal } : null, say: $('say').textContent || '', ai: !!brain,
  };
}
/** Called from logic() every 100 ms: sends the decks while a DJ page is open, and asks every 2 seconds otherwise. */
function djTick() {
  if (!djOn || djBusy) return;
  const now = performance.now(); if (!djWant && now - djLast < 2000) return; djLast = now;
  const waves: Partial<Record<DeckId, { deck: DeckId; key: string; n: number; data: string }>> = {};
  for (const d of DECKS) {
    const k = S[d], key = djDeck(k).wk;
    if (djWant && key && key !== djWaves[d] && k.song.map.n) { djWaves[d] = key; waves[d] = { deck: d, key, n: 800, data: djWave(k) }; }
  }
  djBusy = true;
  api<{ want: boolean }>('/api/live', { live: djLive(), waves: Object.keys(waves).length ? waves : undefined })
    .then((r) => {
      if (r.want && !djWant) bus.toast({ id: 'dj', kind: 'ok', title: 'DJ remote connected', text: 'Every control here still works. The last one moved wins.' });
      if (!r.want && djWant) { djWaves.a = djWaves.b = ''; } // a page that comes back gets the outlines again
      djWant = r.want;
    })
    .catch(() => {}).finally(() => { djBusy = false; });
}
/** Shows the DJ remote's QR code. The key is in the address's fragment; this is the only place it is shown. */
async function showDJ(revoke = false) {
  const r = await api<{ enabled: boolean; urls?: string[]; watching?: boolean }>(revoke ? '/api/dj-link/revoke' : '/api/dj-link', {}).catch(() => null);
  if (!r || !r.enabled || !r.urls || !r.urls.length) { say('The DJ remote is off. Start VibeDJ with --dj-remote.'); return; }
  const url = r.urls[0], q = qrcode(0, 'M'); q.addData(url); q.make();
  $('djqr').innerHTML = q.createSvgTag({ cellSize: 6, margin: 3, scalable: true });
  $('djurl').textContent = url.replace(/#.*/, '') + (r.urls.length > 1 ? ' (other addresses: ' + r.urls.slice(1).map((u) => u.replace(/#.*/, '')).join(', ') + ')' : '');
  $('djwho').textContent = r.watching ? 'A DJ remote is connected now.' : 'No DJ remote is connected.';
  const d = $<HTMLDialogElement>('djdlg'); if (!d.open) d.showModal();
  if (revoke) { djWaves.a = djWaves.b = ''; bus.toast({ id: 'dj', kind: 'ok', title: 'New DJ remote code', text: 'iPads and phones with the old one no longer work.' }); }
}
/** Asks once whether the DJ remote is on, and again until the server answers: a remote that never hears from this
 *  console would say the laptop is quiet. */
function djStart(wait = 2000) {
  api<{ enabled: boolean }>('/api/dj-link', {}, AbortSignal.timeout(5000)).then((r) => {
    if (!r.enabled) return;
    djOn = true; $('djremote').hidden = false; $('djremote').onclick = () => void showDJ();
    $('djnew').onclick = () => void showDJ(true); $('djshut').onclick = () => $<HTMLDialogElement>('djdlg').close();
  }).catch(() => { setTimeout(() => djStart(Math.min(wait * 2, 30000)), wait); });
}
if (LOCAL) djStart();

let last = performance.now(), frame = 0, lastLogic = 0, lastDog = 0, moving = false;
/** Everything that has to happen on time: deck positions, Auto mix, plans and autopilot. It runs on each report from the
 *  audio thread, on a timer in a worker and on each frame, so it keeps going when the tab is hidden and frames stop. */
function logic() {
  const now = performance.now(); if (now - lastLogic < 8) return; lastLogic = now;
  for (const d of DECKS) {
    const k = S[d], c = AU.ctx && AU.chan[d];
    if (c && k.ready && c.info.seq === k.seq && (k.on || k.hold || k.preview || Math.abs(c.info.v) > 0.001)) { k.pos = fresh(k); moving = true; }
  }
  if (S.auto) {
    const A = S.auto, f = A.from, t = A.to;
    const p = clamp((clock() - A.t0) * bpm(f) / 60 / 32), e = p * p * (3 - 2 * p), sw = clamp((p - 0.47) * 16);
    if (A.own.has('xf')) S.xf = f.d === 'a' ? e : 1 - e; if (A.own.has('l' + f.d)) f.low = 0.5 * (1 - sw); if (A.own.has('l' + t.d)) t.low = 0.5 * sw;
    if (p >= 1) { endAuto('done', 'Deck ' + t.d.toUpperCase() + ' is playing. Deck ' + f.d.toUpperCase() + ' is free.'); void setOn(f, false); f.low = 0.5; say('Mix done. Deck ' + t.d.toUpperCase() + ' is playing, deck ' + f.d.toUpperCase() + ' is free.'); }
    AU.apply(S); moving = true;
  }
  if (plan && plan.run) { runPlan(plan); moving = true; }
  if (lyrArm) { lyricStep(); moving = true; } if (now - lastLyrics > 250) { lastLyrics = now; publishLyrics(); }
  pilot.step(); saveProgress(now); if (now - lastPublish > 500 && pilot.state !== 'off' && document.visibilityState === 'visible') { lastPublish = now; publishPilot(); } if (now - lastDog >= 100) { lastDog = now; dog.step(); followRehearsal(); autoVote(); void direct(); djTick(); } if (AU.ctx) watchOutput();
}
try {
  // Timers in a worker keep running in a hidden tab, where the page's own timers slow down to once a second or less.
  const beat = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 25)'], { type: 'text/javascript' })));
  beat.onmessage = () => logic();
} catch { /* no workers: the audio thread's reports still drive it */ }
function tick(now: number) {
  requestAnimationFrame(tick); const dt = Math.min(0.1, (now - last) / 1000); last = now;
  logic(); let busy = moving; moving = false;
  if (now - lastStage > 50) { lastStage = now; sendStage(); }
  for (const d of DECKS) {
    const k = S[d], c = AU.ctx && AU.chan[d];
    const l = c ? AU.level(d) : 0; k.lvl = Math.max(l, k.lvl - dt * 1.8); if (k.lvl > 0.005) busy = true; else k.lvl = 0;
  }
  if (holdKeys(dt)) busy = true;
  const G = V[vw], s = still ? 1 : 1 - Math.exp(-dt * 7);
  for (const [n, v] of [['x', G[0]], ['z', G[1]], ['w', G[2]], ['d', G[3]]] as const) { if (Math.abs(v - cur[n]) > 0.005) { cur[n] += (v - cur[n]) * s; busy = true; } else cur[n] = v; }
  if (!busy && !dirty) return; dirty = false; place(); view.forEach((v) => v());
  for (const d of DECKS) {
    const k = S[d], n = k.lvl > 0 ? (20 * Math.log10(k.lvl) + 34) / 34 * 15 : 0;
    segs[d].forEach((m, i) => { m.material.emissiveIntensity = i < n ? 1.1 : 0.06; });
    wash[d].intensity = 60 + (still ? 0 : k.on ? k.lvl * k.vol * (d === 'a' ? 1 - S.xf : S.xf) * 260 : 0);
  }
  if (frame++ % 2 === 0 || !busy) { paint(S.a); paint(S.b); } else dirty = true;
  gl.render(scene, cam);
}
ink(); $('wait').hidden = true; $('dh').setAttribute('autofocus', ''); requestAnimationFrame(tick);
if (document.fonts) Promise.all(['600', '700'].map((w) => document.fonts.load(w + ' 40px "Saira Semi Condensed"'))).then(ink, () => {});
/** For tests and debugging in the browser console. */
window.__dj = { bus, pilot, dog, incidents, seek, play, lyric: () => ({ arm: lyrArm, matches: lyrMatches, lyr }), breakDeck: (d: DeckId) => send(S[d], { free: true }), analyse, loading, arm, go, clean, facts, ask, plan: () => plan, fresh, S, V, cam, AU, load, hits, T };
