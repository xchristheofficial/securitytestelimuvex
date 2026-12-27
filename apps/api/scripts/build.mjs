// Bundles the server, the migration runner and the backup tool to plain JavaScript. Our own shared package is included; npm packages stay external.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
await build({
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  entryPoints: { server: 'src/server.ts', migrate: 'scripts/migrate.ts', backup: 'scripts/backup.ts' },
  outdir: 'dist', bundle: true, platform: 'node', target: 'node22', format: 'esm', sourcemap: true, logLevel: 'info',
  external: Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@elimuvex/')),
});
