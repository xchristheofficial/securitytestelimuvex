import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z, type ZodType } from 'zod';
import { NON_STAFF_ROLE_KEYS, type Permission } from '@elimuvex/shared';
import { sha256 } from './crypto.ts';
import { withContext, type Row, type Tx } from './db.ts';
import { HttpError, forbidden } from './errors.ts';
import type { SessionUser } from './modules/auth.ts';

export interface School { id: string; slug: string; name: string; currency: string; timezone: string; locale: string; country: string; [k: string]: any }
export interface TenantCtx {
  user: SessionUser; school: School; membershipId: string; permissions: Permission[]; roleKeys: string[];
  /** Holds at least one role other than student or parent. */
  isStaff: boolean;
  can: (...p: Permission[]) => boolean;
}
declare module 'fastify' { interface FastifyRequest { tenant: TenantCtx | null } }
type Infer<T> = T extends ZodType ? z.output<T> : undefined;
interface Options<B, Q> {
  /** Any one of these is enough. 'member' means any active member; the handler must then scope the data itself. */
  perm: Permission | Permission[] | 'member';
  body?: B; query?: Q; summary: string;
  /** Honour Idempotency-Key, so a queued offline change is applied once. */
  idempotent?: boolean;
}
interface Args<B, Q> { tx: Tx; ctx: TenantCtx; params: Record<string, string>; body: Infer<B>; query: Infer<Q>; req: FastifyRequest; reply: FastifyReply }

export const routeRegistry: { method: string; url: string; perm: Options<unknown, unknown>['perm'] }[] = [];
const uuid = z.uuid();

/** Load the caller's membership and effective permissions for the school in the URL. */
export async function resolveTenant(tx: Tx, user: SessionUser, schoolId: string): Promise<TenantCtx> {
  const school = await tx.maybe<School>('select * from schools where id = $1', [schoolId]);
  const m = school && await tx.maybe(`
    select m.id, coalesce(array_agg(distinct p) filter (where p is not null), '{}') as permissions, coalesce(array_agg(distinct r.key) filter (where r.key is not null), '{}') as role_keys, count(distinct r.id) as roles
    from memberships m left join membership_roles mr on mr.school_id = m.school_id and mr.membership_id = m.id
    left join roles r on r.school_id = mr.school_id and r.id = mr.role_id left join lateral unnest(r.permissions) p on true
    where m.school_id = $1 and m.user_id = $2 and m.status = 'active' group by m.id`, [schoolId, user.id]);
  // Same answer for "no such school" and "not your school": membership is not something to probe for.
  if (!school || !m) throw new HttpError(404, 'not_found', 'School not found');
  const permissions = m.permissions as Permission[];
  const staffRole = m.role_keys.length < m.roles || m.role_keys.some((k: string) => !NON_STAFF_ROLE_KEYS.includes(k));
  if (school.require_staff_mfa && staffRole && !user.mfa_enabled) throw new HttpError(403, 'mfa_required', 'This school requires two-step sign-in for staff. Turn it on in your account.');
  return { user, school, membershipId: m.id, permissions, roleKeys: m.role_keys, isStaff: staffRole, can: (...p) => p.some((x) => permissions.includes(x)) };
}

export function tenantRouter(app: FastifyInstance) {
  const add = <B extends ZodType | undefined = undefined, Q extends ZodType | undefined = undefined>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, o: Options<B, Q>, handler: (a: Args<B, Q>) => Promise<unknown>) => {
    const url = `/api/v1/schools/:schoolId${path}`;
    routeRegistry.push({ method, url, perm: o.perm });
    app.route({
      method, url,
      schema: { summary: o.summary, tags: [path.split('/')[1] || 'school'], description: `Requires: ${o.perm === 'member' ? 'school membership' : [o.perm].flat().join(' or ')}`, ...(o.body ? { body: o.body } : {}), ...(o.query ? { querystring: o.query } : {}) } as any,
      // Who you are and what you may do is settled before the request body is even looked at.
      preValidation: async (req) => {
        const user = req.requireUser();
        const params = req.params as Record<string, string>;
        for (const [k, v] of Object.entries(params)) if (/Id$|^id$/.test(k) && !uuid.safeParse(v).success) throw new HttpError(404, 'not_found', 'Not found');
        req.tenant = await withContext({ schoolId: params.schoolId, userId: user.id, requestId: req.id }, (tx) => resolveTenant(tx, user, params.schoolId));
        if (o.perm !== 'member' && !req.tenant.can(...[o.perm].flat() as Permission[])) throw forbidden();
      },
      handler: async (req, reply) => {
        const params = req.params as Record<string, string>, ctx = req.tenant!;
        const base = { schoolId: params.schoolId, userId: ctx.user.id, requestId: req.id };
        const key = o.idempotent ? req.headers['idempotency-key'] : undefined;
        const result = await withContext({ ...base, permissions: ctx.permissions }, async (tx) => {
          if (typeof key === 'string' && key.length <= 100) {
            // Route and body are part of the identity: a reused key with different content is an error, not a replay.
            const route = `${method} ${req.url} ${sha256(JSON.stringify(req.body ?? null))}`;
            const claimed = await tx.maybe('insert into idempotency_keys (school_id, user_id, key, route) values (app.school_id(), app.user_id(), $1, $2) on conflict do nothing returning key', [key, route]);
            if (!claimed) {
              const prior = await tx.one<Row>('select route, response from idempotency_keys where user_id = app.user_id() and key = $1', [key]);
              if (prior.route !== route) throw new HttpError(422, 'idempotency_mismatch', 'This request key was already used for something else.');
              return prior.response;
            }
            const out = await handler({ tx, ctx, params, body: req.body as any, query: req.query as any, req, reply });
            await tx.q('update idempotency_keys set response = $2 where user_id = app.user_id() and key = $1', [key, JSON.stringify(out ?? null)]);
            return out;
          }
          return handler({ tx, ctx, params, body: req.body as any, query: req.query as any, req, reply });
        });
        if (reply.sent) return reply;
        return result === undefined ? reply.code(204).send() : result;
      },
    });
  };
  type Fn<M extends string> = <B extends ZodType | undefined = undefined, Q extends ZodType | undefined = undefined>(path: string, o: Options<B, Q>, handler: (a: Args<B, Q>) => Promise<unknown>) => void;
  return {
    get: ((p, o, h) => add('GET', p, o, h)) as Fn<'GET'>, post: ((p, o, h) => add('POST', p, o, h)) as Fn<'POST'>, put: ((p, o, h) => add('PUT', p, o, h)) as Fn<'PUT'>,
    patch: ((p, o, h) => add('PATCH', p, o, h)) as Fn<'PATCH'>, delete: ((p, o, h) => add('DELETE', p, o, h)) as Fn<'DELETE'>,
  };
}
export type Router = ReturnType<typeof tenantRouter>;

/** Page through a query. `sql` must not have its own limit. */
export const pageQuery = z.object({ q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).max(100_000).default(1), size: z.coerce.number().int().min(1).max(200).default(50) });
export async function paged(tx: Tx, sql: string, params: unknown[], q: { page: number; size: number }) {
  const rows = await tx.q(`select *, count(*) over() as total_count from (${sql}) x limit ${q.size} offset ${(q.page - 1) * q.size}`, params);
  const total = rows[0]?.total_count ?? 0;
  return { items: rows.map(({ total_count, ...r }) => r), total, page: q.page, size: q.size };
}
export const like = (q?: string) => (q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null);
