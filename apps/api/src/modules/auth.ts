import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ROLE_TEMPLATES, schemas as S } from '@elimuvex/shared';
import { config } from '../config.ts';
import { DECOY_HASH, hashPassword, newToken, newTotpSecret, openText, sealText, sha256, verifyPassword, verifyTotp } from '../crypto.ts';
import { authPool, withContext, type Row, type Tx } from '../db.ts';
import { HttpError, conflict, invalid } from '../errors.ts';
import { mailEnabled, sendMail } from '../mail.ts';

export interface SessionUser { id: string; email: string | null; username: string | null; full_name: string; mfa_enabled: boolean; must_change_password: boolean; session_id: string; session_kind: 'cookie' | 'bearer' }
declare module 'fastify' {
  interface FastifyRequest { user: SessionUser | null; requireUser(o?: { allowPasswordChange?: boolean }): SessionUser }
}

const COOKIE = config.isProd || config.cookieSameSite === 'none' ? '__Host-evx' : 'evx';
const secure = COOKIE.startsWith('__Host-');
const cookieOptions = { httpOnly: true, secure, sameSite: config.cookieSameSite, path: '/', ...(config.cookieSameSite === 'none' ? { partitioned: true } : {}) } as const;
const q = async (sql: string, params: unknown[] = []): Promise<Row[]> => (await authPool.query(sql, params)).rows;
const event = (userId: string | null, name: string, ip: string) => q('insert into identity.auth_events (user_id, event, ip) values ($1, $2, $3)', [userId, name, ip]);

export async function loadSession(req: FastifyRequest): Promise<SessionUser | null> {
  const bearer = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? '')?.[1];
  const token = bearer ?? req.cookies[COOKIE];
  if (!token) return null;
  const [s] = await q(`select u.id, u.email, u.username, u.full_name, u.mfa_enabled, u.must_change_password, s.id as session_id, s.kind as session_kind, s.last_seen_at < now() - interval '1 minute' as stale
    from identity.sessions s join identity.users u on u.id = s.user_id
    where s.token_hash = $1 and s.kind = $2 and s.revoked_at is null and s.expires_at > now() and u.status = 'active'
      and (s.kind = 'bearer' or s.last_seen_at > now() - make_interval(hours => $3))`, [sha256(token), bearer ? 'bearer' : 'cookie', config.sessionIdleHours]);
  if (!s) return null;
  if (s.stale) await q('update identity.sessions set last_seen_at = now() where id = $1', [s.session_id]);
  const { stale, ...user } = s;
  return user as SessionUser;
}

async function startSession(userId: string, req: FastifyRequest, reply: FastifyReply) {
  const token = newToken(), native = req.headers['x-evx-client'] === 'native';
  await q('insert into identity.sessions (user_id, token_hash, kind, user_agent, ip, expires_at) values ($1, $2, $3, $4, $5, now() + make_interval(days => $6))',
    [userId, sha256(token), native ? 'bearer' : 'cookie', (req.headers['user-agent'] ?? '').slice(0, 300), req.ip, config.sessionMaxDays]);
  await q('update identity.users set last_login_at = now(), failed_logins = 0, locked_until = null where id = $1', [userId]);
  if (native) return { token };
  reply.setCookie(COOKIE, token, { ...cookieOptions, maxAge: config.sessionMaxDays * 86_400 });
  return {};
}

