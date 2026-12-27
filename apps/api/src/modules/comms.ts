import { schemas as S } from '@elimuvex/shared';
import { z } from 'zod';
import type { Tx } from '../db.ts';
import { conflict, forbidden } from '../errors.ts';
import { like, type Router, type TenantCtx } from '../http.ts';

const PEOPLE = `select m.user_id, u.full_name, bool_or(r.key is null or r.key not in ('student', 'parent')) as is_staff, bool_or(r.key is not distinct from 'student') as is_student, bool_or(r.key is not distinct from 'parent') as is_parent, string_agg(r.name, ', ' order by r.name) as roles
  from memberships m join identity.users u on u.id = m.user_id join membership_roles mr on mr.school_id = m.school_id and mr.membership_id = m.id join roles r on r.school_id = mr.school_id and r.id = mr.role_id where m.school_id = app.school_id() and m.status = 'active' group by m.user_id, u.full_name`;
/** Audience rule shared by announcements and events. Uses parameters $1–$4 from audienceParams. */
export const audienceSql = (a: string) => `(${a}.audience = 'everyone' or ($1 and ${a}.audience = 'staff') or ($2 and ${a}.audience = 'students') or ($3 and ${a}.audience = 'parents') or $4)
  and (${a}.class_id is null or $4 or ${a}.class_id in (select app.taught_class_ids()) or ${a}.class_id in (select class_id from students where id in (select app.own_student_ids())))`;
export const audienceParams = (ctx: TenantCtx, all: boolean): unknown[] => [ctx.isStaff, ctx.roleKeys.includes('student'), ctx.roleKeys.includes('parent'), all];
async function tellAudience(tx: Tx, a: { audience: string; class_id: string | null }, title: string, body: string, link: string) {
  const users = await tx.q(`select user_id from (${PEOPLE}) p where ($1 = 'everyone' or ($1 = 'staff' and is_staff) or ($1 = 'students' and is_student) or ($1 = 'parents' and is_parent)) and ($2::uuid is null
      or user_id in (select user_id from students where class_id = $2) or user_id in (select g.user_id from guardians g join student_guardians sg on sg.school_id = g.school_id and sg.guardian_id = g.id join students s on s.school_id = sg.school_id and s.id = sg.student_id where s.class_id = $2)
      or user_id in (select st.user_id from staff st join courses c on c.school_id = st.school_id and c.teacher_id = st.id where c.class_id = $2))`, [a.audience, a.class_id]);
  await tx.notify(users.map((u) => u.user_id), title, body, link);
}
/**
 * Who may write to whom. Staff can write to anyone in the school. Parents can write to staff.
 * Students can write only to staff who teach them. Student-to-student messaging does not exist.
 */
const contacts = (tx: Tx, ctx: TenantCtx, q: string | null, ids: string[] | null) => tx.q(`select user_id, full_name, is_student, roles from (${PEOPLE}) p where user_id <> app.user_id() and ($3::text is null or full_name ilike $3) and ($4::uuid[] is null or user_id = any($4))
  and ($1 or (is_staff and ($2 or user_id in (select st.user_id from staff st join students me on me.school_id = st.school_id and me.user_id = app.user_id() where st.id in (select teacher_id from courses where class_id = me.class_id) or st.id in (select class_teacher_id from classes where id = me.class_id))))) order by full_name limit 60`, [ctx.isStaff, ctx.roleKeys.includes('parent'), q, ids]);

