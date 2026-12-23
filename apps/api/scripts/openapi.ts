// Writes the API description generated from the running code, so it can never disagree with it: docs/openapi.json
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildApp } from '../src/app.ts';
import { config } from '../src/config.ts';
import { appPool, authPool } from '../src/db.ts';
const app = await buildApp(); await app.ready();
const doc = app.swagger() as any, to = resolve(config.repoRoot, 'docs/openapi.json');
mkdirSync(resolve(config.repoRoot, 'docs'), { recursive: true }); writeFileSync(to, `${JSON.stringify(doc, null, 1)}\n`);
console.log(`${Object.values(doc.paths).reduce((n: number, p: any) => n + Object.keys(p).length, 0)} operations written to ${to}`);
await app.close(); await Promise.all([appPool.end(), authPool.end()]);
