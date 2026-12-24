// Moving parts of the website, built on Motion (MIT). Everything is readable without JavaScript and calm with reduced motion.
'use client';
import { motion, useMotionValueEvent, useReducedMotion, useScroll, useSpring, useTransform } from 'motion/react';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';

/** The top bar: floats, hides on the way down and comes back on the way up. */
export function Nav({ children }: { children: ReactNode }) {
  const { scrollY } = useScroll(), [away, setAway] = useState(false), [top, setTop] = useState(true);
  useMotionValueEvent(scrollY, 'change', (y) => { const was = scrollY.getPrevious() ?? 0; setTop(y < 24); setAway(y > 240 && y > was); });
  return <motion.header className={top ? 'nav' : 'nav solid'} animate={{ y: away ? -90 : 0 }} transition={{ duration: 0.25 }} onFocusCapture={() => setAway(false)}>{children}</motion.header>;
}

/** The console picture lies back like a real table and stands up as you scroll. */
export function Tilt({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), calm = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 95%', 'start 25%'] }), p = useSpring(scrollYProgress, { stiffness: 140, damping: 28 });
  const rotateX = useTransform(p, [0, 1], [24, 0]), scale = useTransform(p, [0, 1], [0.94, 1]);
  return <div className="tilt" ref={ref}><motion.div className="shot" style={calm ? undefined : { rotateX, scale }}>{children}</motion.div></div>;
}

/** A card with a soft light that follows the pointer. */
export function Card({ className = '', color, children }: { className?: string; color: string; children: ReactNode }) {
  const move = (e: PointerEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); e.currentTarget.style.setProperty('--x', e.clientX - r.left + 'px'); e.currentTarget.style.setProperty('--y', e.clientY - r.top + 'px'); };
  return <div className={'card ' + className} style={{ '--c': color } as CSSProperties} onPointerMove={move}>{children}</div>;
}

export function Copy({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return <button className="copy" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setOk(true); setTimeout(() => setOk(false), 1600); }); }} aria-live="polite">{ok ? 'Copied' : 'Copy'}</button>;
}

export function Code({ children, copy }: { children: ReactNode; copy: string }) { return <div className="code"><pre>{children}</pre><Copy text={copy} /></div>; }

/** Install steps for each system, opened on the visitor's own. */
export function Install({ version }: { version: string }) {
  const rel = `https://github.com/chamodshehanka/vibedj/releases/download/v${version}/`, tar = (a: string) => { const f = `vibedj_${version}_${a}.tar.gz`; return `curl -LO ${rel}${f}\ntar xzf ${f} vibedj\n./vibedj`; };
  const tabs = [
    { id: 'mac', name: 'Mac, Apple silicon', code: tar('darwin_arm64'), file: `vibedj_${version}_darwin_arm64.tar.gz`, tip: 'For M1 and later.' },
    { id: 'intel', name: 'Mac, Intel', code: tar('darwin_amd64'), file: `vibedj_${version}_darwin_amd64.tar.gz`, tip: 'For Macs from before Apple silicon.' },
    { id: 'win', name: 'Windows', code: `curl.exe -LO ${rel}vibedj_${version}_windows_amd64.zip\ntar -xf vibedj_${version}_windows_amd64.zip\n.\\vibedj.exe`, file: `vibedj_${version}_windows_amd64.zip`, tip: 'Run these in PowerShell or Command Prompt.' },
    { id: 'linux', name: 'Linux', code: tar('linux_amd64'), file: `vibedj_${version}_linux_amd64.tar.gz`, tip: 'For x86-64. An arm64 build is on the Releases page.' },
    { id: 'go', name: 'With Go', code: 'go install github.com/chamodshehanka/vibedj/cmd/vibedj@latest\nvibedj', file: '', tip: 'Needs Go 1.21 or later. It fetches the newer Go it builds with.' },
  ];
  const [at, setAt] = useState('mac'), t = tabs.find((x) => x.id === at)!, list = useRef<HTMLDivElement>(null);
  useEffect(() => { const u = navigator.userAgent; if (/Windows/.test(u)) setAt('win'); else if (/Linux/.test(u) && !/Android/.test(u)) setAt('linux'); }, []);
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault();
    const n = (tabs.findIndex((x) => x.id === at) + d + tabs.length) % tabs.length; setAt(tabs[n].id); (list.current!.children[n] as HTMLElement).focus();
  };
  return (
    <div className="install">
      <div className="tabs" role="tablist" aria-label="Your system" ref={list} onKeyDown={key}>
        {tabs.map((x) => <button key={x.id} id={'tab-' + x.id} role="tab" aria-controls="tabpanel" aria-selected={x.id === at} tabIndex={x.id === at ? 0 : -1} onClick={() => setAt(x.id)}>{x.id === at && <motion.span layoutId="tab" className="tabbg" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}<span>{x.name}</span></button>)}
      </div>
      <div role="tabpanel" id="tabpanel" aria-labelledby={'tab-' + at}>
        <Code copy={t.code}>{t.code}</Code>
        <p className="note">{t.tip} {t.file && <>Or <a href={rel + t.file}>download {t.file}</a>.</>}</p>
      </div>
    </div>
  );
}

