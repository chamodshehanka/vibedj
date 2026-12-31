// The stage screen's controls: what it shows now, which scene to show, what auto mode goes through, and a message.
'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { bus, type StageView } from '../engine/bus';
import type { VisualName } from '../engine/visual-names';

/** Names people read; the keys are what the stage screen's number keys pick. */
export const SCENE: Record<VisualName, string> = {
  lasers: 'Lasers', tunnel: 'Tunnel', core: 'Crystal', city: 'City', symbols: 'Symbols', landmarks: 'Landmarks', wildlife: 'Elephants and peacocks', surf: 'Surf', food: 'Sushi and salads', island: 'Island Run', comic: 'Island Run, comic',
};
const EVERY = [4, 8, 16, 32, 64];
/** Messages hosts often need, to fill in with one click. */
const READY = ['Welcome! The show starts soon', 'Lunch is served', 'Back in 10 minutes', 'Please take your seats', 'Thank you for coming!'];

export function stageLabel(v: StageView | null): string {
  if (!v) return 'Stage';
  if (v.choice === 'off') return 'Stage: off';
  const now = v.showing && v.showing !== 'off' ? SCENE[v.showing] : null;
  return v.choice === 'auto' ? 'Stage: auto' + (now ? ' · ' + now : '') : 'Stage: ' + SCENE[v.choice];
}

export function StageCard() {
  const v = useSyncExternalStore(bus.on, bus.stage, () => null);
  const [text, setText] = useState(''), [big, setBig] = useState(false);
  // Start from what is up now, so a message can be changed rather than typed again.
  useEffect(() => { if (v?.message) { setText(v.message); setBig(v.big); } }, [v?.message, v?.big]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return null;
  const toggle = (n: VisualName) => { const on = v.auto.includes(n); const list = on ? v.auto.filter((x) => x !== n) : v.available.filter((x) => x === n || v.auto.includes(x)); if (list.length) v.act.auto(list); };
  const ownList = v.auto.join() !== v.themeAuto.join();
  return (
    <div className="stagecard">
      <p className="now" role="status">
        {v.showing === null ? <>No stage screen is open. <button className="link" onClick={v.act.open}>Open it</button></>
          : v.showing === 'off' ? 'The stage screen shows only the words, with no visuals.'
            : <>Showing now: <strong>{SCENE[v.showing]}</strong>{v.choice === 'auto' ? ', changing every ' + v.every + ' bars and on each drop' : ''}</>}
      </p>
      <div className="row2"><button onClick={v.act.open}>Open stage screen</button><button onClick={v.act.drop} title="Fire the drop on the stage screen now">Drop</button></div>

      <h3 id="pickh">Show</h3>
      <div className="pick" role="group" aria-labelledby="pickh">
        <button aria-pressed={v.choice === 'auto'} onClick={() => v.act.choose('auto')}>Auto</button>
        {v.available.map((n) => (
          <button key={n} aria-pressed={v.choice === n} onClick={() => v.act.choose(n)}>
            {v.showing === n && <span className="live" aria-label="on screen now" />}{SCENE[n]}
          </button>
        ))}
        <button aria-pressed={v.choice === 'off'} onClick={() => v.act.choose('off')}>Off</button>
      </div>

      <h3 id="autoh">Auto goes through</h3>
      <div className="pick" role="group" aria-labelledby="autoh">
        {v.available.map((n) => <label key={n} className="tick"><input type="checkbox" checked={v.auto.includes(n)} onChange={() => toggle(n)} disabled={v.auto.length === 1 && v.auto.includes(n)} /> {SCENE[n]}</label>)}
      </div>
      <div className="row2">
        <label className="ph">Change every <select value={v.every} onChange={(e) => v.act.every(Number(e.target.value))}>{EVERY.map((n) => <option key={n} value={n}>{n} bars</option>)}</select></label>
        {ownList && <button className="link" onClick={() => v.act.auto(v.themeAuto)}>Use the theme&apos;s list</button>}
      </div>

      <h3><label htmlFor="msg">Message on the screen</label></h3>
      <textarea id="msg" rows={3} maxLength={280} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message for the crowd" />
      <div className="ready">{READY.map((t) => <button key={t} onClick={() => setText(t)}>{t}</button>)}</div>
      <div className="row2">
        <div role="radiogroup" aria-label="How it shows" className="seg">
          <button role="radio" aria-checked={!big} onClick={() => setBig(false)}>Banner</button>
          <button role="radio" aria-checked={big} onClick={() => setBig(true)}>Full screen</button>
        </div>
        <button className="go" disabled={!text.trim()} onClick={() => v.act.message(text, big)}>Show</button>
        <button disabled={!v.message} onClick={() => { v.act.message('', false); }}>Take down</button>
      </div>
      {v.message && <p className="up">Up now{v.big ? ', full screen' : ''}: {v.message}</p>}

      <h3 id="wallh">Check-in wall</h3>
      <p className="now">{v.checkins.on
        ? <>{v.checkins.total} checked in{v.checkins.latest.length ? <>, latest: {v.checkins.latest.join(', ')}</> : ''}.</>
        : 'Names appear here when the registration desk checks people in through your cloud service (vibedj --checkin).'}</p>
      <div className="row2">
        <label className="tick"><input type="checkbox" checked={v.rail.on} onChange={(e) => v.act.rail({ on: e.target.checked })} /> Show beside the visuals</label>
        <div role="radiogroup" aria-label="Which side" className="seg">
          <button role="radio" aria-checked={v.rail.side === 'left'} onClick={() => v.act.rail({ side: 'left' })}>Left</button>
          <button role="radio" aria-checked={v.rail.side === 'right'} onClick={() => v.act.rail({ side: 'right' })}>Right</button>
        </div>
        <label className="ph">Width <select value={Math.round(v.rail.width * 100)} onChange={(e) => v.act.rail({ width: Number(e.target.value) / 100 })}>{[20, 25, 30, 35, 40].map((n) => <option key={n} value={n}>{n}%</option>)}</select></label>
      </div>
    </div>
  );
}
