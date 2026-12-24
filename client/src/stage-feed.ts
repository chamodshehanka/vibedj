// What the console tells the stage screen, about 20 times a second, over a BroadcastChannel named "vibedj-stage".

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
  /** Key words of the prompt that made an AI track. */
  prompt: string[] | null;
}

export type StageMsg =
  | { kind: 'state'; t: number; theme: string; a: StageDeck; b: StageDeck; xf: number; lead: 'a' | 'b' | null; plan: 'waiting' | 'running' | null; shout: string }
  | { kind: 'hello' };
