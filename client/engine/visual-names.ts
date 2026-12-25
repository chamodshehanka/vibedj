// The stage visuals by name, kept apart from visuals.ts so pages without Three.js (the phone pages) can check names.
export type VisualName = 'lasers' | 'tunnel' | 'core' | 'city' | 'symbols' | 'lanterns' | 'landmarks' | 'perahera';
/** In key order: 1 to 8 on the stage screen. */
export const VISUALS: readonly VisualName[] = ['lasers', 'tunnel', 'core', 'city', 'symbols', 'lanterns', 'landmarks', 'perahera'];
/** What auto mode shows when the theme does not choose: the Sri Lankan scenes are for themes that ask for them. */
export const DEFAULT_AUTO: readonly VisualName[] = ['lasers', 'tunnel', 'core', 'city', 'symbols'];
export type VisualChoice = VisualName | 'auto' | 'off';

export const isVisual = (v: unknown): v is VisualName => typeof v === 'string' && (VISUALS as readonly string[]).includes(v);
