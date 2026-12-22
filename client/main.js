import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as AU from './audio.js';
import { clean, RULES, findDrops, digits } from './brain.js';

let hush = false;
const $ = (i) => document.getElementById(i), say = (t) => { if (!hush) $('say').textContent = t; }, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const still = matchMedia('(prefers-reduced-motion: reduce)').matches, FONT = '"Saira Semi Condensed", system-ui, sans-serif', REV = 1.8;
const COL = { a: '#ff8a33', b: '#5b9aff' }, PADS = ['#ff5a4a', '#ffb02e', '#f5e14c', '#46d17c', '#38c9d6', '#5b8cff', '#a678ff', '#ff6fb5'];
const mk = (d, name) => ({ d, name, trim: 0.5, hi: 0.5, mid: 0.5, low: 0.5, filter: 0.5, vol: 0.85, tempo: 0, on: false, pos: 0, seq: 0, cue: 0, beats: 4, loop: null, hot: Array(8).fill(null), song: null, hold: false, lvl: 0, ready: false, pfl: false });
const S = { a: mk('a', 'Demo loop one'), b: mk('b', 'Demo loop two'), xf: 0.5, master: 0.75, auto: null, phones: 'solo', plevel: 0.75 };
let dirty = true;

/* ---------- transport ---------- */
const bpm = (k) => k.song.bpm * (1 + k.tempo / 100), beatAt = (k) => (k.pos - k.song.first) * k.song.bpm / 60, dur = (k) => k.song.len / k.song.sr;
const send = (k, m) => { if (AU.ctx && k.ready) AU.chan[k.d].send(m); };
function seek(k, t) { const D = dur(k); t = k.song.wrap ? ((t % D) + D) % D : clamp(t, 0, D - 0.05); k.pos = t; k.seq++; send(k, { seek: t, seq: k.seq }); dirty = true; }
function fresh(k) {
  const c = AU.ctx && AU.chan[k.d]; if (!c || !k.ready || c.info.seq !== k.seq) return k.pos;
  const D = dur(k); let p = c.info.p + clamp(AU.ctx.currentTime - c.info.t, -0.1, 5) * c.info.v;
  if (k.loop && !k.hold && p > k.loop[1]) p = k.loop[0] + (p - k.loop[0]) % (k.loop[1] - k.loop[0]);
  return k.song.wrap ? ((p % D) + D) % D : clamp(p, 0, D);
}
// Put deck k on the same beat as the other deck, timed against the audio clock.
function align(k, o, g) {
  const t = AU.ctx.currentTime, sp = 60 / k.song.bpm; o.pos = fresh(o); k.pos = fresh(k);
  let diff = (beatAt(o) - beatAt(k)) % g; if (diff > g / 2) diff -= g; if (diff < -g / 2) diff += g;
  let p = k.pos + diff * sp; if (p < 0) p += g * sp; k.pos = p; k.seq++; send(k, { seek: p, seq: k.seq, t });
}
let booting = null;
const wake = () => booting || (booting = AU.boot().then(() => {
  for (const d of ['a', 'b']) {
    const k = S[d];
    AU.chan[d].heard = (i) => { if (i.ended && k.on) { k.on = false; dirty = true; say('Deck ' + d.toUpperCase() + ' reached the end of the song.'); } };
    give(k);
  }
  AU.apply(S);
}));
const awake = () => { if (AU.ctx && AU.ctx.state !== 'running') AU.ctx.resume(); return wake(); };
// Hand the song's audio to the deck's audio thread. With an AudioWorklet the arrays are moved, not copied,
// and this page keeps no copy of its own, so each song sits in memory once.
function give(k) {
  if (!AU.ctx || !AU.chan[k.d]) return; k.ready = true; const s = k.song;
  if (s.L) { const R = s.R === s.L ? null : s.R, move = AU.engine() === 'worklet' ? [s.L.buffer, ...(R ? [R.buffer] : [])] : undefined; AU.chan[k.d].send({ L: s.L, R, wrap: s.wrap }, move); s.L = s.R = null; } send(k, { rate: 1 + k.tempo / 100, seek: k.pos, seq: ++k.seq, on: k.on, loop: k.loop }); }
async function setOn(k, on) { await awake(); k.on = on; send(k, { on }); dirty = true; }
const play = (k) => { if (!k.on && !k.song.wrap && k.pos > dur(k) - 0.2) seek(k, k.cue); const o = S[k.d === 'a' ? 'b' : 'a']; return setOn(k, !k.on).then(() => { if (k.on && k.synced && o.on) align(k, o, 1); }); };
const atCue = (k) => Math.abs(k.pos - k.cue) < 0.02;
async function cueDown(k) {
  await awake();
  if (k.on) { k.on = false; send(k, { on: false }); seek(k, k.cue); }
  else if (atCue(k)) { k.preview = true; send(k, { on: true }); }
  else { k.cue = k.pos; say('Cue point set on deck ' + k.d.toUpperCase() + '.'); }
  dirty = true;
}
function cueUp(k) { if (k.preview) { k.preview = false; if (!k.on) { send(k, { on: false }); seek(k, k.cue); } } }
function setTempo(k, v) { k.tempo = clamp(v, -8, 8); send(k, { rate: 1 + k.tempo / 100 }); dirty = true; }
function setLoop(k, on) {
  const sp = 60 / k.song.bpm;
  if (on) { const s = Math.max(0, k.loop ? k.loop[0] : k.song.first + Math.floor(beatAt(k) + 0.02) * sp); k.loop = [s, Math.min(s + k.beats * sp, dur(k) - 0.01)]; if (k.pos > k.loop[1]) seek(k, s + ((k.pos - s) % (k.beats * sp))); }
  else k.loop = null;
  send(k, { loop: k.loop }); dirty = true;
}
function loopSize(k, f) { k.beats = clamp(k.beats * f, 0.25, 32); if (k.loop) setLoop(k, true); say('Loop length: ' + k.beats + (k.beats === 1 ? ' beat' : ' beats') + '.'); dirty = true; }
function sync(k, bars) {
  const o = S[k.d === 'a' ? 'b' : 'a'], want = bpm(o); let best = 99;
  for (const m of [1, 2, 0.5]) { const t = (want * m / k.song.bpm - 1) * 100; if (Math.abs(t) < Math.abs(best)) best = t; }
  setTempo(k, best);
  if (Math.abs(best) > 8) { say('The tempos are too far apart to sync. Pick songs within 8%.'); return false; }
  k.synced = true; if (o.on && k.on) align(k, o, bars ? 4 : 1);
  say('Deck ' + k.d.toUpperCase() + ' matched to ' + bpm(k).toFixed(1) + ' BPM.'); return true;
}
async function autoMix() {
  await awake();
  if (plan) stopPlan();
  if (S.auto) { S.auto = null; say('Auto mix stopped. You have every control.'); dirty = true; return; }
  const from = S.a.on && !S.b.on ? S.a : S.b.on && !S.a.on ? S.b : S.xf <= 0.5 ? S.a : S.b, to = from === S.a ? S.b : S.a;
  if (!from.on) await setOn(from, true);
  S.xf = from === S.a ? 0 : 1; from.low = 0.5; to.low = 0; to.vol = Math.max(to.vol, 0.85);
  AU.apply(S); if (!to.on) await setOn(to, true); const ok = sync(to, true);
  S.auto = { from, to, t0: AU.ctx.currentTime, own: new Set(['xf', 'la', 'lb']) };
  say(ok ? 'Auto mix: 8 bars, bass swaps halfway. Touch a moving control to take it back.' : 'Auto mix without beat sync: the tempos are more than 8% apart.');
  AU.apply(S); dirty = true;
}
const grab = (id) => { if (plan) { plan.taken.add(id); ramps.delete(id); } const old = { 'a.low': 'la', 'b.low': 'lb' }[id] || id; if (S.auto && S.auto.own.delete(old) && !S.auto.own.size) { S.auto = null; say('You have every control.'); } };

const owned = (id) => ramps.has(id) || !!(S.auto && S.auto.own.has({ 'a.low': 'la', 'b.low': 'lb' }[id] || id));

