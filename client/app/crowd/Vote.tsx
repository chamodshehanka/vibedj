// The page the audience opens on their phones, from the QR code on the stage screen.
// It can only read the poll, vote and send emoji reactions.
'use client';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { applyCss, current, type Theme } from '../../engine/themes';
import type { CrowdPoll } from '../../engine/stage-feed';

async function call<R>(path: string, body?: unknown): Promise<R> {
  const r = await fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json', 'x-vibedj-crowd': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || 'Try again');
  return j as R;
}
const message = (e: unknown) => (e instanceof Error ? e.message : 'Try again');

export function Vote() {
  const [theme, setTheme] = useState<Theme | null>(null);
  const [poll, setPoll] = useState<CrowdPoll | null>(null);
  const [emojis, setEmojis] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [now, setNow] = useState(0);
  const ends = useRef(0), offline = useRef(false);

  const take = useCallback((p: CrowdPoll) => { ends.current = Date.now() + p.endsIn * 1000; setNow(Date.now()); setPoll(p); }, []);
  const refresh = useCallback(async () => {
    try {
      const r = await call<{ poll: CrowdPoll; emojis: string[] }>('/api/crowd/state');
      setEmojis((e) => (e.length ? e : r.emojis)); take(r.poll);
      if (offline.current) { offline.current = false; setNote('Connected again.'); }
      return r.poll.running;
    } catch { offline.current = true; setNote('Lost the connection. Trying again.'); return false; }
  }, [take]);

  useEffect(() => { const t = current(); applyCss(t); setTheme(t); }, []);
  useEffect(() => {
    // Ask often while a vote is open and less often between votes. The random part spreads a full hall out.
    let timer: ReturnType<typeof setTimeout>, stopped = false;
    const loop = async () => {
      const running = document.visibilityState === 'hidden' ? false : await refresh();
      if (!stopped) timer = setTimeout(loop, (running ? 2000 : 3500) + Math.random() * 1000);
    };
    void loop();
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { stopped = true; clearTimeout(timer); clearInterval(clock); };
  }, [refresh]);

  const vote = async (i: number) => {
    if (!poll?.running) return;
    try { take(await call<CrowdPoll>('/api/crowd/vote', { id: poll.id, choice: i })); setNote('Voted for ' + poll.labels[i] + '.'); navigator.vibrate?.(20); }
    catch (e) { setNote(message(e)); void refresh(); }
  };
  const react = async (i: number, b: HTMLButtonElement) => {
    b.animate?.([{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 250 });
    try { await call('/api/crowd/react', { emoji: i }); setNote('Sent ' + emojis[i] + ' to the big screen.'); navigator.vibrate?.(10); }
    catch (e) { setNote(message(e) === 'slow down' ? 'One at a time, try again in a moment.' : message(e)); }
  };

  const palette = theme?.palette || ['#ff8a33', '#5b9aff', '#46d17c', '#ff5a4a'];
  const open = poll && poll.labels.length ? poll : null;
  const total = open ? open.counts.reduce((a, b) => a + b, 0) : 0;
  const left = Math.max(0, Math.ceil((ends.current - now) / 1000));
  const heading = !open ? 'No vote right now' : open.running ? 'What should the DJ do next?' : open.winner >= 0 ? 'The crowd picked ' + open.labels[open.winner] : 'Vote closed';
  const detail = !open ? 'When the DJ opens a vote, the choices appear here.'
    : open.running ? `${left} seconds left. ${open.voted >= 0 ? 'Tap another to change your vote.' : 'Tap one.'}`
    : `${total} ${total === 1 ? 'vote' : 'votes'}. Watch the big screen.`;

  return (
    <main>
      <header>
        {theme?.logo && <img id="logo" src={theme.logo} alt="" />}
        <div><h1 id="title">{theme?.event?.title || 'VibeDJ'}</h1><p className="dim">You pick the vibe. The DJ plays it.</p></div>
      </header>
      <section id="poll">
        <h2 id="ph" aria-live="polite">{heading}</h2>
        <p className="dim" id="pt">{detail}</p>
        <div id="opts">
          {open?.labels.map((label, i) => {
            const share = total ? open.counts[i] / total : 0, mine = open.voted === i;
            return (
              <button key={open.id + '-' + i} className={mine ? 'opt mine' : 'opt'} style={{ '--c': palette[i % palette.length] } as CSSProperties} disabled={!open.running} aria-pressed={mine} onClick={() => void vote(i)}>
                <i className="bar" style={{ width: share * 100 + '%' }} /><span>{label}</span><span>{total ? Math.round(share * 100) + '%' : ''}</span>
              </button>
            );
          })}
        </div>
      </section>
      <section>
        <h2>Send a reaction</h2>
        <div id="react" role="group" aria-label="Reactions">
          {emojis.map((e, i) => <button key={e} aria-label={'Send ' + e} onClick={(ev) => void react(i, ev.currentTarget)}>{e}</button>)}
        </div>
      </section>
      <p id="note" className="dim" role="status">{note}</p>
    </main>
  );
}
