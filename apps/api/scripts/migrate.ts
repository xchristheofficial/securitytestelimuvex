// Creates roles and database when an admin connection is available, then applies migrations in order.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { API_ROOT, config } from '../src/config.ts';

const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;

export async function bootstrap(adminUrl = config.adminDatabaseUrl, urls = { owner: config.ownerDatabaseUrl, app: config.databaseUrl, auth: config.authDatabaseUrl }) {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  const database = new URL(urls.owner).pathname.slice(1);
  for (const [name, link] of Object.entries(urls)) {
    const role = `elimuvex_${name}`, u = new URL(link);
    if (decodeURIComponent(u.username) !== role) throw new Error(`Expected ${role} in the ${name} connection URL`);
    const exists = (await admin.query('select 1 from pg_roles where rolname = $1', [role])).rowCount;
    await admin.query(`${exists ? 'alter' : 'create'} role ${role} login nosuperuser nocreatedb nocreaterole noinherit nobypassrls password ${quote(decodeURIComponent(u.password))}`);
  }
  if (!(await admin.query('select 1 from pg_database where datname = $1', [database])).rowCount) await admin.query(`create database "${database}" owner elimuvex_owner`);
  await admin.end();
  const target = new URL(adminUrl); target.pathname = `/${database}`;
  const db = new pg.Client({ connectionString: target.href });
  await db.connect();
  await db.query(`alter schema public owner to elimuvex_owner; revoke all on schema public from public; revoke all on database "${database}" from public; grant connect on database "${database}" to elimuvex_app, elimuvex_auth;`);
  await db.end();
}

export async function migrate(ownerUrl = config.ownerDatabaseUrl, log = console.log) {
  const db = new pg.Client({ connectionString: ownerUrl });
  await db.connect();
  try {
    await db.query("select pg_advisory_lock(hashtext('elimuvex:migrate'))");
    await db.query('create table if not exists public.schema_migrations (name text primary key, checksum text not null, applied_at timestamptz not null default now())');
    const done = new Map((await db.query('select name, checksum from schema_migrations')).rows.map((r) => [r.name, r.checksum]));
    const dir = resolve(API_ROOT, 'migrations');
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = readFileSync(resolve(dir, name), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (done.has(name)) {
        if (done.get(name) !== checksum) throw new Error(`${name} was edited after it was applied. Add a new migration instead.`);
        continue;
      }
      await db.query('begin');
      try {
        await db.query(sql);
        await db.query('insert into schema_migrations (name, checksum) values ($1, $2)', [name, checksum]);
        await db.query('commit');
      } catch (e: any) { await db.query('rollback'); throw new Error(`${name}: ${e.message}${e.position ? ` at character ${e.position}: …${sql.slice(Number(e.position) - 40, Number(e.position) + 40)}…` : ''}`); }
      log(`applied ${name}`);
    }
  } finally { await db.end(); }
}

if (/migrate\.[tj]s$/.test(process.argv[1] ?? '')) {
  if (config.adminDatabaseUrl) await bootstrap();
  await migrate();
  console.log('database is up to date');
}
