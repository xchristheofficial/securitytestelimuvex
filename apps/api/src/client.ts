// A small in-process API client. Used by the tests and by the demo-school script, so both go through the real API.
import type { FastifyInstance } from 'fastify';

export class ApiFailure extends Error { constructor(readonly status: number, readonly body: any, what: string) { super(`${what} → ${status} ${JSON.stringify(body)}`); } }
export class Client {
  token = ''; schoolId = '';
  constructor(readonly app: FastifyInstance) {}
  async raw(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    return this.app.inject({ method: method as any, url, payload: body as any, headers: { 'x-evx-client': 'native', 'x-evx': '1', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...headers } });
  }
  async call(method: string, url: string, body?: unknown, headers?: Record<string, string>): Promise<any> {
    const r = await this.raw(method, url, body, headers);
    const data = r.body ? r.json() : null;
    if (r.statusCode >= 400) throw new ApiFailure(r.statusCode, data, `${method} ${url}`);
    return data;
  }
  /** Path inside the current school. */
  s(method: string, path: string, body?: unknown, headers?: Record<string, string>) { return this.call(method, `/api/v1/schools/${this.schoolId}${path}`, body, headers); }
  get(path: string) { return this.s('GET', path); }
  post(path: string, body?: unknown, headers?: Record<string, string>) { return this.s('POST', path, body, headers); }
  put(path: string, body?: unknown, headers?: Record<string, string>) { return this.s('PUT', path, body, headers); }
  patch(path: string, body?: unknown) { return this.s('PATCH', path, body); }
  del(path: string) { return this.s('DELETE', path); }
  /** Status code only, for checking refusals. */
  async status(method: string, path: string, body?: unknown): Promise<number> { return (await this.raw(method, `/api/v1/schools/${this.schoolId}${path}`, body)).statusCode; }
  async login(identifier: string, password: string, code?: string) { const r = await this.call('POST', '/api/v1/auth/login', { identifier, password, ...(code ? { code } : {}) }); this.token = r.token; if (r.schools.length) this.schoolId = r.schools[0].id; return this; }
  as(schoolId: string) { this.schoolId = schoolId; return this; }
}
export const PASSWORD = 'correct horse battery staple';
export async function registerSchool(app: FastifyInstance, o: { name: string; slug: string; owner: string; email: string; country?: string; currency?: string; timezone?: string }) {
  const c = new Client(app);
  const r = await c.call('POST', '/api/v1/auth/register', { school: { name: o.name, slug: o.slug, country: o.country ?? 'KE', currency: o.currency ?? 'KES', timezone: o.timezone ?? 'Africa/Nairobi' }, user: { full_name: o.owner, email: o.email, password: PASSWORD } });
  c.token = r.token; c.schoolId = r.school.id;
  return c;
}
/** Invite someone and accept as them, exactly as a person would. */
export async function join(admin: Client, o: { email: string; name: string; role: string; link?: { type: 'staff' | 'guardian' | 'student'; id: string } }) {
  const roles = await admin.get('/roles');
  const invite = await admin.post('/invitations', { email: o.email, full_name: o.name, role_ids: [roles.find((r: any) => r.key === o.role).id], link_type: o.link?.type, link_id: o.link?.id });
  const c = new Client(admin.app);
  const r = await c.call('POST', `/api/v1/auth/invitations/${invite.path.split('/').pop()}/accept`, { password: PASSWORD });
  c.token = r.token; c.schoolId = r.school.id;
  return c;
}