/* ---------- plans from Claude ---------- */
const ramps = new Map(); let plan = null;
const read = (key) => (key === 'xf' ? S.xf : S[key[0]][key.slice(2)]);
const write = (key, v) => { if (key === 'xf') S.xf = v; else if (key.endsWith('.tempo')) setTempo(S[key[0]], v); else S[key[0]][key.slice(2)] = v; };
const lead = () => { const A = S.a.on, B = S.b.on; return A && B ? (S.xf <= 0.5 ? S.a : S.b) : A ? S.a : B ? S.b : null; };
function showPlan() { $('go').hidden = !(plan && !plan.run); $('stop').hidden = !plan; }
function stopPlan(msg) { plan = null; ramps.clear(); showPlan(); if (msg) say(msg); dirty = true; }
async function arm(p) {
  if (S.auto) S.auto = null; ramps.clear(); plan = p.steps.length ? { ...p, i: 0, beat: 0, run: false, taken: new Set() } : null; showPlan();
  if (plan && !plan.wait) await go(false);
}
async function go(byHand) {
  if (!plan || plan.run) return; const p = plan; await awake(); if (plan !== p) return;
  const m = lead(), ct = AU.ctx.currentTime, g = byHand ? 1 : 4; plan.bpm = bpm(m || S.a); let wait = 0.05 * plan.bpm / 60;
  if (m) { m.pos = fresh(m); const b = beatAt(m); wait = Math.ceil((b + 0.08) / g) * g - b; }
  plan.beat = -wait; plan.ct = ct; plan.run = true; showPlan(); dirty = true;
}
function move(s, t) {
  const k = S[s.deck], o = k && S[k.d === 'a' ? 'b' : 'a'];
  if (s.do === 'set') { if (plan.taken.has(s.key)) return; if (s.over < 0.25) { ramps.delete(s.key); write(s.key, s.to); } else ramps.set(s.key, { from: read(s.key), to: s.to, b: s.beat, n: s.over }); AU.apply(S); return; }
  if (s.do === 'pause') { if (k.on) { k.on = false; send(k, { on: false }); } }
  if (s.do === 'sync') sync(k);
  if (s.do === 'loop') { k.beats = s.beats; k.pos = fresh(k); if (k.loop) k.loop = null; setLoop(k, true); }
  if (s.do === 'loop_off' && k.loop) setLoop(k, false);
  if (s.do === 'play' || s.do === 'pad') {
    const was = k.on; let at = null;
    if (s.do === 'pad') { if (k.hot[s.pad - 1] === null) return; at = k.hot[s.pad - 1]; } else if (!was) at = fresh(k);
    if (at === null) return; if (s.do === 'pad' && k.loop) setLoop(k, false);
    k.on = true; send(k, { on: true }); const late = Math.max(0, AU.ctx.currentTime - t) * (1 + k.tempo / 100); k.pos = Math.min(at + late, dur(k) - 0.05); k.seq++; send(k, { seek: k.pos, seq: k.seq, t: AU.ctx.currentTime });
    if (o.on && k.synced) align(k, o, 1);
  }
}
function runPlan() {
  const ct = AU.ctx.currentTime, m = lead(); if (m) plan.bpm = bpm(m); plan.beat += (ct - plan.ct) * plan.bpm / 60; plan.ct = ct; hush = true;
  while (plan.i < plan.steps.length && plan.steps[plan.i].beat <= plan.beat + 0.01) { const s = plan.steps[plan.i++]; move(s, ct - (plan.beat - s.beat) * 60 / plan.bpm); }
  hush = false;
  for (const [key, q] of ramps) { const u = clamp((plan.beat - q.b) / q.n); write(key, q.from + (q.to - q.from) * u); if (u >= 1) ramps.delete(key); }
  AU.apply(S);
  if (plan.i >= plan.steps.length && !ramps.size) stopPlan('Done. ' + (lead() ? 'Deck ' + lead().d.toUpperCase() + ' is leading. What next?' : 'Nothing is playing now.'));
}
function facts() {
  const f = (k) => { k.pos = fresh(k); const b = beatAt(k), left = (dur(k) - k.song.first) * k.song.bpm / 60 - b, pads = {}; k.hot.forEach((t, i) => { if (t !== null) pads[i + 1] = { beat: Math.round((t - k.song.first) * k.song.bpm / 60), ...(k.tags[i] ? { is: k.tags[i] } : {}) }; });
    const r = (v) => Math.round(v * 100) / 100; return { song: k.name.slice(0, 80), playing: k.on, originalBpm: k.song.bpm, bpmNow: r(bpm(k)), atBeat: Math.round(b), beatsLeft: k.song.wrap ? 'repeats forever' : Math.round(left), loopBeats: k.loop ? k.beats : null, pads, ...digits(k.song.map, k.song.bpm, k.song.first), low: r(k.low), mid: r(k.mid), hi: r(k.hi), filter: r(k.filter), vol: r(k.vol), trim: r(k.trim), tempo: r(k.tempo) }; };
  return { a: f(S.a), b: f(S.b), xf: Math.round(S.xf * 100) / 100 };
}
let brain = null, asking = null; const past = [];
const LOCAL = /^https?:$/.test(location.protocol) && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const api = (p, b, signal) => fetch(p, b === undefined ? { signal } : { method: 'POST', headers: { 'content-type': 'application/json', 'x-vibedj': '1' }, body: JSON.stringify(b), signal })
  .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status }); return j; });
const noAI = (why) => { $('vibe').placeholder = why; $('vibe').disabled = $('send').disabled = true; for (const b of $('chips').children) b.disabled = true; };
(async () => {
  if (LOCAL) {
    try {
      const info = await api('/api/info'), ready = info.ai.providers.filter((p) => p.ready), sel = $('model');
      for (const p of ready) { const o = document.createElement('option'); o.value = p.id; o.textContent = p.label + ', ' + p.model; sel.append(o); }
      if (!ready.length) return noAI('No AI set up. Run vibedj --help to add one');
      sel.value = info.ai.current; $('aiwrap').hidden = ready.length < 2;
      const hint = () => { $('vibe').placeholder = 'Tell ' + brain.label() + ' the vibe'; }; sel.addEventListener('change', hint);
      brain = { label: () => sel.selectedOptions[0].textContent.split(',')[0], plan: (text, signal) => api('/api/plan', { provider: sel.value, state: facts(), request: text, past: past.slice(-4) }, signal).then((r) => r.plan) };
      hint();
    } catch (e) { noAI('The VibeDJ server is not answering'); }
    return;
  }
  try {
    const c = window.claude && window.claude.use ? await window.claude.use('sample') : null;
    if (c) brain = { label: () => 'Claude', plan: (text, signal) => c.json([{ role: 'user', content: RULES + '\n\nEarlier requests tonight: ' + JSON.stringify(past.slice(-4)) + '\nConsole state now: ' + JSON.stringify(facts()) + '\n\nThe DJ says: ' + JSON.stringify(text.slice(0, 500)) }], { signal, cache: false, modelTier: 'quick' }) };
  } catch (e) { brain = null; }
  if (!brain) noAI('AI prompts work when you run vibedj on your computer. Mixing works here.');
})();
async function ask(text) {
  text = text.trim(); if (!text) return;
  if (/^(go|now|drop it)[.!]*$/i.test(text) && plan && !plan.run) { go(true); return; }
  if (/^stop[.!]*$/i.test(text)) { stopPlan('Stopped. You have every control.'); return; }
  if (!brain) return; awake(); if (asking) asking.abort(); const ac = asking = new AbortController(), who = brain.label(); $('send').textContent = 'Wait'; say(who + ' is planning the move.');
  try {
    const raw = await brain.plan(text, ac.signal);
    if (ac !== asking) return; const p = clean(raw); past.push({ dj: text.slice(0, 200), you: p.say });
    await arm(p); say((p.say || (p.steps.length ? 'On it.' : 'Nothing to change.')) + (plan && !plan.run ? ' Press Go (space bar) on the beat.' : ''));
  } catch (e) {
    if (ac !== asking) return;
    say(e && e.code === 'not_granted' ? who + ' needs your permission to plan moves. Send it again and allow it.' : (e && (e.code === 'rate_limited' || e.status === 429)) ? who + ' is at its limit for now. Try again soon, or use Auto mix.' : e && e.status === 503 ? e.message : who + ' could not plan that one. ' + (e && e.status ? 'The provider said: ' + String(e.message).slice(0, 140) : 'Try saying it another way.'));
  } finally { if (ac === asking) { asking = null; $('send').textContent = 'Send'; } }
}
$('ask').addEventListener('submit', (e) => { e.preventDefault(); const t = $('vibe').value; $('vibe').value = ''; ask(t); });
$('chips').addEventListener('click', (e) => { if (e.target.dataset.p) ask(e.target.dataset.p); });
$('go').onclick = () => go(true); $('stop').onclick = () => stopPlan('Stopped. You have every control.');

/* ---------- headphones ---------- */
function phones(k) {
  k.pfl = !k.pfl; AU.apply(S); const D = k.d.toUpperCase(), any = S.a.pfl || S.b.pfl;
  say(!any ? 'Headphone cue off.' : S.phones === 'solo' ? (k.pfl ? 'Solo: you hear only deck ' + D + ' now, and so does the room. Press again to go back.' : 'Solo off for deck ' + D + '.') : 'Deck ' + D + (k.pfl ? ' is in your headphones.' + (k.on ? '' : ' Press Play on it to listen.') : ' is out of your headphones.')); dirty = true;
}
$('phones').addEventListener('change', (e) => { S.phones = e.target.value; AU.apply(S); say(S.phones === 'solo' ? 'Solo mode: the headphone buttons play one deck everywhere. Use it before your set.' : 'Split mode: speakers on the ' + (S.phones === 'splitL' ? 'left' : 'right') + ' side, headphones on the other. Needs a DJ splitter cable.'); });

