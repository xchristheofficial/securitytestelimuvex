import pg from 'pg';
import { config } from './config.ts';
import { HttpError } from './errors.ts';

// Dates stay as 'YYYY-MM-DD' strings (a birthday has no time zone); counts and money become numbers.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1083, (v) => v.slice(0, 5));
pg.types.setTypeParser(20, (v) => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new Error('bigint out of range'); return n; });
pg.types.setTypeParser(1700, Number);

export type Row = Record<string, any>;
export const appPool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });
export const authPool = new pg.Pool({ connectionString: config.authDatabaseUrl, max: 5 });
for (const p of [appPool, authPool]) p.on('error', (e) => console.error('idle database connection failed', e.message));

export interface Context { schoolId?: string; userId?: string; permissions?: readonly string[]; requestId?: string }

const ident = (name: string) => { if (!/^[a-z_][a-z0-9_.]*$/.test(name)) throw new Error(`bad identifier ${name}`); return name.split('.').map((p) => `"${p}"`).join('.'); };

/** One transaction with the request context applied. All tenant SQL goes through this. */
export class Tx {
  constructor(readonly client: pg.PoolClient, readonly ctx: Context) {}
  async q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> { return (await this.client.query(sql, params)).rows as T[]; }
  async maybe<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T | null> { return (await this.q<T>(sql, params))[0] ?? null; }
  async one<T extends Row = Row>(sql: string, params: unknown[] = [], missing = 'Not found'): Promise<T> {
    const row = await this.maybe<T>(sql, params);
    if (!row) throw new HttpError(404, 'not_found', missing);
    return row;
  }
  /** Insert into a tenant table. school_id always comes from the verified context, never from input. */
  async insert<T extends Row = Row>(table: string, values: Row, returning = '*'): Promise<T> {
    const row: Row = { ...values, school_id: this.ctx.schoolId };
    const keys = Object.keys(row);
    const sql = `insert into ${ident(table)} (${keys.map(ident)}) values (${keys.map((_, i) => `$${i + 1}`)})${returning ? ` returning ${returning}` : ''}`;
    return (await this.q<T>(sql, keys.map((k) => row[k])))[0];
  }
  async update<T extends Row = Row>(table: string, id: string, values: Row): Promise<T> {
    const keys = Object.keys(values).filter((k) => values[k] !== undefined);
    if (!keys.length) return this.one<T>(`select * from ${ident(table)} where id = $1`, [id]);
    return this.one<T>(`update ${ident(table)} set ${keys.map((k, i) => `${ident(k)} = $${i + 2}`)} where school_id = app.school_id() and id = $1 returning *`, [id, ...keys.map((k) => values[k])]);
  }
  async remove(table: string, id: string): Promise<void> {
    await this.one(`delete from ${ident(table)} where school_id = app.school_id() and id = $1 returning id`, [id]);
  }
  /** Record something a trigger cannot see, such as a confidential record being opened. */
  async audit(action: string, entity: string, entityId: string | null, details?: Row): Promise<void> {
    await this.q('insert into audit_log (school_id, actor_id, action, entity, entity_id, details, request_id) values (app.school_id(), app.user_id(), $1, $2, $3, $4, $5)',
      [action, entity, entityId, details ? JSON.stringify(details) : null, this.ctx.requestId ?? null]);
  }
  async notify(userIds: (string | null)[], title: string, body: string | null, link: string | null): Promise<void> {
    const ids = [...new Set(userIds.filter((u): u is string => !!u && u !== this.ctx.userId))];
    if (ids.length) await this.q('insert into notifications (school_id, user_id, title, body, link) select app.school_id(), u, $2, $3, $4 from unnest($1::uuid[]) u', [ids, title, body, link]);
  }
  /** Serialise work that checks before it writes (timetable clashes, borrowing, seats). */
  async lock(name: string): Promise<void> { await this.q('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`${this.ctx.schoolId}:${name}`]); }
}

export async function withContext<T>(ctx: Context, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await appPool.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.school_id', $1, true), set_config('app.user_id', $2, true), set_config('app.permissions', $3, true), set_config('app.request_id', $4, true)`,
      [ctx.schoolId ?? '', ctx.userId ?? '', (ctx.permissions ?? []).join(','), ctx.requestId ?? '']);
    const result = await fn(new Tx(client, ctx));
    await client.query('commit');
    return result;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally { client.release(); }
}
