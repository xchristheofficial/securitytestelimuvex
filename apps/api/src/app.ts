import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import Fastify, { LogController, type FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors, jsonSchemaTransform, serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import zlib from 'node:zlib';
import { config } from './config.ts';
import { appPool, authPool } from './db.ts';
import { HttpError, fromDatabase } from './errors.ts';
import { tenantRouter } from './http.ts';
import { authRoutes, loadSession } from './modules/auth.ts';
import { publicRoutes } from './modules/public.ts';
import { platformRoutes } from './modules/platform.ts';
import * as modules from './modules/index.ts';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(o: { logger?: boolean } = {}) {
  const app = Fastify({
    logController: new LogController({ disableRequestLogging: (r) => !r.url?.startsWith('/api/') }),
    logger: o.logger ? { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie'], serializers: { req: (r: any) => ({ method: r.method, url: r.url?.replace(/(invitations|reset|invite)\/[^/?]+/, '$1/…'), id: r.id }) } } : false,
    trustProxy: config.trustProxy, bodyLimit: 2 * 1024 * 1024, genReqId: () => crypto.randomUUID(), routerOptions: { maxParamLength: 200 },
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  if (config.trustProxy) {
    console.warn('[security] TRUST_PROXY=true: ensure port 4000 is reachable only through your trusted reverse proxy, never directly from the internet.');
  }

  await app.register(helmet, {
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], fontSrc: ["'self'"], mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'"], workerSrc: ["'self'"], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"],
      frameAncestors: config.cookieSameSite === 'none' ? ['*'] : ["'none'"], upgradeInsecureRequests: config.isProd ? [] : null,
    } },
    frameguard: config.cookieSameSite === 'none' ? false : { action: 'deny' }, crossOriginEmbedderPolicy: false, hsts: config.isProd, referrerPolicy: { policy: 'same-origin' },
  });
  app.addHook('onSend', async (req, reply) => {
    reply.header('permissions-policy', 'camera=(self), microphone=(), geolocation=()');
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });
  // Native shells authenticate with bearer tokens, so credentials (cookies) are never allowed cross-origin.
  await app.register(cors, { origin: config.appOrigins, credentials: false, allowedHeaders: ['authorization', 'content-type', 'idempotency-key', 'x-evx', 'x-evx-client'], methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], maxAge: 600 });
  // Compression can leak secrets only if another site can make signed-in requests; the session cookie is SameSite and no answer repeats the request.
  await app.register(compress, { global: true, threshold: 1024, encodings: ['br', 'gzip'], customTypes: /^application\/json/, brotliOptions: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } } });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5 } });

  app.decorateRequest('user', null);
  app.decorateRequest('tenant', null);
  app.decorateRequest('requireUser', function (this: FastifyRequest, opts?: { allowPasswordChange?: boolean }) {
    if (!this.user) throw new HttpError(401, 'signed_out', 'Sign in to continue.');
    if (this.user.must_change_password && !opts?.allowPasswordChange) throw new HttpError(403, 'password_change_required', 'Choose your own password to continue.');
    return this.user;
  });
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    req.user = await loadSession(req);
    // CSRF: a page on another site can send our cookie but cannot add this header without a CORS preflight, which we refuse.
    if (!SAFE.has(req.method) && !req.headers.authorization && req.headers['x-evx'] !== '1') throw new HttpError(403, 'csrf', 'Missing request header.');
  });
  if (config.rateLimit) await app.register(rateLimit, { max: 600, timeWindow: '1 minute', keyGenerator: (r) => r.user?.id ?? r.ip, allowList: (r) => !r.url.startsWith('/api/'), hook: 'preHandler' });

  app.setErrorHandler((e: any, req, reply) => {
    const send = (status: number, code: string, message: string, issues?: unknown) => reply.code(status).send({ error: { code, message, ...(issues ? { issues } : {}) }, request_id: req.id });
    if (hasZodFastifySchemaValidationErrors(e)) {
      const issues = e.validation.map((v: any) => ({ path: (v.instancePath as string).replace(/^\//, '').replaceAll('/', '.'), message: v.message }));
      return send(422, 'invalid', issues[0]?.message ?? 'Check the form and try again.', issues);
    }
    const known = e instanceof HttpError ? e : fromDatabase(e);
    if (known) return send(known.status, known.code, known.message, known.issues);
    if (e.statusCode === 429) return send(429, 'slow_down', 'Too many requests. Wait a minute and try again.');
    if (e.statusCode === 413) return send(413, 'too_large', `Files can be up to ${Math.round(config.maxUploadBytes / 1048576)} MB.`);
    if (e.statusCode && e.statusCode < 500) return send(e.statusCode, 'bad_request', 'The request could not be read.');
    req.log.error(e);
    if (!o.logger) console.error(e);
    return send(500, 'server_error', 'Something went wrong on our side. Nothing was saved.');
  });

  await app.register(swagger, { openapi: { info: { title: 'ELIMUVEX API', version: '1' } }, transform: jsonSchemaTransform });
  await app.register(async (api) => {
    await authRoutes(api);
    await publicRoutes(api);
    platformRoutes(api);
    const router = tenantRouter(api);
    for (const register of Object.values(modules)) register(router);
  });

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/readyz', async () => { await Promise.all([appPool.query('select 1'), authPool.query('select 1')]); return { ok: true }; });

  if (existsSync(resolve(config.webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.webDir, wildcard: true, cacheControl: false, preCompressed: true, setHeaders: (res: any, path: string) => { res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'); } });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/') && !/\.\w+(\?|$)/.test(req.url) && existsSync(resolve(config.webDir, 'index.html'))) return (reply as any).header('cache-control', 'no-cache').sendFile('index.html');
    return reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } });
  });
  return app;
}
