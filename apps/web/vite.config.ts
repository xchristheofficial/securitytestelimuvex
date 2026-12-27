import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';

/** Writes dist/sw.js with the exact list of files in this build, so an installed app always has a complete, matching set. */
function serviceWorker(): Plugin {
  return {
    name: 'elimuvex-sw', apply: 'build', closeBundle() {
      const dist = join(import.meta.dirname, 'dist'), files: string[] = [];
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(relative(dist, p).replaceAll('\\', '/')); } };
      walk(dist);
      const keep = files.filter((f) => f !== 'sw.js' && !/\.(map|br|gz)$/.test(f)).sort();
      const version = createHash('sha256').update(keep.map((f) => f + createHash('sha256').update(readFileSync(join(dist, f))).digest('hex')).join()).digest('hex').slice(0, 12);
      const source = readFileSync(join(import.meta.dirname, 'src/sw.js'), 'utf8');
      writeFileSync(join(dist, 'sw.js'), source.replace("'__VERSION__'", JSON.stringify(version)).replace("['__FILES__']", JSON.stringify(keep.map((f) => (f === 'index.html' ? '/' : `/${f}`)))));
      // Compressed once here at the highest setting, instead of on every request.
      for (const f of [...keep, 'sw.js'].filter((x) => /\.(js|css|html|svg|webmanifest)$/.test(x))) { const raw = readFileSync(join(dist, f)); if (raw.length > 1024) { writeFileSync(join(dist, `${f}.br`), brotliCompressSync(raw)); writeFileSync(join(dist, `${f}.gz`), gzipSync(raw, { level: 9 })); } }
    },
  };
}
/** Phone and desktop builds are served from inside the app, so no server sends security headers: the same rules go in the page. */
function nativePage(api: string): Plugin {
  const csp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src 'self' ipc: http://ipc.localhost ${api}; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'`;
  // Shown by the phone app when its web component is too old for this page, so it must use nothing modern.
  const old = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ELIMUVEX</title><style>body{margin:0;padding:80px 24px;font:18px/1.5 sans-serif;background:#fff;color:#14211d}h1{font-size:24px}</style></head><body><h1>ELIMUVEX could not open</h1><p>This phone&#8217;s web component is probably out of date. In the app store, update <b>Android System WebView</b> and <b>Chrome</b> (on an iPhone, update iOS), then open ELIMUVEX again.</p></body></html>`;
  return { name: 'elimuvex-native', generateBundle() { this.emitFile({ type: 'asset', fileName: 'update.html', source: old }); this.emitFile({ type: 'asset', fileName: 'server.json', source: JSON.stringify({ server: api }) }); }, transformIndexHtml: (html) => html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`).replace(/\s*<link rel="manifest"[^>]*>/, '') };
}
function apiUrl(): string {
  const u = process.env.VITE_API_URL ?? '';
  // Test builds of the Android app reach this computer through the USB cable (npm run android:local). Its release builds refuse such an address.
  if (process.env.ELIMUVEX_LOCAL === '1' && /^http:\/\/127\.0\.0\.1:\d+$/.test(u)) return u;
  if (!/^https:\/\/[\w.-]+(:\d+)?\/?$/.test(u)) throw new Error('Set VITE_API_URL to the address of your ELIMUVEX server, for example VITE_API_URL=https://school.example.org');
  return u.replace(/\/$/, '');
}
export default defineConfig(({ mode }) => ({
  plugins: [react(), mode === 'native' ? nativePage(apiUrl()) : serviceWorker()],
  build: { target: 'es2022', chunkSizeWarningLimit: 700, outDir: mode === 'native' ? 'dist-native' : 'dist' },
  server: { allowedHosts: true, proxy: { '/api': process.env.API_URL ?? 'http://127.0.0.1:4000' } },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
}) as any);