const ROWS = ['` 1 2 3 4 5 6 7 8 9 0 - =', 'Q W E R T Y U I O P', 'A S D F G H J K L ;', 'Z X C V B N M , . /'];
const WHAT: Record<string, [string, 'a' | 'b' | 'x']> = {
  '`': ['Headphones, deck A', 'a'], 1: ['Hot cue 1, deck A', 'a'], 2: ['Hot cue 2, deck A', 'a'], 3: ['Hot cue 3, deck A', 'a'], 4: ['Hot cue 4, deck A', 'a'], 5: ['Tempo down, deck A', 'a'], 6: ['Tempo up, deck A', 'a'],
  7: ['Hot cue 1, deck B', 'b'], 8: ['Hot cue 2, deck B', 'b'], 9: ['Hot cue 3, deck B', 'b'], 0: ['Hot cue 4, deck B', 'b'], '-': ['Tempo down, deck B', 'b'], '=': ['Tempo up, deck B', 'b'],
  Q: ['High up, deck A', 'a'], A: ['High down, deck A', 'a'], W: ['Mid up, deck A', 'a'], S: ['Mid down, deck A', 'a'], E: ['Low up, deck A', 'a'], D: ['Low down, deck A', 'a'], R: ['Filter up, deck A', 'a'], F: ['Filter down, deck A', 'a'], T: ['Volume up, deck A', 'a'], G: ['Volume down, deck A', 'a'],
  Y: ['Volume up, deck B', 'b'], H: ['Volume down, deck B', 'b'], U: ['High up, deck B', 'b'], J: ['High down, deck B', 'b'], I: ['Mid up, deck B', 'b'], K: ['Mid down, deck B', 'b'], O: ['Low up, deck B', 'b'], L: ['Low down, deck B', 'b'], P: ['Filter up, deck B', 'b'], ';': ['Filter down, deck B', 'b'],
  Z: ['Cue, deck A', 'a'], X: ['Play, deck A', 'a'], C: ['Sync, deck A', 'a'], V: ['Loop, deck A', 'a'], B: ['Type a prompt', 'x'], N: ['Cue, deck B', 'b'], M: ['Play, deck B', 'b'], ',': ['Sync, deck B', 'b'], '.': ['Loop, deck B', 'b'], '/': ['Headphones, deck B', 'b'],
  Space: ['Go', 'x'], Enter: ['Auto mix', 'x'], Esc: ['Stop the plan', 'x'], '←': ['Crossfader to A', 'x'], '→': ['Crossfader to B', 'x'],
};
const CODES: Record<string, string> = { Space: 'Space', Enter: 'Enter', Escape: 'Esc', ArrowLeft: '←', ArrowRight: '→', Backquote: '`', Minus: '-', Equal: '=', Semicolon: ';', Comma: ',', Period: '.', Slash: '/' };

/** The whole keyboard, coloured by deck. Keys light up when pressed, several at once, as in VibeDJ. */
export function Keyboard() {
  const box = useRef<HTMLDivElement>(null), [down, setDown] = useState<string[]>([]), [over, setOver] = useState('');
  useEffect(() => {
    let near = false; const io = new IntersectionObserver((e) => { near = e[0].isIntersecting; if (!near) setDown([]); }, { threshold: 0.5 }); io.observe(box.current!);
    const name = (e: KeyboardEvent) => CODES[e.code] || e.code.replace(/^(Key|Digit)/, '');
    const press = (e: KeyboardEvent) => { const k = name(e); if (!near || !(k in WHAT) || e.metaKey || e.ctrlKey || e.altKey) return; setDown((d) => (d.includes(k) ? d : [...d, k])); };
    const lift = (e: KeyboardEvent) => { const k = name(e); setDown((d) => d.filter((x) => x !== k)); }, clear = () => setDown([]);
    addEventListener('keydown', press); addEventListener('keyup', lift); addEventListener('blur', clear);
    return () => { io.disconnect(); removeEventListener('keydown', press); removeEventListener('keyup', lift); removeEventListener('blur', clear); };
  }, []);
  const words = down.length ? down.map((k) => WHAT[k][0]).join(' + ') : over ? WHAT[over][0] : 'Press or hover over some keys. Hold several at once.';
  const cap = (k: string) => <kbd key={k} className={'k-' + WHAT[k][1] + (down.includes(k) ? ' down' : '')} data-k={k} title={WHAT[k][0]} onPointerEnter={() => setOver(k)} onPointerLeave={() => setOver('')}>{k}</kbd>;
  return (
    <div className="kb" ref={box}>
      <div className="kbs"><div className="kbin">
        {ROWS.map((r, i) => <div className={'kr r' + i} key={i}>{r.split(' ').map(cap)}</div>)}
        <div className="kr r4">{['Esc', 'Space', 'Enter', '←', '→'].map(cap)}</div>
      </div></div>
      <p className="kw">{words}</p>
      <p className="legend"><span className="la" />Deck A<span className="lb" />Deck B<span className="lx" />Mixer and AI</p>
    </div>
  );
}
