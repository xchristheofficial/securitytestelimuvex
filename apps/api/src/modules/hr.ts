import { schemas as S } from '@elimuvex/shared';
import type { Tx } from '../db.ts';
import { conflict, invalid } from '../errors.ts';
import type { Router } from '../http.ts';
import { crud } from './academics.ts';

const LEAVE = `select l.*, t.name as leave_type, s.full_name, s.user_id is not distinct from app.user_id() as mine, d.full_name as decided_by_name from leave_requests l join leave_types t on t.school_id = l.school_id and t.id = l.leave_type_id join staff s on s.school_id = l.school_id and s.id = l.staff_id left join identity.users d on d.id = l.decided_by`;
/** Weekdays (Mon–Fri) in the range. Exported for unit tests. */
export function workingDays(from: string, to: string): number {
  let n = 0;
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) n++;
  return n;
}
const used = async (tx: Tx, staffId: string, typeId: string, date: string) => (await tx.one(`select coalesce(sum(days), 0)::int n from leave_requests where staff_id = $1 and leave_type_id = $2 and status in ('approved', 'pending') and extract(year from starts_on) = extract(year from $3::date)`, [staffId, typeId, date])).n;
/** Everyone who holds a permission, for routing a task to them. */
export const holders = async (tx: Tx, permission: string): Promise<string[]> => (await tx.q(`select distinct m.user_id from memberships m join membership_roles mr on mr.school_id = m.school_id and mr.membership_id = m.id join roles r on r.school_id = mr.school_id and r.id = mr.role_id where m.school_id = app.school_id() and m.status = 'active' and $1 = any(r.permissions)`, [permission])).map((x) => x.user_id);

export function hrRoutes(r: Router) {
  crud(r, { path: '/leave-types', table: 'leave_types', schema: S.leaveTypeInput, read: 'member', write: 'leave.approve', order: 'name', label: 'leave types' });
  r.get('/leave', { perm: 'member', summary: 'Leave: everyone for approvers, own requests otherwise' }, async ({ tx }) => ({
    requests: await tx.q(`select * from (${LEAVE}) x where app.has_perm('leave.approve') or app.has_perm('staff.read') or x.mine order by (x.status = 'pending') desc, x.starts_on desc limit 300`),
    balances: await tx.q(`select t.id, t.name, t.days_per_year, t.days_per_year - coalesce((select sum(days) from leave_requests l where l.school_id = t.school_id and l.leave_type_id = t.id and l.staff_id = app.my_staff_id() and l.status in ('approved', 'pending') and extract(year from l.starts_on) = extract(year from app.today())), 0)::int as remaining from leave_types t where app.my_staff_id() is not null order by t.name`),
  }));
  r.post('/leave', { perm: 'member', body: S.leaveInput, summary: 'Ask for leave' }, async ({ tx, body }) => {
    const { id: staffId } = await tx.one('select app.my_staff_id() id');
    if (!staffId) throw conflict('Your account is not linked to a staff record. Ask HR to link it.');
    if (body.ends_on < body.starts_on) throw invalid('The last day must be on or after the first.', 'ends_on');
    if (body.starts_on.slice(0, 4) !== body.ends_on.slice(0, 4)) throw invalid('Leave that crosses into a new year needs one request per year.', 'ends_on');
    const days = workingDays(body.starts_on, body.ends_on);
    if (!days) throw invalid('Those dates are all weekend days.', 'starts_on');
    await tx.lock(`leave:${staffId}`);
    if (await tx.maybe(`select 1 from leave_requests where staff_id = $1 and status in ('pending', 'approved') and starts_on <= $3 and ends_on >= $2`, [staffId, body.starts_on, body.ends_on])) throw conflict('You already have leave requested on some of those days.');
    const type = await tx.one('select * from leave_types where id = $1', [body.leave_type_id]);
    const left = type.days_per_year - await used(tx, staffId, type.id, body.starts_on);
    if (days > left) throw conflict(`That is ${days} working days, but you have ${Math.max(0, left)} of ${type.name.toLowerCase()} left this year.`);
    const l = await tx.insert('leave_requests', { ...body, staff_id: staffId, days });
    await tx.notify(await holders(tx, 'leave.approve'), 'Leave request to review', `${days} working days from ${body.starts_on}`, '/leave');
    return l;
  });
  r.post('/leave/:id/decide', { perm: 'leave.approve', body: S.decisionInput, summary: 'Approve or decline leave' }, async ({ tx, ctx, params, body }) => {
    await tx.one('select id from leave_requests where id = $1 for update', [params.id]);
    const l = await tx.one(`select * from (${LEAVE}) x where x.id = $1`, [params.id]);
    if (l.status !== 'pending') throw conflict('This request was already decided.');
    if (l.mine) throw conflict('Someone else has to decide your own leave.');
    const { user_id } = await tx.one('select user_id from staff where id = $1', [l.staff_id]);
    await tx.notify([user_id], `Leave ${body.decision}`, `${l.leave_type}, ${l.starts_on} to ${l.ends_on}`, '/leave');
    return tx.update('leave_requests', params.id, { status: body.decision, decided_by: ctx.user.id, decision_note: body.note });
  });
  r.post('/leave/:id/cancel', { perm: 'member', summary: 'Cancel own pending leave' }, ({ tx, params }) => tx.one(`update leave_requests set status = 'cancelled' where id = $1 and staff_id = app.my_staff_id() and status = 'pending' returning id`, [params.id], 'Only your own pending requests can be cancelled.'));
}