/** Password, then second factor. The same generic message is used for every password failure. */
async function authenticate(identifier: string, password: string, code: string | undefined, ip: string): Promise<Row> {
  const [u] = await q('select * from identity.users where email = $1 or username = $1', [identifier.trim().toLowerCase()]);
  const ok = await verifyPassword(u?.password_hash ?? DECOY_HASH, password);
  const locked = u?.locked_until && u.locked_until > new Date();
  if (!u || !ok || locked || u.status !== 'active') {
    if (u && !locked && !ok) await q(`update identity.users set failed_logins = failed_logins + 1, locked_until = case when failed_logins + 1 >= 10 then now() + interval '15 minutes' end where id = $1`, [u.id]);
    await event(u?.id ?? null, locked ? 'login_locked' : 'login_failed', ip);
    if (locked && ok) throw new HttpError(429, 'locked', 'Too many failed attempts. Try again in 15 minutes.');
    throw new HttpError(401, 'bad_credentials', 'The email, username or password is not right.');
  }
  if (u.mfa_enabled) {
    if (!code) throw new HttpError(401, 'code_required', 'Enter the code from your authenticator app.');
    if (!(await consumeCode(u, code))) { await event(u.id, 'mfa_failed', ip); await q('update identity.users set failed_logins = failed_logins + 1, locked_until = case when failed_logins + 1 >= 10 then now() + interval \'15 minutes\' end where id = $1', [u.id]); throw new HttpError(401, 'bad_code', 'That code is not right. Codes change every 30 seconds.'); }
  }
  return u;
}
async function consumeCode(u: Row, code: string): Promise<boolean> {
  const clean = code.replace(/\s/g, '');
  if (/^\d{6}$/.test(clean)) {
    const step = verifyTotp(openText(u.mfa_secret_enc, `mfa:${u.id}`), clean, u.mfa_last_step);
    return step !== null && (await authPool.query('update identity.users set mfa_last_step = $2 where id = $1 and mfa_last_step < $2', [u.id, step])).rowCount === 1;
  }
  return (await authPool.query('update identity.recovery_codes set used_at = now() where user_id = $1 and code_hash = $2 and used_at is null', [u.id, sha256(clean.toUpperCase())])).rowCount === 1;
}