/* ---------- songs ---------- */
function adopt(k, song, name) {
  song.len = song.len || song.L.length; song.map = song.map || AU.outline(song.L, song.sr); Object.assign(k, { song, name, pos: 0, cue: 0, loop: null, on: false, preview: false });
  const sp = 60 / song.bpm, D = song.len / song.sr;
  k.cue = k.pos = Math.max(0, song.first);
  k.hot = k.hot.map((_, i) => { if (i > 3) return null; const b = Math.round(D / sp * i / 4 / (song.wrap ? 4 : 16)) * (song.wrap ? 4 : 16); return song.first + b * sp; });
  k.tags = []; const dr = song.wrap ? [] : song.drops || findDrops(song.map, song.bpm, song.first);
  if (dr.length) { const at = (b) => song.first + b * sp, last = Math.floor((D - song.first) / sp / 4) * 4 - 64; k.hot = [at(0), at(dr[0] - 16), at(dr[0]), dr[1] ? at(dr[1]) : last > 0 ? at(last) : null, null, null, null, null]; k.tags = ['start', '16 beats before the drop', 'drop', dr[1] ? 'second drop' : 'last 64 beats']; }
  k.over = null; $('n' + k.d).textContent = name; $('b' + k.d).value = song.bpm; give(k); dirty = true;
}
/* Song analysis runs on a background thread, so the console keeps moving while a song loads. */
let worker = null, jobs = 0; const waiting = new Map();
function analyse(L, R, sr) {
  if (!worker) {
    try { worker = new Worker(URL.createObjectURL(new Blob([ANALYZER], { type: 'text/javascript' }))); worker.onmessage = (e) => { const w = waiting.get(e.data.job); if (w) { waiting.delete(e.data.job); w(e.data); } }; }
    catch (e) { worker = false; }
  }
  if (!worker) { // No workers here: do it on this thread instead.
    let mix = L; if (R) { mix = new Float32Array(L.length); for (let i = 0; i < L.length; i++) mix[i] = (L[i] + R[i]) / 2; }
    const beat = AU.findBeat(mix, sr), map = AU.outline(L, sr); return Promise.resolve({ L, R, beat, map, drops: findDrops(map, beat.bpm, beat.first) });
  }
  const job = ++jobs; return new Promise((ok) => { waiting.set(job, ok); worker.postMessage({ L, R, sr, job }, [L.buffer, ...(R ? [R.buffer] : [])]); });
}
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (t) => { const s = atob(t), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
function packMap(m) { return { rate: m.rate, n: m.n, lo: b64(m.lo), mi: b64(m.mi), hi: b64(m.hi) }; }
function unpackMap(m) { const lo = unb64(m.lo), mi = unb64(m.mi), hi = unb64(m.hi); if (lo.length !== m.n || mi.length !== m.n || hi.length !== m.n) throw Error('bad map'); return { rate: m.rate, n: m.n, lo, mi, hi }; }
const loading = { a: 0, b: 0 };
async function load(k, file, from, saved) {
  if (!file) return;
  if (k.on) { say('Deck ' + k.d.toUpperCase() + ' is playing. Pause it first, or load onto the other deck.'); return false; }
  const D = k.d.toUpperCase(), mine = ++loading[k.d];
  say('Reading ' + file.name + '.');
  try {
    await awake();
    let buf = await AU.ctx.decodeAudioData(await file.arrayBuffer());
    if (buf.duration < 5) throw Error('short');
    // Take our own copy of each channel and let the decoded buffer go, so nothing else holds the song.
    const sr = buf.sampleRate, len = buf.length, duration = buf.duration, L = new Float32Array(len); buf.copyFromChannel(L, 0);
    let R = null; if (buf.numberOfChannels > 1) { R = new Float32Array(len); buf.copyFromChannel(R, 1); } buf = null;
    let a = null;
    if (saved) { try { const map = unpackMap(saved.map); if (Math.abs(map.n / map.rate - duration) < 1) a = { L, R, beat: { bpm: saved.bpm, first: saved.first, sure: saved.sure !== false }, map, drops: saved.drops || [], cached: true }; } catch (e) { a = null; } }
    if (!a) { say('Finding the beat in ' + file.name + '. You can keep mixing.'); a = await analyse(L, R, sr); if (a.error) throw Error(a.error); }
    if (mine !== loading[k.d] || k.on) return false; // Another song was asked for meanwhile, or the deck started playing.
    if (S.auto && (S.auto.from === k || S.auto.to === k)) S.auto = null; if (plan) stopPlan();
    const known = from && from.bpm && Math.abs(from.bpm / a.beat.bpm - 1) < 0.2 ? from.bpm : a.beat.bpm;
    if (AU.chan[k.d]) send(k, { free: true }); // Let the old song go before handing over the new one.
    adopt(k, { L: a.L, R: a.R, len, sr, bpm: known, first: a.beat.first, wrap: false, map: a.map, drops: a.drops }, file.name.replace(/\.[^.]+$/, '')); k.libId = from ? from.id : null;
    if (from && LOCAL) {
      api('/api/meta', { id: from.id, bpm: known, duration }).catch(() => {});
      if (!a.cached) api('/api/analysis/' + encodeURIComponent(from.id), { bpm: a.beat.bpm, first: a.beat.first, sure: a.beat.sure, drops: a.drops, map: packMap(a.map) }).catch(() => {});
    }
    k.synced = false; setTempo(k, 0); const guess = k.tags[2] === 'drop' ? ' Pad 3 is my best guess at the drop.' : '';
    say('Deck ' + D + ' is ready at ' + known + ' BPM.' + guess + (a.beat.sure ? '' : ' The beat is hard to hear, so check the BPM.'));
    return true;
  } catch (e) { if (mine === loading[k.d]) say('Could not load ' + file.name + '. Use an unprotected MP3, M4A or WAV file longer than 5 seconds.'); return false; }
}
async function fromLibrary(k, song) {
  if (k.on) { say('Deck ' + k.d.toUpperCase() + ' is playing. Pause it first, or load onto the other deck.'); return false; }
  const name = (song.artist ? song.artist + ' - ' : '') + song.title; say('Loading ' + name + ' onto deck ' + k.d.toUpperCase() + '.');
  try {
    const [r, saved] = await Promise.all([fetch('/api/song/' + encodeURIComponent(song.id)), api('/api/analysis/' + encodeURIComponent(song.id)).catch(() => null)]);
    if (!r.ok) throw Error(); const buf = await r.arrayBuffer();
    return load(k, { name, arrayBuffer: async () => buf }, song, saved);
  } catch (e) { say('Could not read ' + name + ' from the music folder.'); return false; }
}
for (const d of ['a', 'b']) {
  $('f' + d).addEventListener('change', (e) => { load(S[d], e.target.files[0]); e.target.value = ''; });
  $('b' + d).addEventListener('change', (e) => { const v = +e.target.value, k = S[d]; if (v >= 50 && v <= 220) { k.song.bpm = v; if (k.libId && LOCAL) api('/api/meta', { id: k.libId, bpm: v }).catch(() => {}); if (k.loop) setLoop(k, true); say('Deck ' + d.toUpperCase() + ' BPM set to ' + v + '.'); dirty = true; } else e.target.value = k.song.bpm; });
}
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); load(e.clientX < innerWidth / 2 ? S.a : S.b, e.dataTransfer.files[0]); });

