import pg from 'pg';

const c = new pg.Client({ connectionString: 'postgres://elimuvex_owner:elimuvex_owner@127.0.0.1:5439/elimuvex' });
await c.connect();

// Check identity.users RLS policies
const pols = await c.query(`
  SELECT p.polname, pg_get_expr(p.polqual, p.polrelid) as using_clause
  FROM pg_policy p
  JOIN pg_class cl ON cl.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = cl.relnamespace
  WHERE n.nspname = 'identity' AND cl.relname = 'users'
`);
console.log('=== identity.users RLS policies ===');
for (const p of pols.rows) {
  console.log('  ' + p.polname + ': ' + p.using_clause);
}

// Test insert with app context
await c.query('BEGIN');
await c.query("SET LOCAL app.school_id = '11111111-1111-1111-1111-111111111111'");
await c.query("SET LOCAL app.user_id = '33333333-3333-3333-3333-333333333333'");
try {
  const r = await c.query("INSERT INTO identity.users (id, email, full_name, password_hash) VALUES ('99999999-9999-9999-9999-999999999999', 'rls-test@test.com', 'RLS Test', 'fakehash') RETURNING id");
  console.log('identity.users insert with context: ' + (r.rows.length > 0 ? 'OK' : 'FAIL'));
  await c.query('ROLLBACK');
} catch (e) {
  console.log('identity.users insert: ERROR - ' + e.message.substring(0, 120));
  await c.query('ROLLBACK');
}

await c.end();
