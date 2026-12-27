import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

/** Writes a service worker with the exact file list of this build. */
function serviceWorker(): Plugin {
  return {
    name: 'owner-web-sw',
    apply: 'build',
    closeBundle() {
      const dist = join(process.cwd(), 'dist');
      const files: string[] = [];
      const walk = (d: string) => {
        for (const f of readdirSync(d)) {
          const p = join(d, f);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(relative(dist, p).replaceAll('\\', '/'));
        }
      };
      walk(dist);
      const keep = files.filter((f) => f !== 'sw.js' && !/\.(map|br|gz)$/.test(f)).sort();
      const version = createHash('sha256').update(
        keep.map((f) => f + createHash('sha256').update(readFileSync(join(dist, f))).digest('hex')).join()
      ).digest('hex').slice(0, 12);
      const source = readFileSync(join(process.cwd(), 'src/sw.js'), 'utf8');
      writeFileSync(join(dist, 'sw.js'), source
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace("['__FILES__']", JSON.stringify(keep.map((f) => (f === 'index.html' ? '/' : `/${f}`)))));
      for (const f of [...keep, 'sw.js'].filter((x) => /\.(js|css|html|svg|webmanifest)$/.test(x))) {
        const raw = readFileSync(join(dist, f));
        if (raw.length > 1024) {
          writeFileSync(join(dist, `${f}.br`), brotliCompressSync(raw));
          writeFileSync(join(dist, `${f}.gz`), gzipSync(raw, { level: 9 }));
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  build: { target: 'es2022', chunkSizeWarningLimit: 700, outDir: 'dist' },
  server: {
    allowedHosts: true,
    proxy: { '/api': process.env.API_URL ?? 'http://127.0.0.1:4000' },
  },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
} as any);