/* ---------- scene ---------- */
const canvas = $('c'); let gl;
try { gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); } catch (e) { $('wait').textContent = 'This browser has 3D graphics turned off, so the console cannot be drawn. Try Chrome or Safari on your laptop.'; throw e; }
gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap; gl.toneMapping = T.NeutralToneMapping; gl.toneMappingExposure = 1.05;
const scene = new T.Scene(), cam = new T.PerspectiveCamera(30, 1, 0.5, 200); scene.background = new T.Color('#0b0b0d'); scene.fog = new T.Fog('#0b0b0d', 48, 110);
{ const p = new T.PMREMGenerator(gl); scene.environment = p.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.42; }
const key = new T.DirectionalLight('#fff4e6', 2.1); key.position.set(-9, 22, -9); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -15, right: 15, top: 11, bottom: -11, near: 5, far: 50 }); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03; scene.add(key);
const wash = {}; for (const [d, x] of [['a', -15], ['b', 15]]) { const l = new T.PointLight(COL[d], 60, 40, 1.6); l.position.set(x, 7, -8); scene.add(l); wash[d] = l; }
const M = (c, r = 0.5, m = 0.1, o = {}) => new T.MeshStandardMaterial({ color: c, roughness: r, metalness: m, ...o });
const mat = { table: M('#17171a', 0.72, 0.1), body: M('#1b1c1f', 0.55, 0.45), face: M('#232427', 0.62, 0.5), trim: M('#8b8d91', 0.28, 0.95), rubber: M('#101012', 0.85, 0), knob: M('#2c2d31', 0.42, 0.3), white: M('#f4f3ef', 0.5, 0), cap: M('#d9d9d6', 0.35, 0.5), slot: M('#050506', 0.9, 0) };
const add = (g, m, x, y, z, p = scene, sh = true) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = sh; o.receiveShadow = true; p.add(o); return o; };
const rb = (w, h, d, r = 0.08) => new RoundedBoxGeometry(w, h, d, 3, r), cyl = (a, b, h, n = 48) => new T.CylinderGeometry(a, b, h, n);
const table = add(new T.PlaneGeometry(200, 120), mat.table, 0, -1.25, 0, scene, false); table.rotation.x = -Math.PI / 2;
const TOP = 0;
add(rb(8.3, 1.1, 10.6, 0.16), mat.body, -7.05, -0.6, 0); add(rb(8.3, 1.1, 10.6, 0.16), mat.body, 7.05, -0.6, 0); add(rb(5.7, 1.1, 10.6, 0.16), mat.body, 0, -0.6, 0);
for (const [x, w] of [[-7.05, 8.05], [7.05, 8.05], [0, 5.45]]) add(rb(w, 0.08, 10.34, 0.04), mat.face, x, -0.04, 0, scene, false);
for (const x of [-10.6, -3.5, 3.5, 10.6]) for (const z of [-4.7, 4.7]) add(cyl(0.4, 0.45, 0.2), mat.rubber, x, -1.2, z);
const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,255,255,.75)'); r.addColorStop(0.4, 'rgba(255,255,255,.2)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c); })();
function glow(c, x, z, s, p = scene, y = 0.03) { const m = new T.Mesh(new T.PlaneGeometry(s, s), new T.MeshBasicMaterial({ map: glowTex, color: c, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0 })); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); p.add(m); return m; }
const led = (c) => new T.MeshStandardMaterial({ color: '#191a1c', emissive: c, emissiveIntensity: 0.1, roughness: 0.45 });

/* printed labels */
const LW = 22.6, LD = 10.6, lc = document.createElement('canvas'); lc.width = 4096; lc.height = Math.round(4096 * LD / LW);
const lt = new T.CanvasTexture(lc); lt.colorSpace = T.SRGBColorSpace; lt.anisotropy = 8; const marks = [];
const print = (t, x, z, s = 0.24, c = '#e9e7e2', al = 'center') => marks.push([t, x, z, s, c, al]), line = (x, z, x2, z2, c = '#85868a', w = 0.025) => marks.push([null, x, z, x2, z2, c, w]);
function ink() {
  const g = lc.getContext('2d'), k = 4096 / LW, X = (x) => (x + LW / 2) * k, Z = (z) => (z + LD / 2) * k; g.clearRect(0, 0, lc.width, lc.height); g.textBaseline = 'middle';
  for (const m of marks) { if (m[0] === null) { g.strokeStyle = m[5]; g.lineWidth = m[6] * k; g.beginPath(); g.moveTo(X(m[1]), Z(m[2])); g.lineTo(X(m[3]), Z(m[4])); g.stroke(); } else { g.font = `600 ${m[3] * k}px ${FONT}`; g.fillStyle = m[4]; g.textAlign = m[5]; g.fillText(m[0], X(m[1]), Z(m[2])); } }
  lt.needsUpdate = true; dirty = true;
}
{ const p = new T.Mesh(new T.PlaneGeometry(LW, LD), new T.MeshBasicMaterial({ map: lt, transparent: true, depthWrite: false, toneMapped: false })); p.rotation.x = -Math.PI / 2; p.position.y = 0.008; p.renderOrder = 1; scene.add(p); }

/* ---------- controls ---------- */
const hits = [], view = [];
const ghost = new T.MeshBasicMaterial({ visible: false });
function hit(g, x, y, z, c, p = scene) { const h = new T.Mesh(g, ghost); h.position.set(x, y, z); h.userData = c; p.add(h); hits.push(h); return h; }
function knob(x, z, r, o) {
  const G = new T.Group(); G.position.set(x, 0, z); scene.add(G);
  add(cyl(r * 1.16, r * 1.2, 0.08), mat.slot, 0, 0.04, 0, G, false); add(cyl(r * 0.92, r, 0.42, 28), mat.knob, 0, 0.28, 0, G); add(cyl(r * 0.74, r * 0.8, 0.24), M(o.c || '#3b3c41', 0.35, 0.5), 0, 0.58, 0, G); add(rb(r * 0.14, 0.04, r * 0.72, 0.015), mat.white, 0, 0.71, -r * 0.4, G, false);
  for (let i = 0; i < 11; i++) { const a = (-135 + i * 27) * Math.PI / 180; line(x + Math.sin(a) * r * 1.36, z - Math.cos(a) * r * 1.36, x + Math.sin(a) * r * 1.55, z - Math.cos(a) * r * 1.55, i === 5 ? '#f3f2ef' : '#85868a', 0.035); }
  const ring = add(new T.TorusGeometry(r * 1.2, 0.035, 8, 48), led('#4f93ff'), 0, 0.07, 0, G, false); ring.rotation.x = Math.PI / 2; ring.visible = false;
  hit(cyl(r * 1.35, r * 1.35, 0.8, 16), x, 0.4, z, { kind: 'knob', ...o }); if (o.id) ctl[o.id] = o;
  view.push(() => { G.rotation.y = -(o.get() - 0.5) * 270 * Math.PI / 180; ring.visible = !!(o.id && owned(o.id)); ring.material.emissiveIntensity = 1.5; });
}
function fader(x, z, len, dir, o) {
  const h = dir === 'x', G = new T.Group(); G.position.set(x, 0, z); scene.add(G);
  add(rb(h ? len + 0.5 : 0.16, 0.05, h ? 0.16 : len + 0.5, 0.02), mat.slot, 0, 0.005, 0, G, false);
  const C = new T.Group(); G.add(C); add(rb(h ? 0.42 : o.w || 0.84, 0.3, h ? 0.86 : 0.46, 0.06), mat.cap, 0, 0.3, 0, C); add(rb(h ? 0.05 : (o.w || 0.84) - 0.06, 0.02, h ? 0.8 : 0.05, 0.005), M(o.c || '#111', 0.5), 0, 0.456, 0, C, false); add(rb(0.12, 0.3, 0.12, 0.02), mat.slot, 0, 0.1, 0, C, false);
  const ring = add(rb(h ? 0.56 : 1, 0.04, h ? 1 : 0.6, 0.015), led('#4f93ff'), 0, 0.16, 0, C, false);
  hit(new T.BoxGeometry(h ? len + 1 : 1.05, 0.6, h ? 1.1 : len + 0.8), x, 0.3, z, { kind: 'fader', axis: dir, x, z, len, ...o }); if (o.id) ctl[o.id] = o;
  view.push(() => { const v = (o.get() - 0.5) * len; if (h) C.position.x = v; else C.position.z = o.flip ? v : -v; ring.visible = !!(o.id && owned(o.id)); ring.material.emissiveIntensity = 1.5; });
}
function button(x, z, o) {
  const round = o.r, G = new T.Group(); G.position.set(x, 0, z); scene.add(G);
  const w = o.w || 0.8, d = o.h || 0.42, m = led(o.c), cap = round ? add(cyl(o.r * 0.82, o.r * 0.86, 0.2), mat.knob, 0, 0.14, 0, G) : add(rb(w, 0.2, d, 0.06), m, 0, 0.1, 0, G);
  if (round) { add(cyl(o.r * 1.1, o.r * 1.14, 0.1), mat.trim, 0, 0.04, 0, G, false); const t = add(new T.TorusGeometry(o.r * 0.95, 0.06, 10, 56), m, 0, 0.13, 0, G, false); t.rotation.x = Math.PI / 2; }
  const gl0 = glow(o.c, x, z, round ? o.r * 4.4 : Math.max(w, d) * 2.4); const y0 = cap.position.y; let on = 0;
  const c = { kind: 'button', ...o, push: 0 }; hit(round ? cyl(o.r * 1.15, o.r * 1.15, 0.5, 20) : new T.BoxGeometry(w + 0.12, 0.5, Math.max(d + 0.12, 0.5)), x, 0.2, z, c);
  view.push(() => { on = +o.lit(); const cc = o.color && o.color(); if (cc) { m.emissive.set(cc); gl0.material.color.set(cc); } m.emissiveIntensity = 0.1 + on * 0.95; gl0.material.opacity = on * 0.4; cap.position.y = y0 - c.push * 0.07; });
}
const glyph = (kind, x, z, s) => { const sh = new T.Shape(); if (kind === 'play') { sh.moveTo(-0.5 * s, 0.55 * s); sh.lineTo(0.15 * s, 0); sh.lineTo(-0.5 * s, -0.55 * s); } const m = new T.Mesh(new T.ShapeGeometry(sh), new T.MeshBasicMaterial({ color: '#f4f3ef' })); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.25, z); scene.add(m); for (const k of [0.32, 0.6]) { const b = new T.Mesh(new T.PlaneGeometry(0.14 * s, 1.1 * s), m.material); b.rotation.x = -Math.PI / 2; b.position.set(x + k * s, 0.25, z); scene.add(b); } };
const pct = (v) => Math.round(v * 100) + '%';

