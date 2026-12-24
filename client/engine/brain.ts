// Turns an AI's plan into safe, timed moves. Only the moves listed here can run.
import type { Control, ControlKey, DeckId, Op, Plan, Step, WaveMap } from './types';

export const OPS: readonly Op[] = ['play', 'pause', 'pad', 'sync', 'loop', 'loop_off', 'set'];
export const CTRL: readonly Control[] = ['low', 'mid', 'hi', 'filter', 'vol', 'trim', 'tempo'];
const LOOPS = [0.25, 0.5, 1, 2, 4, 8, 16, 32];

/** A number from the model, kept between a and b, or d when it is missing or not a number. */
function num<D>(v: unknown, a: number, b: number, d: D): number | D {
  if (v === null || v === '' || v === undefined) return d;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : d;
}
const isDeck = (v: unknown): v is DeckId => v === 'a' || v === 'b';
const isOp = (v: unknown): v is Op => OPS.includes(v as Op);
const isControl = (v: unknown): v is Control => CTRL.includes(v as Control);

/** Checks a plan from any source (an AI provider, an MCP agent) and keeps only the steps the console can run. */
export function clean(raw: unknown): Plan {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const steps: Step[] = [];
  for (const item of Array.isArray(r.steps) ? r.steps.slice(0, 60) : []) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (!isOp(s.do)) continue;
    const o: Step = { do: s.do, beat: num(s.beat, 0, 512, 0) };
    if (s.do === 'set' && s.control === 'xf') { o.key = 'xf'; o.to = num(s.to, 0, 1, null); }
    else {
      if (!isDeck(s.deck)) continue;
      o.deck = s.deck;
      if (s.do === 'set') {
        if (!isControl(s.control)) continue;
        o.key = `${s.deck}.${s.control}` as ControlKey;
        o.to = s.control === 'tempo' ? num(s.to, -8, 8, null) : num(s.to, 0, 1, null);
      }
      if (s.do === 'pad') { o.pad = Math.round(num(s.pad, 1, 8, 0)); if (!o.pad) continue; }
      if (s.do === 'loop') { const b = num(s.beats, 0.25, 32, 4); o.beats = LOOPS.reduce((p, c) => (Math.abs(c - b) < Math.abs(p - b) ? c : p)); }
    }
    if (s.do === 'set') { if (o.to === null) continue; o.over = num(s.over, 0, 256, 0); }
    steps.push(o);
  }
  steps.sort((x, y) => x.beat - y.beat);
  return { say: String(r.say || '').slice(0, 240), wait: !!r.wait, steps };
}

const NAMES: Record<Control, string> = { low: 'bass', mid: 'mids', hi: 'highs', filter: 'filter', vol: 'volume', trim: 'gain', tempo: 'tempo' };
/** One step in plain words, for the progress card. */
export function describe(s: Step): string {
  const D = 'Deck ' + (s.deck || '').toUpperCase(), n = (v: number, w: string) => v + ' ' + w + (v === 1 ? '' : 's');
  const over = (s.over ?? 0) >= 0.25 ? ' over ' + n(Math.round((s.over ?? 0) * 100) / 100, 'beat') : '';
  switch (s.do) {
    case 'play': return D + ' starts';
    case 'pause': return D + ' stops';
    case 'pad': return D + ' jumps to pad ' + s.pad;
    case 'sync': return D + ' matches the tempo';
    case 'loop': return D + ' loops ' + n(s.beats ?? 4, 'beat');
    case 'loop_off': return D + ' leaves the loop';
  }
  const to = s.to ?? 0;
  if (s.key === 'xf') return 'Crossfader to ' + (to <= 0.02 ? 'deck A' : to >= 0.98 ? 'deck B' : Math.abs(to - 0.5) < 0.03 ? 'the middle' : Math.round(to * 100) + '%') + over;
  const deck = 'Deck ' + (s.key || 'a')[0].toUpperCase(), c = (s.key || '').slice(2) as Control;
  if (c === 'tempo') return deck + ' tempo ' + (to > 0 ? '+' : '') + Math.round(to * 10) / 10 + '%' + over;
  if (c === 'filter') return deck + (Math.abs(to - 0.5) < 0.03 ? ' filter off' : to < 0.5 ? ' muffles' : ' thins out') + over;
  if (c === 'low' || c === 'mid' || c === 'hi') return deck + ' ' + NAMES[c] + (to <= 0.03 ? ' out' : Math.abs(to - 0.5) < 0.03 ? ' back to normal' : ' to ' + Math.round(to * 100) + '%') + over;
  return deck + ' ' + (NAMES[c] || c) + ' to ' + Math.round(to * 100) + '%' + over;
}

