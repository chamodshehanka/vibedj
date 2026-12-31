// The stage screen for a projector or LED wall. Open /stage/ next to the console and press F for full screen.
// It listens to the console over a BroadcastChannel, so it needs no server, no network and no AI tokens.
import { applyCss, current } from './themes';
import qrcode from 'qrcode-generator';
import { Visuals, VISUALS, type VisualChoice } from './visuals';
import type { CrowdPoll, StageDeck, StageMsg } from './stage-feed';
import { cleanRail, layout, RAIL_DEFAULT, Wall, type Rail } from './wall';

const T = current(); applyCss(T);
const cv = document.getElementById('s') as HTMLCanvasElement, g = cv.getContext('2d')!;
const FONT = '"Saira Semi Condensed", system-ui, sans-serif', still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const params = new URLSearchParams(location.search);
const light = T.mode === 'light';
const ev = T.event || {};
/** The Three.js layer behind the text. Null when this browser has no 3D graphics; the flat drawing is used then. */
let vis: Visuals | null = null;
try { vis = new Visuals(document.getElementById('v') as HTMLCanvasElement, T, still); } catch { vis = null; }
const asked = params.get('visual') as VisualChoice | null;
if (vis && asked && (['auto', 'off', ...VISUALS] as string[]).includes(asked)) vis.choice = asked;
let consoleVisual: VisualChoice = 'auto', autoKey = '';
let toldAt = 0;
const VERSION = process.env.NEXT_PUBLIC_VERSION || 'dev';
/** Tells the console what is on screen, so the DJ can see it there. */
let shown = '';
function tellShowing() {
  if (!vis || !ch) return;
  const scene = vis.choice === 'off' ? 'off' : vis.scene;
  ch.postMessage({ kind: 'showing', scene, choice: vis.choice, auto: [...vis.auto], available: [...vis.available] } satisfies StageMsg);
  shown = scene + vis.choice;
}

/* ---------- what the console last said ---------- */
let state: Extract<StageMsg, { kind: 'state' }> | null = null, heard = 0;
const ch = 'BroadcastChannel' in window ? new BroadcastChannel('vibedj-stage') : null;
if (ch) {
  ch.onmessage = (e: MessageEvent<StageMsg>) => {
    const m = e.data; if (!m) return;
    if (m.kind === 'state') {
      // A stage screen still open from an older VibeDJ would show old visuals: load the new one, once per version.
      if (m.v && m.v !== VERSION) { try { if (sessionStorage.getItem('vibedj.reloaded') !== m.v) { sessionStorage.setItem('vibedj.reloaded', m.v); location.reload(); return; } } catch { /* storage blocked */ } }
      if (vis && m.visual !== consoleVisual) { consoleVisual = m.visual; vis.choice = m.visual; tellShowing(); }
      if (vis) { const key = (m.auto || []).join() + '/' + (m.every || 16); if (key !== autoKey) { autoKey = key; vis.setAuto(m.auto); vis.every = m.every || 16; tellShowing(); } }
      state = m; heard = performance.now();
      const r = cleanRail(m.rail ?? RAIL_DEFAULT);
      if (r.on !== rail.on || r.side !== rail.side || r.width !== rail.width) { rail = r; size(); }
      railQr(m.crowdUrl);
    }
    if (m.kind === 'checkins') { wall.take(m); drawWall(true); }
    if (m.kind === 'drop' && vis) vis.drop();
    if (m.kind === 'crowd') {
      if (m.emojis?.length) emojis = m.emojis;
      if (m.poll) { poll = m.poll; pollEnds = Date.now() + m.poll.endsIn * 1000; if (m.final) wonAt = performance.now(); }
      if (m.reactions) m.reactions.forEach((n, i) => { for (let j = 0; j < Math.min(n, 12); j++) burst(i); });
    }
  };
  ch.postMessage({ kind: 'hello' });
}

