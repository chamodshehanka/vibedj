// What the console tells the stage screen, about 20 times a second, over a BroadcastChannel named "vibedj-stage".

import type { VisualChoice } from './visuals';

export interface StageDeck {
  name: string;
  on: boolean;
  /** Tempo right now, after the tempo fader. */
  bpm: number;
  /** Beats since the song's first beat, at the moment in t. */
  beat: number;
  /** Peak level, 0 to about 1. */
  lvl: number;
  vol: number;
  /** Beats where the song drops, so the visuals can build up to them. */
  drops: number[];
  /** Bass, middle and treble at this moment, 0 to 1. */
  bands: [number, number, number];
  /** Key words of the prompt that made an AI track. */
  prompt: string[] | null;
}

/** A crowd vote, as the vibedj server counts it. */
export interface CrowdPoll {
  id: number;
  labels: string[];
  counts: number[];
  /** Seconds left; 0 once closed. */
  endsIn: number;
  done: boolean;
  /** Index of the winning choice, or -1. */
  winner: number;
  voted: number;
  running: boolean;
}

export type StageMsg =
  | { kind: 'state'; t: number; theme: string; a: StageDeck; b: StageDeck; xf: number; lead: 'a' | 'b' | null; plan: 'waiting' | 'running' | null; shout: string; visual: VisualChoice; crowdUrl: string | null }
  | { kind: 'crowd'; poll: CrowdPoll | null; reactions?: number[]; final?: boolean; emojis: string[] }
  | { kind: 'hello' };