export function commsRoutes(r: Router) {
  r.get('/announcements', { perm: 'member', summary: 'Announcements for the caller' }, ({ tx, ctx }) => tx.q(`select a.*, u.full_name as author, c.name as class_name from announcements a left join identity.users u on u.id = a.author_id left join classes c on c.school_id = a.school_id and c.id = a.class_id where ${audienceSql('a')} order by a.is_pinned desc, a.created_at desc limit 100`, audienceParams(ctx, ctx.can('comms.announce'))));
  r.post('/announcements', { perm: 'comms.announce', body: S.announcementInput, summary: 'Publish an announcement' }, async ({ tx, ctx, body }) => { const a = await tx.insert('announcements', { ...body, author_id: ctx.user.id }); await tellAudience(tx, a as any, body.title, body.body.slice(0, 140), '/announcements'); return a; });
  r.put('/announcements/:id', { perm: 'comms.announce', body: S.announcementInput, summary: 'Edit an announcement' }, ({ tx, body, params }) => tx.update('announcements', params.id, body));
  r.delete('/announcements/:id', { perm: 'comms.announce', summary: 'Remove an announcement' }, ({ tx, params }) => tx.remove('announcements', params.id));

  r.get('/contacts', { perm: 'comms.message', query: z.object({ q: z.string().trim().max(80).optional() }), summary: 'People the caller may write to' }, ({ tx, ctx, query }) => contacts(tx, ctx, like(query.q), null));
  r.get('/conversations', { perm: 'member', summary: 'Own conversations' }, ({ tx }) => tx.q(`select c.id, c.subject, c.last_message_at, c.last_message_at > coalesce(m.last_read_at, '-infinity') as unread,
      (select string_agg(u.full_name, ', ' order by u.full_name) from conversation_members x join identity.users u on u.id = x.user_id where x.school_id = c.school_id and x.conversation_id = c.id and x.user_id <> app.user_id()) as people,
      (select left(body, 120) from messages x where x.school_id = c.school_id and x.conversation_id = c.id order by created_at desc limit 1) as preview
    from conversations c join conversation_members m on m.school_id = c.school_id and m.conversation_id = c.id and m.user_id = app.user_id() order by c.last_message_at desc limit 200`));
  // No preview here: message text is shown only once a conversation is opened, and opening is audited.
  r.get('/conversations/oversight', { perm: 'safeguarding.oversee_messages', summary: 'Conversations that involve students. Opening one is recorded' }, ({ tx }) => tx.q(`select c.id, c.subject, c.last_message_at,
    (select string_agg(u.full_name, ', ' order by u.full_name) from conversation_members x join identity.users u on u.id = x.user_id where x.school_id = c.school_id and x.conversation_id = c.id) as people from conversations c where c.involves_student order by c.last_message_at desc limit 200`));
  r.post('/conversations', { perm: 'comms.message', body: S.conversationInput, summary: 'Start a conversation' }, async ({ tx, ctx, body }) => {
    const ids = [...new Set(body.recipient_ids)].filter((x) => x !== ctx.user.id);
    const ok = await contacts(tx, ctx, null, ids);
    if (!ids.length || ok.length !== ids.length) throw forbidden('You cannot write to one of these people.');
    const c = await tx.insert('conversations', { subject: body.subject, created_by: ctx.user.id, involves_student: ctx.roleKeys.includes('student') || ok.some((o) => o.is_student) });
    for (const user_id of [ctx.user.id, ...ids]) await tx.insert('conversation_members', { conversation_id: c.id, user_id }, 'user_id');
    await tx.insert('messages', { conversation_id: c.id, sender_id: ctx.user.id, body: body.body });
    await tx.q('update conversation_members set last_read_at = now() where conversation_id = $1 and user_id = app.user_id()', [c.id]);
    await tx.notify(ids, `Message from ${ctx.user.full_name}`, body.subject, `/messages/${c.id}`);
    return { id: c.id };
  });
  r.get('/conversations/:id', { perm: 'member', summary: 'Read a conversation' }, async ({ tx, ctx, params }) => {
    const member = await tx.maybe('select 1 from conversation_members where conversation_id = $1 and user_id = app.user_id()', [params.id]);
    const c = await tx.one('select id, subject, involves_student from conversations where id = $1 and ($2 or (involves_student and $3))', [params.id, !!member, ctx.can('safeguarding.oversee_messages')], 'Conversation not found');
    if (member) await tx.q('update conversation_members set last_read_at = now() where conversation_id = $1 and user_id = app.user_id()', [c.id]);
    else await tx.audit('oversight_view', 'conversations', c.id);
    return {
      ...c, member: !!member, people: await tx.q('select u.id, u.full_name from conversation_members m join identity.users u on u.id = m.user_id where m.conversation_id = $1 order by u.full_name', [c.id]),
      messages: await tx.q('select m.id, m.body, m.created_at, u.full_name as sender, m.sender_id = app.user_id() as mine from messages m left join identity.users u on u.id = m.sender_id where m.conversation_id = $1 order by m.created_at limit 500', [c.id]),
    };
  });
  r.post('/conversations/:id/messages', { perm: 'comms.message', body: S.messageInput, idempotent: true, summary: 'Reply' }, async ({ tx, ctx, params, body }) => {
    const c = await tx.one('select c.id, c.subject from conversations c join conversation_members m on m.school_id = c.school_id and m.conversation_id = c.id where c.id = $1 and m.user_id = app.user_id()', [params.id], 'Conversation not found');
    const others = (await tx.q('select user_id from conversation_members where conversation_id = $1 and user_id <> app.user_id()', [c.id])).map((x) => x.user_id);
    // The contact rules apply to replies as well, except that a reply to staff who wrote first is always allowed.
    if (!ctx.isStaff && !(await tx.maybe(`select 1 from (${PEOPLE}) p where is_staff and user_id = any($1)`, [others]))) throw conflict('Nobody in this conversation can receive messages any more.');
    const m = await tx.insert('messages', { conversation_id: c.id, sender_id: ctx.user.id, body: body.body });
    await tx.q('update conversations set last_message_at = now() where id = $1', [c.id]);
    await tx.q('update conversation_members set last_read_at = now() where conversation_id = $1 and user_id = app.user_id()', [c.id]);
    await tx.notify(others, `Message from ${ctx.user.full_name}`, c.subject, `/messages/${c.id}`);
    return { id: m.id };
  });

  r.get('/notifications', { perm: 'member', summary: 'Own notifications' }, async ({ tx }) => ({
    items: await tx.q('select id, title, body, link, read_at, created_at from notifications where user_id = app.user_id() order by created_at desc limit 40'),
    unread: (await tx.one('select count(*) n from notifications where user_id = app.user_id() and read_at is null')).n,
    unread_messages: (await tx.one(`select count(*) n from conversation_members m join conversations c on c.school_id = m.school_id and c.id = m.conversation_id where m.user_id = app.user_id() and c.last_message_at > coalesce(m.last_read_at, '-infinity')`)).n,
  }));
  r.post('/notifications/read', { perm: 'member', body: z.object({ id: S.id.optional() }), summary: 'Mark one or all as read' }, async ({ tx, body }) => { await tx.q('update notifications set read_at = now() where user_id = app.user_id() and read_at is null and ($1::uuid is null or id = $1)', [body.id ?? null]); return { ok: true }; });
}
