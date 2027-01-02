// The settings drawer behind the cogwheel, and the footer buttons that open it. The stage screen's controls are first.
// The music and look settings are plain elements that the engine fills and reads by id, so they are rendered once.
'use client';
import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { bus } from '../../engine/bus';
import { StageCard, stageLabel } from '../../ui/StageCard';
import { LyricsCard, lyricsLabel } from '../../ui/LyricsCard';

const OPEN = 'vibedj:settings';
/** Opens the drawer, scrolled to a section. */
export const openSettings = (section: 'stage' | 'lyrics' | 'music' | 'event' | 'look' = 'stage') => dispatchEvent(new CustomEvent(OPEN, { detail: section }));

/** Footer: what the stage screen shows, as a button to its controls, and the cogwheel. */
export function Tools() {
  const v = useSyncExternalStore(bus.on, bus.stage, () => null), ly = useSyncExternalStore(bus.on, bus.lyrics, () => null);
  return (
    <>
      <button id="lyrbtn" className={ly?.armed ? 'armed' : ''} onClick={() => openSettings('lyrics')} title="Lyric match: cut to the next song on a line both sing">{lyricsLabel(ly)}</button>
      <button id="stagectl" onClick={() => openSettings('stage')} title="Stage screen: visuals and messages">
        <span className={'dot' + (v?.showing ? ' on' : '')} aria-hidden="true" />{stageLabel(v)}
      </button>
      <button id="gear" onClick={() => openSettings('music')} aria-label="Settings" title="Settings"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3.3h-4l-.3 2.6a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.6 7.6 0 0 0 1.7 1l.3 2.6h4l.3-2.6a7.6 7.6 0 0 0 1.7-1l2.5 1 2-3.5ZM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z" transform="translate(-1 0)" /></svg></button>
    </>
  );
}

/** Never re-rendered: the engine owns these elements' options, values and visibility. */
const Plain = memo(function Plain() {
  return (
    <>
      <section id="set-music" aria-labelledby="smh">
        <h2 id="smh">Music</h2>
        <div className="grid">
          <label className="ph" id="apwrap" hidden>Set <select id="apset"></select></label>
          <button id="apcheck" hidden title="Read and analyse every song of the set before the event">Check set</button>
          <label className="ph tick" title="Set each song's trim from its measured loudness when it loads"><input type="checkbox" id="loudmatch" defaultChecked /> Match loudness</label>
          <label className="ph">Headphones <select id="phones"><option value="solo">Solo, no cable</option><option value="splitL">Split: phones on right</option><option value="splitR">Split: phones on left</option></select></label>
          <label className="ph" id="aiwrap" hidden>AI <select id="model"></select></label>
        </div>
      </section>
      <section id="set-event" aria-labelledby="seh">
        <h2 id="seh">Event</h2>
        <div className="grid">
          <button id="remote" hidden title="A phone remote for the event's host">Host remote</button>
          <button id="djremote" hidden title="The whole console on your iPad or phone">DJ remote</button>
          <button id="help">Keys and controls</button>
        </div>
      </section>
      <section id="set-look" aria-labelledby="slh">
        <h2 id="slh">Look</h2>
        <div className="grid"><label className="ph">Theme <select id="theme"></select></label></div>
      </section>
    </>
  );
});

export function Settings() {
  const [open, setOpen] = useState(false), box = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = (e: Event) => {
      setOpen(true);
      requestAnimationFrame(() => {
        const el = document.getElementById('set-' + ((e as CustomEvent<string>).detail || 'stage'));
        el?.scrollIntoView({ block: 'start' }); (el?.querySelector('button,select,input,textarea') as HTMLElement | null)?.focus({ preventScroll: true });
      });
    };
    addEventListener(OPEN, on); return () => removeEventListener(OPEN, on);
  }, []);
  const close = () => { setOpen(false); (document.getElementById('c') as HTMLCanvasElement | null)?.focus({ preventScroll: true }); };
  return (
    <aside id="settings" ref={box} hidden={!open} aria-label="Settings" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); const ly = bus.lyrics(); if (ly?.armed) ly.act.cancel(); else close(); } }}>
      <div className="lh"><h2>Settings</h2><span /><button onClick={close}>Close</button></div>
      <div className="body">
        <section id="set-stage" aria-labelledby="ssh"><h2 id="ssh">Stage screen</h2><StageCard /></section>
        <section id="set-lyrics" aria-labelledby="slyh"><h2 id="slyh">Lyric match</h2><LyricsCard /></section>
        <Plain />
      </div>
    </aside>
  );
}
