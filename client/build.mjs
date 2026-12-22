// Bundles the console into ../web/dist, which the Go binary embeds. Also writes the AI rules for the Go side.
import { build } from 'esbuild';
import fs from 'node:fs';
import { RULES } from './brain.js';
const out = '../web/dist', font = 'node_modules/@fontsource/saira-semi-condensed/files/';
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out + '/fonts', { recursive: true });
let css = '';
for (const w of [500, 600, 700]) { const f = `saira-semi-condensed-latin-${w}-normal.woff2`; fs.copyFileSync(font + f, `${out}/fonts/${f}`); css += `@font-face{font-family:"Saira Semi Condensed";font-weight:${w};font-display:swap;src:url(fonts/${f}) format("woff2")}\n`; }
fs.writeFileSync(out + '/fonts.css', css);
fs.copyFileSync('static/index.html', out + '/index.html');
fs.copyFileSync('static/favicon.svg', out + '/favicon.svg');
const opts = { bundle: true, minify: true, write: false, logLevel: 'warning' };
const worklet = (await build({ ...opts, entryPoints: ['worklet.js'] })).outputFiles[0].text;
const analyzer = (await build({ ...opts, entryPoints: ['analyze-worker.js'] })).outputFiles[0].text;
fs.writeFileSync(out + '/deck-worklet.js', worklet);
await build({ ...opts, write: true, entryPoints: ['main.js'], outfile: out + '/app.js', define: { WORKLET: JSON.stringify(worklet), ANALYZER: JSON.stringify(analyzer) } });
fs.writeFileSync('../web/rules.txt', RULES);
console.log('Built web/dist and web/rules.txt');