export const RULES = `You are the hands of a DJ on a two-deck console. The DJ tells you a vibe or a move; you answer with a timed plan the console runs.
Reply with JSON only: {"say": string, "wait": boolean, "steps": [step]}
"say": one short friendly sentence telling the DJ what will happen. No em dashes.
"wait": true when the DJ wants to trigger it ("on my go", "when I say", "ready the drop"); the plan then waits for their Go button. Otherwise false.
Each step has "beat" (beats after the plan starts; it starts on a bar of the playing deck, 4 beats is a bar) and "do":
{"beat":0,"do":"play","deck":"a"} starts a deck from where it is, beat-matched if it was synced
{"beat":0,"do":"pause","deck":"a"}
{"beat":0,"do":"pad","deck":"b","pad":3} jumps to a saved hot cue and plays. Use only pads listed in the state
{"beat":0,"do":"sync","deck":"b"} matches deck b's tempo to the other deck
{"beat":0,"do":"loop","deck":"a","beats":4} and {"beat":16,"do":"loop_off","deck":"a"}
{"beat":0,"do":"set","deck":"a","control":"low","to":0,"over":16} moves a control to a value over that many beats
Controls: low, mid, hi, trim (0 to 1, 0.5 neutral, 0 cuts), filter (0.5 off, towards 0 muffles, towards 1 thins), vol (0 to 1, normal 0.85), tempo (percent, -8 to 8). The crossfader is {"do":"set","control":"xf","to":1,"over":32} with no deck: 0 is only deck A, 1 is only deck B, 0.5 is both.
Craft:
- Only the two loaded songs exist. You cannot load or search songs. If the DJ asks for that, say so in "say" and do what you can with these two.
- Before bringing in a deck: sync it, keep it inaudible or with low at 0, then blend. Never leave both basses up for long; swap them on one beat.
- A drop: build tension on the playing deck (cut low, raise filter to about 0.8, shorten loops 4, 2, 1), then on one beat jump the other deck to its drop pad with low at 0.5, set xf fully over with over 0, and pause the old deck. If both decks should come from the same song, use its own drop pad.
- Calm vibes: long moves of 32 to 64 beats. High energy: short moves of 4 to 16 beats.
- After a deck is out, return its low, mid, hi and filter to 0.5 and release its loop, so it is ready for the next song.
- Never leave the room silent. Leave enough song for the plan to finish; "beatsLeft" tells you.
- If nothing is playing, start a deck at beat 0 with the crossfader on its side.
- If the DJ only asks a question, answer in "say" with empty steps.
"bass" and "energy" in the state are one digit 0 to 9 for each 16 beats of the song, from its first beat.`;

/** Best guesses at the drops: bars where the bass comes back hard after a thin stretch. Returns beat numbers. */
export function findDrops(map: WaveMap, bpm: number, first: number): number[] {
  const per = map.rate * 60 / bpm, n = Math.floor((map.n - first * map.rate) / per), lo: number[] = [];
  for (let b = 0; b < n; b++) {
    let s = 0, c = 0;
    for (let i = Math.floor(first * map.rate + b * per); i < first * map.rate + (b + 1) * per && i < map.n; i++) { s += map.lo[i]; c++; }
    lo.push(s / (c || 1));
  }
  const top = [...lo].sort((x, y) => y - x)[Math.floor(n * 0.1)] || 1;
  const mean = (a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += lo[i]; return s / (b - a); };
  const hits: { b: number; v: number }[] = [];
  for (let b = 32; b + 16 <= n; b += 4) {
    const after = mean(b, b + 16), before = mean(b - 8, b);
    if (after > top * 0.6 && before < after * 0.55) hits.push({ b, v: (after - before) / top });
  }
  hits.sort((x, y) => y.v - x.v);
  const out: number[] = [];
  for (const h of hits) if (out.every((o) => Math.abs(o - h.b) >= 32)) out.push(h.b);
  return out.slice(0, 2);
}

/** Bass and overall energy as one digit 0 to 9 for each 16 beats, so a model can read the song's shape cheaply. */
export function digits(map: WaveMap, bpm: number, first: number): { bass: string; energy: string } {
  const per = map.rate * 960 / bpm;
  const f = (arrs: Uint8Array[]) => {
    const o: number[] = [];
    for (let p = first * map.rate; p < map.n - per / 4; p += per) {
      let s = 0, c = 0;
      for (let i = Math.floor(p); i < p + per && i < map.n; i++) { for (const a of arrs) s += a[i]; c++; }
      o.push(s / c);
    }
    const m = Math.max(...o, 1);
    return o.map((v) => Math.round(v / m * 9)).join('');
  };
  return { bass: f([map.lo]), energy: f([map.lo, map.mi, map.hi]) };
}
