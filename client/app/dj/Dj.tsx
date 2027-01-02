// The DJ remote: the whole console on an iPad or a phone, opened from the QR code behind the console's DJ remote
// button. It reads the decks from a stream about ten times a second and draws the playheads in between, so they
// move smoothly. Every control sets a value, so a lost press never leaves a knob turning.
'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { applyCss, current, type Theme } from '../../engine/themes';

type DeckId = 'a' | 'b';
interface DeckLive {
  name: string; id: string | null; ready: boolean; wk: string; on: boolean; pos: number; len: number; bpm: number; now: number; first: number; wrap: boolean;
  low: number; mid: number; hi: number; filter: number; vol: number; trim: number; tempo: number; lvl: number;
  cue: number; hot: (number | null)[]; loop: boolean; beats: number; synced: boolean; drops: number[]; owned: string[];
}
interface Song { id: string; title: string; artist: string; bpm?: number | null }
interface Poll { id: number; labels: string[]; counts: number[]; endsIn: number; running: boolean; done: boolean; winner: number }
interface Live {
  t: number; a: DeckLive; b: DeckLive; xf: number; master: number; plan: 'waiting' | 'running' | null;
  job: { who: string; text: string; stage: string; say: string } | null;
  pilot: null | { state: 'on' | 'paused'; set: string | null; section: string | null; song: Song | null; next: Song | null; reason: string; speech: boolean; left: number;
    sections: { id: string; start: string }[]; upcoming: (Song & { section: string; locked: boolean })[] };
  sets: string[]; set: string;
  stage: { choice: string; showing: string | null; available: string[]; message: string; big: boolean; rail: { on: boolean; side: 'left' | 'right'; width: number } };
  crowd: { poll: Poll | null } | null; checkins: { total: number } | null; say: string; ai: boolean;
}
interface Wave { deck: DeckId; key: string; n: number; data: string }
interface Ack { nonce: string; action: string; ok: boolean; msg: string }
interface Person { id: string; name: string; at: number }

const KEY = 'vibedj.dj';
/** The key comes in the address's fragment, which is never sent to a server. It is kept in this device's storage,
 *  so the page still works after a reload, and taken out of the address bar. */
