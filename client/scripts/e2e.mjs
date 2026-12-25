// End-to-end check of autopilot in a real browser: makes a few short songs and a set, starts VibeDJ with them,
// opens the console in headless Chrome, then runs `vibedj set check` and `vibedj set rehearse`. The rehearsal
// fails on any silence over 2 seconds, clipping, a watchdog rescue or a song that would not load.
//
//   node scripts/e2e.mjs [path to the vibedj binary]      CHROME=/path/to/chrome to choose the browser
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const bin = resolve(process.argv[2] || '../vibedj'), port = Number(process.env.PORT || 4380);
const home = mkdtempSync(join(tmpdir(), 'vibedj-e2e-')), music = join(home, 'music'), party = join(music, 'Party');
mkdirSync(party, { recursive: true }); mkdirSync(join(home, 'sets'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A song with a clear beat: a kick on every beat, a hat between, and a soft chord. Mono, 16 bit. */
function wav(bpm, secs, gain) {
  const sr = 22050, n = sr * secs, data = Buffer.alloc(44 + n * 2), beat = 60 / bpm;
  data.write('RIFF', 0); data.writeUInt32LE(36 + n * 2, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(sr, 24); data.writeUInt32LE(sr * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(n * 2, 40);
  let seed = 1; const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff - 1);
  for (let i = 0; i < n; i++) {
    const t = i / sr, inBeat = t % beat, off = (t + beat / 2) % beat;
    const kick = Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-inBeat * 30)) * inBeat) * Math.exp(-inBeat * 9);
    const hat = noise() * Math.exp(-off * 60) * 0.25;
    const pad = (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t)) * 0.05;
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, (kick * 0.8 + hat + pad) * gain)) * 32767), 44 + i * 2);
  }
  return data;
}
const songs = [[120, 0.9], [122, 0.5], [124, 0.8], [90, 0.6], [126, 0.9], [125, 0.4]];
songs.forEach(([bpm, g], i) => writeFileSync(join(party, `DJ ${i} - Track ${i}.wav`), wav(bpm, 40, g)));
writeFileSync(join(home, 'sets', 'CI.json'), JSON.stringify({ name: 'CI', backup: 'Party/DJ 0 - Track 0.wav', sections: [{ id: 'main', songs: ['folder:Party'], blendBeats: 16 }] }));
writeFileSync(join(home, 'config.json'), JSON.stringify({ music, port, open: false }));

const env = { ...process.env, VIBEDJ_HOME: home };
for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete env[k];
const server = spawn(bin, ['--plain', '--no-open', '--port', String(port)], { env, stdio: ['ignore', 'inherit', 'inherit'] });
const chromes = [process.env.CHROME, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
const chrome = chromes.find((c) => c.includes('/') ? existsSync(c) : spawnSync('which', [c]).status === 0);
let browser = null, code = 1, chromeLog = '';
try {
  if (!chrome) throw Error('No Chrome found. Set CHROME to its path.');
  for (let i = 0; ; i++) { try { if ((await fetch(`http://localhost:${port}/api/info`)).ok) break; } catch { /* starting */ } if (i > 50) throw Error('VibeDJ did not start'); await sleep(200); }
  // CI machines have no GPU and a small /dev/shm: draw the 3D console in software, as they must.
  browser = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + join(home, 'chrome'), '--autoplay-policy=no-user-gesture-required', '--mute-audio',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    ...(process.env.CI ? ['--no-sandbox'] : []), `http://localhost:${port}/app/`], { stdio: ['ignore', 'ignore', 'pipe'] });
  // Keep Chrome's own errors for the report, without the harmless D-Bus noise of a machine with no desktop.
  browser.stderr.on('data', (b) => { chromeLog = (chromeLog + String(b).split('\n').filter((l) => l && !/dbus|DBus/.test(l)).map((l) => l + '\n').join('')).slice(-6000); });
  browser.on('exit', (c) => { if (c) chromeLog += '\nChrome exited with ' + c; });
  // The console is open once it listens for commands; it posts its state only while it is visible or playing.
  for (let i = 0; ; i++) { const r = await fetch(`http://localhost:${port}/api/state`).then((x) => x.json()).catch(() => null); if (r && r.open) break; if (i > 200) throw Error('The console did not open in Chrome. Chrome said:\n' + chromeLog); await sleep(300); }
  await sleep(2000); // let it fetch the library and sets
  const run = (args) => spawnSync(bin, args, { env, stdio: 'inherit', timeout: 15 * 60e3 }).status;
  if (run(['--plain', 'set', 'check', 'CI']) > 1) throw Error('vibedj set check failed to run');
  code = run(['--plain', 'set', 'rehearse', 'CI']);
  console.log(code === 0 ? 'End-to-end rehearsal passed.' : 'End-to-end rehearsal failed.' + (chromeLog ? ' Chrome said:\n' + chromeLog : ''));
} catch (e) { console.error(e.message); code = 1; }
finally {
  browser?.kill(); server.kill();
  await sleep(500); rmSync(home, { recursive: true, force: true });
}
process.exit(code);
