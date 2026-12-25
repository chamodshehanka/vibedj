// node scripts/test.mjs: bundles each engine/**/*.test.ts with esbuild and runs it with Node's test runner.
// The engine imports files without extensions, which Node cannot run as TypeScript, so each test is bundled first.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tests = fs.readdirSync('engine', { recursive: true }).filter((f) => f.endsWith('.test.ts')).map((f) => path.join('engine', f));
if (!tests.length) { console.log('No tests.'); process.exit(0); }
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'vibedj-test-'));
try {
  await build({ entryPoints: tests, bundle: true, platform: 'node', format: 'esm', outdir: out, outExtension: { '.js': '.mjs' }, logLevel: 'warning', sourcemap: 'inline' });
  const files = fs.readdirSync(out, { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => path.join(out, f));
  execFileSync(process.execPath, ['--enable-source-maps', '--test', ...files], { stdio: 'inherit' });
} catch { process.exitCode = 1; } finally { fs.rmSync(out, { recursive: true, force: true }); }
