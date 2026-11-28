import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Config } from './config.js';
import type { Db } from './db.js';
import { EventBus } from './events.js';
import { COOKIE } from './auth.js';
import { HttpError } from './services.js';
import { authRoutes } from './routes/auth.js';
import { deviceRoutes } from './routes/device.js';
import { operationRoutes } from './routes/operations.js';
import { adminRoutes } from './routes/admin.js';

export async function buildApp(config: Config, db: Db, bus = new EventBus()): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: config.LOG_LEVEL },
    trustProxy: true,
    bodyLimit: 1_000_000,
  });

  await app.register(cookie);
  await app.register(jwt, { secret: config.JWT_SECRET, cookie: { cookieName: COOKIE, signed: false } });
  await app.register(rateLimit, { global: false });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: err.message });
    app.log.error(err);
    return reply.status(500).send({ error: 'Something went wrong on the server. Check the server log.' });
  });

  app.get('/api/health', async () => {
    await db.query('SELECT 1');
    return { ok: true };
  });

  const ctx = { db, bus, config };
  await app.register(async (a) => authRoutes(a, ctx));
  await app.register(async (a) => deviceRoutes(a, ctx));
  await app.register(async (a) => operationRoutes(a, ctx));
  await app.register(async (a) => adminRoutes(a, ctx));

  // Serve the built dashboard, with client-side routes falling back to index.html.
  const webDist = config.WEB_DIST ? path.resolve(config.WEB_DIST) : '';
  if (webDist && existsSync(path.join(webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.status(404).send({ error: 'Not found.' });
    });
  }
  return app;
}