export async function createUser(u: { email?: string | null; username?: string | null; full_name: string; password: string; must_change_password?: boolean }): Promise<string> {
  const [row] = await q('insert into identity.users (email, username, full_name, password_hash, must_change_password) values ($1, $2, $3, $4, $5) returning id',
    [u.email?.toLowerCase() ?? null, u.username?.toLowerCase() ?? null, u.full_name, await hashPassword(u.password), u.must_change_password ?? false]);
  return row.id;
}
/** For accounts a school issued itself (username only). Accounts with an email belong to the person, not the school. */
export async function resetIssuedAccount(userId: string, schoolSlug: string, password: string): Promise<string> {
  const [u] = await q('update identity.users set password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = null where id = $1 and email is null and username like $3 returning username', [userId, await hashPassword(password), `%@${schoolSlug}`]);
  if (!u) throw conflict('This person signs in with their own email account, so only they can reset it.');
  await q('update identity.sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [userId]);
  return u.username;
}

const DEFAULT_BANDS: [string, number, number, string][] = [['A', 80, 12, 'Excellent'], ['B', 65, 9, 'Good'], ['C', 50, 6, 'Satisfactory'], ['D', 35, 3, 'Needs support'], ['E', 0, 1, 'Not yet achieved']];
export async function createSchool(userId: string, input: z.output<typeof S.schoolInput>): Promise<Row> {
  const schoolId = randomUUID();
  return withContext({ schoolId, userId }, async (tx) => {
    const school = await tx.one('insert into schools (id, slug, name, country, currency, timezone, locale) values ($1, $2, $3, $4, $5, $6, $7) returning id, slug, name',
      [schoolId, input.slug, input.name, input.country, input.currency, input.timezone, `en-${input.country}`]);
    for (const r of ROLE_TEMPLATES) await tx.insert('roles', r);
    const m = await tx.insert('memberships', { user_id: userId });
    await tx.q(`insert into membership_roles (school_id, membership_id, role_id) select school_id, $1, id from roles where school_id = app.school_id() and key = 'owner'`, [m.id]);
    for (const [label, min_percent, points, descriptor] of DEFAULT_BANDS) await tx.insert('grade_bands', { label, min_percent, points, descriptor });
    for (const [name, days_per_year] of [['Annual leave', 21], ['Sick leave', 14], ['Compassionate leave', 5]]) await tx.insert('leave_types', { name, days_per_year });
    for (const id of ['qr_attendance', 'biometric_attendance']) await tx.insert('vision.capabilities', { id, enabled: false });
    return school;
  });
}

async function findInvitation(token: string) {
  const [i] = await q(`select i.id, i.school_id, i.email, i.full_name, i.role_ids, i.link_type, i.link_id, s.name as school_name, s.slug as school_slug, s.brand_color,
      exists (select 1 from identity.users u where u.email = i.email) as has_account
    from public.invitations i join public.schools s on s.id = i.school_id where i.token_hash = $1 and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()`, [sha256(token)]);
  if (!i) throw new HttpError(404, 'not_found', 'This invitation has expired or was already used. Ask the school for a new one.');
  return i;
}
const LINK_TABLE = { staff: 'staff', guardian: 'guardians', student: 'students' } as const;
/** Give a person a membership, roles, and the link to their staff, guardian or student record. */
export async function joinSchool(tx: Tx, userId: string, roleIds: string[], link?: { type: keyof typeof LINK_TABLE; id: string } | null) {
  const m = await tx.one(`insert into memberships (school_id, user_id) values (app.school_id(), $1) on conflict (school_id, user_id) do update set status = 'active' returning id`, [userId]);
  await tx.q('insert into membership_roles (school_id, membership_id, role_id) select school_id, $1, id from roles where school_id = app.school_id() and id = any($2) on conflict do nothing', [m.id, roleIds]);
  if (link) {
    const linked = await tx.maybe(`update ${LINK_TABLE[link.type]} set user_id = $2 where school_id = app.school_id() and id = $1 and (user_id is null or user_id = $2) returning id`, [link.id, userId]);
    if (!linked) throw conflict('That record is already linked to a different account.');
  }
}

/** Schools the person belongs to. Role names are tenant data, so they are read inside each school's own context. */
export async function mySchools(userId: string) {
  const schools = await withContext({ userId }, (tx) => tx.q(`select s.id, s.slug, s.name, s.motto, s.brand_color, s.logo_file_id from memberships m join schools s on s.id = m.school_id where m.user_id = app.user_id() and m.status = 'active' order by s.name`));
  return Promise.all(schools.map(async (s) => ({ ...s, roles: await withContext({ schoolId: s.id, userId }, async (tx) => (await tx.q(`select r.name from memberships m join membership_roles mr on mr.school_id = m.school_id and mr.membership_id = m.id
    join roles r on r.school_id = mr.school_id and r.id = mr.role_id where m.school_id = app.school_id() and m.user_id = app.user_id() order by r.name`)).map((r) => r.name)) })));
}

export async function authRoutes(app: FastifyInstance) {
  const strict = { rateLimit: config.rateLimit ? { max: 10, timeWindow: '1 minute' } : false } as const;
  const me = async (u: SessionUser) => ({
    user: { id: u.id, email: u.email, username: u.username, full_name: u.full_name, mfa_enabled: u.mfa_enabled, must_change_password: u.must_change_password }, schools: await mySchools(u.id),
  });
  const signedIn = async (userId: string, req: FastifyRequest, reply: FastifyReply) => {
    const session = await startSession(userId, req, reply);
    const [u] = await q('select id, email, username, full_name, mfa_enabled, must_change_password from identity.users where id = $1', [userId]);
    return { ...session, ...(await me(u as SessionUser)) };
  };

  app.get('/api/v1/public/config', async () => ({ school_signup: config.allowSchoolSignup, email: mailEnabled, version: 1 }));

  app.post('/api/v1/auth/login', { schema: { body: S.loginInput, tags: ['auth'], summary: 'Sign in' }, config: strict }, async (req, reply) => {
    const b = req.body as z.output<typeof S.loginInput>;
    const u = await authenticate(b.identifier, b.password, b.code, req.ip);
    await event(u.id, 'login', req.ip);
    return signedIn(u.id, req, reply);
  });
  app.post('/api/v1/auth/logout', { schema: { tags: ['auth'], summary: 'Sign out' } }, async (req, reply) => {
    if (req.user) await q('update identity.sessions set revoked_at = now() where id = $1', [req.user.session_id]);
    reply.clearCookie(COOKIE, cookieOptions);
    return { ok: true };
  });
  app.get('/api/v1/auth/me', { schema: { tags: ['auth'], summary: 'Current person and their schools' } }, async (req) => me(req.requireUser({ allowPasswordChange: true })));

  app.post('/api/v1/auth/register', { schema: { body: S.registerInput, tags: ['auth'], summary: 'Register a new school and its owner' }, config: strict }, async (req, reply) => {
    if (!config.allowSchoolSignup) throw new HttpError(403, 'signup_closed', 'New schools are added by the platform operator.');
    const b = req.body as z.output<typeof S.registerInput>;
    if ((await q('select 1 from public.schools where slug = $1', [b.school.slug])).length) throw invalid('That school address is taken. Try another.', 'school.slug');
    if ((await q('select 1 from identity.users where email = $1', [b.user.email.toLowerCase()])).length) throw invalid('This email already has an account. Sign in first, then add the school.', 'user.email');
    const userId = await createUser(b.user);
    const school = await createSchool(userId, b.school);
    await event(userId, 'register', req.ip);
    return { ...(await signedIn(userId, req, reply)), school };
  });
  app.post('/api/v1/schools', { schema: { body: S.schoolInput, tags: ['auth'], summary: 'Add another school for the signed-in person' }, config: strict }, async (req) => {
    const user = req.requireUser();
    if (!config.allowSchoolSignup) throw new HttpError(403, 'signup_closed', 'New schools are added by the platform operator.');
    return createSchool(user.id, req.body as z.output<typeof S.schoolInput>);
  });

  app.post('/api/v1/auth/password', { schema: { body: S.changePasswordInput, tags: ['auth'], summary: 'Change own password' }, config: strict }, async (req) => {
    const user = req.requireUser({ allowPasswordChange: true }), b = req.body as z.output<typeof S.changePasswordInput>;
    const [u] = await q('select password_hash from identity.users where id = $1', [user.id]);
    if (!(await verifyPassword(u.password_hash, b.current_password))) throw invalid('That is not your current password.', 'current_password');
    if (b.current_password === b.new_password) throw invalid('Choose a password you are not already using.', 'new_password');
    await q('update identity.users set password_hash = $2, must_change_password = false where id = $1', [user.id, await hashPassword(b.new_password)]);
    await q('update identity.sessions set revoked_at = now() where user_id = $1 and id <> $2 and revoked_at is null', [user.id, user.session_id]);
    await event(user.id, 'password_changed', req.ip);
    return { ok: true };
  });
  app.post('/api/v1/auth/forgot', { schema: { body: z.object({ email: z.email() }), tags: ['auth'], summary: 'Email a password reset link' }, config: strict }, async (req) => {
    if (!mailEnabled) throw new HttpError(503, 'email_off', 'This server cannot send email yet. Ask your school office for help.');
    const { email } = req.body as { email: string };
    const [u] = await q(`select id from identity.users where email = $1 and status = 'active'`, [email.toLowerCase()]);
    if (u) {
      const token = newToken();
      await q(`insert into identity.password_resets (token_hash, user_id, expires_at) values ($1, $2, now() + interval '1 hour')`, [sha256(token), u.id]);
      void sendMail(email, 'Reset your ELIMUVEX password', `Use this link within one hour to choose a new password:\n\n${config.publicUrl}/reset/${token}\n\nIf you did not ask for this, ignore this email.`);
    }
    return { ok: true };
  });
  app.post<{ Params: { token: string } }>('/api/v1/auth/reset/:token', { schema: { body: z.object({ password: S.password }), tags: ['auth'], summary: 'Choose a new password from a reset link' }, config: strict }, async (req) => {
    const [r] = await q('update identity.password_resets set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning user_id', [sha256(req.params.token)]);
    if (!r) throw new HttpError(404, 'not_found', 'This link has expired or was already used.');
    await q('update identity.users set password_hash = $2, must_change_password = false, failed_logins = 0, locked_until = null where id = $1', [r.user_id, await hashPassword((req.body as any).password)]);
    await q('update identity.sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [r.user_id]);
    await event(r.user_id, 'password_reset', req.ip);
    return { ok: true };
  });

  app.get('/api/v1/auth/sessions', { schema: { tags: ['auth'], summary: 'Own signed-in devices' } }, async (req) => {
    const u = req.requireUser();
    return (await q('select id, kind, user_agent, host(ip) as ip, created_at, last_seen_at from identity.sessions where user_id = $1 and revoked_at is null and expires_at > now() order by last_seen_at desc', [u.id])).map((s) => ({ ...s, current: s.id === u.session_id }));
  });
  app.delete<{ Params: { id: string } }>('/api/v1/auth/sessions/:id', { schema: { params: z.object({ id: z.uuid() }), tags: ['auth'], summary: 'Sign a device out' } }, async (req) => {
    await q('update identity.sessions set revoked_at = now() where id = $1 and user_id = $2', [req.params.id, req.requireUser().id]);
    return { ok: true };
  });

  app.post('/api/v1/auth/mfa/setup', { schema: { tags: ['auth'], summary: 'Start two-step sign-in setup' } }, async (req) => {
    const u = req.requireUser();
    if (u.mfa_enabled) throw conflict('Two-step sign-in is already on.');
    const secret = newTotpSecret();
    await q('update identity.users set mfa_secret_enc = $2, mfa_last_step = 0 where id = $1', [u.id, sealText(secret, `mfa:${u.id}`)]);
    return { secret, uri: `otpauth://totp/ELIMUVEX:${encodeURIComponent(u.email ?? u.username!)}?secret=${secret}&issuer=ELIMUVEX` };
  });
  app.post('/api/v1/auth/mfa/enable', { schema: { body: z.object({ code: z.string().max(20) }), tags: ['auth'], summary: 'Confirm two-step sign-in' }, config: strict }, async (req) => {
    const u = req.requireUser();
    const [row] = await q('select * from identity.users where id = $1 and not mfa_enabled and mfa_secret_enc is not null', [u.id]);
    if (!row || !(await consumeCode(row, (req.body as any).code))) throw invalid('That code is not right. Check the time on your phone.', 'code');
    const codes = Array.from({ length: 10 }, () => newToken(8).replace(/[-_]/g, 'X').slice(0, 10).toUpperCase());
    await q('delete from identity.recovery_codes where user_id = $1', [u.id]);
    await q('insert into identity.recovery_codes (user_id, code_hash) select $1, unnest($2::text[])', [u.id, codes.map(sha256)]);
    await q('update identity.users set mfa_enabled = true where id = $1', [u.id]);
    await event(u.id, 'mfa_enabled', req.ip);
    return { recovery_codes: codes };
  });
  app.post('/api/v1/auth/mfa/disable', { schema: { body: z.object({ password: z.string().max(200) }), tags: ['auth'], summary: 'Turn off two-step sign-in' }, config: strict }, async (req) => {
    const u = req.requireUser();
    const [row] = await q('select password_hash from identity.users where id = $1', [u.id]);
    if (!(await verifyPassword(row.password_hash, (req.body as any).password))) throw invalid('That is not your password.', 'password');
    await q('update identity.users set mfa_enabled = false, mfa_secret_enc = null where id = $1', [u.id]);
    await q('delete from identity.recovery_codes where user_id = $1', [u.id]);
    await event(u.id, 'mfa_disabled', req.ip);
    return { ok: true };
  });

  app.get<{ Params: { token: string } }>('/api/v1/auth/invitations/:token', { schema: { tags: ['auth'], summary: 'Look at an invitation' }, config: strict }, async (req) => {
    const { email, full_name, school_name, brand_color, has_account } = await findInvitation(req.params.token);
    return { email, full_name, school_name, brand_color, has_account };
  });
  app.post<{ Params: { token: string } }>('/api/v1/auth/invitations/:token/accept', { schema: { body: S.acceptInviteInput, tags: ['auth'], summary: 'Accept an invitation' }, config: strict }, async (req, reply) => {
    const i = await findInvitation(req.params.token), b = req.body as z.output<typeof S.acceptInviteInput>;
    let userId: string;
    // Someone who already has an account must prove it is theirs; the invitation alone is not enough.
    if (i.has_account) userId = (await authenticate(i.email, b.password, b.code, req.ip)).id;
    else {
      const strong = S.password.safeParse(b.password);
      if (!strong.success) throw invalid(strong.error.issues[0].message, 'password');
      userId = await createUser({ email: i.email, full_name: b.full_name ?? i.full_name, password: b.password });
    }
    await withContext({ schoolId: i.school_id, userId }, async (tx) => {
      const claimed = await tx.maybe('update invitations set accepted_at = now() where id = $1 and accepted_at is null and revoked_at is null returning id', [i.id]);
      if (!claimed) throw conflict('This invitation was already used.');
      await joinSchool(tx, userId, i.role_ids, i.link_type ? { type: i.link_type, id: i.link_id } : null);
    });
    return { ...(await signedIn(userId, req, reply)), school: { id: i.school_id, slug: i.school_slug, name: i.school_name } };
  });
}