function readKey(): string {
  const m = /[#&]k=([0-9a-f]{64})/.exec(location.hash);
  if (m) { try { localStorage.setItem(KEY, m[1]); } catch { /* private mode */ } history.replaceState(null, '', location.pathname); return m[1]; }
  try { return localStorage.getItem(KEY) || ''; } catch { return ''; }
}
const nonce = () => { const b = new Uint8Array(12); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); };
const mmss = (t: number) => { const s = Math.max(0, Math.floor(t)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const SCENES: Record<string, string> = { lasers: 'Lasers', tunnel: 'Tunnel', core: 'Crystal', city: 'City', symbols: 'Symbols', landmarks: 'Landmarks', wildlife: 'Elephants', surf: 'Surf', food: 'Sushi', island: 'Island Run', comic: 'Comic' };
const READY = ['Welcome! The show starts soon', 'Lunch is served', 'Back in 10 minutes', 'Please take your seats', 'Thank you for coming!'];
type Tab = 'mix' | 'library' | 'pilot' | 'stage' | 'crowd' | 'wall';

export function Dj() {
  const [theme, setTheme] = useState<Theme | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [link, setLink] = useState<'connecting' | 'ok' | 'lost' | 'denied'>('connecting');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [rtt, setRtt] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('mix');
  const [deck, setDeck] = useState<DeckId>('a');
  const key = useRef(''), recvAt = useRef(0), sent = useRef(new Map<string, number>()), waves = useRef<Partial<Record<DeckId, Wave & { bytes: Uint8Array }>>>({});
  const [, setWaveTick] = useState(0);
  const touched = useRef(new Map<string, number>()); // control -> when it was last moved here
  const [wallTick, setWallTick] = useState(0);

  useEffect(() => { const t = current(); applyCss(t); setTheme(t); key.current = readKey(); if (!key.current) setLink('denied'); }, []);

  /* ---------- the stream ---------- */
  useEffect(() => {
    if (!key.current) return;
    let stop = false, ctl: AbortController | null = null, wait = 500;
    const run = async () => {
      while (!stop) {
        ctl = new AbortController();
        try {
          const r = await fetch('/api/dj/live', { headers: { 'x-vibedj-dj': key.current }, cache: 'no-store', signal: ctl.signal });
          if (r.status === 403) { setLink('denied'); return; }
          if (!r.ok || !r.body) throw Error(String(r.status));
          setLink('ok'); wait = 500;
          const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
          let buf = '';
          for (;;) {
            const { value, done } = await rd.read(); if (done) break;
            buf += value; let i: number;
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
              let ev = 'message', data = '';
              for (const line of chunk.split('\n')) { if (line.startsWith('event: ')) ev = line.slice(7); else if (line.startsWith('data: ')) data += line.slice(6); }
              if (data) frame(ev, data);
            }
          }
        } catch { /* dropped: try again */ }
        if (stop) return;
        setLink('lost');
        await new Promise((res) => setTimeout(res, wait)); wait = Math.min(wait * 2, 8000);
      }
    };
    const frame = (ev: string, data: string) => {
      let v: unknown; try { v = JSON.parse(data); } catch { return; }
      if (ev === 'live') { recvAt.current = performance.now(); setLive(v as Live); }
      if (ev === 'wave') {
        const w = v as Wave; if (w.deck !== 'a' && w.deck !== 'b') return;
        const bin = atob(w.data), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        waves.current[w.deck] = { ...w, bytes }; setWaveTick((n) => n + 1);
      }
      if (ev === 'ack') {
        const a = v as Ack, t0 = sent.current.get(a.nonce); if (t0 === undefined) return;
        sent.current.delete(a.nonce); setRtt(Math.round(performance.now() - t0));
        if (a.msg || !a.ok) setNote({ ok: a.ok, text: a.msg || 'That did not work.' });
        if (a.ok) navigator.vibrate?.(15);
      }
      if (ev === 'checkins') setWallTick((n) => n + 1);
    };
    void run();
    // A page in the background keeps nothing open; it reconnects when it is back.
    const vis = () => { if (document.visibilityState === 'visible' && link !== 'ok') ctl?.abort(); };
    document.addEventListener('visibilitychange', vis);
    return () => { stop = true; ctl?.abort(); document.removeEventListener('visibilitychange', vis); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The laptop is quiet: the stream is open but no decks came for a while.
  const [, setClock] = useState(0);
  useEffect(() => { const t = setInterval(() => setClock((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const stale = link === 'ok' && (!live || performance.now() - recvAt.current > 3000);

  /* ---------- sending ---------- */
  const post = useCallback(async (path: string, body: unknown) => {
    const r = await fetch(path, { method: 'POST', cache: 'no-store', headers: { 'x-vibedj-dj': key.current, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({})) as { error?: string };
    if (r.status === 403) setLink('denied');
    if (!r.ok) throw Object.assign(new Error(j.error || 'Try again'), { code: r.status });
    return j;
  }, []);

  // Control moves: at most 30 a second, the newest value of each control, sent together.
  const pending = useRef(new Map<string, number>()), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    timer.current = null; if (!pending.current.size) return;
    const acts = [...pending.current].map(([k, v]) => ({ action: 'ctl', key: k, value: Math.round(v * 1000) / 1000 })); pending.current.clear();
    post('/api/dj/do', acts).catch(() => {});
  }, [post]);
  const ctl = useCallback((k: string, v: number) => {
    touched.current.set(k, performance.now()); pending.current.set(k, v);
    if (!timer.current) timer.current = setTimeout(flush, 33);
  }, [flush]);

  /** A press. One that may not have arrived is sent again with the same nonce, so it acts once. */
  const press = useCallback(async (a: { action: string; deck?: DeckId; key?: string; value?: number; arg?: string }) => {
    const n = nonce(); sent.current.set(n, performance.now()); setNote(null);
    for (let i = 0; i < 3; i++) {
      try { await post('/api/dj/do', { ...a, nonce: n }); return; }
      catch (e) { if ((e as { code?: number }).code || i === 2) { sent.current.delete(n); setNote({ ok: false, text: (e as Error).message }); return; } await new Promise((r) => setTimeout(r, 500)); }
    }
  }, [post]);
  const ask = useCallback(async <R,>(method: string, params?: unknown): Promise<R> => post('/api/dj/call', { method, params }) as Promise<R>, [post]);

  /** The value to show: the one just moved here, until the laptop has caught up with it. */
  const shown = (k: string, fromLaptop: number) => {
    const t = touched.current.get(k);
    return t !== undefined && performance.now() - t < 800 ? undefined : fromLaptop;
  };

  const L = live;
  const narrow = useNarrow();
  return (
    <main className="dj">
      <header>
        {theme?.logo && <img id="logo" src={theme.logo} alt="" />}
        <div className="ttl"><h1>{theme?.event?.title || 'VibeDJ'}</h1><p className="dim">DJ remote</p></div>
        <p className={'link ' + (link === 'ok' && !stale ? 'ok' : 'bad')} role="status">
          {link === 'ok' && !stale ? 'Live' + (rtt !== null ? ' · ' + rtt + ' ms' : '') : link === 'connecting' ? 'Connecting' : link === 'denied' ? 'No access' : stale ? 'Laptop quiet' : 'Reconnecting'}
        </p>
      </header>
      {link === 'denied' && <p className="lost" role="alert">This page needs the QR code from the console&apos;s DJ remote button, or the code was replaced. Scan it again.</p>}
      {link === 'lost' && <p className="lost" role="alert">Lost the link. The music keeps playing on the laptop; this page reconnects by itself.</p>}
      {stale && <p className="lost" role="alert">The laptop has not reported for a few seconds. Is the console open in its browser?</p>}
      {note && <p className={'note ' + (note.ok ? 'ok' : 'bad')} role="status" onClick={() => setNote(null)}>{note.text}</p>}

      <nav className="tabs" role="tablist">
        {([['mix', 'Mix'], ['library', 'Library'], ['pilot', 'Autopilot'], ['stage', 'Stage'], ['crowd', 'Crowd'], ['wall', 'Check-ins']] as [Tab, string][]).map(([t, l]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{l}</button>
        ))}
      </nav>

      {L && tab === 'mix' && <>
        <Prompt live={L} press={press} />
        {narrow && <div className="seg wide" role="radiogroup" aria-label="Deck">
          {(['a', 'b'] as DeckId[]).map((d) => <button key={d} role="radio" aria-checked={deck === d} className={'d' + d} onClick={() => setDeck(d)}>Deck {d.toUpperCase()}{L[d].on ? ' ▶' : ''}</button>)}
        </div>}
        <section className={'mix' + (narrow ? ' one' : '')}>
          {(narrow ? [deck] : (['a', 'b'] as DeckId[])).map((d) => (
            <DeckPanel key={d} d={d} k={L[d]} recvAt={recvAt.current} wave={waves.current[d]?.key === L[d].wk ? waves.current[d] : undefined} press={press} ctl={ctl} shown={shown} />
          ))}
          <Mixer live={L} ctl={ctl} shown={shown} decks={narrow ? [deck] : ['a', 'b']} />
        </section>
      </>}
      {L && tab === 'library' && <Library live={L} ask={ask} press={press} />}
      {L && tab === 'pilot' && <Pilot live={L} press={press} />}
      {L && tab === 'stage' && <StageTab live={L} press={press} />}
      {L && tab === 'crowd' && <Crowd live={L} press={press} />}
      {L && tab === 'wall' && <WallTab ask={ask} press={press} tick={wallTick} />}
      {!L && link !== 'denied' && <p className="dim">Waiting for the console on the laptop…</p>}
    </main>
  );
}

function useNarrow() {
  const [n, setN] = useState(false);
  useEffect(() => { const m = matchMedia('(max-width: 760px)'); const f = () => setN(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return n;
}

type Press = (a: { action: string; deck?: DeckId; key?: string; value?: number; arg?: string }) => Promise<void>;
type Ctl = (k: string, v: number) => void;
type Shown = (k: string, v: number) => number | undefined;

/* ---------- a fader that works with a finger ---------- */
function Fader({ label, k, value, min = 0, max = 1, def, ctl, shown, vertical = true, owned = false, color }: {
  label: string; k: string; value: number; min?: number; max?: number; def: number; ctl: Ctl; shown: Shown; vertical?: boolean; owned?: boolean; color?: string;
}) {
  const [mine, setMine] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null), drag = useRef<{ id: number; start: number; v0: number } | null>(null), tap = useRef(0);
  const laptop = shown(k, value);
  const v = laptop === undefined ? (mine ?? value) : laptop;
  useEffect(() => { if (laptop !== undefined) setMine(null); }, [laptop]);
  const frac = (v - min) / (max - min);
  const set = (x: number) => { const nv = Math.max(min, Math.min(max, x)); setMine(nv); ctl(k, nv); };
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    const now = performance.now(); if (now - tap.current < 300) { set(def); tap.current = 0; return; } tap.current = now;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, start: vertical ? e.clientY : e.clientX, v0: v };
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current, el = box.current; if (!d || d.id !== e.pointerId || !el) return;
    const r = el.getBoundingClientRect(), span = vertical ? r.height : r.width, delta = ((vertical ? d.start - e.clientY : e.clientX - d.start) / span) * (max - min);
    set(d.v0 + delta);
  };
  const up = () => { drag.current = null; };
  const key = (e: React.KeyboardEvent) => { const st = (max - min) / 50; if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); set(v + st); } if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); set(v - st); } };
  return (
    <div className={'fader' + (vertical ? ' v' : ' h') + (owned ? ' owned' : '')} style={color ? { ['--c' as string]: color } : undefined}>
      <div ref={box} className="track" role="slider" tabIndex={0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(v * 100) / 100}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}>
        <div className="fill" style={vertical ? { height: frac * 100 + '%' } : { width: frac * 100 + '%' }} />
        <div className="cap" style={vertical ? { bottom: `calc(${frac * 100}% - 14px)` } : { left: `calc(${frac * 100}% - 14px)` }} />
        {def > min && def < max && <div className="mid" style={vertical ? { bottom: ((def - min) / (max - min)) * 100 + '%' } : { left: ((def - min) / (max - min)) * 100 + '%' }} />}
      </div>
      <span className="lbl">{label}</span>
    </div>
  );
}

/* ---------- a deck ---------- */
function DeckPanel({ d, k, recvAt, wave, press, ctl, shown }: { d: DeckId; k: DeckLive; recvAt: number; wave?: Wave & { bytes: Uint8Array }; press: Press; ctl: Ctl; shown: Shown }) {
  const cv = useRef<HTMLCanvasElement>(null), padT = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const kRef = useRef(k), atRef = useRef(recvAt); kRef.current = k; atRef.current = recvAt;
  const pos = () => { const x = kRef.current; return x.on ? Math.min(x.len, x.pos + (performance.now() - atRef.current) / 1000 * (1 + x.tempo / 100)) : x.pos; };
  const [, force] = useState(0);
  // The waveform and the playhead, drawn every frame from the last report and the time since.
  useEffect(() => {
    let raf = 0, last = 0;
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw); const c = cv.current; if (!c) return;
      if (t - last > 500) { last = t; force((n) => n + 1); } // the clock text
      const w = c.clientWidth, h = c.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
      if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      const x = kRef.current, css = getComputedStyle(c), col = css.getPropertyValue('--c').trim() || '#4285f4', ink = css.getPropertyValue('--ink').trim() || '#fff';
      if (wave && wave.n) {
        for (let i = 0; i < w; i++) {
          const j = Math.min(wave.n - 1, Math.floor(i / w * wave.n)) * 3, lo = wave.bytes[j], hi = Math.max(wave.bytes[j + 1], wave.bytes[j + 2]);
          g.globalAlpha = 0.55; g.fillStyle = col; const y = Math.max(lo, hi) / 255 * h * 0.95; g.fillRect(i, h / 2 - y / 2, 1, y);
          g.globalAlpha = 0.9; g.fillStyle = ink; const y2 = hi / 255 * h * 0.5; g.fillRect(i, h / 2 - y2 / 2, 1, y2);
        }
        g.globalAlpha = 1;
      }
      if (x.len > 0) {
        g.fillStyle = '#ffb300'; g.fillRect(x.cue / x.len * w - 1, 0, 2, h);
        x.hot.forEach((hc) => { if (hc !== null) { g.fillStyle = '#e8eaed'; g.fillRect(hc / x.len * w - 1, h - 8, 3, 8); } });
        const px = pos() / x.len * w; g.fillStyle = ink; g.fillRect(px - 1.5, 0, 3, h);
        g.globalAlpha = 0.35; g.fillStyle = '#000'; g.fillRect(0, 0, px, h); g.globalAlpha = 1;
      }
    };
    raf = requestAnimationFrame(draw); return () => cancelAnimationFrame(raf);
  }, [wave]);
  const seek = (e: RPointerEvent<HTMLCanvasElement>) => { const r = e.currentTarget.getBoundingClientRect(); void press({ action: 'seek', deck: d, value: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) }); };
  const padDown = (i: number) => { padT.current[i] = setTimeout(() => { delete padT.current[i]; void press({ action: 'hotclear', deck: d, value: i + 1 }); }, 650); };
  const padUp = (i: number) => { const t = padT.current[i]; if (t === undefined) return; clearTimeout(t); delete padT.current[i]; void press({ action: 'hot', deck: d, value: i + 1 }); };
  const D = d.toUpperCase(), left = k.wrap ? null : k.len - pos();
  return (
    <section className={'deck d' + d} aria-label={'Deck ' + D}>
      <div className="dh">
        <span className="tag">{D}</span>
        <p className="song">{k.ready ? k.name || 'Untitled' : 'Empty: load a song from the Library tab'}</p>
        <p className="meta"><b>{k.ready ? k.now.toFixed(1) : '--'}</b> BPM{k.synced ? ' · sync' : ''}{left !== null && k.ready ? ' · −' + mmss(left) : ''}</p>
      </div>
      <canvas ref={cv} className="wave" onPointerDown={seek} aria-label={'Deck ' + D + ' waveform: tap to jump'} />
      <div className="lvl" aria-hidden="true"><i style={{ width: Math.min(100, k.lvl * 100) + '%' }} /></div>
      <div className="btns">
        <button className={'play' + (k.on ? ' on' : '')} disabled={!k.ready} onClick={() => void press({ action: 'play', deck: d, value: k.on ? 0 : 1 })}>{k.on ? 'Pause' : 'Play'}</button>
        <button disabled={!k.ready} onClick={() => void press({ action: 'cue', deck: d })}>Cue</button>
        <button className={k.synced ? 'lit' : ''} disabled={!k.ready} onClick={() => void press({ action: 'sync', deck: d })}>Sync</button>
        <button className={k.loop ? 'lit' : ''} disabled={!k.ready} onClick={() => void press({ action: 'loop', deck: d, value: k.loop ? 0 : 1 })}>Loop {k.beats}</button>
        <button disabled={!k.ready} aria-label="Halve the loop" onClick={() => void press({ action: 'loopsize', deck: d, value: Math.max(0.25, k.beats / 2) })}>½</button>
        <button disabled={!k.ready} aria-label="Double the loop" onClick={() => void press({ action: 'loopsize', deck: d, value: Math.min(32, k.beats * 2) })}>×2</button>
      </div>
      <div className="pads" role="group" aria-label="Hot cues: tap to jump or set, hold to clear">
        {k.hot.map((h, i) => (
          <button key={i} className={h !== null ? 'set' : ''} disabled={!k.ready} onPointerDown={() => padDown(i)} onPointerUp={() => padUp(i)} onPointerCancel={() => { clearTimeout(padT.current[i]); delete padT.current[i]; }}
            onContextMenu={(e) => e.preventDefault()}>{i + 1}</button>
        ))}
      </div>
      <Fader label={'Tempo ' + (k.tempo > 0 ? '+' : '') + k.tempo.toFixed(1) + '%'} k={d + '.tempo'} value={k.tempo} min={-8} max={8} def={0} ctl={ctl} shown={shown} vertical={false} owned={k.owned.includes('tempo')} />
    </section>
  );
}

function Mixer({ live, ctl, shown, decks }: { live: Live; ctl: Ctl; shown: Shown; decks: DeckId[] }) {
  return (
    <section className="mixer" aria-label="Mixer">
      <div className="chans">
        {decks.map((d) => {
          const k = live[d];
          return (
            <div key={d} className={'chan d' + d}>
              <Fader label="Hi" k={d + '.hi'} value={k.hi} def={0.5} ctl={ctl} shown={shown} owned={k.owned.includes('hi')} />
              <Fader label="Mid" k={d + '.mid'} value={k.mid} def={0.5} ctl={ctl} shown={shown} owned={k.owned.includes('mid')} />
              <Fader label="Low" k={d + '.low'} value={k.low} def={0.5} ctl={ctl} shown={shown} owned={k.owned.includes('low')} />
              <Fader label="Filter" k={d + '.filter'} value={k.filter} def={0.5} ctl={ctl} shown={shown} owned={k.owned.includes('filter')} />
              <Fader label={'Vol ' + d.toUpperCase()} k={d + '.vol'} value={k.vol} def={0.85} ctl={ctl} shown={shown} owned={k.owned.includes('vol')} />
            </div>
          );
        })}
      </div>
      <Fader label="Crossfader" k="xf" value={live.xf} def={0.5} ctl={ctl} shown={shown} vertical={false} />
      <Fader label={'Master ' + Math.round(live.master * 100) + '%'} k="master" value={live.master} def={0.8} ctl={ctl} shown={shown} vertical={false} />
    </section>
  );
}

function Prompt({ live, press }: { live: Live; press: Press }) {
  const [text, setText] = useState('');
  return (
    <section className="prompt">
      {live.ai && <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) { void press({ action: 'say', arg: text.trim() }); setText(''); } }}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder='Type a vibe: "slow sunset blend into B"' aria-label="Prompt for the AI" enterKeyHint="send" />
        <button type="submit" disabled={!text.trim()}>Send</button>
      </form>}
      <div className="row">
        <button onClick={() => void press({ action: 'automix' })}>Auto mix</button>
        <button className="go" disabled={live.plan !== 'waiting'} onClick={() => void press({ action: 'go' })}>Go</button>
        <button disabled={!live.plan} onClick={() => void press({ action: 'stop' })}>Stop plan</button>
      </div>
      {(live.job || live.say) && <p className="dim say">{live.job ? live.job.who + ': ' + (live.job.say || live.job.text) + ' (' + live.job.stage + ')' : live.say}</p>}
    </section>
  );
}

