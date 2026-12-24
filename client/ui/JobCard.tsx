// The progress card: what was asked, each real stage of it, and the plan on a beat timeline.
// The console shows live jobs in it, and the website shows an example.
'use client';
import { useEffect, useRef, useState } from 'react';
import type { Job } from '../engine/bus';
import type { Step } from '../engine/types';
import { describe } from '../engine/brain';
import './hud.css';

type Lane = 'a' | 'x' | 'b';
const laneOf = (s: Step): Lane => (s.key === 'xf' ? 'x' : (s.deck || (s.key || 'a')[0]) as Lane);

/** Puts steps that overlap on separate rows, at most three to a lane. */
function rows(steps: Step[], beats: number): { s: Step; i: number; row: number }[][] {
  const lanes: Record<Lane, { s: Step; i: number; row: number }[]> = { a: [], x: [], b: [] }, gap = beats / 40;
  const ends: Record<Lane, number[]> = { a: [], x: [], b: [] };
  steps.forEach((s, i) => {
    const l = laneOf(s), e = ends[l]; let row = e.findIndex((v) => v <= s.beat);
    if (row < 0) row = Math.min(e.length, 2);
    e[row] = s.beat + Math.max(s.over ?? 0, gap); lanes[l].push({ s, i, row });
  });
  return [lanes.a, lanes.x, lanes.b];
}

export function Timeline({ steps, beats, now }: { steps: Step[]; beats: number; now: number }) {
  const n = Math.max(beats, 4), pct = (v: number) => (v / n) * 100 + '%';
  const every = n > 128 ? 32 : n > 64 ? 16 : n > 24 ? 8 : 4;
  return (
    <div className="tl" aria-hidden="true">
      {rows(steps, n).map((lane, l) => (
        <div className={'lane l' + 'axb'[l]} key={l} style={{ '--rows': Math.max(1, ...lane.map((o) => o.row + 1)) } as React.CSSProperties}>
          <span>{['A', 'Mix', 'B'][l]}</span>
          <div className="track">
            {Array.from({ length: Math.floor(n / every) }, (_, i) => <i className="bar" key={i} style={{ left: pct((i + 1) * every) }} />)}
            {lane.map(({ s, i, row }) => {
              const w = s.over ?? 0, on = now >= s.beat && now < s.beat + Math.max(w, 1), past = now >= s.beat + Math.max(w, 1);
              return <b key={i} title={describe(s)} className={(w ? 'move' : 'hit') + (on ? ' on' : past ? ' past' : '')} style={{ left: pct(Math.min(s.beat, n)), width: w ? pct(w) : undefined, top: row * 9 + 3 }} />;
            })}
          </div>
        </div>
      ))}
      <div className="head" />
    </div>
  );
}

export function JobCard({ job, beat, onClose }: { job: Job; beat: () => number; onClose?: () => void }) {
  const box = useRef<HTMLDivElement>(null), clock = useRef<HTMLSpanElement>(null), [now, setNow] = useState(0), [slow, setSlow] = useState(false);
  const { stage, steps, beats } = job, asking = stage === 'asking', playing = stage === 'playing';
  useEffect(() => {
    setSlow(false); if (!asking && !playing) return;
    let id = 0, last = -1;
    const frame = () => {
      id = requestAnimationFrame(frame);
      if (asking) { const s = (performance.now() - job.t0) / 1000; if (clock.current) clock.current.textContent = s.toFixed(1) + ' s'; if (s > 12) setSlow(true); return; }
      const b = Math.max(0, Math.min(beats, beat()));
      box.current?.style.setProperty('--at', String(beats ? b / beats : 0));
      const whole = Math.floor(b); if (whole !== last) { last = whole; setNow(whole); }
    };
    frame(); return () => cancelAnimationFrame(id);
  }, [asking, playing, job.id, job.t0, beats, beat]);
  useEffect(() => { if (!playing) setNow(stage === 'done' ? beats + 9 : 0); }, [playing, stage, beats]);

  // The step under way, or the next one.
  const doing = steps.filter((s) => s.beat <= now && now < s.beat + Math.max(s.over ?? 0, 2)).pop(), next = steps.find((s) => s.beat > now);
  const ai = job.who !== 'Auto mix' && job.who !== 'Your agent';
  const planned = stage === 'ready' || playing || stage === 'done' || (stage === 'stopped' && steps.length > 0);
  const mark = (state: 'ok' | 'now' | 'wait' | 'bad') => <span className={'mk ' + state}>{state === 'ok' ? '✓' : state === 'bad' ? '!' : ''}</span>;
  return (
    <section ref={box} className={'job s-' + stage} aria-label={job.who + ' progress'}>
      <header>
        <strong>{job.who}</strong>
        <em>{{ asking: 'Planning', ready: job.go && steps.length ? 'Ready' : 'Starting', playing: beats ? 'Beat ' + Math.min(now + 1, Math.ceil(beats)) + ' of ' + Math.ceil(beats) : 'Playing', done: 'Done', stopped: 'Stopped', failed: 'No plan' }[stage]}</em>
        {onClose && !asking && !playing && stage !== 'ready' && <button className="x" onClick={onClose} aria-label="Close">×</button>}
      </header>
      <p className="ask">{job.text}</p>
      {ai && (
        <ol className="stages">
          <li>{mark('ok')}Read both decks</li>
          <li className={asking ? 'live' : ''}>{mark(asking ? 'now' : planned ? 'ok' : 'bad')}{asking ? <>Waiting for {job.who} <span className="sec" ref={clock}>0.0 s</span></> : planned ? 'Got a plan of ' + steps.length + (steps.length === 1 ? ' step' : ' steps') + (job.took ? ' in ' + (job.took / 1000).toFixed(1) + ' s' : '') : stage === 'stopped' ? 'Cancelled' : 'No plan arrived'}</li>
          <li className={playing || stage === 'ready' ? 'live' : ''}>{mark(stage === 'done' ? 'ok' : playing || stage === 'ready' ? 'now' : 'wait')}{stage === 'ready' ? 'Waiting for your Go' : 'Play it on the beat'}</li>
        </ol>
      )}
      {asking && <div className="scan" />}
      {slow && asking && <p className="hint">Slower than usual. Nothing changes until the plan arrives, so keep mixing.</p>}
      {steps.length > 0 && <Timeline steps={steps} beats={beats} now={stage === 'ready' ? -1 : now} />}
      {playing && <p className="step">{doing ? describe(doing) : next ? 'Next, on beat ' + (Math.floor(next.beat) + 1) + ': ' + describe(next) : 'Finishing'}</p>}
      {!playing && !asking && (job.error || job.say) && <p className="step">{job.error || job.say}</p>}
      {(asking || stage === 'ready' || playing || stage === 'failed') && (
        <div className="acts">
          {asking && job.cancel && <button onClick={job.cancel}>Cancel</button>}
          {stage === 'ready' && job.go && <button className="go" onClick={job.go}>Go <kbd>Space</kbd></button>}
          {(stage === 'ready' || playing) && job.stop && <button onClick={job.stop}>Stop <kbd>Esc</kbd></button>}
          {stage === 'failed' && job.retry && <button className="go" onClick={job.retry}>Try again</button>}
        </div>
      )}
    </section>
  );
}
