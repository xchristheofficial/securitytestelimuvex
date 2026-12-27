import { schemas as S } from '@elimuvex/shared';
import { openText, sealText } from '../crypto.ts';
import { invalid } from '../errors.ts';
import type { Router, TenantCtx } from '../http.ts';
import { holders } from './hr.ts';

export function safeguardingRoutes(r: Router) {
  const aad = (ctx: TenantCtx, id: string) => `concern:${ctx.school.id}:${id}`;
  // Anyone in the school can raise a concern. They get a reference and cannot read it, or any other concern, back:
  // the database hides these rows without safeguarding.manage, so nothing is returned from the insert either.
  r.post('/concerns', { perm: 'safeguarding.report', body: S.concernInput, summary: 'Raise a safeguarding concern' }, async ({ tx, ctx, body }) => {
    const { narrative, ...c } = body, id = crypto.randomUUID();
    if (c.student_id && !(await tx.maybe('select 1 where $1::uuid in (select app.visible_student_ids())', [c.student_id]))) throw invalid('Choose a student you work with, or leave it blank and name them in the description.', 'student_id');
    const reference = `SG-${String((await tx.one(`select app.next_number('concern') n`)).n).padStart(4, '0')}`;
    await tx.insert('safeguarding_concerns', { id, ...c, reference, narrative_enc: sealText(narrative, aad(ctx, id)), reported_by: ctx.user.id }, '');
    const leads = await holders(tx, 'safeguarding.manage');
    // The notification says nothing about the child or the concern: it may appear on a shared screen.
    await tx.notify(leads, body.urgency === 'routine' ? 'New safeguarding concern' : `Safeguarding concern: ${body.urgency}`, `Reference ${reference}`, `/safeguarding/${id}`);
    return { reference, leads: leads.length };
  });
  r.get('/concerns', { perm: 'safeguarding.manage', summary: 'Safeguarding cases, without narratives' }, ({ tx }) => tx.q(`select c.id, c.reference, c.category, c.urgency, c.status, c.occurred_on, c.created_at, s.first_name, s.last_name, u.full_name as reported_by from safeguarding_concerns c left join students s on s.school_id = c.school_id and s.id = c.student_id left join identity.users u on u.id = c.reported_by
    order by (c.status = 'closed'), case c.urgency when 'immediate' then 0 when 'urgent' then 1 else 2 end, c.created_at desc limit 500`));
  r.get('/concerns/:id', { perm: 'safeguarding.manage', summary: 'One case; opening it is recorded' }, async ({ tx, ctx, params }) => {
    const { narrative_enc, ...c } = await tx.one('select c.*, s.first_name, s.last_name, u.full_name as reported_by from safeguarding_concerns c left join students s on s.school_id = c.school_id and s.id = c.student_id left join identity.users u on u.id = c.reported_by where c.id = $1', [params.id]);
    await tx.audit('view', 'safeguarding_concerns', c.id);
    const actions = await tx.q('select a.id, a.note_enc, a.new_status, a.created_at, u.full_name as author from concern_actions a left join identity.users u on u.id = a.author_id where a.concern_id = $1 order by a.created_at', [c.id]);
    return { ...c, narrative: openText(narrative_enc, aad(ctx, c.id)), actions: actions.map(({ note_enc, ...a }) => ({ ...a, note: note_enc ? openText(note_enc, aad(ctx, c.id)) : null })) };
  });
  r.post('/concerns/:id/actions', { perm: 'safeguarding.manage', body: S.concernUpdate, summary: 'Add a note or change status' }, async ({ tx, ctx, params, body }) => {
    const c = await tx.one('select id, status from safeguarding_concerns where id = $1', [params.id]);
    if (body.status === 'closed' && !body.note) throw invalid('Write how this was resolved before closing it.', 'note');
    await tx.insert('concern_actions', { concern_id: c.id, note_enc: body.note ? sealText(body.note, aad(ctx, c.id)) : null, new_status: body.status && body.status !== c.status ? body.status : null, author_id: ctx.user.id });
    if (body.status) await tx.update('safeguarding_concerns', c.id, { status: body.status });
    return { ok: true };
  });
}
