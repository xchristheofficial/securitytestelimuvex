import pg from 'pg';

// Test 1: superuser connection
try {
  const c = new pg.Client({ connectionString: 'postgres://postgres:postgres@127.0.0.1:5439/postgres' });
  await c.connect();
  console.log('Superuser connection: OK');
  const r = await c.query("SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'postgres'");
  console.log('postgres role:', JSON.stringify(r.rows[0]));
  await c.end();
} catch (e) {
  console.log('Superuser connection: FAILED - ' + e.message.substring(0, 100));
}

// Test 2: SET LOCAL row_security = off on identity.users
try {
  const c2 = new pg.Client({ connectionString: 'postgres://elimuvex_owner:elimuvex_owner@127.0.0.1:5439/elimuvex' });
  await c2.connect();
  await c2.query('BEGIN');
  await c2.query('SET LOCAL row_security = off');
  const r2 = await c2.query("INSERT INTO identity.users (id, email, full_name, password_hash) VALUES ('99999999-9999-9999-9999-999999999999', 'test-off@test.com', 'Test Off', 'fakehash') RETURNING id");
  console.log('identity.users with row_security=off: ' + (r2.rows.length > 0 ? 'OK' : 'FAIL'));
  await c2.query('ROLLBACK');
  await c2.end();
} catch (e) {
  console.log('identity.users row_security=off: ERROR - ' + e.message.substring(0, 120));
}

// Test 3: Check if identity.users has FORCE RLS
try {
  const c3 = new pg.Client({ connectionString: 'postgres://elimuvex_owner:elimuvex_owner@127.0.0.1:5439/elimuvex' });
  await c3.connect();
  const r3 = await c3.query("SELECT relname, relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'identity' AND c.relname = 'users'");
  console.log('identity.users FORCE RLS: ' + r3.rows[0]?.relforcerowsecurity);
  await c3.end();
} catch (e) {
  console.log('Force RLS check: ERROR - ' + e.message.substring(0, 80));
}

// Test 4: platform_fn role (BYPASSRLS)
try {
  const c4 = new pg.Client({ connectionString: 'postgres://platform_fn:platform_fn@127.0.0.1:5439/elimuvex' });
  await c4.connect();
  console.log('platform_fn connection: OK');
  await c4.end();
} catch (e) {
  console.log('platform_fn connection: FAILED - ' + e.message.substring(0, 100));
}
