import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { checkPassword, COOKIE, hashPassword, requireUser, setSessionCookie } from '../auth.js';
import { parse } from '../validate.js';
import { HttpError } from '../services.js';
import type { Ctx } from './context.js';

export async function authRoutes(app: FastifyInstance, { db, config }: Ctx) {
  app.post('/api/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(z.object({ username: z.string().min(1), password: z.string().min(1) }), req.body);
    const { rows } = await db.query<{ id: string; username: string; role: 'admin' | 'operator'; password_hash: string; active: boolean; display_name: string }>(
      'SELECT * FROM users WHERE lower(username) = lower($1)', [body.username],
    );
    const u = rows[0];
    if (!u || !u.active || !(await checkPassword(body.password, u.password_hash))) {
      throw new HttpError(401, 'Wrong username or password.');
    }
    const token = app.jwt.sign({ id: u.id, username: u.username, role: u.role }, { expiresIn: '12h' });
    setSessionCookie(reply, token, config.COOKIE_SECURE === 'true');
    return { id: u.id, username: u.username, displayName: u.display_name, role: u.role };
  });

  app.post('/api/auth/logout', async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireUser() }, async (req) => {
    const { rows } = await db.query('SELECT id, username, display_name AS "displayName", role FROM users WHERE id = $1 AND active', [req.user.id]);
    if (!rows[0]) throw new HttpError(401, 'Please sign in.');
    return rows[0];
  });

  app.post('/api/auth/password', { preHandler: requireUser() }, async (req) => {
    const body = parse(z.object({ current: z.string(), next: z.string().min(10, 'Use at least 10 characters.') }), req.body);
    const { rows } = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!rows[0] || !(await checkPassword(body.current, rows[0].password_hash))) throw new HttpError(400, 'Your current password is wrong.');
    await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user.id, await hashPassword(body.next)]);
    return { ok: true };
  });
}