/** Fine tuning in milliseconds, for halls where the projector or speakers lag. Above 0 shows the beat earlier. */
let nudge = 0; try { nudge = Math.max(-400, Math.min(400, Number(localStorage.getItem('vibedj.nudge')) || 0)); } catch { /* storage blocked */ }
/** The deck the room hears, and its beat right now, worked out from the last message and the time since. */
function now(): { k: StageDeck | null; beat: number; bpm: number; lvl: number } {
  if (!state) return { k: null, beat: performance.now() / 1000 * 2, bpm: 120, lvl: 0 };
  const k = state.lead ? state[state.lead] : null;
  if (!k) return { k: null, beat: performance.now() / 1000 * 2, bpm: 120, lvl: 0 };
  const beat = k.on ? k.beat + (Date.now() - state.t + nudge) / 1000 * k.bpm / 60 : k.beat;
  const mix = state.lead === 'a' ? 1 - state.xf : state.xf;
  return { k, beat, bpm: k.bpm, lvl: Math.min(1, k.lvl * Math.max(0.4, mix) * 1.4) };
}

/* ---------- crowd ---------- */
let poll: CrowdPoll | null = null, pollEnds = 0, wonAt = -1e9, emojis: string[] = ['🔥', '🙌', '💃', '❤️', '🎉', '🤖'];
interface Bubble { e: number; x: number; t0: number; life: number; drift: number; size: number }
const bubbles: Bubble[] = [];
function burst(e: number) {
  if (bubbles.length > 120) bubbles.shift();
  bubbles.push({ e, x: 0.06 + Math.random() * 0.88, t0: performance.now() + Math.random() * 300, life: 2600 + Math.random() * 1400, drift: (Math.random() - 0.5) * 0.08, size: 0.05 + Math.random() * 0.035 });
}
/** QR codes, made once per address. */
const qrs = new Map<string, HTMLCanvasElement>();
function qr(url: string): HTMLCanvasElement {
  let c = qrs.get(url); if (c) return c;
  const q = qrcode(0, 'M'); q.addData(url); q.make();
  const n = q.getModuleCount(), cell = 8, quiet = 4; c = document.createElement('canvas'); c.width = c.height = (n + quiet * 2) * cell;
  const x = c.getContext('2d')!; x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + quiet) * cell, (r + quiet) * cell, cell, cell);
  qrs.set(url, c); return c;
}

/* ---------- countdown ---------- */
/** When the countdown ends: ?until=13:00 or a full date and time, else the theme's event.until. */
function target(): number | null {
  const v = params.get('until') || ev.until; if (!v) return null;
  const hm = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (hm) { const d = new Date(); d.setHours(+hm[1], +hm[2], 0, 0); return d.getTime(); }
  const t = Date.parse(v); return Number.isFinite(t) ? t : null;
}
const until = target();
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

/* ---------- logo and camera ---------- */
let logo: HTMLImageElement | null = null;
if (T.logo) { const i = new Image(); i.onload = () => { logo = i; }; i.src = T.logo; }
let cam: HTMLVideoElement | null = null;
async function toggleCam() {
  if (cam) { (cam.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop()); cam = null; return; }
  try {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true;
    v.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false }); await v.play(); cam = v;
  } catch { hint('No camera, or the browser was not allowed to use it.'); }
}

/* ---------- keys ---------- */
let hintText = 'F full screen    1 to 9, - and = visuals    0 auto    O off    D drop    [ ] sync    C crowd camera    H hide this', hintAt = performance.now(), hideHint = false;
const hint = (t: string) => { hintText = t; hintAt = performance.now(); hideHint = false; };
addEventListener('keydown', (e) => {
  if (e.code === 'KeyF') { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen().catch(() => {}); }
  if (e.code === 'KeyC') void toggleCam();
  if (e.code === 'KeyH') hideHint = !hideHint;
  const n = /^Digit([0-9])$/.exec(e.code), extra = e.code === 'Minus' ? VISUALS[9] : e.code === 'Equal' ? VISUALS[10] : null;
  if (n && vis) { vis.choice = n[1] === '0' ? 'auto' : VISUALS[+n[1] - 1]; hint('Visuals: ' + vis.choice); tellShowing(); }
  if (extra && vis) { vis.choice = extra; hint('Visuals: ' + vis.choice); tellShowing(); }
  if (e.code === 'KeyO' && vis) { vis.choice = 'off'; hint('Visuals: off'); tellShowing(); }
  if (e.code === 'KeyD' && vis) vis.drop();
  if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
    nudge = Math.max(-400, Math.min(400, nudge + (e.code === 'BracketRight' ? 10 : -10)));
    try { localStorage.setItem('vibedj.nudge', String(nudge)); } catch { /* storage blocked */ }
    hint('Visuals sync: ' + (nudge > 0 ? nudge + ' ms earlier' : nudge < 0 ? -nudge + ' ms later' : 'no change'));
  }
});
addEventListener('dblclick', () => { if (!document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => {}); });

