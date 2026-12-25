// Shared shapes for the console, the audio engine and the AI plans.

export type DeckId = 'a' | 'b';
export type PhonesMode = 'solo' | 'splitL' | 'splitR';

/** Three-band outline of a song: one byte per band, `rate` points a second. */
export interface WaveMap {
  lo: Uint8Array;
  mi: Uint8Array;
  hi: Uint8Array;
  n: number;
  rate: number;
}

export interface Beat {
  bpm: number;
  /** Seconds to the first downbeat. */
  first: number;
  /** False when the beat was hard to hear. */
  sure: boolean;
}

export interface Song {
  /** Channels. Set to null once they have been handed to the audio thread. */
  L: Float32Array | null;
  R: Float32Array | null;
  len: number;
  sr: number;
  bpm: number;
  first: number;
  /** Demo loops repeat forever. */
  wrap: boolean;
  map: WaveMap;
  drops?: number[];
  /** False when the beat was hard to hear, so autopilot fades instead of beat matching. */
  sure?: boolean;
}

export interface Screen { g: CanvasRenderingContext2D; tx: { needsUpdate: boolean } }
export interface Hub { g: CanvasRenderingContext2D; jt: { needsUpdate: boolean } }

export interface Deck {
  d: DeckId;
  name: string;
  trim: number;
  hi: number;
  mid: number;
  low: number;
  filter: number;
  vol: number;
  tempo: number;
  on: boolean;
  pos: number;
  seq: number;
  cue: number;
  beats: number;
  loop: [number, number] | null;
  hot: (number | null)[];
  tags: string[];
  song: Song;
  hold: boolean;
  lvl: number;
  ready: boolean;
  pfl: boolean;
  preview?: boolean;
  synced?: boolean;
  libId?: string | null;
  /** Words from the prompt that made this song, for AI-generated tracks. Shown as tiles on the stage. */
  prompt?: string[];
  over?: HTMLCanvasElement | null;
  screen?: Screen;
  hub?: Hub;
}

/** Controls a plan or the keyboard can move, as "a.low", "b.filter" or "xf". */
export type Control = 'low' | 'mid' | 'hi' | 'filter' | 'vol' | 'trim' | 'tempo';
export type ControlKey = `${DeckId}.${Control}` | 'xf';

export interface AutoMix { from: Deck; to: Deck; t0: number; own: Set<string> }

export interface State {
  a: Deck;
  b: Deck;
  xf: number;
  master: number;
  auto: AutoMix | null;
  phones: PhonesMode;
  plevel: number;
}

export type Op = 'play' | 'pause' | 'pad' | 'sync' | 'loop' | 'loop_off' | 'set';

/** One checked, timed move from a plan. */
export interface Step {
  do: Op;
  beat: number;
  deck?: DeckId;
  key?: ControlKey;
  to?: number | null;
  over?: number;
  pad?: number;
  beats?: number;
}

export interface Plan { say: string; wait: boolean; steps: Step[] }

/** Messages the page sends to a deck's player. */
export interface PlayerMsg {
  free?: boolean;
  L?: Float32Array;
  R?: Float32Array | null;
  wrap?: boolean;
  seek?: number;
  /** Audio clock time the seek was asked for, to make up for the delay. */
  t?: number;
  seq?: number;
  rate?: number;
  on?: boolean;
  loop?: [number, number] | null;
  hold?: number | null;
}

/** What a player reports back about 30 times a second. */
export interface PlayerInfo { t: number; p: number; v: number; seq: number; on?: boolean; ended?: boolean }

/** A song in the local music library, as the Go server lists it. */
export interface LibrarySong {
  id: string;
  rel: string;
  title: string;
  artist: string;
  folder: string;
  duration: number | null;
  bpm: number | null;
  key: string | null;
  /** For tracks made with vibedj generate: the prompt, and its key words. */
  prompt?: string;
  tags?: string[];
}

/** A saved analysis, as the Go server stores it. The waveform is packed as base64. */
export interface SavedAnalysis {
  bpm: number;
  first: number;
  sure?: boolean;
  drops?: number[];
  /** Integrated loudness in LUFS. Missing in analyses saved before 0.7. */
  loud?: number;
  map: { rate: number; n: number; lo: string; mi: string; hi: string };
}

export interface AnalyzeJob { L: Float32Array; R: Float32Array | null; sr: number; job: number }
export interface AnalyzeResult {
  job: number;
  L: Float32Array;
  R: Float32Array | null;
  beat: Beat;
  map: WaveMap;
  drops: number[];
  loud?: number;
  error?: string;
  cached?: boolean;
}
