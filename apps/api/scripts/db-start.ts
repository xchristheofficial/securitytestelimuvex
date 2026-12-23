// A real local PostgreSQL for development, without Docker. Data lives in .data/postgres.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { config } from '../src/config.ts';

const port = Number(process.env.PG_DEV_PORT ?? 5439);
const admin = new pg.Client({ connectionString: config.adminDatabaseUrl });
const running = await admin.connect().then(() => true, () => false);
await admin.end().catch(() => {});
if (running) { console.log(`PostgreSQL is already running on ${port}`); process.exit(0); }

const databaseDir = resolve(config.repoRoot, '.data/postgres');
const db = new EmbeddedPostgres({ databaseDir, port, user: 'postgres', password: 'postgres', persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {} });
if (!existsSync(resolve(databaseDir, 'PG_VERSION'))) await db.initialise();
await db.start();
console.log(`PostgreSQL started on ${port}, data in ${databaseDir}`);
if (process.argv.includes('--foreground')) setInterval(() => {}, 1 << 30);
else { (db as any).process?.unref?.(); process.exit(0); }
