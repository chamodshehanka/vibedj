// Addresses that differ between the local app (served at /) and the website (served at /vibedj).

/** "" in the local app, "/vibedj" on GitHub Pages. Set by scripts/build.mjs. */
export const BASE = process.env.NEXT_PUBLIC_BASE || '';
/** The address of a file in public/, or of another page. */
export const asset = (path: string) => `${BASE}/${path}`;
export const SITE = 'https://chamodshehanka.github.io/vibedj/';
/** From the VERSION file, so the website's download links follow each release. */
export const version = process.env.NEXT_PUBLIC_VERSION || 'dev';