async function padDown(k, i) { await awake(); const D = k.d.toUpperCase(); if (k.hot[i] === null) { k.pos = fresh(k); k.hot[i] = k.pos; k.tags[i] = ''; say('Hot cue ' + (i + 1) + ' saved on deck ' + D + '.'); } else { if (k.loop) setLoop(k, false); seek(k, k.hot[i]); if (!k.on) await setOn(k, true); } dirty = true; }
function padClear(k, i) { k.hot[i] = null; say('Hot cue ' + (i + 1) + ' cleared on deck ' + k.d.toUpperCase() + '.'); dirty = true; }
const ctl = {};
function deck(k, cx) {
  const D = k.d.toUpperCase(), c = COL[k.d];
  /* screen */
  const sc = document.createElement('canvas'); sc.width = 1024; sc.height = 400; const tx = new T.CanvasTexture(sc); tx.colorSpace = T.SRGBColorSpace; tx.anisotropy = 8;
  const H = new T.Group(); H.position.set(cx, 0.66, -3.85); H.rotation.x = 0.42; scene.add(H);
  add(rb(7.5, 0.5, 3.06, 0.12), mat.body, 0, -0.1, 0, H); add(rb(7.2, 0.04, 2.84, 0.02), mat.slot, 0, 0.16, 0, H, false);
  const P = new T.Mesh(new T.PlaneGeometry(6.96, 2.72), new T.MeshBasicMaterial({ map: tx, toneMapped: false })); P.rotation.x = -Math.PI / 2; P.position.y = 0.19; H.add(P);
  P.userData = { kind: 'screen', k, name: 'Deck ' + D + ' screen' }; hits.push(P); k.screen = { g: sc.getContext('2d'), tx };
  add(rb(7.1, 1, 1.6, 0.1), mat.body, cx, 0.3, -4.4);
  /* jog */
  const jx = cx + 0.05, jz = 1.6, R = 2.4, J = new T.Group(); J.position.set(jx, 0, jz); scene.add(J);
  add(cyl(R + 0.16, R + 0.22, 0.16, 96), mat.trim, 0, 0.06, 0, J); add(cyl(R, R + 0.06, 0.34, 96), mat.rubber, 0, 0.25, 0, J);
  const spin = new T.Group(); J.add(spin);
  const notch = new T.InstancedMesh(cyl(0.085, 0.085, 0.05, 12), mat.knob, 60), mx = new T.Matrix4(); for (let i = 0; i < 60; i++) { const a = i / 60 * 6.2832; mx.setPosition(Math.cos(a) * (R - 0.2), 0.43, Math.sin(a) * (R - 0.2)); notch.setMatrixAt(i, mx); } spin.add(notch);
  add(cyl(R - 0.46, R - 0.42, 0.1, 96), M('#4b4d52', 0.46, 0.9), 0, 0.46, 0, spin); for (let i = 1; i < 6; i++) { const t = add(new T.TorusGeometry(R - 0.55 - i * 0.16, 0.008, 4, 96), mat.rubber, 0, 0.512, 0, spin, false); t.rotation.x = Math.PI / 2; }
  add(rb(0.09, 0.02, 0.8, 0.008), mat.white, 0, 0.52, -(R - 0.92), spin, false);
  const ringM = led(c), ring = add(new T.TorusGeometry(R - 0.42, 0.045, 10, 120), ringM, 0, 0.47, 0, J, false); ring.rotation.x = Math.PI / 2;
  add(cyl(0.78, 0.78, 0.08, 64), mat.slot, 0, 0.52, 0, J, false);
  const jc = document.createElement('canvas'); jc.width = jc.height = 256; const jt = new T.CanvasTexture(jc); jt.colorSpace = T.SRGBColorSpace; const jp = new T.Mesh(new T.CircleGeometry(0.72, 48), new T.MeshBasicMaterial({ map: jt, toneMapped: false })); jp.rotation.x = -Math.PI / 2; jp.position.y = 0.566; J.add(jp); k.hub = { g: jc.getContext('2d'), jt };
  const jg = glow(c, jx, jz, 8.2);
  hit(cyl(R, R, 0.5, 48), jx, 0.28, jz, { kind: 'jog', k, x: jx, z: jz, name: 'Deck ' + D + ' jog wheel' });
  view.push(() => { spin.rotation.y = -(k.pos / REV) * 6.2832; ringM.emissiveIntensity = k.hold ? 1.8 : k.on ? 0.95 + k.lvl * 0.5 : 0.3; jg.material.opacity = k.on ? 0.1 + k.lvl * 0.16 : 0.04; });
  /* pads */
  for (let i = 0; i < 8; i++) { const x = cx - 3.32 + i * 0.949; button(x, -1.72, { name: 'Deck ' + D + ' hot cue ' + (i + 1), w: 0.82, h: 0.6, c: PADS[i], lit: () => (k.hot[i] === null ? 0 : 0.75), down: () => padDown(k, i), long: () => padClear(k, i) }); print(String(i + 1), x, -1.24, 0.2); }
  /* left column */
  const lx = cx - 3.4;
  button(lx, -0.62, { name: 'Deck ' + D + ' loop', w: 1, h: 0.46, c: '#46d17c', lit: () => (k.loop ? 1 : 0.12), down: () => { awake(); setLoop(k, !k.loop); } }); print('Loop', lx, -0.2, 0.23);
  button(lx - 0.27, 0.24, { name: 'Deck ' + D + ' halve loop', w: 0.46, h: 0.42, c: '#f4f3ef', lit: () => 0.12, down: () => loopSize(k, 0.5) }); button(lx + 0.27, 0.24, { name: 'Deck ' + D + ' double loop', w: 0.46, h: 0.42, c: '#f4f3ef', lit: () => 0.12, down: () => loopSize(k, 2) }); print('½', lx - 0.27, 0.62, 0.24); print('2×', lx + 0.27, 0.62, 0.24);
  button(lx, 2.62, { name: 'Deck ' + D + ' cue', r: 0.5, c: '#ff9a1f', lit: () => (k.on ? 0.25 : atCue(k) ? 1 : 0.5), down: () => cueDown(k), up: () => cueUp(k) }); print('Cue', lx, 1.86, 0.26);
  button(lx, 4.32, { name: 'Deck ' + D + ' play', r: 0.54, c: '#3ddc6e', lit: () => (k.on ? 1 : 0.3), down: () => play(k) }); print('Play', lx, 3.5, 0.26); glyph('play', lx, 4.32, 0.36);
  /* right column */
  const rx = cx + 3.4;
  button(rx, -0.62, { name: 'Deck ' + D + ' sync', w: 1, h: 0.46, c: '#5b9aff', lit: () => (S.a.song && Math.abs(bpm(S.a) - bpm(S.b)) < 0.02 ? 1 : 0.12), down: async () => { await awake(); sync(k); } }); print('Sync', rx, -0.2, 0.23);
  fader(rx, 2.4, 3.3, 'z', { name: 'Deck ' + D + ' tempo', id: k.d + '.tempo', w: 0.8, c, flip: true, def: 0.5, get: () => (k.tempo + 8) / 16, set: (v) => { k.synced = false; setTempo(k, Math.abs(v - 0.5) < 0.012 ? 0 : v * 16 - 8); }, text: () => (k.tempo > 0 ? '+' : '') + k.tempo.toFixed(1) + '%, ' + bpm(k).toFixed(1) + ' BPM' });
  print('Tempo', rx, 0.3, 0.23); for (let i = 0; i < 9; i++) { const z = 0.75 + i * 3.3 / 8; line(rx + 0.5, z, rx + (i === 4 ? 0.74 : 0.64), z, i === 4 ? '#f3f2ef' : '#85868a'); } print('-', rx + 0.66, 0.5, 0.26); print('+', rx + 0.66, 4.34, 0.26);
  print(D, cx - 2.35, 4.72, 0.5, c);
}
adopt(S.a, { ...AU.demo('a', 44100), sr: 44100 }, S.a.name); adopt(S.b, { ...AU.demo('b', 44100), sr: 44100 }, S.b.name);
deck(S.a, -7.05); deck(S.b, 7.05);

