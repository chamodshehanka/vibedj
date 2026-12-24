// A live example of the console's progress card. The plans are written by hand; the card is the real one.
'use client';
import { AnimatePresence, motion, useInView, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { Job } from '../engine/bus';
import type { Step } from '../engine/types';
import { JobCard } from './JobCard';

const set = (key: string, beat: number, to: number, over = 0) => ({ do: 'set', key, beat, to, over }) as Step;
const EXAMPLES: { text: string; say: string; beats: number; wait?: boolean; steps: Step[] }[] = [
  { text: 'build tension for 16 beats, then drop into deck B', say: 'Tension builds on A, then B drops.', beats: 20, steps: [
    { do: 'sync', deck: 'b', beat: 0 }, set('a.low', 0, 0, 8), set('a.filter', 0, 0.8, 16), { do: 'loop', deck: 'a', beats: 4, beat: 8 }, { do: 'loop', deck: 'a', beats: 1, beat: 14 },
    { do: 'pad', deck: 'b', pad: 3, beat: 16 }, set('xf', 16, 1), { do: 'pause', deck: 'a', beat: 16 }] },
  { text: 'slow sunset blend into B', say: 'A long, warm blend with the bass swapped halfway.', beats: 32, steps: [
    { do: 'sync', deck: 'b', beat: 0 }, set('b.low', 0, 0), { do: 'play', deck: 'b', beat: 0 }, set('xf', 0, 1, 32), set('a.low', 16, 0, 1), set('b.low', 16, 0.5, 1), set('a.hi', 8, 0.2, 20), { do: 'pause', deck: 'a', beat: 32 }] },
  { text: 'cut the bass, then bring it back on my go', say: 'Bass comes out over 4 beats, then slams back.', beats: 16, wait: true, steps: [
    set('a.low', 0, 0, 4), set('a.filter', 4, 0.7, 8), set('a.low', 12, 0.5), set('a.filter', 12, 0.5)] },
];
const BPM = 150; // a little faster than a real set, so visitors see the whole move

export function PromptDemo() {
  const root = useRef<HTMLDivElement>(null), seen = useInView(root, { margin: '-20% 0px' }), calm = useReducedMotion();
  const [n, setN] = useState(0), [typed, setTyped] = useState(''), [job, setJob] = useState<Job | null>(null), began = useRef(0), auto = useRef(true);
  const beat = useRef(() => ((performance.now() - began.current) / 60000) * BPM).current;

  useEffect(() => {
    if (!seen) return;
    const ex = EXAMPLES[n], timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number, f: () => void) => { timers.push(setTimeout(f, ms)); };
    const base: Job = { id: n + 1, who: 'Gemini', text: ex.text, stage: 'asking', t0: 0, steps: [], beats: 0 };
    if (calm) { setTyped(ex.text); setJob({ ...base, stage: 'done', took: 1800, steps: ex.steps, beats: ex.beats, say: ex.say }); return; }
    setJob(null); setTyped('');
    const each = 28; for (let i = 1; i <= ex.text.length; i++) later(i * each, () => setTyped(ex.text.slice(0, i)));
    const t = ex.text.length * each + 350;
    const play = () => { began.current = performance.now(); setJob({ ...base, stage: 'playing', took: 1800, steps: ex.steps, beats: ex.beats, say: ex.say }); later(ex.beats * 60000 / BPM, () => setJob({ ...base, stage: 'done', took: 1800, steps: ex.steps, beats: ex.beats, say: ex.say })); later(ex.beats * 60000 / BPM + 2600, () => { if (auto.current) setN((n + 1) % EXAMPLES.length); }); };
    later(t, () => { setTyped(''); setJob({ ...base, t0: performance.now() }); });
    later(t + 1800, () => { if (!ex.wait) return play(); let went = false; const go = () => { if (!went) { went = true; play(); } }; setJob({ ...base, stage: 'ready', took: 1800, steps: ex.steps, beats: ex.beats, say: ex.say + ' Press Go.', go }); later(3500, go); });
    return () => timers.forEach(clearTimeout);
  }, [n, seen, calm]);

  return (
    <div className="demo" ref={root}>
      <div className="demo-l">
        <div className="fake" aria-hidden="true"><span>{typed}<i /></span><b>{job?.stage === 'asking' ? 'Wait' : 'Send'}</b></div>
        <div className="picks" role="group" aria-label="Example prompts">
          {EXAMPLES.map((e, i) => <button key={i} aria-pressed={i === n} onClick={() => { auto.current = false; setN(i); }}>{i === n && <motion.span layoutId="pick" className="pickbg" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}<span>{e.text}</span></button>)}
        </div>
        <p className="note">These examples are scripted. In VibeDJ the AI you choose writes the plan from what is on your decks.</p>
      </div>
      <div className="demo-r">
        <AnimatePresence mode="wait">
          {job && <motion.div key={n} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.22 }}><JobCard job={job} beat={beat} /></motion.div>}
        </AnimatePresence>
      </div>
    </div>
  );
}
