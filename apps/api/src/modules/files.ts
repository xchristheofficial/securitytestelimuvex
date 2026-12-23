import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { config } from '../config.ts';
import { open, seal, sha256 } from '../crypto.ts';
import type { Row, Tx } from '../db.ts';
import { HttpError, conflict, invalid } from '../errors.ts';
import type { Router, TenantCtx } from '../http.ts';

const SCOPES = ['school', 'student', 'lesson', 'assignment', 'submission'] as const;
type Scope = (typeof SCOPES)[number];
const TYPES: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', txt: 'text/plain', csv: 'text/csv',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', odt: 'application/vnd.oasis.opendocument.text', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', zip: 'application/zip',
};
const pathFor = (schoolId: string, id: string) => resolve(config.storageDir, schoolId, id.slice(0, 2), id);
const aad = (schoolId: string, id: string) => `file:${schoolId}:${id}`;

/** A file inherits its access rules from the thing it is attached to. */
async function allowed(tx: Tx, ctx: TenantCtx, scope: Scope, id: string, write: boolean): Promise<boolean> {
  const yes = async (sql: string) => !!(await tx.maybe(sql, [id]));
  switch (scope) {
    case 'school': return id === ctx.school.id && (!write || ctx.can('school.manage'));
    case 'student': return write ? ctx.can('students.write') && yes('select 1 from students where id = $1') : ctx.can('students.records', 'students.write') ? yes('select 1 from students where id = $1') : yes('select 1 where $1::uuid in (select app.own_student_ids())');
    case 'lesson': return yes(`select 1 from lessons where id = $1 and (app.manages_course(course_id) ${write ? '' : `or (status = 'published' and course_id in (select app.visible_course_ids()))`})`);
    case 'assignment': return yes(`select 1 from assignments where id = $1 and (app.manages_course(course_id) ${write ? '' : `or (status <> 'draft' and course_id in (select app.visible_course_ids()))`})`);
    case 'submission': return write
      ? yes('select 1 from submissions s join students st on st.school_id = s.school_id and st.id = s.student_id where s.id = $1 and st.user_id = app.user_id() and s.graded_at is null')
      : yes('select 1 from submissions s join assignments a on a.school_id = s.school_id and a.id = s.assignment_id where s.id = $1 and (app.manages_course(a.course_id) or s.student_id in (select app.own_student_ids()))');
  }
}
export const filesFor = (tx: Tx, scope: Scope, id: string): Promise<Row[]> => tx.q('select id, name, mime, size, created_at from files where scope = $1 and scope_id = $2 order by created_at', [scope, id]);

export function fileRoutes(r: Router) {
  const query = z.object({ scope: z.enum(SCOPES), scope_id: z.uuid() });
  r.get('/files', { perm: 'member', query, summary: 'Files attached to something the caller can see' }, async ({ tx, ctx, query: q }) => {
    if (!(await allowed(tx, ctx, q.scope, q.scope_id, false))) throw new HttpError(404, 'not_found', 'Not found');
    return filesFor(tx, q.scope, q.scope_id);
  });
  r.post('/files', { perm: 'member', query, summary: 'Upload a file (multipart, field "file")' }, async ({ tx, ctx, query: q, req }) => {
    if (!(await allowed(tx, ctx, q.scope, q.scope_id, true))) throw new HttpError(404, 'not_found', 'Not found');
    const part = await req.file();
    if (!part) throw invalid('Choose a file.');
    const ext = part.filename.split('.').pop()?.toLowerCase() ?? '';
    const mime = TYPES[ext];
    if (!mime) throw invalid(`.${ext} files are not accepted. Use a document, image, audio, video or zip file.`);
    const data = await part.toBuffer();
    if (!data.length) throw invalid('That file is empty.');
    if (q.scope === 'school' && (!mime.startsWith('image/') || data.length > 1_000_000)) throw invalid('Use an image under 1 MB for the logo.');
    const { n } = await tx.one('select count(*) n from files where scope = $1 and scope_id = $2', [q.scope, q.scope_id]);
    if (q.scope !== 'school' && n >= 20) throw conflict('Up to 20 files can be attached here.');
    const id = crypto.randomUUID(), path = pathFor(ctx.school.id, id);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, seal(data, aad(ctx.school.id, id)), { mode: 0o600 });
    await rename(`${path}.tmp`, path);
    try {
      const row = await tx.insert('files', { id, scope: q.scope, scope_id: q.scope_id, name: part.filename.replace(/[/\\\x00-\x1f]/g, '_').slice(-180), mime, size: data.length, sha256: sha256(data), uploaded_by: ctx.user.id }, 'id, name, mime, size, created_at');
      if (q.scope === 'school') await tx.q('update schools set logo_file_id = $1 where id = app.school_id()', [id]);
      return row;
    } catch (e) { await unlink(path).catch(() => {}); throw e; }
  });
  r.get('/files/:id/content', { perm: 'member', summary: 'Download a file' }, async ({ tx, ctx, params, reply }) => {
    const f = await tx.one('select * from files where id = $1', [params.id]);
    if (!(await allowed(tx, ctx, f.scope, f.scope_id, false))) throw new HttpError(404, 'not_found', 'Not found');
    const data = open(await readFile(pathFor(ctx.school.id, f.id)), aad(ctx.school.id, f.id));
    const inline = f.mime.startsWith('image/');
    reply.header('content-type', f.mime).header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`).header('content-security-policy', "sandbox; default-src 'none'").header('x-content-type-options', 'nosniff');
    return reply.send(data);
  });
  r.delete('/files/:id', { perm: 'member', summary: 'Remove a file' }, async ({ tx, ctx, params }) => {
    const f = await tx.one('select * from files where id = $1', [params.id]);
    if (!(await allowed(tx, ctx, f.scope, f.scope_id, true))) throw new HttpError(404, 'not_found', 'Not found');
    if (f.scope === 'school') await tx.q('update schools set logo_file_id = null where id = app.school_id() and logo_file_id = $1', [f.id]);
    await tx.remove('files', f.id);
    await unlink(pathFor(ctx.school.id, f.id)).catch(() => {});
  });
}
