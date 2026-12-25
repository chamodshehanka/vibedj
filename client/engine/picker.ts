// Chooses the next song of a section whose order is "auto". It is deterministic: the same set, history and
// song playing always give the same choice, so a rehearsal plays what the event will play. Each choice says why.
import type { Picker, SetPart, SetSong } from './autopilot';
import { tempoGap, type Vibe } from './transition';

/** A key as a Camelot wheel position (1 to 12, A for minor and B for major), from tags like "8A", "Am", "C#m" or "F#". */
export function camelot(key: string | null): { n: number; m: 'A' | 'B' } | null {
  if (!key) return null;
  const k = key.trim(), c = /^(\d{1,2})\s*([AaBb])$/.exec(k);
  if (c) { const n = +c[1]; return n >= 1 && n <= 12 ? { n, m: c[2].toUpperCase() as 'A' | 'B' } : null; }
  const s = /^([A-Ga-g])([#b♯♭]?)\s*(m|min|minor|maj|major)?$/.exec(k); if (!s) return null;
  const names: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const pc = (names[s[1].toUpperCase()] + (s[2] === '#' || s[2] === '♯' ? 1 : s[2] === 'b' || s[2] === '♭' ? -1 : 0) + 12) % 12;
  const minor = !!s[3] && s[3].startsWith('m') && !s[3].startsWith('maj');
  // C major is 8B and A minor is 8A; each step of a fifth is one step round the wheel.
  const n = (((minor ? (pc + 3) % 12 : pc) * 7) % 12 + 7) % 12 + 1;
  return { n, m: minor ? 'A' : 'B' };
}

/** 0 for the same key, 1 for a neighbour on the wheel, 3 for anything else. */
export function keyDistance(a: string | null, b: string | null): number | null {
  const x = camelot(a), y = camelot(b); if (!x || !y) return null;
  if (x.n === y.n && x.m === y.m) return 0;
  const d = Math.min((x.n - y.n + 12) % 12, (y.n - x.n + 12) % 12);
  return (x.m === y.m && d === 1) || (x.n === y.n) ? 1 : 3;
}

export interface Leaning {
  /** A lean for the next picks, such as from a crowd vote, over the section's own vibe. */
  vibe: Vibe | null;
  why: string;
}

/** Scores every choice (lower is better) and takes the best. Ties go to the earlier song in the set. */
export function pickNext(part: SetPart, choices: SetSong[], played: string[], playing: SetSong | null, lean: Leaning | null = null, energy: (id: string) => number | null = () => null): { song: SetSong; reason: string } | null {
  if (!choices.length) return null;
  const vibe = lean?.vibe ?? part.vibe ?? 'steady';
  const recent = played.slice(-3).map((id) => part.songs.find((s) => s.id === id)?.artist.toLowerCase()).filter(Boolean);
  const order = new Map(part.songs.map((s, i) => [s.id, i]));
  const scored = choices.map((s) => {
    let score = 0; const why: string[] = [];
    if (playing?.bpm && s.bpm) {
      const g = Math.abs(tempoGap(playing.bpm, s.bpm)); score += Math.min(g, 20);
      if (g <= 3) why.push('close tempo (' + Math.round(s.bpm) + ' after ' + Math.round(playing.bpm) + ' BPM)');
      const up = s.bpm - playing.bpm;
      if (vibe === 'building' && up < -1) score += 3; else if (vibe === 'building' && up > 0) why.push('a little faster, to build');
      if (vibe === 'calm' && up > 1) score += 3; else if (vibe === 'calm' && up < 0) why.push('a little slower, to calm down');
    } else if (playing) score += 4; // unknown tempo: neither good nor bad
    const kd = playing ? keyDistance(playing.key, s.key) : null;
    if (kd === null) score += 1.5; else { score += kd * 2; if (kd === 0) why.push('same key'); else if (kd === 1) why.push('a key that goes with it'); }
    const e = energy(s.id), e0 = playing ? energy(playing.id) : null;
    if (e !== null && e0 !== null) {
      if (vibe === 'building') { score += e < e0 ? (e0 - e) * 6 : 0; if (e > e0) why.push('more energy'); }
      if (vibe === 'calm') { score += e > e0 ? (e - e0) * 6 : 0; if (e < e0) why.push('less energy'); }
    }
    const artist = s.artist.toLowerCase();
    if (artist && playing && artist === playing.artist.toLowerCase()) score += 6;
    else if (artist && recent.includes(artist)) score += 2;
    return { s, score, why };
  });
  scored.sort((a, b) => a.score - b.score || (order.get(a.s.id) ?? 0) - (order.get(b.s.id) ?? 0) || (a.s.id < b.s.id ? -1 : 1));
  const best = scored[0], why = best.why.length ? best.why.join(', ') : playing ? 'the best fit left in the section' : 'first in the section';
  return { song: best.s, reason: lean ? why + '; ' + lean.why : why };
}

/** The picker autopilot uses: the set's order for "list" sections, and pickNext for "auto" ones. */
export function picker(lean: () => Leaning | null = () => null, energy?: (id: string) => number | null): Picker {
  return (part, choices, played, playing) => {
    if (part.order !== 'auto') return choices.length ? { song: choices[0], reason: 'next in the set' } : null;
    return pickNext(part, choices, played, playing, lean(), energy);
  };
}
