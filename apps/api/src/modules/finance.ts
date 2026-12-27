import { formatMoney, schemas as S } from '@elimuvex/shared';
import { z } from 'zod';
import type { Tx } from '../db.ts';
import { conflict, invalid } from '../errors.ts';
import { like, pageQuery, paged, type Router } from '../http.ts';
import { crud } from './academics.ts';
import { guardianUsers } from './people.ts';

const number = async (tx: Tx, name: string, prefix: string) => { const { n, y } = await tx.one('select app.next_number($1) n, extract(year from app.today())::int y', [name]); return `${prefix}-${y}-${String(n).padStart(5, '0')}`; };
const INVOICE = `select i.*, i.voided_at is not null as voided, s.first_name, s.last_name, s.admission_no, c.name as class_name, t.name as term, case when i.voided_at is not null then 'void' when i.balance_minor <= 0 then 'paid' when i.due_on < app.today() then 'overdue' when i.paid_minor > 0 then 'part_paid' else 'due' end as state
  from invoice_balances i join students s on s.school_id = i.school_id and s.id = i.student_id left join classes c on c.school_id = s.school_id and c.id = s.class_id left join terms t on t.school_id = i.school_id and t.id = i.term_id`;

export function financeRoutes(r: Router) {
  crud(r, { path: '/fee-items', table: 'fee_items', schema: S.feeItemInput, read: 'finance.read', write: 'finance.write', order: 'archived, name', label: 'fees' });

  r.get('/finance/summary', { perm: 'finance.read', summary: 'Billed, collected, outstanding and spending' }, async ({ tx }) => ({
    ...await tx.one(`select coalesce(sum(total_minor), 0)::bigint billed, coalesce(sum(paid_minor), 0)::bigint collected, coalesce(sum(balance_minor), 0)::bigint outstanding, coalesce(sum(balance_minor) filter (where due_on < app.today()), 0)::bigint overdue, count(*) filter (where balance_minor > 0 and due_on < app.today()) overdue_count from invoice_balances where voided_at is null`),
    ...await tx.one(`select coalesce(sum(amount_minor) filter (where status = 'approved'), 0)::bigint spent, count(*) filter (where status = 'pending') expenses_pending from expenses`),
    by_class: await tx.q(`select coalesce(c.name, 'No class') as class_name, sum(i.total_minor)::bigint billed, sum(i.paid_minor)::bigint collected, sum(i.balance_minor)::bigint outstanding from invoice_balances i join students s on s.school_id = i.school_id and s.id = i.student_id left join classes c on c.school_id = s.school_id and c.id = s.class_id where i.voided_at is null group by 1 order by outstanding desc`),
    recent: await tx.q(`select p.id, p.receipt_no, p.amount_minor, p.method, p.paid_on, p.invoice_id, s.first_name, s.last_name from payments p join invoices i on i.school_id = p.school_id and i.id = p.invoice_id join students s on s.school_id = i.school_id and s.id = i.student_id where p.voided_at is null order by p.created_at desc limit 8`),
  }));
  r.get('/invoices', { perm: 'member', query: pageQuery.extend({ state: z.enum(['due', 'part_paid', 'overdue', 'paid', 'void']).optional(), student_id: S.id.optional() }), summary: 'Invoices: all for finance staff, own children for parents' }, ({ tx, query }) => paged(tx, `select * from (${INVOICE}) x where (app.has_perm('finance.read') or x.student_id in (select app.own_student_ids())) and ($1::text is null or x.state = $1) and ($2::uuid is null or x.student_id = $2)
      and ($3::text is null or x.number ilike $3 or concat(x.first_name, ' ', x.last_name) ilike $3 or x.admission_no ilike $3) order by x.issued_on desc, x.number desc`, [query.state ?? null, query.student_id ?? null, like(query.q)], query));
  r.post('/invoices/run', { perm: 'finance.write', body: S.invoiceRunInput, idempotent: true, summary: 'Bill classes or students. Fees already billed for the same term are skipped' }, async ({ tx, ctx, body }) => {
    await tx.lock('billing');
    const fees = await tx.q('select f.* from fee_items f where f.id = any($1) and not f.archived', [body.fee_item_ids]);
    if (fees.length !== new Set(body.fee_item_ids).size) throw invalid('A chosen fee was not found.', 'fee_item_ids');
    const { today } = await tx.one('select app.today() today');
    if (body.due_on < today) throw invalid('The due date is in the past.', 'due_on');
    const students = await tx.q(`select s.id, s.first_name, c.grade_level_id, coalesce(array_agg(l.fee_item_id) filter (where l.fee_item_id is not null), '{}') as billed from students s left join classes c on c.school_id = s.school_id and c.id = s.class_id
      left join invoices i on i.school_id = s.school_id and i.student_id = s.id and i.voided_at is null and i.term_id is not distinct from $3 left join invoice_lines l on l.school_id = i.school_id and l.invoice_id = i.id
      where s.status = 'active' and (s.class_id = any($1) or s.id = any($2)) group by s.id, s.first_name, s.last_name, c.grade_level_id order by s.last_name, s.first_name`, [body.class_ids, body.student_ids, body.term_id]);
    let created = 0, total = 0;
    for (const s of students) {
      const lines = fees.filter((f) => (!f.grade_level_id || f.grade_level_id === s.grade_level_id) && !(body.term_id && s.billed.includes(f.id)));
      if (!lines.length) continue;
      const sum = lines.reduce((n, f) => n + f.amount_minor, 0);
      const i = await tx.insert('invoices', { number: await number(tx, 'invoice', 'INV'), student_id: s.id, term_id: body.term_id, issued_on: today, due_on: body.due_on, total_minor: sum, created_by: ctx.user.id });
      for (const f of lines) await tx.insert('invoice_lines', { invoice_id: i.id, fee_item_id: f.id, description: f.name, amount_minor: f.amount_minor });
      await tx.notify(await guardianUsers(tx, [s.id]), `New invoice for ${s.first_name}`, `${formatMoney(sum, ctx.school.currency, ctx.school.locale)} due ${body.due_on}`, `/finance/invoices/${i.id}`);
      created++; total += sum;
    }
    return { created, skipped: students.length - created, total_minor: total };
  });
  r.get('/invoices/:id', { perm: 'member', summary: 'Invoice with lines and payments' }, async ({ tx, params }) => ({
    ...await tx.one(`select * from (${INVOICE}) x where x.id = $1 and (app.has_perm('finance.read') or x.student_id in (select app.own_student_ids()))`, [params.id], 'Invoice not found'),
    lines: await tx.q('select id, description, amount_minor from invoice_lines where invoice_id = $1 order by description', [params.id]),
    payments: await tx.q('select p.id, p.receipt_no, p.amount_minor, p.method, p.reference, p.paid_on, p.voided_at, p.void_reason, u.full_name as received_by from payments p left join identity.users u on u.id = p.received_by where p.invoice_id = $1 order by p.created_at', [params.id]),
  }));
  r.post('/payments', { perm: 'finance.write', body: S.paymentInput, idempotent: true, summary: 'Record a payment received' }, async ({ tx, ctx, body }) => {
    await tx.one('select id from invoices where id = $1 for update', [body.invoice_id], 'Invoice not found'); // one payment at a time per invoice
    const i = await tx.one('select * from invoice_balances where id = $1', [body.invoice_id]);
    if (i.voided_at) throw conflict('This invoice has been voided.');
    if (body.amount_minor > i.balance_minor) throw invalid(`The balance is ${formatMoney(i.balance_minor, ctx.school.currency, ctx.school.locale)}. A payment cannot be more than that.`, 'amount_minor');
    if (await tx.maybe('select 1 where $1::date > app.today()', [body.paid_on])) throw invalid('The payment date is in the future.', 'paid_on');
    const p = await tx.insert('payments', { ...body, receipt_no: await number(tx, 'receipt', 'RCT'), received_by: ctx.user.id });
    await tx.notify(await guardianUsers(tx, [i.student_id]), 'Payment received', `${formatMoney(body.amount_minor, ctx.school.currency, ctx.school.locale)}, receipt ${p.receipt_no}`, `/finance/invoices/${i.id}`);
    return p;
  });
  r.post('/payments/:id/void', { perm: 'finance.approve', body: S.voidInput, summary: 'Void a payment. The record stays, with the reason' }, async ({ tx, params, body }) => tx.one('update payments set voided_at = now(), void_reason = $2 where id = $1 and voided_at is null returning id', [params.id, body.reason], 'This payment is already void.'));
  r.post('/invoices/:id/void', { perm: 'finance.approve', body: S.voidInput, summary: 'Void an invoice that has no live payments' }, async ({ tx, params, body }) => {
    await tx.one('select id from invoices where id = $1 for update', [params.id]);
    if (await tx.maybe('select 1 from payments where invoice_id = $1 and voided_at is null limit 1', [params.id])) throw conflict('Void its payments first.');
    return tx.one('update invoices set voided_at = now(), void_reason = $2 where id = $1 and voided_at is null returning id', [params.id, body.reason], 'This invoice is already void.');
  });

  r.get('/expenses', { perm: 'finance.read', query: pageQuery.extend({ status: z.enum(['pending', 'approved', 'declined']).optional() }), summary: 'Expenses' }, ({ tx, query }) => paged(tx, `select e.*, a.full_name as requested_by_name, d.full_name as decided_by_name, e.requested_by = app.user_id() as mine from expenses e left join identity.users a on a.id = e.requested_by left join identity.users d on d.id = e.decided_by
    where ($1::text is null or e.status = $1) and ($2::text is null or e.description ilike $2 or e.category ilike $2 or e.payee ilike $2) order by e.spent_on desc, e.id`, [query.status ?? null, like(query.q)], query));
  r.post('/expenses', { perm: 'finance.write', body: S.expenseInput, summary: 'Request an expense' }, ({ tx, ctx, body }) => tx.insert('expenses', { ...body, requested_by: ctx.user.id }));
  r.post('/expenses/:id/decide', { perm: 'finance.approve', body: S.decisionInput, summary: 'Approve or decline an expense raised by someone else' }, async ({ tx, ctx, params, body }) => {
    const e = await tx.one('select * from expenses where id = $1 for update', [params.id]);
    if (e.status !== 'pending') throw conflict('This expense was already decided.');
    if (e.requested_by === ctx.user.id) throw conflict('Someone else has to decide an expense you raised.');
    await tx.notify([e.requested_by], `Expense ${body.decision}`, e.description, '/finance?tab=expenses');
    return tx.update('expenses', params.id, { status: body.decision, decided_by: ctx.user.id, decision_note: body.note });
  });
}
