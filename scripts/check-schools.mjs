import pg from 'pg';
const c = new pg.Client({ connectionString: 'postgres://postgres:postgres@127.0.0.1:5439/elimuvex' });
await c.connect();
const r = await c.query("SELECT slug, name FROM schools ORDER BY slug");
console.log('All schools (' + r.rows.length + '):');
for (const s of r.rows) console.log('  ' + s.slug + ' — ' + s.name);
await c.end();
