// Looks for the console and the stage screen. A theme sets every colour the two pages use.
import type { DeckId } from './types';
import { isVisual, type VisualName } from './visual-names';

export interface Theme {
  id: string;
  name: string;
  /** Light themes get light page chrome and a light stage. The 3D console itself stays dark hardware. */
  mode: 'dark' | 'light';
  /** Page background, text, secondary text and panels. */
  bg: string;
  ink: string;
  dim: string;
  panel: string;
  /** The room around the 3D console. */
  room: string;
  deck: Record<DeckId, string>;
  /** Hot cue pad colours, 1 to 8. */
  pads: string[];
  /** Colours the stage screen cycles through on the beat. */
  palette: string[];
  /** Words shown as tiles on the stage when the playing song has no prompt of its own. */
  tiles?: string[];
  /** Event text for the stage screen. */
  event?: { title?: string; subtitle?: string; countdown?: string; until?: string; done?: string };
  /** A logo image URL, set for custom themes from their own file. */
  logo?: string;
  /** Images the stage's "symbols" visual flies past, from the theme's folder. */
  symbols?: string[];
  /** The visuals auto mode goes through, in order. Without it: lasers, tunnel, core, city and symbols. */
  visuals?: VisualName[];
}

/** DevFest stages show the Sri Lankan scenes between the usual ones. */
const DEVFEST_VISUALS: VisualName[] = ['lasers', 'wildlife', 'tunnel', 'landmarks', 'core', 'surf', 'food', 'city', 'symbols'];

const GOOGLE = { blue: '#4285F4', red: '#EA4335', yellow: '#FBBC04', green: '#34A853' };

export const THEMES: Record<string, Theme> = {
  classic: {
    id: 'classic', name: 'Classic', mode: 'dark', bg: '#0b0b0d', ink: '#f3f2ef', dim: '#b3b1ac', panel: '#141416', room: '#0b0b0d',
    deck: { a: '#ff8a33', b: '#5b9aff' },
    pads: ['#ff5a4a', '#ffb02e', '#f5e14c', '#46d17c', '#38c9d6', '#5b8cff', '#a678ff', '#ff6fb5'],
    palette: ['#ff8a33', '#5b9aff', '#46d17c', '#ff5a4a'],
  },
  devfest: {
    id: 'devfest', name: 'DevFest dark', mode: 'dark', bg: '#0f1115', ink: '#f1f3f4', dim: '#bdc1c6', panel: '#171a20', room: '#0d0f13',
    deck: { a: GOOGLE.blue, b: GOOGLE.green },
    pads: [GOOGLE.blue, GOOGLE.red, GOOGLE.yellow, GOOGLE.green, '#8ab4f8', '#f28b82', '#fdd663', '#81c995'],
    palette: [GOOGLE.blue, GOOGLE.red, GOOGLE.yellow, GOOGLE.green],
    tiles: ['Gemini', 'Android', 'Firebase', 'Flutter', 'Cloud', 'Web'],
    event: { title: 'DevFest', subtitle: 'Find a seat, the show starts soon', countdown: 'Opening keynote in', done: 'Welcome to DevFest' },
    visuals: DEVFEST_VISUALS,
  },
  'devfest-light': {
    id: 'devfest-light', name: 'DevFest light', mode: 'light', bg: '#ffffff', ink: '#202124', dim: '#5f6368', panel: '#f1f3f4', room: '#e8eaed',
    deck: { a: GOOGLE.blue, b: GOOGLE.green },
    pads: [GOOGLE.blue, GOOGLE.red, GOOGLE.yellow, GOOGLE.green, '#8ab4f8', '#f28b82', '#fdd663', '#81c995'],
    palette: [GOOGLE.blue, GOOGLE.red, GOOGLE.yellow, GOOGLE.green],
    tiles: ['Gemini', 'Android', 'Firebase', 'Flutter', 'Cloud', 'Web'],
    event: { title: 'DevFest', subtitle: 'Find a seat, the show starts soon', countdown: 'Opening keynote in', done: 'Welcome to DevFest' },
    visuals: DEVFEST_VISUALS,
  },
  // Colours from the flag: gold, saffron, maroon (made brighter to glow on a dark screen) and green.
  lanka: {
    id: 'lanka', name: 'Sri Lanka', mode: 'dark', bg: '#120b0e', ink: '#f6efe6', dim: '#c4b8ab', panel: '#1d1418', room: '#0e0a0c',
    deck: { a: '#ffbe29', b: '#1fb58f' },
    pads: ['#ffbe29', '#ff8a1f', '#e0306a', '#1fb58f', '#ffd76e', '#ffb067', '#f07aa0', '#6fd8b8'],
    palette: ['#ffbe29', '#ff8a1f', '#e0306a', '#1fb58f'],
    visuals: ['landmarks', 'wildlife', 'surf', 'food', 'lasers', 'tunnel', 'core'],
  },
};

