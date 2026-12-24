// Bundles the console into ../web/dist, which the Go binary embeds. Also writes the AI rules for the Go side.
import { build } from 'esbuild';
import fs from 'node:fs';
const out = '../web/dist', font = 'node_modules/@fontsource/saira-semi-condensed/files/';
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out + '/fonts', { recursive: true });
let css = '';
for (const w of [500, 600, 700]) { const f = `saira-semi-condensed-latin-${w}-normal.woff2`; fs.copyFileSync(font + f, `${out}/fonts/${f}`); css += `@font-face{font-family:"Saira Semi Condensed";font-weight:${w};font-display:swap;src:url(fonts/${f}) format("woff2")}\n`; }
fs.writeFileSync(out + '/fonts.css', css);
fs.copyFileSync('static/index.html', out + '/index.html');
fs.copyFileSync('static/favicon.svg', out + '/favicon.svg');
fs.copyFileSync('static/stage.html', out + '/stage.html');
fs.copyFileSync('static/crowd.html', out + '/crowd.html');
// The Go server answers /theme.js with the chosen theme. This empty file is for the web demo.
fs.writeFileSync(out + '/theme.js', '');
const opts = { bundle: true, minify: true, write: false, logLevel: 'warning' };
const worklet = (await build({ ...opts, entryPoints: ['src/worklet.ts'] })).outputFiles[0].text;
const analyzer = (await build({ ...opts, entryPoints: ['src/analyze-worker.ts'] })).outputFiles[0].text;
fs.writeFileSync(out + '/deck-worklet.js', worklet);
await build({ ...opts, write: true, entryPoints: ['src/main.ts'], outfile: out + '/app.js', define: { WORKLET: JSON.stringify(worklet), ANALYZER: JSON.stringify(analyzer) } });
await build({ ...opts, write: true, entryPoints: ['src/stage.ts'], outfile: out + '/stage.js' });
await build({ ...opts, write: true, entryPoints: ['src/crowd.ts'], outfile: out + '/crowd.js' });
// The Go server sends the same rules to the AI, so take them from the TypeScript source.
const rules = (await build({ ...opts, minify: false, format: 'esm', entryPoints: ['src/brain.ts'] })).outputFiles[0].text;
const { RULES } = await import('data:text/javascript;base64,' + Buffer.from(rules).toString('base64'));
fs.writeFileSync('../web/rules.txt', RULES);
console.log('Built web/dist and web/rules.txt');