/* ---------- drawing ---------- */
let W = 0, H = 0, dpr = 1;
/* ---------- the check-in wall ---------- */
// On a wide screen the visuals take one part and the wall the other: each person the registration desk checks in
// comes in at the top of the list, by name. It is HTML, beside the two canvases.
let rail: Rail = RAIL_DEFAULT;
const wall = new Wall(40, still ? 400 : 1200);
const railEl = document.getElementById('rail') as HTMLElement | null;
const railList = railEl?.querySelector('ol') ?? null, railCount = railEl?.querySelector('.count b') ?? null, railEmpty = railEl?.querySelector('.empty') as HTMLElement | null;
if (railEl) {
  const t = railEl.querySelector('h1'); if (t) t.textContent = ev.title ? 'Welcome to ' + ev.title : 'Welcome';
  const lg = railEl.querySelector('img.logo') as HTMLImageElement | null; if (lg && T.logo) { lg.src = T.logo; lg.hidden = false; }
}
let railUrl = '';
function railQr(url: string | null) {
  const box = railEl?.querySelector('.qr') as HTMLElement | null; if (!box) return;
  const u = url || '';
  if (u === railUrl) return; railUrl = u; box.hidden = !u;
  if (!u) return;
  const img = box.querySelector('img') as HTMLImageElement, p = box.querySelector('p') as HTMLElement;
  img.src = qr(u).toDataURL(); p.textContent = u.replace(/^https?:\/\//, '').replace(/\/$/, '');
}
/** Rebuilds the list from the wall. A person just brought in gets the arrival animation. */
function drawWall(all: boolean, fresh?: string) {
  if (!railList || !railCount || !railEmpty) return;
  railCount.textContent = wall.count.toLocaleString();
  railEmpty.hidden = wall.shown.length > 0;
  if (!all && !fresh) return;
  const have = new Map([...railList.children].map((li) => [(li as HTMLElement).dataset.id, li as HTMLElement]));
  const next: HTMLElement[] = wall.shown.map((p, i) => {
    let li = have.get(p.id);
    if (!li) { li = document.createElement('li'); li.dataset.id = p.id; li.textContent = p.name; }
    li.style.setProperty('--c', P[(i + wall.count) % P.length]);
    if (p.id === fresh && !still) { li.classList.remove('new'); void li.offsetWidth; li.classList.add('new'); }
    return li;
  });
  railList.replaceChildren(...next);
}
setInterval(() => { const p = wall.next(performance.now()); if (p) drawWall(false, p.id); }, 150);

function size() {
  dpr = Math.min(devicePixelRatio || 1, 1.5); H = innerHeight;
  const box = layout(innerWidth, innerHeight, rail); W = box.visuals.width;
  for (const c of [cv, document.getElementById('v') as HTMLCanvasElement]) { c.style.left = box.visuals.left + 'px'; c.style.width = W + 'px'; }
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); vis?.size(W, H);
  if (railEl) { railEl.hidden = !box.rail; if (box.rail) { railEl.style.left = box.rail.left + 'px'; railEl.style.width = box.rail.width + 'px'; railEl.style.fontSize = Math.max(12, Math.min(box.rail.width / 14, H / 18)) + 'px'; railEl.dataset.side = rail.side; } }
}
addEventListener('resize', size); size();
const ink = T.ink, dim = T.dim, P = T.palette;
const alpha = (hex: string, a: number) => { const h = hex.length === 4 ? hex.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : hex; return h + Math.round(a * 255).toString(16).padStart(2, '0'); };
const font = (w: number, px: number) => `${w} ${px}px ${FONT}`;
let lvlS = 0;

function rr(x: number, y: number, w: number, h: number, r: number) { g.beginPath(); g.roundRect(x, y, w, h, r); }

