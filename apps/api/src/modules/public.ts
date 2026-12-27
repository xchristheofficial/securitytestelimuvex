import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { schemas as S } from '@elimuvex/shared';
import { config } from '../config.ts';
import { authPool, withContext } from '../db.ts';
import { HttpError } from '../errors.ts';
import { createApplication } from './people.ts';

/** The only school information available without signing in: name, colours, and the admissions form when open. */
export async function publicRoutes(app: FastifyInstance) {
  const find = async (slug: string) => {
    const s = (await authPool.query('select id, slug, name, motto, brand_color, admissions_open from public.schools where slug = $1', [slug.toLowerCase()])).rows[0];
    if (!s) throw new HttpError(404, 'not_found', 'School not found');
    return s;
  };
  app.get<{ Params: { slug: string } }>('/api/v1/public/schools/:slug', { schema: { tags: ['public'], summary: 'Public school profile' } }, async (req) => {
    const { id, ...school } = await find(req.params.slug);
    const grade_levels = school.admissions_open ? await withContext({ schoolId: id }, (tx) => tx.q('select id, name from grade_levels order by position, name')) : [];
    return { ...school, grade_levels };
  });
  app.post<{ Params: { slug: string } }>('/api/v1/public/schools/:slug/applications', { schema: { body: S.applicationInput, tags: ['public'], summary: 'Apply for a place' }, config: { rateLimit: config.rateLimit ? { max: 5, timeWindow: '10 minutes' } : false } }, async (req) => {
    const school = await find(req.params.slug);
    if (!school.admissions_open) throw new HttpError(403, 'closed', 'This school is not taking online applications right now.');
    const a = await withContext({ schoolId: school.id, requestId: req.id }, (tx) => createApplication(tx, req.body as z.output<typeof S.applicationInput>, 'online'));
    return { reference: a.reference };
  });
}
