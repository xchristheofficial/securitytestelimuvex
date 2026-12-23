import { z } from 'zod';
import { schemas as S, type Permission } from '@elimuvex/shared';
import { config } from '../config.ts';
import { newToken, sha256 } from '../crypto.ts';
import type { Tx } from '../db.ts';
import { conflict, forbidden, invalid } from '../errors.ts';
import { pageQuery, paged, like, type Router, type TenantCtx } from '../http.ts';
import { sendMail } from '../mail.ts';

/** Nobody can hand out, or edit, more access than they hold themselves. */
async function assertGrantable(tx: Tx, ctx: TenantCtx, roleIds: string[]) {
  const roles = await tx.q('select id, name, permissions from roles where id = any($1)', [roleIds]);
  if (roles.length !== new Set(roleIds).size) throw invalid('A role was not found.', 'role_ids');
  for (const r of roles) if (!(r.permissions as Permission[]).every((p) => ctx.can(p))) throw forbidden(`You cannot give or change the "${r.name}" role because it has more access than you do.`);
}
async function assertOwnerRemains(tx: Tx) {
  const { n } = await tx.one(`select count(*) n from memberships m join membership_roles mr on mr.school_id = m.school_id and mr.membership_id = m.id join roles r on r.school_id = mr.school_id and r.id = mr.role_id
    where m.school_id = app.school_id() and m.status = 'active' and r.key = 'owner'`);
  if (!n) throw conflict('A school needs at least one active owner. Make someone else an owner first.');
}

