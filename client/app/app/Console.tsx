// The console's page: header, 3D canvas, prompt bar, keys dialog and music library.
// React renders this once. The engine (engine/console.ts) then draws the 3D scene and keeps the labels up to date,
// 60 times a second, so it works on the elements directly instead of through React state.
'use client';
import { useEffect } from 'react';
import { Hud } from './Hud';

export function Console() {
  useEffect(() => { void import('../../engine/console'); }, []);
  return (
    <>
      <header>
      <section className="deck" id="da" aria-label="Deck A song"><label className="btn"><input type="file" id="fa" accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg" />Load song A</label><p id="na">Demo loop one</p><label className="bpm">BPM <input id="ba" type="number" min="50" max="220" step="0.01" defaultValue="122" /></label></section>
      <div className="mid"><h1>VibeDJ</h1><button id="libbtn" hidden>Library</button></div>
      <section className="deck" id="db" aria-label="Deck B song"><label className="btn"><input type="file" id="fb" accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg" />Load song B</label><p id="nb">Demo loop two</p><label className="bpm">BPM <input id="bb" type="number" min="50" max="220" step="0.01" defaultValue="124" /></label></section>
      </header>
      <main><p id="wait">Setting up the console</p><canvas id="c" tabIndex={0} aria-label="3D DJ console. Open Controls for keyboard keys."></canvas><div id="drops" aria-hidden="true"><p>Drop it on deck A</p><p>Drop it on deck B</p></div></main>
      <Hud />
      <footer>
      <form id="ask"><label htmlFor="vibe" className="sr">Tell Claude the vibe or the move</label><span className="beam"><input id="vibe" autoComplete="off" maxLength={500} placeholder="Tell Claude the vibe" /></span><button id="send">Send</button><button type="button" id="go" hidden>Go</button><button type="button" id="stop" hidden>Stop</button></form>
      <div id="chips" role="group" aria-label="Vibes"><button data-p="Warm up: a long, smooth, low energy blend into the other deck over 64 beats, no hard drop.">Smooth blend</button><button data-p="Build energy on the playing deck for 16 beats with filter and shorter loops, then release back into the song at full energy.">Build energy</button><button data-p="Get a drop ready into the other deck's drop pad with an 8 beat build. Wait for my go.">Drop on my go</button><button data-p="Cool it down: soften the highs, gentle filter, calm and deep for the next 32 beats, then back to neutral.">Cool down</button></div>
      <p id="say" role="status">Press a Play button on the console. Drag knobs, faders and jog wheels.</p>
      <div id="views" role="group" aria-label="Camera"><button data-v="all" aria-pressed="true">All</button><button data-v="a" aria-pressed="false">Deck A</button><button data-v="mix" aria-pressed="false">Mixer</button><button data-v="b" aria-pressed="false">Deck B</button></div>
      <label className="ph" id="aiwrap" hidden>AI <select id="model"></select></label>
      <label className="ph">Headphones <select id="phones"><option value="solo">Solo, no cable</option><option value="splitL">Split: phones on right</option><option value="splitR">Split: phones on left</option></select></label>
      <label className="ph">Theme <select id="theme"></select></label>
      <label className="ph" title="Set each song's trim from its measured loudness when it loads"><input type="checkbox" id="loudmatch" defaultChecked /> Match loudness</label>
      <button id="stagebtn">Stage screen</button>
      <button id="crowdbtn" hidden>Crowd vote</button>
      <label className="ph" id="apwrap" hidden>Set <select id="apset"></select></label>
      <button id="remote" hidden title="A phone remote for the event's host">Remote</button>
      <button id="apcheck" hidden title="Read and analyse every song of the set before the event">Check set</button>
      <button id="apbtn" hidden>Autopilot</button>
      <button id="help">Keys</button>
      </footer>
      <dialog id="dlg" aria-labelledby="dh"><h2 id="dh" tabIndex={-1} autoFocus>Keys and controls</h2>
      <p className="tip">Hold as many keys as you like at once. Knob and fader keys move while held. Shift with a lower key kills that band; Shift with an upper key resets it.</p>
      <div className="keys">
      <table><caption>Deck A</caption><tbody>
      <tr><th scope="row">Cue, Play</th><td><kbd>Z</kbd> <kbd>X</kbd></td></tr>
      <tr><th scope="row">Sync, Loop</th><td><kbd>C</kbd> <kbd>V</kbd></td></tr>
      <tr><th scope="row">Hot cues 1 to 4</th><td><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd></td></tr>
      <tr><th scope="row">High up, down</th><td><kbd>Q</kbd> <kbd>A</kbd></td></tr>
      <tr><th scope="row">Mid up, down</th><td><kbd>W</kbd> <kbd>S</kbd></td></tr>
      <tr><th scope="row">Low up, down</th><td><kbd>E</kbd> <kbd>D</kbd></td></tr>
      <tr><th scope="row">Filter up, down</th><td><kbd>R</kbd> <kbd>F</kbd></td></tr>
      <tr><th scope="row">Volume up, down</th><td><kbd>T</kbd> <kbd>G</kbd></td></tr>
      <tr><th scope="row">Tempo down, up</th><td><kbd>5</kbd> <kbd>6</kbd></td></tr>
      <tr><th scope="row">Headphones</th><td><kbd>`</kbd></td></tr>
      </tbody></table>
      <table><caption>Deck B</caption><tbody>
      <tr><th scope="row">Cue, Play</th><td><kbd>N</kbd> <kbd>M</kbd></td></tr>
      <tr><th scope="row">Sync, Loop</th><td><kbd>,</kbd> <kbd>.</kbd></td></tr>
      <tr><th scope="row">Hot cues 1 to 4</th><td><kbd>7</kbd> <kbd>8</kbd> <kbd>9</kbd> <kbd>0</kbd></td></tr>
      <tr><th scope="row">High up, down</th><td><kbd>U</kbd> <kbd>J</kbd></td></tr>
      <tr><th scope="row">Mid up, down</th><td><kbd>I</kbd> <kbd>K</kbd></td></tr>
      <tr><th scope="row">Low up, down</th><td><kbd>O</kbd> <kbd>L</kbd></td></tr>
      <tr><th scope="row">Filter up, down</th><td><kbd>P</kbd> <kbd>;</kbd></td></tr>
      <tr><th scope="row">Volume up, down</th><td><kbd>Y</kbd> <kbd>H</kbd></td></tr>
      <tr><th scope="row">Tempo down, up</th><td><kbd>-</kbd> <kbd>=</kbd></td></tr>
      <tr><th scope="row">Headphones</th><td><kbd>/</kbd></td></tr>
      </tbody></table>
      <table><caption>Mixer and AI</caption><tbody>
      <tr><th scope="row">Crossfader</th><td><kbd>←</kbd> <kbd>→</kbd> hold, <kbd>↓</kbd> centre</td></tr>
      <tr><th scope="row">Hot cues 5 to 8</th><td><kbd>Shift</kbd> + pad key</td></tr>
      <tr><th scope="row">Clear a hot cue</th><td>Hold its key</td></tr>
      <tr><th scope="row">Halve, double loop</th><td><kbd>Shift</kbd> or <kbd>Alt</kbd> + loop key</td></tr>
      <tr><th scope="row">Go</th><td><kbd>Space</kbd></td></tr>
      <tr><th scope="row">Stop the plan</th><td><kbd>Esc</kbd></td></tr>
      <tr><th scope="row">Auto mix</th><td><kbd>Enter</kbd></td></tr>
      <tr><th scope="row">Autopilot on, pause</th><td><kbd>Shift</kbd> + <kbd>Enter</kbd></td></tr>
      <tr><th scope="row">Take over from autopilot</th><td><kbd>Esc</kbd></td></tr>
      <tr><th scope="row">Type a vibe</th><td><kbd>B</kbd></td></tr>
      <tr><th scope="row">Music library</th><td><kbd>{"\\"}</kbd></td></tr>
      </tbody></table>
      </div>
      <dl>
      <dt>Mouse</dt><dd>Drag knobs up or down and double-click to reset. Drag a jog wheel round to scratch. Click the lower strip of a deck screen to jump. Drag the empty table to turn the camera.</dd>
      <dt>Cue</dt><dd>While playing, returns to the cue point. While paused, sets it. Hold it at the cue point to preview.</dd>
      <dt>Phones</dt><dd>Solo plays one deck everywhere, for preparing. Split sends the room to one side of the jack and your preview to the other, with a DJ splitter cable.</dd>
      </dl><button id="shut">Close</button></dialog>
      <dialog id="remdlg" aria-labelledby="rmh"><h2 id="rmh">Host remote</h2>
        <p>The event's host scans this with their phone to pause for a speech, skip a song, start the next part or set the volume. Only phones that scan it can control the music; the vote QR code can't.</p>
        <div id="remqr" aria-hidden="true"></div>
        <p><small id="remurl"></small></p>
        <p>If the code was seen by the wrong person, make a new one: phones holding the old one stop working at once.</p>
        <button id="remnew">Make a new code</button> <button id="remshut">Close</button></dialog>
      <aside id="lib" hidden aria-label="Music library">
      <div className="lh"><h2>Library</h2><span id="lcount"></span><button id="lclose">Close</button></div>
      <div className="lt"><label className="sr" htmlFor="lq">Search songs</label><input id="lq" type="search" autoComplete="off" placeholder="Search artist, title or folder" /><label className="chk"><input type="checkbox" id="lmatch" /> Near the playing BPM</label><button id="lrescan">Rescan</button></div>
      <div id="llist" role="list"></div>
      </aside>
    </>
  );
}
