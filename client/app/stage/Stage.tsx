// The projector screen: Three.js visuals (engine/visuals.ts) with the words drawn on top (engine/stage.ts).
'use client';
import { useEffect } from 'react';

export function Stage() {
  useEffect(() => { void import('../../engine/stage'); }, []);
  return (
    <>
      <canvas id="v" aria-hidden="true" />
      <canvas id="s" role="img" aria-label="VibeDJ stage screen: the song that is playing, the tempo, and visuals on the beat" />
    </>
  );
}
