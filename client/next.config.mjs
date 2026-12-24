import fs from 'node:fs';

const base = process.env.NEXT_PUBLIC_BASE || '';

/** @type {import('next').NextConfig} */
export default {
  // Plain files, so the Go binary can embed them and GitHub Pages can host them. No Node server is needed.
  output: 'export',
  trailingSlash: true,
  basePath: base,
  images: { unoptimized: true },
  // The engine module must run once, and the build is checked in, so keep both predictable.
  reactStrictMode: false,
  generateBuildId: () => 'vibedj',
  devIndicators: false,
  // tsc checks types in its own step (npm run typecheck).
  typescript: { ignoreBuildErrors: true },
  env: { NEXT_PUBLIC_BASE: base, NEXT_PUBLIC_VERSION: fs.readFileSync('../VERSION', 'utf8').trim() },
};
