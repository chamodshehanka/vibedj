// The autopilot card: what plays, what comes next and when the mix starts, the queue, and what went wrong.
'use client';
import { useState } from 'react';
import type { PilotView } from '../engine/bus';
import './hud.css';

const mmss = (s: number | null) => (s === null ? '' : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'));
const name = (s: { title: string; artist: string }) => (s.artist ? s.artist + ' - ' : '') + s.title;
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function PilotCard({ v }: { v: PilotView }) {
  const s = v.status, [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<number | null>(null);
  const word = v.speech ? 'Paused for a speech' : s.state === 'on' ? 'Playing' : 'Paused, the music keeps playing';
  return (
    <section className={'job pilot s-' + s.state} aria-label="Autopilot">
      <header><strong>Autopilot</strong><span className="sec">{s.set}</span><em>{word}</em></header>
      <p className="now"><small>{s.section}</small>{s.song ? <b>{name(s.song)}</b> : <b>Loading the first song</b>}{v.left !== null && <span className="sec"> {mmss(v.left)} left</span>}</p>
      <p className="nx">{s.next ? <>Next: <b>{name(s.next)}</b>{s.nextSection && s.nextSection !== s.section ? <small> in {s.nextSection}</small> : null}</> : 'Choosing the next song'}
        {v.mixIn !== null && <span className="sec"> · mix in {mmss(v.mixIn)}</span>}</p>
      {v.lean && <p className="hint"><b>Leaning:</b> {v.lean}, for the next songs.</p>}
      {s.transition && <p className="hint">{s.transition}{s.reason ? ' Picked: ' + s.reason + '.' : ''}</p>}
      <div className="btns">
        {s.state === 'on' && !v.speech && <button onClick={() => v.act('pause')} title="Shift+Enter">Pause</button>}
        {(s.state === 'paused' || v.speech) && <button className="go" onClick={() => v.act('resume')} title="Shift+Enter">Resume</button>}
        <button onClick={() => v.act('next')} disabled={s.state !== 'on'}>Next song</button>
        {!v.speech && <button onClick={() => v.act('speech')}>Pause for speech</button>}
        <button className="stop" onClick={() => v.act('takeover')} title="Esc">Take over</button>
      </div>
      {v.upcoming.length > 0 && <>
        <h3>Queue <small>drag to reorder</small></h3>
        <ol className="queue" onDragOver={(e) => e.preventDefault()}>
          {v.upcoming.map((u, i) => (
            <li key={u.song.id} draggable={!u.locked} className={(u.loaded ? 'loaded ' : '') + (over === i && drag ? 'over' : '')}
              onDragStart={(e) => { setDrag(u.song.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnter={() => setOver(i)}
              onDragEnd={() => { setDrag(null); setOver(null); }} onDrop={() => { if (drag && drag !== u.song.id) v.act('move', drag, i); setDrag(null); setOver(null); }}>
              <span className="t" title={u.song.rel}>{name(u.song)}{u.loaded && <small> on the deck</small>}</span>
              <button className="ic" aria-label={(i > 0 ? 'Move up ' : 'First: ') + u.song.title} disabled={i === 0 || u.locked} onClick={() => v.act('move', u.song.id, i - 1)}>↑</button>
              <button className={'ic' + (u.locked ? ' on' : '')} aria-pressed={u.locked} aria-label={(u.locked ? 'Unlock ' : 'Lock in place ') + u.song.title} onClick={() => v.act(u.locked ? 'unlock' : 'lock', u.song.id)}>🔒</button>
              <button className="ic" aria-label={'Skip ' + u.song.title} disabled={u.locked} onClick={() => v.act('skip', u.song.id)}>✕</button>
            </li>
          ))}
        </ol>
      </>}
      {v.incidents.length > 0 && <>
        <h3>Problems and rescues</h3>
        <ul className="inc">{v.incidents.slice(0, 6).map((x) => <li key={x.at + x.text} className={'k-' + x.kind}><span className="sec">{clock(x.at)}</span> {x.text}</li>)}</ul>
      </>}
    </section>
  );
}
