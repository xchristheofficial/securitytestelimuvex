import { schemas as S } from '@elimuvex/shared';
import { z } from 'zod';
import { forbidden } from '../errors.ts';
import { like, pageQuery, paged, type Router } from '../http.ts';
import { audienceParams, audienceSql } from './comms.ts';
import { assertVisibleStudent, guardianUsers } from './people.ts';

export function operationsRoutes(r: Router) {
  // ---- calendar
  r.get('/events', { perm: 'member', query: z.object({ from: S.isoDate.optional(), to: S.isoDate.optional() }), summary: 'Events for the caller, with term dates' }, async ({ tx, ctx, query }) => {
    const { today } = await tx.one('select app.today() today');
    const from = query.from ?? today, to = query.to ?? null;
    return {
      events: await tx.q(`select e.*, c.name as class_name, (select response from event_rsvps x where x.school_id = e.school_id and x.event_id = e.id and x.user_id = app.user_id()) as my_response, (select count(*) from event_rsvps x where x.school_id = e.school_id and x.event_id = e.id and x.response = 'yes') as going
        from events e left join classes c on c.school_id = e.school_id and c.id = e.class_id where ${audienceSql('e')} and (e.ends_at at time zone $7)::date >= $5 and ($6::date is null or (e.starts_at at time zone $7)::date <= $6) order by e.starts_at limit 300`, [...audienceParams(ctx, ctx.can('events.manage')), from, to, ctx.school.timezone]),
      terms: await tx.q('select name, starts_on, ends_on from terms where ends_on >= $1 and ($2::date is null or starts_on <= $2) order by starts_on', [from, to]),
    };
  });
  r.post('/events', { perm: 'events.manage', body: S.eventInput, summary: 'Add an event' }, ({ tx, ctx, body }) => tx.insert('events', { ...body, created_by: ctx.user.id }));
  r.put('/events/:id', { perm: 'events.manage', body: S.eventInput, summary: 'Edit an event' }, ({ tx, body, params }) => tx.update('events', params.id, body));
  r.delete('/events/:id', { perm: 'events.manage', summary: 'Remove an event' }, ({ tx, params }) => tx.remove('events', params.id));
  r.put('/events/:id/rsvp', { perm: 'member', body: S.rsvpInput, summary: 'Say whether you are coming' }, async ({ tx, ctx, params, body }) => {
    await tx.one(`select 1 from events e where ${audienceSql('e')} and e.id = $5`, [...audienceParams(ctx, ctx.can('events.manage')), params.id], 'Event not found');
    await tx.q('insert into event_rsvps (school_id, event_id, user_id, response) values (app.school_id(), $1, app.user_id(), $2) on conflict (school_id, event_id, user_id) do update set response = excluded.response', [params.id, body.response]);
    return { response: body.response };
  });

  // ---- visitors
  r.get('/visitors', { perm: 'visitors.manage', query: pageQuery.extend({ on_site: z.stringbool().default(false) }), summary: 'Visitor book' }, ({ tx, query }) => paged(tx, `select * from visitors where (not $1 or signed_out_at is null) and ($2::text is null or full_name ilike $2 or organisation ilike $2) order by signed_in_at desc`, [query.on_site, like(query.q)], query));
  r.post('/visitors', { perm: 'visitors.manage', body: S.visitorInput, summary: 'Sign a visitor in' }, ({ tx, ctx, body }) => tx.insert('visitors', { ...body, recorded_by: ctx.user.id }));
  r.post('/visitors/:id/out', { perm: 'visitors.manage', summary: 'Sign a visitor out' }, ({ tx, params }) => tx.one('update visitors set signed_out_at = now() where id = $1 and signed_out_at is null returning id, signed_out_at', [params.id], 'This visitor has already signed out.'));

  // ---- behaviour
  r.get('/behaviour', { perm: 'member', query: pageQuery.extend({ student_id: S.id.optional(), kind: z.enum(['merit', 'incident']).optional() }), summary: 'Merits and incidents the caller may see' }, ({ tx, query }) => paged(tx, `select b.id, b.student_id, b.kind, b.category, b.points, b.description, b.action_taken, b.share_with_parents, b.on_date, s.first_name, s.last_name, u.full_name as recorded_by_name, b.recorded_by = app.user_id() as mine from behaviour_records b join students s on s.school_id = b.school_id and s.id = b.student_id left join identity.users u on u.id = b.recorded_by
    where b.student_id in (select app.visible_student_ids()) and (b.share_with_parents or app.has_perm('behaviour.record')) and ($1::uuid is null or b.student_id = $1) and ($2::text is null or b.kind = $2) and ($3::text is null or concat(s.first_name, ' ', s.last_name) ilike $3 or b.category ilike $3) order by b.on_date desc, b.id`, [query.student_id ?? null, query.kind ?? null, like(query.q)], query));
  r.post('/behaviour', { perm: 'behaviour.record', body: S.behaviourInput, summary: 'Record a merit or incident' }, async ({ tx, ctx, body }) => {
    await assertVisibleStudent(tx, body.student_id);
    const b = await tx.insert('behaviour_records', { ...body, recorded_by: ctx.user.id });
    if (body.share_with_parents) { const s = await tx.one('select first_name from students where id = $1', [body.student_id]); await tx.notify(await guardianUsers(tx, [body.student_id]), `${body.kind === 'merit' ? 'Merit for' : 'Incident involving'} ${s.first_name}`, body.category, `/students/${body.student_id}?tab=behaviour`); }
    return b;
  });
  r.delete('/behaviour/:id', { perm: 'behaviour.record', summary: 'Remove a record made in error (own, or any with full student access)' }, async ({ tx, ctx, params }) => {
    const b = await tx.one('select recorded_by from behaviour_records where id = $1', [params.id]);
    if (b.recorded_by !== ctx.user.id && !ctx.can('students.write')) throw forbidden('Only the person who recorded this can remove it.');
    await tx.remove('behaviour_records', params.id);
  });
}
