// What a crowd vote does while autopilot plays. The vote's choices act on autopilot, not on the AI:
// Hype and Chill lean the next two picks, Drop asks for a drop into the next song, and Next song brings the mix
// forward. Cooldowns stop a crowd from skipping every song.
import type { Vibe } from './transition';

export const VOTE = { hype: 'Hype it up', chill: 'Keep it chill', drop: 'Drop it!', next: 'Next song' } as const;
/** A song plays at least this long before the crowd can skip it, and skips are this far apart. */
export const MIN_PLAYED = 60, NEXT_EVERY = 300;
const PICKS = 2;

export interface Effect { ok: boolean; text: string; skip?: boolean }

export class CrowdRules {
  private lean: { vibe: Vibe; why: string; until: number; drop: boolean } | null = null;
  private lastNext = -Infinity;

  /** Applies a winning choice. now is in seconds; played is how many songs autopilot has started so far,
   *  and songSecs how long the current song has played. votes is false in sections that ignore votes. */
  apply(choice: string, now: number, played: number, songSecs: number, votes = true): Effect {
    if (!votes) return { ok: false, text: 'This part of the set ignores votes, so nothing changes.' };
    switch (choice) {
      case VOTE.hype: this.lean = { vibe: 'building', why: 'the crowd voted ' + choice, until: played + PICKS, drop: false }; return { ok: true, text: 'The next two songs lean faster and more energetic.' };
      case VOTE.chill: this.lean = { vibe: 'calm', why: 'the crowd voted ' + choice, until: played + PICKS, drop: false }; return { ok: true, text: 'The next two songs lean slower and calmer.' };
      case VOTE.drop: this.lean = { vibe: 'building', why: 'the crowd voted ' + choice, until: played + 1, drop: true }; return { ok: true, text: 'The next mix drops into the next song if it has a drop marked, or builds into it.' };
      case VOTE.next:
        if (songSecs < MIN_PLAYED) return { ok: false, text: 'The song has only just started, so it keeps playing.' };
        if (now - this.lastNext < NEXT_EVERY) return { ok: false, text: 'The crowd skipped a song a moment ago, so this one keeps playing.' };
        this.lastNext = now; return { ok: true, skip: true, text: 'Mixing into the next song soon.' };
    }
    return { ok: false, text: 'That choice does nothing in autopilot.' };
  }

  /** The lean for the next pick, while it lasts. */
  leaning(played: number): { vibe: Vibe; why: string; drop: boolean } | null {
    if (this.lean && played >= this.lean.until) this.lean = null;
    return this.lean ? { vibe: this.lean.vibe, why: this.lean.why, drop: this.lean.drop } : null;
  }

  reset() { this.lean = null; this.lastNext = -Infinity; }
}

/** Whether to open a vote by itself after this song: every so many songs, in sections that take votes. */
export function voteDue(played: number, every: number | undefined, lastAt: number, votes = true): boolean {
  return !!every && votes && played > 0 && played % every === 0 && played !== lastAt;
}
