import { schemas as S } from '@elimuvex/shared';
import { z } from 'zod';
import { cardCode, readCardCode } from '../crypto.ts';
import type { Tx } from '../db.ts';
import { conflict, invalid } from '../errors.ts';
import type { Router } from '../http.ts';
import { guardianUsers } from './people.ts';

const qrOn = async (tx: Tx) => { if (!(await tx.maybe(`select 1 from vision.capabilities where id = 'qr_attendance' and enabled`))) throw conflict('ID card scanning is switched off for this school. It can be turned on in Vision settings.'); };

export function visionRoutes(r: Router) {
  r.get('/vision', { perm: ['vision.scan', 'vision.manage'], summary: 'What Vision may do in this school' }, async ({ tx }) => ({
    capabilities: await tx.q(`select c.id, c.enabled, c.id = 'biometric_attendance' and not exists (select 1 from biometric.validations v where v.method = 'biometric_attendance' and v.expires_at > now()) as locked from vision.capabilities c order by c.id desc`),
    cards: (await tx.one('select count(*) n from vision.id_cards where revoked_at is null')).n,
  }));
  r.patch('/vision/capabilities/:key', { perm: 'vision.manage', body: S.capabilityInput, summary: 'Turn a capability on or off. The database refuses unvalidated biometrics' }, ({ tx, params, body }) => tx.one('update vision.capabilities set enabled = $2 where id = $1 returning id, enabled', [params.key, body.enabled]));

  // ---- ID cards
  r.get('/vision/cards', { perm: 'vision.manage', query: z.object({ class_id: S.id }), summary: 'ID cards for a class, ready to print' }, async ({ tx, ctx, query }) => (await tx.q(`select s.id as student_id, s.first_name, s.last_name, s.admission_no, c.name as class_name, i.id as card_id, i.issued_at from students s join classes c on c.school_id = s.school_id and c.id = s.class_id left join vision.id_cards i on i.school_id = s.school_id and i.student_id = s.id and i.revoked_at is null
    where s.class_id = $1 and s.status = 'active' order by s.last_name, s.first_name`, [query.class_id])).map((x) => ({ ...x, code: x.card_id ? cardCode(ctx.school.id, x.card_id) : null })));
  r.post('/vision/cards', { perm: 'vision.manage', body: S.issueCardsInput, summary: 'Issue cards; replacing one cancels the old one' }, async ({ tx, ctx, body }) => {
    if (body.replace) await tx.q('update vision.id_cards set revoked_at = now() where revoked_at is null and student_id = any($1)', [body.student_ids]);
    const made = await tx.q(`insert into vision.id_cards (school_id, student_id, issued_by) select s.school_id, s.id, $3 from students s where s.school_id = app.school_id() and s.status = 'active' and (s.id = any($1) or s.class_id = $2) on conflict do nothing returning id`, [body.student_ids, body.class_id, ctx.user.id]);
    return { issued: made.length };
  });
  r.delete('/vision/cards/:id', { perm: 'vision.manage', summary: 'Cancel a lost card' }, async ({ tx, params }) => { await tx.one('update vision.id_cards set revoked_at = now() where id = $1 and revoked_at is null returning id', [params.id]); });

  // ---- scanning. Decoding happens on the device: no image is ever sent here.
  r.post('/vision/scan', { perm: 'vision.scan', body: S.scanInput, idempotent: true, summary: 'Record a card scan' }, async ({ tx, ctx, body }) => {
    await qrOn(tx);
    const cardId = readCardCode(ctx.school.id, body.code);
    if (!cardId) throw invalid('This is not an ID card from this school.', 'code');
    const s = await tx.maybe(`select i.revoked_at, s.id, s.first_name, s.last_name, s.admission_no, s.status, c.name as class_name from vision.id_cards i join students s on s.school_id = i.school_id and s.id = i.student_id left join classes c on c.school_id = s.school_id and c.id = s.class_id where i.id = $1`, [cardId]);
    if (!s || s.revoked_at) throw conflict('This card has been cancelled. Check who is using it.');
    if (s.status !== 'active') throw conflict('This student is no longer enrolled.');
    const at = body.scanned_at ? new Date(body.scanned_at) : new Date();
    if (at.getTime() > Date.now() + 120_000 || at.getTime() < Date.now() - 48 * 3_600_000) throw invalid('That scan time is out of range.', 'scanned_at');
    await tx.lock(`scan:${s.id}`);
    const { revoked_at, status, ...student } = s;
    // For the exit gate: who may collect this child.
    const collectors = body.direction === 'out' ? await tx.q('select g.full_name, g.phone, sg.relationship from student_guardians sg join guardians g on g.school_id = sg.school_id and g.id = sg.guardian_id where sg.student_id = $1 and sg.can_pickup order by sg.is_primary desc', [s.id]) : [];
    const last = await tx.maybe(`select direction from vision.gate_events where student_id = $1 and direction = $2 and at between $3::timestamptz - interval '3 minutes' and $3::timestamptz + interval '3 minutes'`, [s.id, body.direction, at]);
    if (last) return { student, collectors, at, duplicate: true };
    await tx.insert('vision.gate_events', { student_id: s.id, card_id: cardId, direction: body.direction, at, location: body.location, recorded_by: ctx.user.id });
    await tx.notify(await guardianUsers(tx, [s.id]), `${s.first_name} ${body.direction === 'in' ? 'arrived at' : 'left'} school`, new Intl.DateTimeFormat(ctx.school.locale, { timeStyle: 'short', timeZone: ctx.school.timezone }).format(at), `/students/${s.id}`);
    return { student, collectors, at, duplicate: false };
  });
  r.get('/vision/events', { perm: ['vision.scan', 'vision.manage'], query: z.object({ on_date: S.isoDate }), summary: 'Gate log for a day' }, ({ tx, ctx, query }) => tx.q(`select g.id, g.at, g.direction, g.location, s.id as student_id, s.first_name, s.last_name, c.name as class_name from vision.gate_events g join students s on s.school_id = g.school_id and s.id = g.student_id left join classes c on c.school_id = s.school_id and c.id = s.class_id
    where (g.at at time zone $2)::date = $1 and (app.has_perm('vision.manage') or s.id in (select app.visible_student_ids())) order by g.at desc limit 1000`, [query.on_date, ctx.school.timezone]));

  // ---- consent register
  r.get('/vision/consents', { perm: 'vision.manage', summary: 'Latest consent decision per student, guardian and purpose' }, ({ tx }) => tx.q(`select distinct on (x.student_id, x.guardian_id, x.purpose) x.id, x.purpose, x.decision, x.evidence, x.recorded_at, s.first_name, s.last_name, g.full_name as guardian from biometric.consents x join students s on s.school_id = x.school_id and s.id = x.student_id join guardians g on g.school_id = x.school_id and g.id = x.guardian_id order by x.student_id, x.guardian_id, x.purpose, x.recorded_at desc limit 1000`));
  r.post('/vision/consents', { perm: 'vision.manage', body: S.consentInput, summary: 'Record what a guardian decided, and the evidence' }, ({ tx, ctx, body }) => tx.insert('biometric.consents', { ...body, recorded_by: ctx.user.id }));
}