function Library({ live, ask, press }: { live: Live; ask: <R>(m: string, p?: unknown) => Promise<R>; press: Press }) {
  const [q, setQ] = useState(''), [res, setRes] = useState<{ songs: (Song & { duration?: number | null; folder?: string })[]; total: number } | null>(null), [err, setErr] = useState('');
  useEffect(() => {
    const t = setTimeout(() => { ask<{ songs: Song[]; total: number }>('songs', { q, limit: 80 }).then((r) => { setRes(r); setErr(''); }, (e: Error) => setErr(e.message)); }, 250);
    return () => clearTimeout(t);
  }, [q, ask]);
  return (
    <section className="lib">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search artist, title or folder" aria-label="Search songs" autoFocus />
      {err && <p className="lost">{err}</p>}
      {res && <p className="dim">{res.total} {res.total === 1 ? 'song' : 'songs'}{res.total > res.songs.length ? ', showing ' + res.songs.length : ''}</p>}
      <ul>
        {res?.songs.map((s) => (
          <li key={s.id}>
            <div><b>{s.title}</b><span className="dim">{s.artist}{s.bpm ? ' · ' + Math.round(s.bpm) + ' BPM' : ''}{s.duration ? ' · ' + mmss(s.duration) : ''}</span></div>
            {(['a', 'b'] as DeckId[]).map((d) => <button key={d} className={'d' + d} disabled={live[d].on} title={live[d].on ? 'Deck ' + d.toUpperCase() + ' is playing' : ''} onClick={() => void press({ action: 'load', deck: d, key: s.id })}>{d.toUpperCase()}</button>)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Pilot({ live, press }: { live: Live; press: Press }) {
  const p = live.pilot, [set, setSet] = useState(live.set || live.sets[0] || '');
  const name = (s: Song | null) => (s ? (s.artist ? s.artist + ' - ' : '') + s.title : '');
  if (!p) return (
    <section className="card">
      <p>Autopilot is off.</p>
      {live.sets.length ? <>
        <label className="ph">Set <select value={set} onChange={(e) => setSet(e.target.value)}>{live.sets.map((s) => <option key={s}>{s}</option>)}</select></label>
        <div className="row"><button className="go" onClick={() => void press({ action: 'autopilot', arg: 'start', key: set })}>Start autopilot</button>
          <button onClick={() => void press({ action: 'carryon' })}>Carry on where it was</button></div>
      </> : <p className="dim">There are no sets on the laptop yet.</p>}
    </section>
  );
  return (
    <section className="card">
      <p className="dim">{p.set}{p.section ? ' · ' + p.section : ''}{p.state === 'paused' && !p.speech ? ' · paused' : ''}</p>
      <p className="song">{p.speech ? 'Paused for a speech' : name(p.song) || 'Starting'}</p>
      {p.next && <p className="dim">Next: {name(p.next)}{p.reason ? ' (' + p.reason + ')' : ''}</p>}
      <div className="row">
        {p.speech ? <button className="go" onClick={() => void press({ action: 'resume-music' })}>Bring the music back</button>
          : <button className="stop" onClick={() => void press({ action: 'speech' })}>Pause for a speech</button>}
        {p.state === 'on' ? <button onClick={() => void press({ action: 'autopilot', arg: 'pause' })}>Pause autopilot</button>
          : <button className="go" onClick={() => void press({ action: 'autopilot', arg: 'resume' })}>Resume autopilot</button>}
        <button disabled={p.state !== 'on' || p.speech} onClick={() => void press({ action: 'autopilot', arg: 'next' })}>Next song</button>
        <button onClick={() => void press({ action: 'autopilot', arg: 'stop' })}>Stop autopilot</button>
      </div>
      {p.sections.length > 1 && <><h2>Start a part</h2><div className="grid">{p.sections.filter((x) => x.id !== p.section).map((x) => <button key={x.id} onClick={() => void press({ action: 'autopilot', arg: 'section', key: x.id })}>{x.id}{x.start === 'manual' ? ' ▸' : ''}</button>)}</div></>}
      <h2>Coming up</h2>
      <ol className="queue">
        {p.upcoming.map((u, i) => (
          <li key={u.id + i}>
            <div><b>{u.title}</b><span className="dim">{u.artist}{u.bpm ? ' · ' + Math.round(u.bpm) + ' BPM' : ''} · {u.section}</span></div>
            <button disabled={i === 0} aria-label="Play sooner" onClick={() => void press({ action: 'autopilot', arg: 'move', key: u.id, value: Math.max(0, i - 1) })}>↑</button>
            <button className={u.locked ? 'lit' : ''} onClick={() => void press({ action: 'autopilot', arg: u.locked ? 'unlock' : 'lock', key: u.id })}>{u.locked ? 'Locked' : 'Lock'}</button>
            <button onClick={() => void press({ action: 'autopilot', arg: 'skip', key: u.id })}>Skip</button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function StageTab({ live, press }: { live: Live; press: Press }) {
  const st = live.stage, [text, setText] = useState(st.message), [big, setBig] = useState(st.big);
  return (
    <section className="card">
      <p className="dim">{st.showing === null ? 'No stage screen is open on the laptop.' : 'Showing now: ' + (SCENES[st.showing] || st.showing)}</p>
      <div className="grid">
        <button aria-pressed={st.choice === 'auto'} onClick={() => void press({ action: 'stage', arg: 'auto' })}>Auto</button>
        {st.available.map((n) => <button key={n} aria-pressed={st.choice === n} onClick={() => void press({ action: 'stage', arg: 'scene', key: n })}>{SCENES[n] || n}</button>)}
        <button aria-pressed={st.choice === 'off'} onClick={() => void press({ action: 'stage', arg: 'off' })}>Off</button>
        <button className="go" onClick={() => void press({ action: 'stage', arg: 'drop' })}>Drop!</button>
      </div>
      <h2>Message</h2>
      <textarea rows={3} maxLength={280} value={text} onChange={(e) => setText(e.target.value)} placeholder="A message for the crowd" />
      <div className="chips">{READY.map((t) => <button key={t} onClick={() => setText(t)}>{t}</button>)}</div>
      <div className="row">
        <div className="seg" role="radiogroup" aria-label="How it shows"><button role="radio" aria-checked={!big} onClick={() => setBig(false)}>Banner</button><button role="radio" aria-checked={big} onClick={() => setBig(true)}>Full screen</button></div>
        <button className="go" disabled={!text.trim()} onClick={() => void press({ action: 'stage', arg: 'message', key: text.trim(), value: big ? 1 : 0 })}>Show</button>
        <button disabled={!st.message} onClick={() => void press({ action: 'stage', arg: 'message', key: '' })}>Take down</button>
      </div>
      <h2>Check-in wall</h2>
      <div className="row">
        <button aria-pressed={st.rail.on} onClick={() => void press({ action: 'stage', arg: 'rail', key: st.rail.on ? 'off' : 'on' })}>{st.rail.on ? 'On: turn off' : 'Off: turn on'}</button>
        <div className="seg" role="radiogroup" aria-label="Side">
          {(['left', 'right'] as const).map((s) => <button key={s} role="radio" aria-checked={st.rail.side === s} onClick={() => void press({ action: 'stage', arg: 'rail', key: s })}>{s === 'left' ? 'Left' : 'Right'}</button>)}
        </div>
        <div className="seg" role="radiogroup" aria-label="Width">
          {[0.2, 0.3, 0.4].map((w) => <button key={w} role="radio" aria-checked={Math.abs(st.rail.width - w) < 0.01} onClick={() => void press({ action: 'stage', arg: 'rail', key: st.rail.on ? 'on' : 'off', value: w })}>{w * 100}%</button>)}
        </div>
      </div>
    </section>
  );
}

function Crowd({ live, press }: { live: Live; press: Press }) {
  if (!live.crowd) return <section className="card"><p>Phone voting is off on the laptop. Start VibeDJ with --crowd-cloud.</p></section>;
  const p = live.crowd.poll, total = p ? p.counts.reduce((a, b) => a + b, 0) : 0;
  return (
    <section className="card">
      {p?.running ? <button className="stop big" onClick={() => void press({ action: 'vote', arg: 'close' })}>End the vote now</button>
        : <div className="row">{[30, 45, 60].map((s) => <button key={s} className="go" onClick={() => void press({ action: 'vote', arg: 'open', value: s })}>Open a vote, {s}s</button>)}</div>}
      {p && <ul className="poll">{p.labels.map((l, i) => (
        <li key={l} className={!p.running && p.winner === i ? 'won' : ''}><span>{l}</span><i style={{ width: (total ? p.counts[i] / total * 100 : 0) + '%' }} /><b>{p.counts[i]}</b></li>
      ))}</ul>}
      {p && <p className="dim">{p.running ? 'Open: ' + total + ' votes so far' : p.winner >= 0 ? 'Closed: ' + p.labels[p.winner] + ' won' : 'Closed: nobody voted'}</p>}
    </section>
  );
}

function WallTab({ ask, press, tick }: { ask: <R>(m: string, p?: unknown) => Promise<R>; press: Press; tick: number }) {
  const [w, setW] = useState<{ enabled: boolean; people?: Person[]; total?: number } | null>(null), [err, setErr] = useState('');
  useEffect(() => { ask<{ enabled: boolean; people?: Person[]; total?: number }>('checkins').then((r) => { setW(r); setErr(''); }, (e: Error) => setErr(e.message)); }, [ask, tick]);
  const people = useMemo(() => [...(w?.people || [])].reverse(), [w]);
  if (err) return <section className="card"><p className="lost">{err}</p></section>;
  if (!w) return <section className="card"><p className="dim">Loading…</p></section>;
  if (!w.enabled) return <section className="card"><p>The check-in wall is off. Start VibeDJ with --checkin, and set CHECKIN_KEYS on the cloud service.</p></section>;
  return (
    <section className="card">
      <p className="song">{w.total} in the room</p>
      <p className="dim">Take a name off the stage screen if it is wrong or someone asks. They still count.</p>
      <ul className="names">{people.map((p) => (
        <li key={p.id}><span>{p.name}</span><span className="dim">{new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          <button onClick={() => void press({ action: 'hide', key: p.id })}>Hide</button></li>
      ))}</ul>
    </section>
  );
}
