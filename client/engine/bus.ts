// How the engine tells the page what is happening: short toasts, and the job that an AI, an agent or Auto mix is doing.
import type { Step } from './types';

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
let toasts: Toast[] = [], job: Job | null = null, n = 0;
const ears = new Set<Listener>();
const tell = () => { for (const f of ears) f(); };

export const bus = {
  on(f: Listener) { ears.add(f); return () => { ears.delete(f); }; },
  toasts: () => toasts,
  job: () => job,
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