/* mixer */
const db = (v) => (v < 0.5 ? (-40 * Math.pow(1 - v * 2, 1.5)).toFixed(0) : '+' + (9 * (v * 2 - 1)).toFixed(0)) + ' dB', segs = {};
for (const [k, x] of [[S.a, -1.75], [S.b, 1.75]]) {
  const D = k.d.toUpperCase(), set = (p) => (v) => { k[p] = v; AU.apply(S); };
  [['trim', 'Trim'], ['hi', 'High'], ['mid', 'Mid'], ['low', 'Low'], ['filter', 'Filter']].forEach(([p, n], i) => {
    const z = -4.35 + i * 1.2; knob(x, z, p === 'filter' ? 0.36 : 0.32, { name: 'Channel ' + D + ' ' + n.toLowerCase(), id: k.d + '.' + p, c: p === 'filter' ? COL[k.d] : null, def: 0.5, get: () => k[p], set: set(p), text: () => (p === 'trim' ? pct(k[p] * 2) : p === 'filter' ? (k[p] < 0.48 ? 'low pass' : k[p] > 0.52 ? 'high pass' : 'off') : db(k[p])) }); print(n, x < 0 ? -0.86 : 0.86, z, 0.21);
  });
  fader(x, 2.25, 1.9, 'z', { name: 'Channel ' + D + ' volume', id: k.d + '.vol', c: COL[k.d], def: 0.85, get: () => k.vol, set: set('vol'), text: () => pct(k.vol) });
  for (let i = 0; i < 11; i++) { const z = 1.3 + i * 0.19; for (const s of [-1, 1]) line(x + s * 0.5, z, x + s * (i % 5 ? 0.6 : 0.68), z); } button(x, 3.74, { name: 'Headphone cue ' + D, w: 0.86, h: 0.36, c: COL[k.d], lit: () => (k.pfl ? 1 : 0.15), down: async () => { await awake(); phones(k); } }); print('Phones', x < 0 ? -0.9 : 0.9, 3.74, 0.19);
  segs[k.d] = Array.from({ length: 15 }, (_, i) => add(rb(0.3, 0.05, 0.14, 0.015), led(i > 12 ? '#ff4a3d' : i > 9 ? '#ffb02e' : '#3ddc6e'), x < 0 ? -0.32 : 0.32, 0.03, -1.1 - i * 0.2, scene, false));
}
knob(0, 0.45, 0.34, { name: 'Master volume', def: 0.75, get: () => S.master, set: (v) => { S.master = v; AU.apply(S); }, text: () => pct(S.master) }); print('Master', 0, 1.08, 0.2);
button(0, 2.1, { name: 'Auto mix', w: 1.2, h: 0.62, c: '#4f93ff', lit: () => (S.auto ? 1 : 0.35), down: autoMix }); print('Auto mix', 0, 2.62, 0.24);
knob(0, 3.36, 0.25, { name: 'Headphone level', def: 0.75, get: () => S.plevel, set: (v) => { S.plevel = v; AU.apply(S); }, text: () => pct(S.plevel) });
fader(0, 4.35, 2.7, 'x', { name: 'Crossfader', id: 'xf', def: 0.5, get: () => S.xf, set: (v) => { S.xf = v; AU.apply(S); }, text: () => (S.xf < 0.02 ? 'deck A only' : S.xf > 0.98 ? 'deck B only' : pct(S.xf) + ' towards B') });
print('A', -2.1, 4.35, 0.3, COL.a); print('B', 2.1, 4.35, 0.3, COL.b);

/* ---------- deck screens ---------- */
const mmss = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
function overview(k) {
  const c = document.createElement('canvas'); c.width = 984; c.height = 64; const g = c.getContext('2d'), m = k.song.map;
  for (let x = 0; x < 984; x++) { const a = Math.floor(x / 984 * m.n), b = Math.max(a + 1, Math.floor((x + 1) / 984 * m.n)); let l = 0, h = 0; for (let i = a; i < b; i += Math.max(1, (b - a) >> 5)) { l = Math.max(l, m.lo[i]); h = Math.max(h, m.mi[i], m.hi[i]); } g.fillStyle = COL[k.d]; g.globalAlpha = 0.55; const y = Math.max(l, h) / 255 * 60; g.fillRect(x, 64 - y, 1, y); g.globalAlpha = 1; g.fillStyle = '#fff'; g.fillRect(x, 64 - h / 255 * 30, 1, h / 255 * 30); }
  return c;
}
function paint(k) {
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
  for (const [arr, c, s] of [[m.lo, col, 112], [m.mi, k.d === 'a' ? '#ffd0a6' : '#c3dbff', 84], [m.hi, '#ffffff', 60]]) { g.fillStyle = c; g.beginPath(); for (let x = 0; x < W; x += 3) { const t0 = k.pos + (x - 512) / px; let i = Math.round(t0 * m.rate); if (wr) i = ((i % m.n) + m.n) % m.n; if (i < 0 || i >= m.n) continue; const h = Math.max(arr[i], arr[i + 1] || 0) / 255 * s; g.rect(x, mid - h, 2, h * 2); } g.fill(); }
  k.hot.forEach((t, i) => { if (t === null) return; let x = (t - k.pos) * px; if (wr) { const w = D * px; x = ((x + w / 2) % w + w) % w - w / 2; } x += 512; if (x < -30 || x > W + 30) return; g.fillStyle = PADS[i]; g.fillRect(x - 2, 96, 4, 248); g.fillRect(x - 2, 96, 34, 34); g.fillStyle = '#0b0b0d'; g.font = `700 28px ${FONT}`; g.textAlign = 'center'; g.fillText(i + 1, x + 15, 123); });
  g.fillStyle = '#ff3b30'; g.fillRect(510, 92, 5, 256);
  k.over ||= overview(k); g.drawImage(k.over, 0, 0, 984, 64, 20, 350, 984, 48); const q = 20 + k.pos / D * 984; g.fillStyle = 'rgba(6,7,8,.62)'; g.fillRect(20, 350, q - 20, 48); g.fillStyle = '#ff3b30'; g.fillRect(q - 2, 346, 5, 54);
  k.hot.forEach((t, i) => { if (t !== null) { g.fillStyle = PADS[i]; g.fillRect(20 + t / D * 984 - 3, 344, 8, 9); } }); tx.needsUpdate = true;
  const h = k.hub.g; h.fillStyle = '#060708'; h.fillRect(0, 0, 256, 256); h.strokeStyle = '#2b2e32'; h.lineWidth = 16; h.beginPath(); h.arc(128, 128, 108, 0, 6.2832); h.stroke(); h.strokeStyle = col; h.beginPath(); h.arc(128, 128, 108, -1.5708, -1.5708 + k.pos / D * 6.2832); h.stroke(); h.fillStyle = '#fff'; h.textAlign = 'center'; h.font = `700 66px ${FONT}`; h.fillText(bpm(k).toFixed(1), 128, 142); h.font = `600 34px ${FONT}`; h.fillStyle = k.loop ? '#46d17c' : '#b3b1ac'; h.fillText(k.loop ? 'loop ' + k.beats : 'BPM', 128, 184); k.hub.jt.needsUpdate = true;
}

/* ---------- camera ---------- */
const V = { all: [0, 0.1, 22.9, 10.6], a: [-7.05, 0, 8.7, 10.7], mix: [0, 0, 6.2, 10.7], b: [7.05, 0, 8.7, 10.7] }; let vw = 'all', az = 0, el = 1.02, zoom = 1; const cur = { x: 0, z: 0.1, w: 22.9, d: 10.6 };
function place() {
  const asp = cam.aspect, t = Math.tan(cam.fov * Math.PI / 360), hd = cur.d * Math.sin(el) + 1.4, dist = (Math.max(cur.w / 2 / (t * asp), hd / 2 / t) * 1.02 + cur.d * 0.5 * Math.cos(el) * 0.8) * zoom;
  cam.position.set(cur.x + Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, cur.z + Math.cos(az) * Math.cos(el) * dist); cam.lookAt(cur.x, 0, cur.z); cam.updateMatrixWorld();
}
function size() { const r = canvas.parentElement.getBoundingClientRect(); if (!r.width || !r.height) return; gl.setPixelRatio(Math.min(devicePixelRatio, 1.75)); gl.setSize(r.width, r.height, false); cam.aspect = r.width / r.height; cam.updateProjectionMatrix(); dirty = true; }
const ro = new ResizeObserver(size); ro.observe(canvas.parentElement); size();
$('views').addEventListener('click', (e) => { const v = e.target.dataset.v; if (!v) return; vw = v; az = 0; el = v === 'all' ? 1.02 : 1.16; zoom = 1; for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.v === v); dirty = true; });
$('help').onclick = () => { $('dlg').showModal(); $('dlg').scrollTop = 0; $('shut').blur(); }; $('shut').onclick = () => $('dlg').close();

