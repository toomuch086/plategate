import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Role } from '@plategate/core';
import type { Db } from './db.js';
import { HttpError, type CameraRow } from './services.js';

export const COOKIE = 'plategate_session';

export interface AuthUser {
  id: string;
  username: string;
  role: Role;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AuthUser;
    user: AuthUser;
  }
}

export const hashPassword = (pw: string) => bcrypt.hash(pw, 12);
export const checkPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

/** Camera keys are shown once; only a SHA-256 hash is stored. */
export function newCameraKey(): { key: string; hash: string; hint: string } {
  const key = `pgcam_${randomBytes(24).toString('base64url')}`;
  return { key, hash: hashKey(key), hint: key.slice(-4) };
}
export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

export function requireUser(role?: Role) {
  return async (req: FastifyRequest) => {
    try {
      await req.jwtVerify({ onlyCookie: true });
    } catch {
      throw new HttpError(401, 'Please sign in.');
    }
    if (role === 'admin' && req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can do this.');
  };
}

/** Authenticate a camera or gate controller by its bearer key. */
export async function cameraFromRequest(db: Db, req: FastifyRequest): Promise<CameraRow> {
  const header = req.headers.authorization ?? '';
  const key = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!key) throw new HttpError(401, 'Missing camera key. Send it as "Authorization: Bearer <key>".');
  const { rows } = await db.query<CameraRow & { active: boolean }>(
    `SELECT c.id, c.gate_id, c.name, c.direction, c.active, g.name AS gate_name, g.staff_only, g.active AS gate_active
       FROM cameras c JOIN gates g ON g.id = c.gate_id WHERE c.key_hash = $1`,
    [hashKey(key)],
  );
  const cam = rows[0];
  if (!cam) throw new HttpError(401, 'Unknown camera key.');
  if (!cam.active || !cam.gate_active) throw new HttpError(403, 'This camera or its gate is switched off.');
  return cam;
}

export async function ensureAdmin(db: Db, username: string, password: string | undefined, log: (m: string) => void) {
  const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
  if (rows[0].n > 0) return;
  if (!password) {
    log('No users exist yet. Set ADMIN_PASSWORD to create the first admin account.');
    return;
  }
  await db.query(
    `INSERT INTO users (username, display_name, password_hash, role) VALUES ($1, 'Administrator', $2, 'admin')`,
    [username, await hashPassword(password)],
  );
  log(`Created admin user "${username}".`);
}

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean) {
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', secure, maxAge: 12 * 3600 });
}
