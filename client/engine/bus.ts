// How the engine tells the page what is happening: short toasts, and the job that an AI, an agent or Auto mix is doing.
import type { Step } from './types';
import type { SetSong, Status } from './autopilot';
import type { VisualChoice, VisualName } from './visual-names';
import type { Rail } from './wall';

/** What the autopilot card shows, and what its buttons do. */
export interface PilotView {
  status: Status;
  upcoming: { song: SetSong; section: string; locked: boolean; loaded: boolean }[];
  /** Seconds left of the playing song, and until the next mix starts. */
  left: number | null;
  mixIn: number | null;
  incidents: { at: number; kind: 'ok' | 'warn' | 'error' | 'info'; text: string }[];
  speech: boolean;
  /** Why the next picks lean one way, such as a crowd vote. */
  lean: string | null;
  act(action: 'pause' | 'resume' | 'next' | 'takeover' | 'speech' | 'stop' | 'skip' | 'lock' | 'unlock' | 'move', id?: string, to?: number): void;
}

/** The stage screen's controls in the console: what it shows, and what the DJ can change. */
export interface StageView {
  /** What the DJ chose: a scene, auto or off. */
  choice: VisualChoice;
  /** What the stage screen says it shows right now; null while no stage screen is open. */
  showing: VisualName | 'off' | null;
  /** Scenes this theme can show, the ones auto mode goes through, and the theme's own list for auto. */
  available: VisualName[];
  auto: VisualName[];
  themeAuto: VisualName[];
  /** Bars each scene stays in auto mode. */
  every: number;
  message: string;
  big: boolean;
  /** The check-in wall beside the visuals, and who came in last. */
  rail: Rail;
  checkins: { on: boolean; total: number; latest: string[] };
  act: {
    rail(r: Partial<Rail>): void;
    choose(c: VisualChoice): void;
    auto(list: VisualName[]): void;
    every(bars: number): void;
    message(text: string, big: boolean): void;
    drop(): void;
    open(): void;
  };
}

export type LyricStyle = 'cut' | 'blend';
/** The lyric-match card: each deck's lyrics, the lines both songs sing, and a drop waiting for its line. */
export interface LyricsView {
  decks: Record<'a' | 'b', { state: 'off' | 'loading' | 'ready' | 'none'; source?: 'file' | 'lrclib'; why?: string; now: string; lines: number }>;
  /** The deck that is playing, which the drop leaves, and the other one, which it goes to. */
  from: 'a' | 'b' | null;
  matches: { phrase: string; whole: boolean; times: number; at: number | null; inSecs: number | null; to: number | null }[];
  armed: { phrase: string; inSecs: number; style: LyricStyle; mixing: boolean; from: 'a' | 'b' } | null;
  style: LyricStyle;
  /** Seconds that the next song's line is moved: below 0 comes sooner. */
  nudge: number;
  canBlend: boolean;
  act: { arm(i: number): void; cancel(): void; style(s: LyricStyle): void; nudge(v: number): void };
}

export interface Toast {
  /** A toast with the same id replaces the last one, so one song load is one toast. */
  id: string;
  kind: 'info' | 'ok' | 'warn' | 'error' | 'busy';
  title: string;
  text?: string;
  /** How long it stays, in ms. Busy toasts and 0 stay until they are replaced or closed. */
  ms?: number;
  action?: { label: string; run: () => void };
}

export interface Job {
  id: number;
  /** Who plans it: "Gemini", "Your agent" or "Auto mix". */
  who: string;
  text: string;
  stage: 'asking' | 'ready' | 'playing' | 'done' | 'stopped' | 'failed';
  /** performance.now() when it was asked, and how long the plan took to arrive. */
  t0: number;
  took?: number;
  say?: string;
  steps: Step[];
  beats: number;
  error?: string;
  retry?: () => void;
  cancel?: () => void;
  go?: () => void;
  stop?: () => void;
}

type Listener = () => void;
let toasts: Toast[] = [], job: Job | null = null, n = 0, pilot: PilotView | null = null, stage: StageView | null = null, lyrics: LyricsView | null = null;
const ears = new Set<Listener>();
const tell = () => { for (const f of ears) f(); };

export const bus = {
  on(f: Listener) { ears.add(f); return () => { ears.delete(f); }; },
  toasts: () => toasts,
  job: () => job,
  pilot: () => pilot,
  setPilot(v: PilotView | null) { pilot = v; tell(); },
  stage: () => stage,
  setStage(v: StageView) { stage = v; tell(); },
  lyrics: () => lyrics,
  setLyrics(v: LyricsView) { lyrics = v; tell(); },
  toast(t: Toast) { toasts = [...toasts.filter((o) => o.id !== t.id), t].slice(-4); tell(); },
  drop(id: string) { if (toasts.some((o) => o.id === id)) { toasts = toasts.filter((o) => o.id !== id); tell(); } },
  /** Starts a job and returns its number. The newest job is the one on screen. */
  start(j: Omit<Job, 'id' | 't0' | 'steps' | 'beats'> & Partial<Pick<Job, 'steps' | 'beats'>>): number {
    job = { steps: [], beats: 0, ...j, id: ++n, t0: performance.now() }; tell(); return n;
  },
  /** Updates a job, unless a newer one has taken its place. */
  update(id: number, part: Partial<Job>) { if (job && job.id === id) { job = { ...job, ...part }; tell(); } },
  close(id: number) { if (job && job.id === id) { job = null; tell(); } },
  /** The beat the running job has reached. Read every frame, so it is not part of the job itself. */
  beat: (): number => 0,
};

/** How many beats a plan lasts. */
export const lasts = (steps: Step[]) => steps.reduce((m, s) => Math.max(m, s.beat + (s.over ?? 0)), 0);