/** Rounded rectangles that flow outwards one ring per beat, like a tunnel around the stage. */
function tunnel(beat: number, kick: number) {
  const n = 16, cx = W / 2, cy = H * 0.52, f = still ? 0 : beat % 1;
  g.lineWidth = Math.max(1.5, H / 400);
  for (let i = n; i >= 0; i--) {
    const u = (i + f) / n, w = W * (0.18 + u * 1.05), h = H * (0.16 + u * 1.0);
    g.strokeStyle = alpha(ink, (light ? 0.1 : 0.13) * (1 - u * 0.55) + (i === 0 ? kick * 0.2 : 0));
    rr(cx - w / 2, cy - h / 2, w, h, Math.min(w, h) * 0.32); g.stroke();
  }
}

/** Splits text into lines no wider than w in the current font, keeping the DJ's own line breaks. */
function wrap(text: string, w: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) { const t = line ? line + ' ' + word : word; if (line && g.measureText(t).width > w) { out.push(line); line = word; } else line = t; }
    out.push(line);
  }
  return out;
}
function fit(text: string, w: number, px: number, weight = 700) { let p = px; g.font = font(weight, p); while (p > 18 && g.measureText(text).width > w) { p -= 2; g.font = font(weight, p); } return p; }

/* ---------- drops ---------- */
let songName = '', songAt = 0;
const showsPoll = () => !!poll && (poll.running || performance.now() - wonAt < 9000);
let lastDrop = '', lastT = performance.now();
/** 0 to 1 over the 16 beats before the next drop, and whether a drop has just landed (also after a jump to its pad). */
function dropState(k: StageDeck | null, beat: number): { build: number; hit: boolean } {
  if (!k || !k.on) return { build: 0, hit: false };
  let build = 0, hit = false, near = false;
  for (const d of k.drops || []) {
    if (beat < d && beat > d - 16) build = Math.max(build, 1 - (d - beat) / 16);
    if (beat >= d - 0.05 && beat < d + 1) { near = true; const id = k.name + d; if (id !== lastDrop) { lastDrop = id; hit = true; } }
  }
  if (!near && lastDrop && !(k.drops || []).some((d) => beat >= d && beat < d + 8)) lastDrop = '';
  return { build, hit };
}

