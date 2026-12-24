// Runs before every Next build or dev server: bundles the two background threads (Next cannot bundle an
// AudioWorklet) and writes the AI rules file the Go server uses.
import { build } from 'esbuild';
import fs from 'node:fs';

const opts = { bundle: true, minify: true, write: false, logLevel: 'warning' };
const text = async (entry, more = {}) => (await build({ ...opts, entryPoints: [entry], ...more })).outputFiles[0].text;
fs.rmSync('public', { recursive: true, force: true }); fs.mkdirSync('public');
fs.cpSync('../site', 'public', { recursive: true });
const worklet = await text('engine/worklet.ts');
fs.writeFileSync('public/deck-worklet.js', worklet);
// The vibedj server answers /theme.js itself. This empty file is for the website's demo.
fs.writeFileSync('public/theme.js', '');
fs.writeFileSync('engine/threads.gen.ts', '// Written by scripts/prepare.mjs. Do not edit.\n'
  + `export const WORKLET: string = ${JSON.stringify(worklet)};\nexport const ANALYZER: string = ${JSON.stringify(await text('engine/analyze-worker.ts'))};\n`);
const rules = await text('engine/brain.ts', { minify: false, format: 'esm' });
const { RULES } = await import('data:text/javascript;base64,' + Buffer.from(rules).toString('base64'));
fs.writeFileSync('../web/rules.txt', RULES);
