// Lyric match: find words two songs share, such as "come closer", and when each song sings them,
// so the console can cut from one song to the other on that line.

/** A line of timed lyrics, as /api/lyrics gives it. Times are seconds into the song. */
export interface LyricLine { t: number; text: string; words?: { t: number; w: string }[] }
export interface Lyrics { source: 'file' | 'lrclib' | 'none'; lines: LyricLine[]; why?: string }

/** A word and when it is sung. Without word times, the time is spread over the line by its letters. */
export interface Tok { w: string; t: number; line: number; first: boolean }

/** One phrase both songs sing, with every time each song sings it. */
export interface LyricMatch { phrase: string; words: number; a: number[]; b: number[]; whole: boolean; score: number }

const clean = (w: string) => w.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
/** Fillers that make a poor match on their own. */
const FILL = new Set('oh ooh ooo ah ahh yeah yea hey uh huh na la da woah whoa mm mmm hmm ay ayy eh o yo'.split(' '));
const SMALL = new Set('a an the i you me my your we us it is to of in on and or but so be am are was im its that this for with at do dont just'.split(' '));

/** Words of a line, with times. Parts in brackets are backing vocals and are left out. */
export function tokens(lines: LyricLine[]): Tok[] {
  const out: Tok[] = [];
  lines.forEach((l, i) => {
    if (!l.text) return;
    if (l.words && l.words.length) {
      let first = true, inside = 0;
      for (const x of l.words) {
        const open = /^[([]/.test(x.w), shut = /[)\]][^\p{L}\p{N}]*$/u.test(x.w);
        if (open) inside++;
        const w = clean(x.w);
        if (w && !inside) { out.push({ w, t: x.t, line: i, first }); first = false; }
        if (shut && inside) inside--;
      }
      return;
    }
    const text = l.text.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
    const next = lines.slice(i + 1).find((n) => n.t > l.t), span = Math.min(next ? next.t - l.t : 4, 6) * 0.85;
    const parts = text.split(/\s+/).filter((p) => clean(p)), len = parts.reduce((n, p) => n + p.length + 1, 0) || 1;
    let at = 0;
    parts.forEach((p, j) => { out.push({ w: clean(p), t: l.t + span * at / len, line: i, first: j === 0 }); at += p.length + 1; });
  });
  return out;
}

/** Phrases of at least two words that both songs sing, best first. A phrase that starts a line in both songs is
 *  timed best, because line times are what lyrics files are sure of. */
export function findMatches(a: LyricLine[], b: LyricLine[], most = 12): LyricMatch[] {
  const A = tokens(a), B = tokens(b);
  if (A.length < 2 || B.length < 2) return [];
  const at = new Map<string, number[]>();
  for (let j = 0; j + 1 < B.length; j++) if (B[j].line === B[j + 1].line) { const k = B[j].w + ' ' + B[j + 1].w; (at.get(k) || at.set(k, []).get(k)!).push(j); }
  const found = new Map<string, LyricMatch>();
  for (let i = 0; i + 1 < A.length; i++) {
    if (A[i].line !== A[i + 1].line) continue;
    for (const j of at.get(A[i].w + ' ' + A[i + 1].w) || []) {
      // Only the start of a shared run counts; the same run one word later is the same match.
      if (i > 0 && j > 0 && A[i - 1].line === A[i].line && B[j - 1].line === B[j].line && A[i - 1].w === B[j - 1].w) continue;
      let n = 2;
      while (i + n < A.length && j + n < B.length && A[i + n].line === A[i].line && B[j + n].line === B[j].line && A[i + n].w === B[j + n].w) n++;
      const ws = A.slice(i, i + n).map((x) => x.w);
      if (ws.every((w) => FILL.has(w) || SMALL.has(w)) || ws.join('').length < 6) continue;
      const phrase = ws.join(' ');
      const whole = A[i].first && B[j].first;
      let m = found.get(phrase);
      if (!m) { m = { phrase, words: n, a: [], b: [], whole, score: 0 }; found.set(phrase, m); }
      m.whole = m.whole && whole;
      if (!m.a.some((t) => Math.abs(t - A[i].t) < 0.5)) m.a.push(A[i].t);
      if (!m.b.some((t) => Math.abs(t - B[j].t) < 0.5)) m.b.push(B[j].t);
    }
  }
  const list = [...found.values()];
  // A phrase inside a longer shared phrase, at the same times in both songs, adds nothing.
  const near = (xs: number[], ys: number[]) => xs.every((t) => ys.some((u) => Math.abs(u - t) < 6));
  const keep = list.filter((m) => !list.some((o) => o !== m && o.words > m.words && (' ' + o.phrase + ' ').includes(' ' + m.phrase + ' ') && near(m.a, o.a) && near(m.b, o.b)));
  for (const m of keep) {
    m.a.sort((x, y) => x - y); m.b.sort((x, y) => x - y);
    m.score = Math.min(m.words, 6) * 2 + (m.whole ? 4 : 0) + Math.min(m.a.length, 3) - weak(m.phrase);
  }
  return keep.sort((x, y) => y.score - x.score || x.phrase.localeCompare(y.phrase)).slice(0, most);
}
const weak = (p: string) => p.split(' ').filter((w) => SMALL.has(w) || FILL.has(w)).length;

/** The line being sung at time t, or ''. */
export function lineAt(lines: LyricLine[], t: number): string {
  let s = '';
  for (const l of lines) { if (l.t > t) break; s = l.text; }
  return s;
}

/** The first time in a sorted list after t, or null. */
export const nextAfter = (times: number[], t: number) => times.find((x) => x > t) ?? null;