/* ---------- pointer ---------- */
const ray = new T.Raycaster(), pt = new T.Vector2(), plane = new T.Plane(new T.Vector3(0, 1, 0), -0.45), P3 = new T.Vector3(), live = new Map(); let lastTap = { c: null, t: 0 };
const aim = (e) => { const r = canvas.getBoundingClientRect(); pt.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(pt, cam); };
const pick = () => { const L = ray.intersectObjects(hits, false); return L.find((h) => h.object.userData.kind === 'button' && h.distance - L[0].distance < 1.2) || L[0]; };
const onPlane = () => ray.ray.intersectPlane(plane, P3);
const told = (c) => say(c.name + ': ' + c.text());
canvas.addEventListener('pointerdown', (e) => {
  if (e.button) return; canvas.focus({ preventScroll: true }); aim(e); const h = pick(), c = h && h.object.userData; canvas.setPointerCapture(e.pointerId); const L = { c, x: e.clientX, y: e.clientY }; live.set(e.pointerId, L); dirty = true; awake();
  if (!c) { L.az = az; L.el = el; return; }
  if (c.kind === 'knob' || c.kind === 'fader') { const n = performance.now(); if (c.id) grab(c.id); if (lastTap.c === c && n - lastTap.t < 350) { c.set(c.def); told(c); } lastTap = { c, t: n }; L.v = c.get(); onPlane(); L.p = c.axis === 'x' ? P3.x : P3.z; }
  if (c.kind === 'button') { c.push = 1; if (c.long) L.timer = setTimeout(() => { c.long(); L.done = true; dirty = true; }, 650); c.down(); }
  if (c.kind === 'jog') { onPlane(); L.a = Math.atan2(P3.z - c.z, P3.x - c.x); c.k.hold = true; L.t = c.k.pos; send(c.k, { hold: L.t }); if (c.k.loop) setLoop(c.k, false); }
  if (c.kind === 'screen' && h.uv.y < 0.16) seek(c.k, clamp((h.uv.x * 1024 - 20) / 984) * dur(c.k));
});
canvas.addEventListener('pointermove', (e) => {
  const L = live.get(e.pointerId);
  if (!L) { if (e.pointerType === 'mouse') { aim(e); const h = pick(); canvas.style.cursor = !h ? 'default' : h.object.userData.kind === 'button' ? 'pointer' : h.object.userData.kind === 'knob' ? 'ns-resize' : 'grab'; } return; }
  const c = L.c; dirty = true;
  if (!c) { if (live.size === 1) { az = clamp(L.az - (e.clientX - L.x) * 0.005, -0.9, 0.9); el = clamp(L.el + (e.clientY - L.y) * 0.005, 0.45, 1.54); } return; }
  if (c.kind === 'knob') { c.set(clamp(L.v + (L.y - e.clientY + (e.clientX - L.x) * 0.4) / 170)); told(c); }
  if (c.kind === 'fader') { aim(e); if (onPlane()) { const q = ((c.axis === 'x' ? P3.x : P3.z) - L.p) / c.len; c.set(clamp(L.v + (c.axis === 'x' || c.flip ? q : -q))); told(c); } }
  if (c.kind === 'jog') { aim(e); if (onPlane()) { const a = Math.atan2(P3.z - c.z, P3.x - c.x); let q = a - L.a; if (q > Math.PI) q -= 6.28319; if (q < -Math.PI) q += 6.28319; L.a = a; L.t += q / 6.28319 * REV; if (!c.k.song.wrap) L.t = clamp(L.t, 0, dur(c.k) - 0.05); else { const D = dur(c.k); if (L.t < 0.05 || L.t > D - 0.05) { L.t = clamp(L.t, 0.05, D - 0.05); } } send(c.k, { hold: L.t }); } }
});
const drop = (e) => { const L = live.get(e.pointerId); if (!L) return; live.delete(e.pointerId); clearTimeout(L.timer); const c = L.c; dirty = true; if (!c) return; if (c.kind === 'button') { c.push = 0; c.up && c.up(); } if (c.kind === 'jog') { c.k.hold = false; send(c.k, { hold: null }); } };
canvas.addEventListener('pointerup', drop); canvas.addEventListener('pointercancel', drop);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom = clamp(zoom * Math.exp(e.deltaY * 0.001), 0.4, 1.4); dirty = true; }, { passive: false });
/* ---------- keyboard ----------
   Hold any number of keys at once: EQ, filter, volume, tempo and crossfader keys move while held.
   Shift with a "down" key kills that band; Shift with an "up" key resets it. */
const HOLD = {
  KeyQ: ['a.hi', 1], KeyA: ['a.hi', -1], KeyW: ['a.mid', 1], KeyS: ['a.mid', -1], KeyE: ['a.low', 1], KeyD: ['a.low', -1], KeyR: ['a.filter', 1], KeyF: ['a.filter', -1], KeyT: ['a.vol', 1], KeyG: ['a.vol', -1], Digit6: ['a.tempo', 1], Digit5: ['a.tempo', -1],
  KeyU: ['b.hi', 1], KeyJ: ['b.hi', -1], KeyI: ['b.mid', 1], KeyK: ['b.mid', -1], KeyO: ['b.low', 1], KeyL: ['b.low', -1], KeyP: ['b.filter', 1], Semicolon: ['b.filter', -1], KeyY: ['b.vol', 1], KeyH: ['b.vol', -1], Equal: ['b.tempo', 1], Minus: ['b.tempo', -1],
  ArrowRight: ['xf', 1], ArrowLeft: ['xf', -1]
};
const RATE = { tempo: 4, xf: 1.4 }, RESET = { vol: 0.85, tempo: 0, xf: 0.5 };
const loopKey = (k, e) => (e.shiftKey ? loopSize(k, 0.5) : e.altKey ? loopSize(k, 2) : setLoop(k, !k.loop));
const PRESS = {
  KeyZ: [cueDown, 'a', cueUp], KeyX: [play, 'a'], KeyC: [(k) => sync(k), 'a'], KeyV: [loopKey, 'a'], Backquote: [phones, 'a'],
  KeyN: [cueDown, 'b', cueUp], KeyM: [play, 'b'], Comma: [(k) => sync(k), 'b'], Period: [loopKey, 'b'], Slash: [phones, 'b']
};
const PADKEY = { Digit1: ['a', 0], Digit2: ['a', 1], Digit3: ['a', 2], Digit4: ['a', 3], Digit7: ['b', 0], Digit8: ['b', 1], Digit9: ['b', 2], Digit0: ['b', 3] };
const held = new Map(), padHold = new Map();
const typing = (e) => /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || $('dlg').open || e.metaKey || e.ctrlKey;
function nudge(id, v) { if (id.endsWith('.tempo')) setTempo(S[id[0]], v); else if (id === 'xf') S.xf = v; else S[id[0]][id.slice(2)] = v; AU.apply(S); const c = ctl[id]; if (c) say(c.name + ': ' + c.text()); dirty = true; }
addEventListener('keydown', (e) => {
  if (typing(e)) return; const c = e.code;
  if (e.target.tagName === 'BUTTON' && (c === 'Space' || c === 'Enter')) return;
  if (HOLD[c]) {
    e.preventDefault(); if (e.repeat) return; const [id, dir] = HOLD[c]; awake(); grab(id);
    if (e.shiftKey) { const p = id.split('.')[1] || 'xf', v = id === 'xf' ? (dir > 0 ? 1 : 0) : p === 'tempo' || p === 'filter' || dir > 0 ? RESET[p] ?? 0.5 : 0; nudge(id, v); return; }
    held.set(c, [id, dir]); return;
  }
  if (e.repeat) return;
  if (PRESS[c]) { e.preventDefault(); const [f, d] = PRESS[c]; awake().then(() => f(S[d], e)); dirty = true; return; }
  if (PADKEY[c]) { e.preventDefault(); const [d, i] = PADKEY[c], n = i + (e.shiftKey ? 4 : 0); padHold.set(c, setTimeout(() => { padHold.delete(c); padClear(S[d], n); }, 650)); padDown(S[d], n); return; }
  if (c === 'Space') { e.preventDefault(); if (plan && !plan.run) go(true); else say(plan ? 'A plan is already running. Esc stops it.' : 'Nothing is waiting for Go. Ask for a move "on my go" first.'); return; }
  if (c === 'Enter') { e.preventDefault(); autoMix(); return; }
  if (c === 'Escape' && !$('lib').hidden) { toggleLib(false); return; }
  if (c === 'Escape' && plan) { stopPlan('Stopped. You have every control.'); return; }
  if (c === 'ArrowDown') { e.preventDefault(); grab('xf'); nudge('xf', 0.5); return; }
  if (c === 'Backslash' && LOCAL) { e.preventDefault(); toggleLib(); return; }
  if (c === 'KeyB') { e.preventDefault(); $('vibe').focus(); }
});
addEventListener('keyup', (e) => {
  held.delete(e.code);
  if (padHold.has(e.code)) { clearTimeout(padHold.get(e.code)); padHold.delete(e.code); }
  const q = PRESS[e.code]; if (q && q[2]) q[2](S[q[1]]);
});
addEventListener('blur', () => { held.clear(); for (const t of padHold.values()) clearTimeout(t); padHold.clear(); });
function holdKeys(dt) {
  if (!held.size) return false;
  for (const [id, dir] of held.values()) {
    const p = id.split('.')[1] || 'xf';
    if (p === 'tempo') nudge(id, clamp(S[id[0]].tempo + dir * RATE.tempo * dt, -8, 8));
    else nudge(id, clamp(read(id) + dir * (RATE[p] || 1.2) * dt));
  }
  return true;
}

