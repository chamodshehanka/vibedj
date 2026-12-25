// Chooses a safe way to get from the song that is playing to the next one, as a plan the console runs.
// Two beats that don't line up are never heard together: when the tempos are too far apart, or a beat is unclear,
// the old song fades out before the new one starts.
import type { ControlKey, DeckId, Plan, Step } from './types';

export type Mix = 'auto' | 'none' | 'fade' | 'blend' | 'drop';
export type Vibe = 'calm' | 'steady' | 'building';
export type Kind = 'blend' | 'fade' | 'drop' | 'none';

/** What a transition needs to know about a deck. */
export interface DeckFacts {
  d: DeckId;
  /** The song's own tempo, and the deck's tempo fader in percent. */
  bpm: number;
  tempo: number;
  /** False when the beat was hard to hear. */
  sure: boolean;
  /** True when pad 3 holds a drop found in the song. */
  dropPad: boolean;
}

export interface Rules { vibe?: Vibe; blendBeats?: number; mix?: Mix }

export interface Transition {
  kind: Kind;
  plan: Plan;
  /** Beats from the start of the plan until the old song is silent. 0 for "none", which starts after the old song ends. */
  beats: number;
  reason: string;
}

/** Tempos further apart than this can't be beat matched, as the tempo faders go to 8%. */
export const MAX_GAP = 8;
const NEUTRAL: [string, number][] = [['low', 0.5], ['mid', 0.5], ['hi', 0.5], ['filter', 0.5], ['vol', 0.85], ['tempo', 0]];

/** The tempo change, in percent, that brings a song at `bpm` onto `want`, counting half and double time. */
export function tempoGap(want: number, bpm: number): number {
  let best = Infinity;
  for (const m of [1, 2, 0.5]) { const t = (want * m / bpm - 1) * 100; if (Math.abs(t) < Math.abs(best)) best = t; }
  return best;
}
const bpmNow = (k: DeckFacts) => k.bpm * (1 + k.tempo / 100);
/** Whether `to` can be beat matched to `from` as it plays now. */
export const matchable = (from: DeckFacts, to: DeckFacts) => Math.abs(tempoGap(bpmNow(from), to.bpm)) <= MAX_GAP;

const set = (d: DeckId | null, control: string, to: number, beat: number, over = 0): Step =>
  ({ do: 'set', key: (d ? d + '.' + control : 'xf') as ControlKey, to, beat, over });
const side = (d: DeckId) => (d === 'a' ? 0 : 1);
/** Puts a deck back to neutral once it is out, so it is ready for the next song. */
const reset = (d: DeckId, beat: number): Step[] => [{ do: 'loop_off', deck: d, beat }, ...NEUTRAL.map(([c, v]) => set(d, c, v, beat))];

function blend(f: DeckId, t: DeckId, n: number): Step[] {
  const h = Math.round(n / 2);
  return [
    set(t, 'low', 0, 0), set(t, 'vol', 0.85, 0), set(null, 'xf', side(f), 0),
    { do: 'sync', deck: t, beat: 0 }, { do: 'play', deck: t, beat: 0 },
    set(null, 'xf', side(t), 0, n),
    set(f, 'low', 0, h), set(t, 'low', 0.5, h),
    { do: 'pause', deck: f, beat: n }, ...reset(f, n),
    // Ease the new song back to its own speed over 8 bars.
    set(t, 'tempo', 0, n + 1, 32),
  ];
}
function fade(f: DeckId, t: DeckId, n: number): Step[] {
  return [
    set(f, 'vol', 0, 0, n), set(f, 'filter', 0.3, n / 2, n / 2),
    { do: 'pause', deck: f, beat: n }, ...reset(f, n),
    set(t, 'tempo', 0, n), set(t, 'low', 0.5, n), set(t, 'vol', 0.85, n), set(null, 'xf', side(t), n),
    { do: 'play', deck: t, beat: n }, // the old song is silent and paused by then
  ];
}
function drop(f: DeckId, t: DeckId, n: number, sync: boolean): Step[] {
  return [
    ...(sync ? [{ do: 'sync', deck: t, beat: 0 } as Step] : [set(t, 'tempo', 0, 0)]), set(t, 'low', 0.5, 0), set(t, 'vol', 0.85, 0),
    set(f, 'low', 0, 0, n / 2), set(f, 'filter', 0.8, 0, n),
    { do: 'loop', deck: f, beat: n / 2, beats: 4 }, { do: 'loop', deck: f, beat: n * 3 / 4, beats: 2 }, { do: 'loop', deck: f, beat: n - 2, beats: 1 },
    { do: 'pad', deck: t, pad: 3, beat: n }, set(null, 'xf', side(t), n), { do: 'pause', deck: f, beat: n }, ...reset(f, n),
  ];
}
function none(f: DeckId, t: DeckId): Step[] {
  return [...reset(f, 0), set(t, 'tempo', 0, 0), set(t, 'low', 0.5, 0), set(t, 'vol', 0.85, 0), set(null, 'xf', side(t), 0), { do: 'play', deck: t, beat: 0 }];
}

const order = (steps: Step[]) => steps.map((s, i) => [s, i] as const).sort((x, y) => x[0].beat - y[0].beat || x[1] - y[1]).map(([s]) => s);

/** Picks the transition from `from` (playing) into `to` (loaded, stopped), following the section's rules. */
export function chooseTransition(from: DeckFacts, to: DeckFacts, rules: Rules = {}): Transition {
  const n = Math.max(4, Math.min(128, Math.round((rules.blendBeats ?? 32) / 4) * 4)), f = from.d, t = to.d;
  const near = matchable(from, to), sure = from.sure && to.sure, mix = rules.mix ?? 'auto';
  const make = (kind: Kind, steps: Step[], beats: number, reason: string): Transition =>
    ({ kind, plan: { say: reason, wait: false, steps: order(steps) }, beats, reason });
  const safeFade = (why: string) => make('fade', fade(f, t, 16), 16, why);
  if (mix === 'none') return make('none', none(f, t), 0, 'Plays to the end, then the next song starts.');
  if (mix === 'fade') return safeFade('Fades out on a phrase, then the next song starts.');
  if ((mix === 'drop' || (mix === 'auto' && rules.vibe === 'building')) && to.dropPad) {
    return make('drop', drop(f, t, 16, near && sure), 16, 'Builds for 4 bars, then drops into the next song.');
  }
  if (!near) return safeFade('The tempos are more than 8% apart, so it fades out instead of blending.');
  if (!sure) return safeFade('A beat is hard to hear, so it fades out instead of blending.');
  return make('blend', blend(f, t, n), n, 'Blends over ' + n / 4 + ' bars with a bass swap.');
}
