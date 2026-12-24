// node scripts/build.mjs        the local app, into ../web/dist, which the Go binary embeds
// node scripts/build.mjs site   the website with the browser demo, into ../_site, for GitHub Pages
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const site = process.argv[2] === 'site', out = site ? '../_site' : '../web/dist';
execFileSync('node', ['scripts/prepare.mjs'], { stdio: 'inherit' });
fs.rmSync('.next', { recursive: true, force: true }); fs.rmSync('out', { recursive: true, force: true });
execFileSync('node', ['node_modules/next/dist/bin/next', 'build'], { stdio: 'inherit', env: { ...process.env, NEXT_PUBLIC_BASE: site ? '/vibedj' : '', NEXT_TELEMETRY_DISABLED: '1' } });
fs.rmSync(out, { recursive: true, force: true }); fs.cpSync('out', out, { recursive: true });
if (site) fs.writeFileSync(out + '/.nojekyll', '');
else {
  // The binary needs the console, stage and vote pages, not the website or Next's page-to-page navigation data.
  for (const f of fs.readdirSync('../site')) if (f !== 'favicon.svg') fs.rmSync(path.join(out, f), { recursive: true, force: true });
  for (const f of ['index.html', '404.html', '404', '_not-found']) fs.rmSync(path.join(out, f), { recursive: true, force: true });
  for (const f of fs.readdirSync(out, { recursive: true })) if (f.endsWith('.txt') || f.endsWith('.woff')) fs.rmSync(path.join(out, f));
}
console.log('Built ' + out);
