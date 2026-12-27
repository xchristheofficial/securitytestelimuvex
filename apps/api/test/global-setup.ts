import pg from 'pg';
export default async function setup() {
  process.env.PG_DEV_DATABASE = 'elimuvex_test';
  const { bootstrap, migrate } = await import('../scripts/migrate.ts');
  const { config } = await import('../src/config.ts');
  const admin = new pg.Client({ connectionString: config.adminDatabaseUrl });
  await admin.connect().catch(() => { throw new Error('PostgreSQL is not running. Start it with: npm run db:start'); });
  await admin.query('drop database if exists elimuvex_test with (force)');
  await admin.end();
  await bootstrap();
  await migrate(undefined, () => {});
}
