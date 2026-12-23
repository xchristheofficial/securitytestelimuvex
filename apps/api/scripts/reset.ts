// Deletes the local development database and builds it again, empty. Never touches anything but 127.0.0.1.
import pg from 'pg';
import { config } from '../src/config.ts';
import { bootstrap, migrate } from './migrate.ts';
const u = new URL(config.adminDatabaseUrl || 'postgres://none');
if (config.isProd || u.hostname !== '127.0.0.1') throw new Error('db:reset only works on the local development database.');
if (!process.argv.includes('--yes')) { console.log('This deletes every school in the local development database. Run it again with:  npm run db:reset -- --yes'); process.exit(0); }
const c = new pg.Client(config.adminDatabaseUrl); await c.connect();
await c.query(`drop database if exists "${new URL(config.ownerDatabaseUrl).pathname.slice(1)}" with (force)`); await c.end();
await bootstrap(); await migrate();
