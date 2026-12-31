// The check-in wall beside the stage visuals: where it goes on a wide screen, and the order names come in.
// No DOM here, so it can be tested.

export interface Rail {
  on: boolean;
  side: 'right' | 'left';
  /** Share of the screen's width, 0.2 to 0.4. */
  width: number;
}

export const RAIL_DEFAULT: Rail = { on: false, side: 'right', width: 0.3 };

/** A rail from saved or sent values, with anything odd replaced by the default. */
export function cleanRail(v: unknown): Rail {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<Rail>;
  const w = Number(o.width);
  return { on: o.on === true, side: o.side === 'left' ? 'left' : 'right', width: Number.isFinite(w) ? Math.min(0.4, Math.max(0.2, w)) : RAIL_DEFAULT.width };
}

export interface Box { left: number; width: number }

/** Where the visuals and the rail go, in CSS pixels. The rail is never narrower than about a third of the screen's
 *  height, so names stay readable, and the visuals keep at least half the width. */
export function layout(w: number, h: number, r: Rail): { visuals: Box; rail: Box | null } {
  if (!r.on || w <= 0) return { visuals: { left: 0, width: w }, rail: null };
  const rw = Math.round(Math.min(w * 0.5, Math.max(w * r.width, h * 0.34)));
  const vw = w - rw;
  return r.side === 'left'
    ? { visuals: { left: rw, width: vw }, rail: { left: 0, width: rw } }
    : { visuals: { left: 0, width: vw }, rail: { left: vw, width: rw } };
}

export interface Person { id: string; name: string; at: number }

/** The names on the wall, newest first, and the ones still waiting to come in. A burst of check-ins comes in one at
 *  a time, at least `gap` ms apart, so each person gets their moment. */
export class Wall {
  shown: Person[] = [];
  queue: Person[] = [];
  total = 0;
  private last = -1e9;
  constructor(public keep = 40, public gap = 1200) {}

  /** Changes from the console. `reset` replaces everything, without the one-by-one arrival. */
  take(c: { people: Person[]; removed: string[]; total: number; reset?: boolean }) {
    const gone = new Set(c.removed);
    if (c.reset) {
      this.shown = c.people.filter((p) => !gone.has(p.id)).slice(-this.keep).reverse();
      this.queue = [];
    } else {
      const have = new Set([...this.shown, ...this.queue].map((p) => p.id));
      for (const p of c.people) if (!have.has(p.id) && !gone.has(p.id)) { this.queue.push(p); have.add(p.id); }
      this.shown = this.shown.filter((p) => !gone.has(p.id));
      this.queue = this.queue.filter((p) => !gone.has(p.id));
      // A long backlog (the stage was closed) comes in faster rather than for minutes.
      if (this.queue.length > 30) { const late = this.queue.splice(0, this.queue.length - 30); this.shown = [...late.reverse(), ...this.shown].slice(0, this.keep); }
    }
    if (c.total >= 0) this.total = c.total;
  }

  /** The next person to bring in at time `now`, or null. */
  next(now: number): Person | null {
    if (!this.queue.length || now - this.last < this.gap) return null;
    this.last = now;
    const p = this.queue.shift()!;
    this.shown = [p, ...this.shown].slice(0, this.keep);
    return p;
  }

  /** The count to show: people still waiting to come in are not counted yet. */
  get count(): number { return Math.max(0, this.total - this.queue.length); }
}
