// Lyric match: the lines both decks' songs sing, and a button that cuts to the other song on one of them,
// so the crowd hears "come closer" carry on from one song into the next.
'use client';
import { useSyncExternalStore } from 'react';
import { bus, type LyricsView } from '../engine/bus';

const mmss = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const NUDGE = [-0.3, -0.2, -0.1, -0.05, 0, 0.05, 0.1, 0.2, 0.3];

export function lyricsLabel(v: LyricsView | null): string {
  if (!v) return 'Lyrics';
  if (v.armed) return v.armed.mixing ? 'Lyric drop now' : 'Lyric drop in ' + v.armed.inSecs + 's';
  return v.matches.length ? 'Lyrics · ' + v.matches.length + (v.matches.length === 1 ? ' match' : ' matches') : 'Lyrics';
}

function DeckLine({ d, v }: { d: 'a' | 'b'; v: LyricsView }) {
  const k = v.decks[d], D = d.toUpperCase();
  const what = k.state === 'loading' ? 'finding lyrics…' : k.state === 'ready' ? (k.source === 'file' ? 'lyrics from the .lrc file' : 'lyrics from lrclib.net') : k.state === 'none' ? 'no timed lyrics' : 'no song from the library';
  return (
    <li>
      <strong>Deck {D}</strong>: {what}{k.now ? <> · <q>{k.now}</q></> : null}
      {k.state === 'none' && k.why ? <small>{k.why}</small> : null}
    </li>
  );
}

export function LyricsCard() {
  const v = useSyncExternalStore(bus.on, bus.lyrics, () => null);
  if (!v) return <p className="tip">Load a song from the library onto each deck to find the lines they share.</p>;
  const F = v.from ? v.from.toUpperCase() : null, T = v.from ? (v.from === 'a' ? 'B' : 'A') : null;
  const both = v.decks.a.state === 'ready' && v.decks.b.state === 'ready';
  return (
    <div className="stagecard lyrcard">
      <ul className="decks">{(['a', 'b'] as const).map((d) => <DeckLine key={d} d={d} v={v} />)}</ul>
      {v.armed && (
        <p className="now armed" role="status">
          <span>{v.armed.mixing ? <>Going into deck {v.armed.from === 'a' ? 'B' : 'A'} on <q>{v.armed.phrase}</q>…</>
            : <>Deck {v.armed.from === 'a' ? 'B' : 'A'} comes in on <q>{v.armed.phrase}</q> in <strong>{v.armed.inSecs} s</strong>, as a {v.armed.style}.</>}</span>
          <button onClick={v.act.cancel}>Cancel</button>
        </p>
      )}
      <h3 id="lyrh">Lines both songs sing</h3>
      {!both ? <p className="tip">They show here once both decks have lyrics.</p>
        : !v.matches.length ? <p className="tip">These two songs share no line of two words or more. Try another song on the free deck.</p>
          : (
            <ul className="lyr" aria-labelledby="lyrh">
              {v.matches.map((m, i) => (
                <li key={m.phrase}>
                  <span className="ph"><q>{m.phrase}</q>{m.whole ? <small> starts a line in both</small> : null}</span>
                  <span className="when">
                    {v.armed ? (v.armed.phrase === m.phrase ? 'Waiting for this line' : 'A drop is already set')
                      : !F ? 'Play a deck first' : m.at === null ? 'Deck ' + F + ' does not sing it again'
                      : m.to === null ? 'Deck ' + T + ' sings it too early'
                        : <>Deck {F} at {mmss(m.at)}, in {m.inSecs} s → deck {T} at {mmss(m.to)}</>}
                  </span>
                  <button className="go" disabled={!!v.armed || !F || m.at === null || m.to === null} onClick={() => v.act.arm(i)}>Drop here</button>
                </li>
              ))}
            </ul>
          )}
      <h3>How</h3>
      <div className="row2">
        <div role="radiogroup" aria-label="How the next song comes in" className="seg">
          <button role="radio" aria-checked={v.style === 'cut'} onClick={() => v.act.style('cut')} title="The playing song stops on the line, and the next one sings it">Cut</button>
          <button role="radio" aria-checked={v.style === 'blend'} onClick={() => v.act.style('blend')} title="The next song fades in for 4 beats, matched in tempo, and takes over on the line">Blend 4 beats</button>
        </div>
        <label className="ph">Next song&apos;s line <select value={v.nudge} onChange={(e) => v.act.nudge(Number(e.target.value))}>
          {NUDGE.map((n) => <option key={n} value={n}>{n === 0 ? 'on time' : Math.abs(n) + ' s ' + (n < 0 ? 'sooner' : 'later')}</option>)}
        </select></label>
      </div>
      {v.style === 'blend' && v.from && !v.canBlend && <p className="tip">These tempos are more than 8% apart, so it will be a cut.</p>}
      <p className="tip">Lyrics come from a .lrc file next to the song, or from lrclib.net once, then they are saved. Run <code>vibedj lyrics &lt;set&gt;</code> at home so the event needs no internet. Esc cancels a drop.</p>
    </div>
  );
}