function frame() {
  requestAnimationFrame(frame);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const { k, beat, bpm, lvl } = now(), live = !!state && performance.now() - heard < 3000;
  const frac = ((beat % 1) + 1) % 1, kick = k && k.on && !still ? Math.exp(-frac * 6) : 0;
  lvlS += (lvl - lvlS) * 0.25;
  // The current bar's colour.
  const bar = Math.floor(beat / 4), col = P[((bar % P.length) + P.length) % P.length];
  // A new song is announced big for 8 seconds. After that the words move to the corner and the visuals take over.
  if (k && k.on) { if (k.name !== songName) { songName = k.name; songAt = performance.now(); } } else songName = '';
  const show = !!vis && vis.choice !== 'off', big = !show || !k || !k.on || performance.now() - songAt < 8000;
  const tn = performance.now(), dt = Math.min(0.1, (tn - lastT) / 1000); lastT = tn;
  if (vis && (vis.scene + vis.choice !== shown || tn - toldAt > 2000)) { toldAt = tn; tellShowing(); }
  if (vis && vis.choice !== 'off') {
    const { build, hit } = dropState(k, beat), b = k?.on ? k.bands || [0, 0, 0] : [0, 0, 0];
    if (hit) vis.drop();
    vis.frame({ dt, beat, on: !!(k && k.on), kick, level: lvlS, low: b[0], mid: b[1], high: b[2], build });
    g.clearRect(0, 0, W, H);
    const isle = vis.game;
    if (isle && !big) {
      // The island tour's own game-style overlay, under the stage screen's words. The mission is the event's.
      isle.overlay(g, W, H, { beat, on: !!(k && k.on), level: lvlS, mission: 'Get to ' + (ev.title || 'the event'), sub: ev.subtitle || 'Follow the beat', top: H * 0.17 });
      if (!still) isle.dropWord(g, W, H, vis.dropAge, vis.drops);
    }
    // Darken behind the words while they are in the middle, so they stay readable over the lights.
    if (big) {
    const sh = g.createRadialGradient(W / 2, H * 0.52, 0, W / 2, H * 0.52, W * 0.5);
    sh.addColorStop(0, alpha(T.bg, 0.62)); sh.addColorStop(0.55, alpha(T.bg, 0.34)); sh.addColorStop(1, alpha(T.bg, 0)); g.fillStyle = sh; g.fillRect(0, 0, W, H);
    }
  } else {
    g.fillStyle = T.bg; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(W / 2, H * 0.55, 0, W / 2, H * 0.55, Math.max(W, H) * 0.7);
    glow.addColorStop(0, alpha(col, (light ? 0.1 : 0.16) + kick * 0.12)); glow.addColorStop(1, alpha(col, 0));
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    tunnel(beat, kick);
  }

  const m = Math.round(H * 0.05);
  // Top left: logo, or the event title as a wordmark.
  // Text over the visuals gets a plate of the background colour, so it stays readable whatever flies behind it.
  const say = (t: string, x: number, y: number, p = H * 0.012) => {
    const b = g.measureText(t), f = g.fillStyle; g.fillStyle = alpha(T.bg, 0.86);
    rr(x - b.actualBoundingBoxLeft - p, y - b.actualBoundingBoxAscent - p, b.actualBoundingBoxLeft + b.actualBoundingBoxRight + p * 2, b.actualBoundingBoxAscent + b.actualBoundingBoxDescent + p * 2, p); g.fill();
    g.fillStyle = f; g.fillText(t, x, y);
  };
  const idle = !(k && k.on);
  if (logo) {
    // On a solid plate with clear space around it, never straight on moving visuals. Drawn as it is, in proportion.
    const wide = logo.width / logo.height, center = idle && !cam && !showsPoll();
    const h = center ? Math.min(H * 0.3, W * 0.62 / wide) : H * (wide > 1.6 ? 0.1 : 0.08), w = wide * h, pad = h * 0.28;
    const x = center ? (W - w) / 2 : m * 0.6 + pad, y = center ? H * 0.36 - h / 2 : m * 0.6 + pad;
    g.fillStyle = T.bg; rr(x - pad, y - pad, w + pad * 2, h + pad * 2, pad * 0.8); g.fill(); g.drawImage(logo, x, y, w, h);
  }
  else { g.font = font(700, H * 0.045); g.textAlign = 'left'; g.textBaseline = 'top'; let x = m; (ev.title || 'VibeDJ').split('').forEach((c, i) => { g.fillStyle = ev.title ? P[i % P.length] : ink; g.fillText(c, x, m); x += g.measureText(c).width; }); }
  // Top right: tempo and the beat in the bar.
  g.textAlign = 'right'; g.textBaseline = 'top'; g.fillStyle = ink; g.font = font(700, H * 0.045);
  g.fillText(k ? bpm.toFixed(0) + ' BPM' : '', W - m, m);
  if (k) for (let i = 0; i < 4; i++) { const on = Math.floor(((beat % 4) + 4) % 4) === i && k.on; g.fillStyle = on ? P[i % P.length] : alpha(ink, 0.2); const r = H * 0.011; g.beginPath(); g.arc(W - m - (3 - i) * r * 3.2 - r, m + H * 0.075, r, 0, 7); g.fill(); }

  // Middle: what is playing, or the event title before the music starts.
  const cx = W / 2; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  const camOn = !!cam || !!(poll && (poll.running || performance.now() - wonAt < 9000));
  const midX = camOn ? W * 0.3 : cx, maxW = camOn ? W * 0.5 : W * 0.8;
  if (k && k.on && !big) {
    // Corner title, clear of the countdown and QR code on the right.
    g.textAlign = 'left'; const y = H - m - H * 0.012;
    g.fillStyle = dim; g.font = font(600, H * 0.022); say('Now playing', m, y - H * 0.05); g.fillStyle = ink; fit(k.name, W * 0.42, H * 0.042); say(k.name, m, y); g.textAlign = 'center';
  } else if (k && k.on) {
    g.fillStyle = dim; g.font = font(600, H * 0.03); say('Now playing', midX, H * 0.36);
    g.fillStyle = ink; fit(k.name, maxW, H * 0.085); say(k.name, midX, H * 0.46);
  } else {
    const drawn = logo && !cam && !showsPoll();
    if (!drawn) { g.fillStyle = ink; fit(ev.title || 'VibeDJ', maxW, H * 0.12); g.fillText(ev.title || 'VibeDJ', midX, H * 0.46); }
    if (ev.subtitle) { g.fillStyle = dim; fit(ev.subtitle, maxW, H * 0.038, 500); say(ev.subtitle, midX, drawn ? H * 0.655 : H * 0.53); }
  }

  // Beat bars in the theme colours.
  const bw = Math.min(W * 0.05, 90), gap = bw * 0.5, nb = Math.max(4, P.length), total = nb * bw + (nb - 1) * gap, by = H * 0.74;
  if (big) for (let i = 0; i < nb; i++) {
    const phase = still ? 0.5 : (Math.sin(beat * Math.PI * 0.5 + i * 1.3) + 1) / 2;
    const h = H * 0.03 + H * 0.12 * (k && k.on ? 0.25 + lvlS * 0.55 * phase + kick * 0.35 : 0.08);
    g.fillStyle = P[i % P.length]; rr(midX - total / 2 + i * (bw + gap), by - h, bw, h, bw * 0.3); g.fill();
  }

  // Prompt tiles: the AI track's prompt, else the theme's words. One lights up each bar.
  const tiles = (k && k.prompt && k.prompt.length ? k.prompt : T.tiles || []).slice(0, 8);
  // While the visuals run, only the words of an AI track's own prompt stay up, along the bottom.
  const ownTiles = !!(k && k.prompt && k.prompt.length);
  if (tiles.length && (big || (ownTiles && !showsPoll()))) {
    g.font = font(600, H * 0.03); const pad = H * 0.022, th = H * 0.062, ws = tiles.map((t) => g.measureText(t).width + pad * 2), tg = H * 0.015;
    let tw = ws.reduce((a, b) => a + b, 0) + tg * (ws.length - 1); const scale = Math.min(1, maxW / tw); tw *= scale;
    let x = midX - tw / 2; const y = big ? H * 0.8 : H * 0.82, act = ((bar % tiles.length) + tiles.length) % tiles.length;
    tiles.forEach((t, i) => {
      const w = ws[i] * scale, c = P[i % P.length], on = !!(k && k.on) && i === act;
      rr(x, y, w, th, th / 2); g.fillStyle = on ? c : alpha(T.bg, 0.86); g.fill(); g.lineWidth = 2; g.strokeStyle = on ? c : alpha(ink, 0.35); g.stroke();
      g.fillStyle = on ? (light ? '#fff' : '#0b0b0d') : ink; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = font(600, H * 0.03 * scale); g.fillText(t, x + w / 2, y + th / 2 + 1);
      x += w + tg * scale;
    });
  }

  // Crowd camera in a gradient frame, mirrored like a selfie.
  if (cam && cam.videoWidth && !(poll && (poll.running || performance.now() - wonAt < 9000))) {
    const fw = W * 0.4, fh = fw * 9 / 16, fx = W * 0.56, fy = H * 0.5 - fh / 2, b = Math.max(6, H * 0.012);
    const gr = g.createLinearGradient(fx, fy, fx + fw, fy + fh); P.forEach((c, i) => gr.addColorStop(i / Math.max(1, P.length - 1), c));
    g.fillStyle = gr; rr(fx - b, fy - b, fw + b * 2, fh + b * 2, b * 2); g.fill();
    g.save(); rr(fx, fy, fw, fh, b); g.clip(); g.translate(fx + fw, fy); g.scale(-1, 1);
    const s = Math.max(fw / cam.videoWidth, fh / cam.videoHeight), vw = cam.videoWidth * s, vh = cam.videoHeight * s;
    g.drawImage(cam, (fw - vw) / 2, (fh - vh) / 2, vw, vh); g.restore();
  }

  // Crowd vote: QR code, live bars and time left, on the right.
  const url = state?.crowdUrl || null, showPoll = !!poll && (poll.running || performance.now() - wonAt < 9000);
  if (showPoll && poll) {
    const pw = W * 0.34, px = W - m - pw, py = H * 0.2, ph = H * 0.62;
    g.fillStyle = alpha(T.panel, 0.94); rr(px, py, pw, ph, H * 0.03); g.fill();
    g.textAlign = 'left'; g.textBaseline = 'top'; g.fillStyle = ink; g.font = font(700, H * 0.04);
    const left = Math.max(0, Math.ceil((pollEnds - Date.now()) / 1000));
    g.fillText(poll.running ? 'Vote on your phone' : 'The crowd has spoken', px + H * 0.03, py + H * 0.03);
    g.fillStyle = dim; g.font = font(600, H * 0.026); g.fillText(poll.running ? left + ' seconds left' : '', px + H * 0.03, py + H * 0.085);
    let y = py + H * 0.14;
    if (url && poll.running) {
      const qs = Math.min(pw * 0.42, H * 0.2), c = qr(url); g.imageSmoothingEnabled = false; g.drawImage(c, px + H * 0.03, y, qs, qs); g.imageSmoothingEnabled = true;
      g.fillStyle = dim; g.font = font(600, H * 0.022); g.fillText('Scan, or open', px + H * 0.05 + qs, y + qs * 0.3);
      g.fillStyle = ink; fit(url.replace(/^https?:\/\//, '').replace(/\/$/, ''), pw - qs - H * 0.08, H * 0.028, 700); g.fillText(url.replace(/^https?:\/\//, '').replace(/\/$/, ''), px + H * 0.05 + qs, y + qs * 0.3 + H * 0.035);
      y += qs + H * 0.03;
    }
    const total = poll.counts.reduce((a, b) => a + b, 0), bh = Math.min(H * 0.06, (py + ph - y - H * 0.03) / poll.labels.length - H * 0.012);
    poll.labels.forEach((l, i) => {
      const c = P[i % P.length], share = total ? poll!.counts[i] / total : 0, bx = px + H * 0.03, bwd = pw - H * 0.06, win = !poll!.running && poll!.winner === i;
      g.fillStyle = alpha(c, 0.22); rr(bx, y, bwd, bh, bh * 0.3); g.fill();
      g.fillStyle = c; rr(bx, y, Math.max(bh * 0.6, bwd * share), bh, bh * 0.3); g.fill();
      if (win) { g.lineWidth = 4; g.strokeStyle = ink; rr(bx, y, bwd, bh, bh * 0.3); g.stroke(); }
      g.fillStyle = ink; g.textBaseline = 'middle'; g.textAlign = 'left'; g.font = font(700, bh * 0.5); g.fillText(l, bx + bh * 0.35, y + bh / 2 + 1);
      g.textAlign = 'right'; g.fillText(total ? Math.round(share * 100) + '%' : '', bx + bwd - bh * 0.3, y + bh / 2 + 1);
      y += bh + H * 0.012;
    });
    if (!poll.running) {
      g.textAlign = 'left'; g.textBaseline = 'top'; g.fillStyle = dim; g.font = font(600, H * 0.026);
      g.fillText(poll.winner >= 0 ? total + (total === 1 ? ' vote' : ' votes') : 'No votes this time', px + H * 0.03, y + H * 0.01);
    }
  } else if (url && !rail.on) {
    // Between votes, a small QR so people can send reactions any time. With the wall on, it sits at its foot.
    const qs = H * 0.13, c = qr(url), qx = W - m - qs, qy = H - m - qs - (until !== null ? H * 0.08 : 0);
    g.fillStyle = '#fff'; rr(qx - 6, qy - 6, qs + 12, qs + 12, 10); g.fill(); g.imageSmoothingEnabled = false; g.drawImage(c, qx, qy, qs, qs); g.imageSmoothingEnabled = true;
    g.textAlign = 'right'; g.textBaseline = 'bottom'; g.fillStyle = dim; g.font = font(600, H * 0.022); say('React from your phone', qx - H * 0.02, qy + qs);
  }
  // Winner banner for a few seconds after a vote closes.
  if (poll && !poll.running && poll.winner >= 0 && performance.now() - wonAt < 6000) {
    // Left of the poll panel, below the logo, so it never covers the tempo.
    const t = 'The crowd picked: ' + poll.labels[poll.winner], c = P[poll.winner % P.length], bh = H * 0.12, by = H * 0.215, bx = m, bwd = W - m * 3 - W * 0.34;
    g.fillStyle = c; rr(bx, by, bwd, bh, bh * 0.3); g.fill();
    g.fillStyle = light ? '#fff' : '#0b0b0d'; g.textAlign = 'center'; g.textBaseline = 'middle'; fit(t, bwd * 0.9, H * 0.06); g.fillText(t, bx + bwd / 2, by + bh / 2 + 2);
  }
  // Emoji reactions floating up from the bottom.
  const tnow = performance.now();
  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i], u = (tnow - b.t0) / b.life;
    if (u < 0) continue; if (u > 1) { bubbles.splice(i, 1); continue; }
    g.globalAlpha = Math.min(1, (1 - u) * 2.2); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `${H * b.size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    g.fillText(emojis[b.e] || '🎉', (b.x + b.drift * u + Math.sin(u * 9 + b.x * 20) * 0.01) * W, H * (1.02 - u * 0.75)); g.globalAlpha = 1;
  }

  // The DJ's message, from the console's stage controls or typed as "screen: ..." there.
  const shout = state && performance.now() - heard < 60000 ? state.shout : '';
  if (shout && state?.big) {
    // Full screen: the words as big as they fit, over a dark plate, with a bar in the beat's colour.
    g.fillStyle = alpha(T.bg, 0.86); g.fillRect(0, 0, W, H);
    let px = H * 0.2, lines: string[] = [];
    for (; px > 16; px *= 0.92) { g.font = font(700, px); lines = wrap(shout, W * 0.86); if (lines.length * px * 1.12 <= H * 0.72) break; }
    const lh = px * 1.12, top = H / 2 - (lines.length * lh) / 2 + lh / 2;
    g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
    lines.forEach((l, i) => g.fillText(l, W / 2, top + i * lh));
    const bw = Math.min(W * 0.3, H * 0.6); g.fillStyle = col; rr(W / 2 - bw / 2, top + lines.length * lh - lh * 0.2, bw, Math.max(6, H * 0.012), H * 0.006); g.fill();
  } else if (shout) {
    const bh = H * 0.14, bx = W * 0.08, bwid = W * 0.84, byy = H * 0.215;
    g.fillStyle = alpha(T.panel, 0.92); rr(bx, byy, bwid, bh, bh * 0.25); g.fill();
    g.lineWidth = 4; g.strokeStyle = col; g.stroke();
    g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'; const one = shout.replace(/\s*\n+\s*/g, '  ·  '); fit(one, bwid * 0.92, H * 0.06); g.fillText(one, W / 2, byy + bh / 2 + 2);
  }

  // Countdown to the keynote, then the last ten seconds full screen.
  if (until !== null) {
    const left = until - Date.now();
    if (left > 10000) {
      g.textAlign = 'right'; g.textBaseline = 'alphabetic'; g.fillStyle = dim; g.font = font(600, H * 0.03);
      say((ev.countdown || 'Starting in') + '  ', W - m - g.measureText(clock(left)).width * 1.6, H - m);
      g.fillStyle = ink; g.font = font(700, H * 0.05); say(clock(left), W - m, H - m);
    } else if (left > 0) {
      g.fillStyle = alpha(T.bg, 0.86); g.fillRect(0, 0, W, H);
      const s = Math.ceil(left / 1000), u = (left % 1000) / 1000, c = P[s % P.length];
      g.fillStyle = c; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = font(700, H * (0.45 + (still ? 0 : u * 0.12))); g.fillText(String(s), W / 2, H / 2);
    } else if (left > -30000) {
      g.fillStyle = alpha(T.bg, 0.9); g.fillRect(0, 0, W, H); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = ink;
      fit(ev.done || 'Welcome', W * 0.86, H * 0.12); g.fillText(ev.done || 'Welcome', W / 2, H / 2);
    }
  }

  // Small print: keys for a few seconds, and a note when the console is not talking.
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = font(500, Math.max(12, H * 0.018));
  if (!hideHint && performance.now() - hintAt < 8000 && (big || hintText.startsWith('Visuals'))) { g.fillStyle = alpha(dim, 0.9); g.fillText(hintText, m, big ? H - m : m + H * 0.13); }
  else if (!live) { g.fillStyle = alpha(dim, 0.7); g.fillText(ch ? 'Waiting for the VibeDJ console in this browser' : 'This browser cannot talk to the console', m, H - m); }
}
document.fonts?.load(`700 40px ${FONT}`).finally(() => requestAnimationFrame(frame));
if (!document.fonts) requestAnimationFrame(frame);
/** For tests. */
(window as unknown as { __stage: unknown }).__stage = { now, scene: () => vis?.scene };
