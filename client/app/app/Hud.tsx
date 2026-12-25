// The panel beside the 3D console: the move in progress, messages, ideas and what was asked tonight.
// It has its own column so nothing covers the decks. On a narrow window, or when hidden, only news shows, over the console.
'use client';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { bus, type Job, type Toast } from '../../engine/bus';
import { JobCard } from '../../ui/JobCard';
import { PilotCard } from '../../ui/PilotCard';

const none: Toast[] = [];
const IDEAS = ['Build tension for 16 beats, then drop into the other deck', 'Slow, dreamy blend into the other deck over 64 beats', 'Cut the bass for 8 beats, then bring it back', 'Get a drop ready on my go'];

function Note({ t }: { t: Toast }) {
  const [off, setOff] = useState(false), [over, setOver] = useState(false), ms = t.ms ?? (t.kind === 'busy' ? 0 : t.kind === 'error' || t.kind === 'warn' ? 9000 : 5000);
  const leave = useCallback(() => { setOff(true); setTimeout(() => { if (bus.toasts().includes(t)) bus.drop(t.id); }, 180); }, [t]);
  useEffect(() => { setOff(false); if (!ms || over) return; const id = setTimeout(leave, ms); return () => clearTimeout(id); }, [t, ms, over, leave]);
  const mark = { ok: 'ok', busy: 'now', error: 'bad', warn: 'warn', info: 'info' }[t.kind];
  return (
    <div className={'toast' + (off ? ' off' : '')} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <span className={'mk ' + mark}>{{ ok: '✓', busy: '', error: '!', warn: '!', info: 'i' }[t.kind]}</span>
      <strong title={t.title}>{t.title}</strong>
      <button className="x" onClick={leave} aria-label="Close message">×</button>
      {t.text && <p>{t.text}</p>}
      {t.action && <button className="act" onClick={() => { leave(); t.action!.run(); }}>{t.action.label}</button>}
    </div>
  );
}

/** Puts words in the prompt box for the DJ to change or send. */
function suggest(text: string) {
  const v = document.getElementById('vibe') as HTMLInputElement; v.value = text; v.focus();
}

export function Hud() {
  const toasts = useSyncExternalStore(bus.on, bus.toasts, () => none), job = useSyncExternalStore(bus.on, bus.job, () => null), pilot = useSyncExternalStore(bus.on, bus.pilot, () => null);
  const [open, setOpen] = useState(true), [past, setPast] = useState<Job[]>([]);
  useEffect(() => { try { if (localStorage.getItem('vibedj.panel') === 'off') setOpen(false); } catch { /* storage blocked */ } }, []);
  const toggle = () => { const v = !open; setOpen(v); try { localStorage.setItem('vibedj.panel', v ? 'on' : 'off'); } catch { /* storage blocked */ } };
  // A finished card moves to the list below by itself. A failed one stays, so its message can be read.
  useEffect(() => {
    if (!job || (job.stage !== 'done' && job.stage !== 'stopped' && job.stage !== 'failed')) return;
    setPast((l) => [job, ...l.filter((o) => o.id !== job.id && o.text !== job.text)].slice(0, 12));
    if (job.stage === 'failed') return;
    const id = setTimeout(() => bus.close(job.id), 6000); return () => clearTimeout(id);
  }, [job]);
  useEffect(() => { document.documentElement.dataset.busy = job?.stage === 'asking' ? 'asking' : ''; }, [job]);
  const older = past.filter((o) => o.id !== job?.id);
  // The line under the prompt box (#say) already reads everything out for screen readers.
  return (
    <aside id="hud" className={open ? 'open' : ''} aria-label="Moves and messages">
      <button id="fold" onClick={toggle} aria-expanded={open} title={open ? 'Hide this panel' : 'Show moves and messages'}>{open ? 'Hide panel' : 'Panel'}</button>
      <div id="toasts">{toasts.map((t) => <Note key={t.id} t={t} />)}</div>
      {pilot && pilot.status.state !== 'off' && <PilotCard v={pilot} />}
      {job && <JobCard key={job.id} job={job} beat={bus.beat} onClose={() => bus.close(job.id)} />}
      <div className="calm">
        {!job && <><h2>Ask for a move</h2><div className="ideas">{IDEAS.map((t) => <button key={t} onClick={() => suggest(t)}>{t}</button>)}</div></>}
        {older.length > 0 && <><h2>Earlier tonight</h2><ul>{older.map((o) => (
          <li key={o.id} className={'s-' + o.stage}><button onClick={() => o.who !== 'Auto mix' && suggest(o.text)} disabled={o.who === 'Auto mix'} title={o.who === 'Auto mix' ? undefined : 'Put this in the prompt box again'}><span>{o.text}</span><small>{o.who}, {{ done: 'done', stopped: 'stopped', failed: 'no plan' }[o.stage as 'done']}</small></button></li>
        ))}</ul></>}
      </div>
    </aside>
  );
}
