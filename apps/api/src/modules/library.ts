import { schemas as S } from '@elimuvex/shared';
import { z } from 'zod';
import type { Tx } from '../db.ts';
import { conflict, invalid } from '../errors.ts';
import { like, pageQuery, paged, type Router } from '../http.ts';

const addCopies = async (tx: Tx, bookId: string, n: number) => { for (let i = 0; i < n; i++) await tx.insert('book_copies', { book_id: bookId, barcode: `B${String((await tx.one(`select app.next_number('barcode') n`)).n).padStart(6, '0')}` }); };
const LOANS = `select l.id, l.loaned_on, l.due_on, l.returned_on, l.returned_on is null and l.due_on < app.today() as overdue, c.barcode, b.title, b.author, l.student_id, coalesce(s.first_name || ' ' || s.last_name, st.full_name) as borrower, st.user_id as staff_user from loans l join book_copies c on c.school_id = l.school_id and c.id = l.copy_id join books b on b.school_id = c.school_id and b.id = c.book_id
  left join students s on s.school_id = l.school_id and s.id = l.student_id left join staff st on st.school_id = l.school_id and st.id = l.staff_id`;

export function libraryRoutes(r: Router) {
  r.get('/library/books', { perm: 'member', query: pageQuery, summary: 'Catalogue with live availability' }, ({ tx, query }) => paged(tx, `select b.*, (select count(*) from book_copies c where c.school_id = b.school_id and c.book_id = b.id and c.status = 'available') as copies,
    (select count(*) from book_copies c where c.school_id = b.school_id and c.book_id = b.id and c.status = 'available' and not exists (select 1 from loans l where l.school_id = c.school_id and l.copy_id = c.id and l.returned_on is null)) as free
    from books b where ($1::text is null or b.title ilike $1 or b.author ilike $1 or b.isbn ilike $1 or b.category ilike $1) order by b.title`, [like(query.q)], query));
  r.post('/library/books', { perm: 'library.manage', body: S.bookInput, summary: 'Add a book and its copies' }, async ({ tx, body }) => { const { copies, ...b } = body; const book = await tx.insert('books', b); await addCopies(tx, book.id, copies); return book; });
  r.put('/library/books/:id', { perm: 'library.manage', body: S.bookInput.omit({ copies: true }), summary: 'Edit a book' }, ({ tx, body, params }) => tx.update('books', params.id, body));
  r.get('/library/books/:id/copies', { perm: 'library.manage', summary: 'Copies of a book' }, ({ tx, params }) => tx.q(`select c.*, (select l.due_on from loans l where l.school_id = c.school_id and l.copy_id = c.id and l.returned_on is null) as on_loan_until from book_copies c where c.book_id = $1 order by c.barcode`, [params.id]));
  r.post('/library/books/:id/copies', { perm: 'library.manage', body: z.object({ count: z.number().int().min(1).max(200) }), summary: 'Add copies' }, async ({ tx, body, params }) => { await tx.one('select id from books where id = $1', [params.id]); await addCopies(tx, params.id, body.count); return { added: body.count }; });
  r.patch('/library/copies/:id', { perm: 'library.manage', body: z.object({ status: z.enum(['available', 'lost', 'withdrawn']) }), summary: 'Mark a copy lost, withdrawn or available' }, ({ tx, body, params }) => tx.update('book_copies', params.id, body));
  r.get('/library/loans', { perm: 'member', query: pageQuery.extend({ state: z.enum(['open', 'overdue', 'returned']).default('open') }), summary: 'Loans: all for librarians, own otherwise' }, ({ tx, query }) => paged(tx, `select * from (${LOANS}) x where (app.has_perm('library.manage') or x.student_id in (select app.own_student_ids()) or x.staff_user = app.user_id())
    and case $1 when 'open' then x.returned_on is null when 'overdue' then x.overdue else x.returned_on is not null end and ($2::text is null or x.title ilike $2 or x.borrower ilike $2 or x.barcode ilike $2) order by x.due_on`, [query.state, like(query.q)], query));
  r.post('/library/loans', { perm: 'library.manage', body: S.loanInput, summary: 'Lend a copy' }, async ({ tx, ctx, body }) => {
    const c = await tx.maybe('select * from book_copies where upper(barcode) = upper($1) for update', [body.barcode]);
    if (!c) throw invalid('No copy has that barcode.', 'barcode');
    if (c.status !== 'available') throw conflict(`This copy is marked ${c.status}.`);
    const { today } = await tx.one('select app.today() today');
    if (body.due_on < today) throw invalid('The return date is in the past.', 'due_on');
    if (await tx.maybe('select 1 from loans where copy_id = $1 and returned_on is null', [c.id])) throw conflict('This copy is already on loan.');
    if (await tx.maybe('select 1 from loans where returned_on is null and due_on < app.today() and (student_id = $1 or staff_id = $2)', [body.student_id, body.staff_id])) throw conflict('This borrower has an overdue book to return first.');
    return tx.insert('loans', { copy_id: c.id, student_id: body.student_id, staff_id: body.staff_id, loaned_on: today, due_on: body.due_on, issued_by: ctx.user.id });
  });
  r.post('/library/loans/:id/return', { perm: 'library.manage', summary: 'Take a book back' }, ({ tx, params }) => tx.one('update loans set returned_on = app.today() where id = $1 and returned_on is null returning id, returned_on', [params.id], 'This book was already returned.'));
}