export function schoolRoutes(r: Router) {
  r.get('', { perm: 'member', summary: 'School profile and own access' }, async ({ tx, ctx }) => {
    const [staff] = await tx.q('select id, full_name, job_title from staff where user_id = app.user_id()');
    const [student] = await tx.q('select id, first_name, last_name, class_id from students where user_id = app.user_id()');
    const children = await tx.q(`select s.id, s.first_name, s.last_name, s.class_id, c.name as class_name from students s left join classes c on c.school_id = s.school_id and c.id = s.class_id
      where s.id in (select sg.student_id from student_guardians sg join guardians g on g.school_id = sg.school_id and g.id = sg.guardian_id where g.user_id = app.user_id()) order by s.first_name`);
    const { today } = await tx.one('select app.today() today');
    return { school: ctx.school, permissions: ctx.permissions, role_keys: ctx.roleKeys, me: { user_id: ctx.user.id, staff: staff ?? null, student: student ?? null, children }, today };
  });
  r.patch('', { perm: 'school.manage', body: S.schoolUpdate, summary: 'Update school profile, branding and settings' }, async ({ tx, ctx, body }) => {
    if (body.currency && body.currency !== ctx.school.currency && (await tx.maybe('select 1 from invoices limit 1'))) throw conflict('The currency cannot change once invoices exist, because past amounts would become wrong.');
    if (body.require_staff_mfa && !ctx.user.mfa_enabled) throw conflict('Turn on two-step sign-in for your own account first, or you would be locked out.');
    const keys = Object.keys(body);
    if (!keys.length) return ctx.school;
    return tx.one(`update schools set ${keys.map((k, i) => `"${k}" = $${i + 1}`)} where id = app.school_id() returning *`, keys.map((k) => (body as any)[k]));
  });

  // ---- roles
  r.get('/roles', { perm: ['users.manage', 'roles.manage'], summary: 'List roles' }, ({ tx }) => tx.q(`select r.*, (select count(*) from membership_roles mr join memberships m on m.school_id = mr.school_id and m.id = mr.membership_id where mr.school_id = r.school_id and mr.role_id = r.id and m.status = 'active') as members from roles r order by r.created_at, r.name`));
  const checkPerms = (ctx: TenantCtx, permissions: Permission[]) => { const over = permissions.filter((p) => !ctx.can(p)); if (over.length) throw forbidden('You cannot give a role more access than you have.'); };
  r.post('/roles', { perm: 'roles.manage', body: S.roleInput, summary: 'Create a role' }, async ({ tx, ctx, body }) => { checkPerms(ctx, body.permissions); return tx.insert('roles', body); });
  r.put('/roles/:id', { perm: 'roles.manage', body: S.roleInput, summary: 'Edit a role' }, async ({ tx, ctx, body, params }) => {
    const role = await tx.one('select * from roles where id = $1', [params.id]);
    if (role.key === 'owner') throw conflict('The owner role always has full access and cannot be edited.');
    await assertGrantable(tx, ctx, [params.id]); checkPerms(ctx, body.permissions);
    return tx.update('roles', params.id, body);
  });
  r.delete('/roles/:id', { perm: 'roles.manage', summary: 'Delete an unused custom role' }, async ({ tx, params }) => {
    const role = await tx.one('select key from roles where id = $1', [params.id]);
    if (role.key) throw conflict('Built-in roles cannot be deleted.');
    await tx.remove('roles', params.id);
  });

  // ---- members and invitations
  r.get('/members', { perm: 'users.manage', query: pageQuery, summary: 'People with access to this school' }, ({ tx, query }) => paged(tx, `
    select m.id, m.user_id, m.status, u.full_name, u.email, u.username, u.mfa_enabled, u.last_login_at,
      (select coalesce(json_agg(json_build_object('id', r.id, 'name', r.name) order by r.name), '[]') from membership_roles mr join roles r on r.school_id = mr.school_id and r.id = mr.role_id where mr.school_id = m.school_id and mr.membership_id = m.id) as roles
    from memberships m join identity.users u on u.id = m.user_id where m.school_id = app.school_id() and ($1::text is null or u.full_name ilike $1 or u.email ilike $1 or u.username ilike $1) order by u.full_name`, [like(query.q)], query));
  r.patch('/members/:id', { perm: 'users.manage', body: S.memberUpdate, summary: 'Change roles or suspend access' }, async ({ tx, ctx, params, body }) => {
    await tx.lock('members');
    const m = await tx.one('select id, user_id from memberships where school_id = app.school_id() and id = $1', [params.id]);
    const current = (await tx.q('select role_id from membership_roles where membership_id = $1', [m.id])).map((x) => x.role_id);
    await assertGrantable(tx, ctx, [...new Set([...current, ...(body.role_ids ?? [])])]);
    if (body.status === 'suspended' && m.user_id === ctx.user.id) throw conflict('You cannot suspend yourself.');
    if (body.status) await tx.q('update memberships set status = $2 where school_id = app.school_id() and id = $1', [m.id, body.status]);
    if (body.role_ids) {
      await tx.q('delete from membership_roles where membership_id = $1 and not role_id = any($2)', [m.id, body.role_ids]);
      await tx.q('insert into membership_roles (school_id, membership_id, role_id) select app.school_id(), $1, unnest($2::uuid[]) on conflict do nothing', [m.id, body.role_ids]);
    }
    await assertOwnerRemains(tx);
    return { ok: true };
  });
  r.get('/invitations', { perm: 'users.manage', summary: 'Open invitations' }, ({ tx }) => tx.q(`select i.id, i.email, i.full_name, i.expires_at, i.created_at, i.expires_at < now() as expired, (select array_agg(name) from roles where id = any(i.role_ids)) as roles
    from invitations i where i.accepted_at is null and i.revoked_at is null order by i.created_at desc limit 200`));
  r.post('/invitations', { perm: 'users.manage', body: S.inviteInput, summary: 'Invite someone' }, async ({ tx, ctx, body }) => {
    await assertGrantable(tx, ctx, body.role_ids);
    const email = body.email.toLowerCase();
    if (body.link_type && !body.link_id) throw invalid('Choose the record to link.', 'link_id');
    if (body.link_type) await tx.one(`select id from ${{ staff: 'staff', guardian: 'guardians', student: 'students' }[body.link_type]} where id = $1 and user_id is null`, [body.link_id], 'That record was not found or already has an account.');
    await tx.q('update invitations set revoked_at = now() where email = $1 and accepted_at is null and revoked_at is null', [email]);
    const token = newToken();
    const i = await tx.insert('invitations', { email, full_name: body.full_name, role_ids: body.role_ids, link_type: body.link_type ?? null, link_id: body.link_id, token_hash: sha256(token), expires_at: new Date(Date.now() + 7 * 86_400_000), invited_by: ctx.user.id });
    const path = `/invite/${token}`;
    const emailed = await sendMail(email, `Join ${ctx.school.name} on ELIMUVEX`, `Hello ${body.full_name},\n\n${ctx.user.full_name} has invited you to ${ctx.school.name}.\n\nSet up your account within 7 days:\n${config.publicUrl}${path}`);
    return { id: i.id, path, emailed };
  });
  r.delete('/invitations/:id', { perm: 'users.manage', summary: 'Cancel an invitation' }, async ({ tx, params }) => { await tx.one('update invitations set revoked_at = now() where id = $1 and accepted_at is null returning id', [params.id]); });

  // ---- audit and export
  r.get('/audit', { perm: 'audit.read', query: pageQuery.extend({ entity: z.string().max(60).optional() }), summary: 'Audit log' }, ({ tx, query }) => paged(tx, `
    select a.id, a.at, a.action, a.entity, a.entity_id, a.changed, a.details, u.full_name as actor, coalesce(concat_ws(' ', s.first_name, s.last_name), '') || coalesce(st.full_name, '') || coalesce(sc.reference, '') as about
    from audit_log a left join identity.users u on u.id = a.actor_id
    left join students s on s.school_id = a.school_id and s.id = case when a.entity in ('students', 'student_health', 'student_guardians', 'exam_marks', 'attendance_marks', 'report_comments', 'route_riders') then a.entity_id::uuid end
    left join staff st on st.school_id = a.school_id and st.id = case when a.entity = 'staff' then a.entity_id::uuid end
    left join safeguarding_concerns sc on sc.school_id = a.school_id and sc.id = case when a.entity = 'safeguarding_concerns' then a.entity_id::uuid end
    where ($1::text is null or a.entity = $1) and ($2::text is null or u.full_name ilike $2 or a.entity ilike $2 or concat_ws(' ', s.first_name, s.last_name) ilike $2 or st.full_name ilike $2 or sc.reference ilike $2) order by a.at desc, a.id desc`, [query.entity ?? null, like(query.q)], query));
  r.get('/export', { perm: 'data.export', summary: 'Download every record the caller may read, as JSON' }, async ({ tx, reply, ctx }) => {
    const tables = await tx.q(`select n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attname = 'school_id'
      where c.relkind = 'r' and n.nspname in ('public', 'vision', 'biometric') and c.relname not in ('idempotency_keys', 'invitations', 'counters') and has_table_privilege(c.oid, 'select') order by 1`);
    const out: Record<string, unknown> = { exported_at: new Date().toISOString(), format: 'elimuvex-export-1', school: ctx.school };
    for (const { name } of tables) out[name] = await tx.q(`select * from ${name} where school_id = app.school_id()`);
    await tx.audit('export', 'schools', ctx.school.id, { tables: tables.length });
    reply.header('content-disposition', `attachment; filename="${ctx.school.slug}-export.json"`);
    return out;
  });
}
