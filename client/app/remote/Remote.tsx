// The event host's phone remote, opened from the QR code in the DJ console. Big buttons for the few things a
// host needs: a pause for a speech, the next song, the next part of the event, and the volume.
'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { applyCss, current, type Theme } from '../../engine/themes';

interface Song { title: string; artist: string }
interface State {
  age: number;
  master: number | null;
  autopilot: null | { state: 'on' | 'paused'; set: string; section: string | null; song: Song | null; next: Song | null; speech?: boolean; sections?: { id: string; start: string }[] };
}

const nonce = () => { const b = new Uint8Array(16); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); };
const name = (s: Song | null) => (s ? (s.artist ? s.artist + ' - ' : '') + s.title : '');

/** The key comes in the address's fragment, which is never sent to a server. It is moved to this tab's storage,
 *  and out of the address bar, so a screenshot of the page doesn't show it. */
function readKey(): string {
  const m = /[#&]k=([0-9a-f]{64})/.exec(location.hash);
  if (m) { try { sessionStorage.setItem('vibedj.remote', m[1]); } catch { /* private mode */ } history.replaceState(null, '', location.pathname); return m[1]; }
  try { return sessionStorage.getItem('vibedj.remote') || ''; } catch { return ''; }
}

export function Remote() {
  const [theme, setTheme] = useState<Theme | null>(null);
  const [st, setSt] = useState<State | null>(null);
  const [lost, setLost] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [vol, setVol] = useState<number | null>(null);
  const [denied, setDenied] = useState(false);
  const key = useRef(''), fails = useRef(0), sliding = useRef(false);

  const call = useCallback(async <R,>(path: string, body?: unknown): Promise<R> => {
    const r = await fetch(path, { cache: 'no-store', method: body ? 'POST' : 'GET', headers: { 'x-vibedj-remote': key.current, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error((j as { error?: string }).error || 'Try again'), { code: r.status });
    return j as R;
  }, []);

  useEffect(() => { const t = current(); applyCss(t); setTheme(t); key.current = readKey(); if (!key.current) setDenied(true); if (!key.current) setLost('This page needs the QR code from the DJ console. Scan it again.'); }, []);
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (key.current && document.visibilityState !== 'hidden') {
        try {
          const s = await call<State>('/api/remote/state'); fails.current = 0; setSt(s); setDenied(false);
          if (!sliding.current && s.master !== null) setVol(s.master);
          setLost(s.age > 6 ? 'The laptop has not reported for ' + Math.round(s.age) + ' seconds. The music may still be playing.' : '');
        } catch (e) {
          fails.current++;
          const code = (e as { code?: number }).code;
          if (code === 403) { setDenied(true); setLost((e as Error).message); }
          else if (fails.current >= 3) setLost(code === 503 ? (e as Error).message : 'Can\u2019t reach the laptop. Check the Wi-Fi; buttons work again once it is back.');
        }
      }
      if (!stop) timer = setTimeout(loop, 1000);
    };
    void loop();
    return () => { stop = true; clearTimeout(timer); };
  }, [call]);

  /** Sends one press. A press that may not have arrived is sent again with the same nonce, so it acts once. */
  const press = async (action: string, label: string, extra: { arg?: string; value?: number } = {}) => {
    const n = nonce(); setBusy(action); setNote('');
    for (let i = 0; i < 3; i++) {
      try { const r = await call<{ msg: string }>('/api/remote/do', { action, nonce: n, ...extra }); setNote(label + ': ' + r.msg); navigator.vibrate?.(20); break; }
      catch (e) { if ((e as { code?: number }).code || i === 2) { setNote(label + ' did not work: ' + (e as Error).message); break; } await new Promise((r) => setTimeout(r, 700)); }
    }
    setBusy('');
  };

  const p = denied ? null : st?.autopilot, speech = !!p?.speech, off = !p;
  const sections = (p?.sections || []).filter((x) => x.id !== p?.section);
  return (
    <main className="remote">
      <header>
        {theme?.logo && <img id="logo" src={theme.logo} alt="" />}
        <div><h1>{theme?.event?.title || 'VibeDJ'}</h1><p className="dim">Host remote</p></div>
      </header>
      {lost && <p className="lost" role="alert">{lost}</p>}
      {!denied && <section className="now" aria-live="polite">
        {off ? <p>Autopilot is off. The DJ is playing, or the set hasn’t started.</p> : <>
          <p className="dim">{p.set}{p.section ? ' · ' + p.section : ''}{p.state === 'paused' && !speech ? ' · autopilot paused' : ''}</p>
          <p className="song">{speech ? 'Paused for a speech' : name(p.song) || 'Starting'}</p>
          {p.next && !speech && <p className="dim">Next: {name(p.next)}</p>}
        </>}
      </section>}
      {speech
        ? <button className="big go" disabled={!!busy || off} onClick={() => void press('resume', 'Music back')}>Bring the music back</button>
        : <button className="big stop" disabled={!!busy || off} onClick={() => void press('speech', 'Pause for a speech')}>Pause for a speech</button>}
      <button className="big" disabled={!!busy || off || speech || p?.state !== 'on'} onClick={() => void press('next', 'Next song')}>Next song</button>
      {sections.length > 0 && <section>
        <h2>Start a part of the event</h2>
        <div className="parts">{sections.map((x) => <button key={x.id} disabled={!!busy || speech} onClick={() => void press('section', 'Start ' + x.id, { arg: x.id })}>{x.id}{x.start === 'manual' ? ' ▸' : ''}</button>)}</div>
      </section>}
      {vol !== null && !denied && <label className="vol">
        <span>Volume <b>{Math.round(vol * 100)}%</b></span>
        <input type="range" min={0} max={100} value={Math.round(vol * 100)} disabled={!!lost}
          onPointerDown={() => { sliding.current = true; }} onChange={(e) => setVol(+e.target.value / 100)}
          onPointerUp={(e) => { sliding.current = false; void press('volume', 'Volume', { value: +e.currentTarget.value / 100 }); }}
          onKeyUp={(e) => void press('volume', 'Volume', { value: +e.currentTarget.value / 100 })} />
      </label>}
      <p className="dim" role="status">{note}</p>
    </main>
  );
}
