import pg from 'pg';
const c = new pg.Client({ connectionString: 'postgres://postgres:postgres@127.0.0.1:5439/elimuvex' });
await c.connect();
const r = await c.query("SELECT slug, name FROM schools WHERE slug LIKE 'demo-%'");
console.log('Demo schools:', r.rows.length);
for (const row of r.rows) console.log('  ', row.slug, '-', row.name);
await c.end();
