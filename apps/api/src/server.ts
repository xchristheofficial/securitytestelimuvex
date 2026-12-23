import { buildApp } from './app.ts';
import { config } from './config.ts';
import { appPool, authPool } from './db.ts';

const app = await buildApp({ logger: true });
await app.listen({ port: config.port, host: config.host });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, async () => {
  // Requests in progress get five seconds to finish. Browsers also hold unused sockets open, which would otherwise delay a restart by a minute.
  setTimeout(() => app.server.closeAllConnections(), 5000).unref();
  await app.close(); await Promise.all([appPool.end(), authPool.end()]); process.exit(0);
});