/* ---------- music library and the MCP link (local app only) ---------- */
let songs = [];
const fmt = (t) => (t ? Math.floor(t / 60) + ':' + String(Math.round(t % 60)).padStart(2, '0') : '');
async function getSongs(refresh) { try { songs = await api('/api/songs' + (refresh ? '?refresh=1' : '')); $('lcount').textContent = songs.length + ' songs'; drawLib(); } catch (e) { $('lcount').textContent = 'Could not read the music folder'; } }
function drawLib() {
  const q = $('lq').value.toLowerCase().split(/\s+/).filter(Boolean), near = $('lmatch').checked && lead();
  let list = songs.filter((s) => q.every((w) => (s.artist + ' ' + s.title + ' ' + s.folder).toLowerCase().includes(w)));
  if (near) { const b = bpm(near), gap = (s) => (s.bpm ? Math.min(...[1, 2, 0.5].map((m) => Math.abs(s.bpm * m / b - 1))) : 9); list = list.filter((s) => gap(s) < 0.08).sort((x, y) => gap(x) - gap(y)); }
  const box = $('llist'); box.textContent = '';
  for (const s of list.slice(0, 300)) {
    const row = document.createElement('div'), t = document.createElement('div'), m = document.createElement('div'), n = document.createElement('div');
    row.className = 'row'; row.setAttribute('role', 'listitem'); t.className = 'tt'; t.textContent = s.title; m.className = 'meta'; m.textContent = [s.artist, s.folder].filter(Boolean).join(' · ');
    n.className = 'num'; n.textContent = [s.bpm ? s.bpm.toFixed(1) + ' BPM' : '', s.key || '', fmt(s.duration)].filter(Boolean).join('  ');
    const info = document.createElement('div'); info.className = 'info'; info.append(t, m);
    row.append(info, n);
    for (const d of ['a', 'b']) { const b = document.createElement('button'); b.className = 'to' + d; b.textContent = d.toUpperCase(); b.setAttribute('aria-label', 'Load ' + s.title + ' onto deck ' + d.toUpperCase()); b.onclick = () => fromLibrary(S[d], s); row.append(b); }
    box.append(row);
  }
  if (list.length > 300) { const more = document.createElement('p'); more.className = 'meta'; more.textContent = (list.length - 300) + ' more. Search to narrow it down.'; box.append(more); }
  if (!list.length) { const none = document.createElement('p'); none.className = 'meta'; none.textContent = songs.length ? 'No songs match.' : 'No audio files in the music folder yet. Add MP3s and press Rescan.'; box.append(none); }
}
function toggleLib(open = $('lib').hidden) { $('lib').hidden = !open; if (open) { getSongs(); $('lq').focus(); } else canvas.focus({ preventScroll: true }); }
if (LOCAL) {
  $('libbtn').hidden = false; $('libbtn').onclick = () => toggleLib(); $('lclose').onclick = () => toggleLib(false); $('lrescan').onclick = () => getSongs(true);
  $('lq').addEventListener('input', drawLib); $('lmatch').addEventListener('change', drawLib);
  $('lq').addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleLib(false); });
  // Commands from an AI agent through "vibedj mcp".
  const ev = new EventSource('/api/events');
  ev.onmessage = async (m) => {
    let c; try { c = JSON.parse(m.data); } catch (e) { return; }
    const ack = (ok, msg) => api('/api/ack', { cid: c.cid, ok, msg }).catch(() => {});
    if (c.t === 'plan') { const p = clean(c.plan); if (!p.steps.length) return ack(false, 'The plan had no steps the console could use.'); await arm(p); say((p.say || 'Your agent sent a move.') + (plan && !plan.run ? ' Press Go (space bar) on the beat.' : '')); ack(true, plan && !plan.run ? 'Ready. The DJ presses Go to fire it.' : 'Running ' + p.steps.length + ' steps.'); }
    if (c.t === 'load') {
      const k = S[c.deck]; if (!k) return ack(false, 'Use deck a or b.');
      if (k.on) return ack(false, 'Deck ' + c.deck + ' is playing. Load onto the other deck, or pause this one first.');
      if (!songs.length) await getSongs(); const s = songs.find((x) => x.id === c.id); if (!s) return ack(false, 'That song is not in the library.');
      ack(true, 'Loading ' + s.title + ' onto deck ' + c.deck + '. Its BPM and drop pads appear in get_state in a few seconds.'); fromLibrary(k, s);
    }
    if (c.t === 'go') { if (plan && !plan.run) { go(true); ack(true, 'Fired on the next beat.'); } else ack(false, 'No plan is waiting for Go.'); }
    if (c.t === 'stop') { stopPlan('Your agent stopped the plan. You have every control.'); ack(true, 'Stopped.'); }
    if (c.t === 'automix') { autoMix(); ack(true, 'Auto mix started.'); }
  };
  setInterval(() => { if (document.visibilityState !== 'hidden' || S.a.on || S.b.on) api('/api/state', facts()).catch(() => {}); }, 1500);
}

/* ---------- frame ---------- */
let last = performance.now(), frame = 0;
function tick(now) {
  requestAnimationFrame(tick); const dt = Math.min(0.1, (now - last) / 1000); last = now; let busy = false;
  for (const d of ['a', 'b']) {
    const k = S[d], c = AU.ctx && AU.chan[d];
    if (c && k.ready && c.info.seq === k.seq && (k.on || k.hold || k.preview || Math.abs(c.info.v) > 0.001)) { k.pos = fresh(k); busy = true; }
    const l = c ? AU.level(d) : 0; k.lvl = Math.max(l, k.lvl - dt * 1.8); if (k.lvl > 0.005) busy = true; else k.lvl = 0;
  }
  if (S.auto) {
    const A = S.auto, f = A.from, t = A.to; const p = clamp((AU.ctx.currentTime - A.t0) * bpm(f) / 60 / 32), e = p * p * (3 - 2 * p), sw = clamp((p - 0.47) * 16);
    if (A.own.has('xf')) S.xf = f.d === 'a' ? e : 1 - e; if (A.own.has('l' + f.d)) f.low = 0.5 * (1 - sw); if (A.own.has('l' + t.d)) t.low = 0.5 * sw;
    if (p >= 1) { S.auto = null; setOn(f, false); f.low = 0.5; say('Mix done. Deck ' + t.d.toUpperCase() + ' is playing, deck ' + f.d.toUpperCase() + ' is free.'); } AU.apply(S); busy = true;
  }
  if (plan && plan.run) { runPlan(); busy = true; }
  if (holdKeys(dt)) busy = true;
  const G = V[vw], s = still ? 1 : 1 - Math.exp(-dt * 7); for (const [n, v] of [['x', G[0]], ['z', G[1]], ['w', G[2]], ['d', G[3]]]) { if (Math.abs(v - cur[n]) > 0.005) { cur[n] += (v - cur[n]) * s; busy = true; } else cur[n] = v; }
  if (!busy && !dirty) return; dirty = false; place(); view.forEach((v) => v());
  for (const d of ['a', 'b']) { const k = S[d], n = k.lvl > 0 ? (20 * Math.log10(k.lvl) + 34) / 34 * 15 : 0; segs[d].forEach((m, i) => { m.material.emissiveIntensity = i < n ? 1.1 : 0.06; }); wash[d].intensity = 60 + (still ? 0 : k.on ? k.lvl * k.vol * (d === 'a' ? 1 - S.xf : S.xf) * 260 : 0); }
  if (frame++ % 2 === 0 || !busy) { paint(S.a); paint(S.b); } else dirty = true;
  gl.render(scene, cam);
}
ink(); $('wait').remove(); requestAnimationFrame(tick);
if (document.fonts) Promise.all(['600', '700'].map((w) => document.fonts.load(w + ' 40px "Saira Semi Condensed"'))).then(ink, () => {});
window.__dj = { analyse, loading, arm, go, clean, facts, ask, plan: () => plan, fresh, S, V, cam, AU, load, hits, T };
