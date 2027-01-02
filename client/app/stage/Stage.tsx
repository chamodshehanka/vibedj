// The projector screen: Three.js visuals (engine/visuals.ts) with the words drawn on top (engine/stage.ts), and the
// check-in wall beside them when it is on.
'use client';
import { useEffect } from 'react';

export function Stage() {
  useEffect(() => { void import('../../engine/stage'); }, []);
  return (
    <>
      <canvas id="v" aria-hidden="true" />
      <canvas id="s" role="img" aria-label="VibeDJ stage screen: the song that is playing, the tempo, and visuals on the beat" />
      <aside id="rail" hidden aria-label="Check-in wall: people who have just arrived">
        <header><img className="logo" alt="" hidden /><h1>Welcome</h1></header>
        <p className="count"><b>0</b><span>in the room</span></p>
        <p className="empty">Check-in opens soon</p>
        <ol aria-live="polite" />
        <div className="qr" hidden><img alt="" /><div><span>Vote and react from your phone</span><p /></div></div>
      </aside>
    </>
  );
}
