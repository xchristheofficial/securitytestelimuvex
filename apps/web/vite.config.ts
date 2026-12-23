import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Writes dist/sw.js with the exact list of files in this build, so an installed app always has a complete, matching set. */
function serviceWorker(): Plugin {
  return {
    name: 'elimuvex-sw', apply: 'build', closeBundle() {
      const dist = join(import.meta.dirname, 'dist'), files: string[] = [];
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(relative(dist, p).replaceAll('\\', '/')); } };
      walk(dist);
      const keep = files.filter((f) => f !== 'sw.js' && !f.endsWith('.map')).sort();
      const version = createHash('sha256').update(keep.map((f) => f + createHash('sha256').update(readFileSync(join(dist, f))).digest('hex')).join()).digest('hex').slice(0, 12);
      const source = readFileSync(join(import.meta.dirname, 'src/sw.js'), 'utf8');
      writeFileSync(join(dist, 'sw.js'), source.replace("'__VERSION__'", JSON.stringify(version)).replace("['__FILES__']", JSON.stringify(keep.map((f) => (f === 'index.html' ? '/' : `/${f}`)))));
    },
  };
}
export default defineConfig({
  plugins: [react(), serviceWorker()],
  build: { target: 'es2022', chunkSizeWarningLimit: 700 },
  server: { allowedHosts: true, proxy: { '/api': process.env.API_URL ?? 'http://127.0.0.1:4000' } },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
} as any);