/** What the vibedj server sends for the chosen theme: a built-in name, plus overrides from a custom theme file. */
export interface ThemeChoice { id?: string; extends?: string; overrides?: Partial<Theme> }

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
const color = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v : d);
const text = (v: unknown, n = 80) => (typeof v === 'string' ? v.slice(0, n) : undefined);

/** Builds a complete theme from a choice. Anything missing or invalid falls back to the base theme. */
export function resolve(choice: ThemeChoice | string | null | undefined): Theme {
  const c: ThemeChoice = typeof choice === 'string' ? { id: choice } : choice || {};
  const baseId = c.extends && THEMES[c.extends] ? c.extends : c.id && THEMES[c.id] ? c.id : 'classic';
  const base = THEMES[baseId], o = c.overrides || {};
  const list = (v: unknown, d: string[], n: number) => (Array.isArray(v) && v.length ? Array.from({ length: n }, (_, i) => color(v[i % v.length], d[i % d.length])) : d);
  const deck = (o.deck || {}) as Partial<Record<DeckId, string>>;
  const ev = (o.event || {}) as NonNullable<Theme['event']>;
  return {
    ...base,
    id: c.id || base.id,
    name: text(o.name) || base.name,
    mode: o.mode === 'light' || o.mode === 'dark' ? o.mode : base.mode,
    bg: color(o.bg, base.bg), ink: color(o.ink, base.ink), dim: color(o.dim, base.dim), panel: color(o.panel, base.panel), room: color(o.room, base.room),
    deck: { a: color(deck.a, base.deck.a), b: color(deck.b, base.deck.b) },
    pads: list(o.pads, base.pads, 8),
    palette: list(o.palette, base.palette, Math.max(1, Math.min(8, Array.isArray(o.palette) ? o.palette.length : base.palette.length))),
    tiles: Array.isArray(o.tiles) ? o.tiles.map((t) => text(t, 24)).filter((t): t is string => !!t).slice(0, 12) : base.tiles,
    event: {
      ...base.event,
      ...Object.fromEntries(Object.entries(ev).map(([k, v]) => [k, text(v, 120)]).filter(([, v]) => v)),
    },
    logo: typeof o.logo === 'string' && /^\/api\/theme\/logo(\?[\w=.-]*)?$/.test(o.logo) ? o.logo : undefined,
    symbols: Array.isArray(o.symbols) ? o.symbols.filter((s) => typeof s === 'string' && /^\/api\/theme\/symbol\/\d{1,2}$/.test(s)) : undefined,
    visuals: Array.isArray(o.visuals) ? [...new Set(o.visuals.filter(isVisual))] : base.visuals,
  };
}

/** The theme this page should use: the server's choice, then ?theme= in the address, then the last one picked here. */
export function current(): Theme {
  const url = new URLSearchParams(location.search).get('theme');
  let saved: string | null = null; try { saved = localStorage.getItem('vibedj.theme'); } catch { /* storage can be blocked */ }
  const server = (window as unknown as { __vibedjTheme?: ThemeChoice }).__vibedjTheme;
  if (url) return resolve(url);
  if (server) return resolve(server);
  return resolve(saved);
}

/** Puts the theme's colours into the page's CSS variables. */
export function applyCss(t: Theme): void {
  const r = document.documentElement.style;
  r.setProperty('--bg', t.bg); r.setProperty('--ink', t.ink); r.setProperty('--dim', t.dim); r.setProperty('--panel', t.panel);
  r.setProperty('--a', t.deck.a); r.setProperty('--b', t.deck.b);
  r.setProperty('color-scheme', t.mode);
  document.documentElement.dataset.mode = t.mode;
}
