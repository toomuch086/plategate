import { loadConfig } from '../src/config.js';
import { createPool, migrate, type Db } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { ensureAdmin } from '../src/auth.js';
import { EventBus, type BarrierCommand } from '../src/events.js';
import type { FastifyInstance } from 'fastify';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5433/plategate_test';

export interface Harness {
  app: FastifyInstance;
  db: Db;
  bus: EventBus;
  barriers: BarrierCommand[];
  cookie: string;
  close: () => Promise<void>;
}

export async function setup(): Promise<Harness> {
  const db = createPool(TEST_DB);
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(db);
  const config = loadConfig({
    NODE_ENV: 'test', DATABASE_URL: TEST_DB, JWT_SECRET: 'test-secret-test-secret-test-secret-123', ADMIN_PASSWORD: 'admin-password-1',
  } as NodeJS.ProcessEnv);
  const bus = new EventBus();
  const barriers: BarrierCommand[] = [];
  bus.onBarrier((c) => barriers.push(c));
  const app = await buildApp(config, db, bus);
  await ensureAdmin(db, 'admin', 'admin-password-1', () => {});
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'admin-password-1' } });
  const cookie = String(res.headers['set-cookie']).split(';')[0];
  return { app, db, bus, barriers, cookie, close: async () => { await app.close(); await db.end(); } };
}

export async function api(h: Harness, method: string, url: string, payload?: unknown) {
  const res = await h.app.inject({ method: method as any, url, payload: payload as any, headers: { cookie: h.cookie } });
  return { status: res.statusCode, body: res.headers['content-type']?.includes('json') ? res.json() : res.body };
}

export async function read(h: Harness, key: string, plate: string, extra: Record<string, unknown> = {}) {
  const res = await h.app.inject({
    method: 'POST', url: '/api/device/reads', headers: { authorization: `Bearer ${key}` }, payload: { plate, ...extra },
  });
  return { status: res.statusCode, body: res.json() };
}

/** Create a gate with an entry and an exit camera; returns their keys. */
export async function gate(h: Harness, name: string, staffOnly = false) {
  const g = await api(h, 'POST', '/api/gates', { name, staffOnly });
  const entry = await api(h, 'POST', `/api/gates/${g.body.id}/cameras`, { name: `${name} in`, direction: 'entry' });
  const exit = await api(h, 'POST', `/api/gates/${g.body.id}/cameras`, { name: `${name} out`, direction: 'exit' });
  return { id: g.body.id as string, entryKey: entry.body.key as string, exitKey: exit.body.key as string };
}

/** Pretend a car came in `minutes` ago. */
export async function backdate(h: Harness, sessionId: string, minutes: number) {
  await h.db.query(`UPDATE parking_sessions SET entry_at = now() - make_interval(mins => $2) WHERE id = $1`, [sessionId, minutes]);
}
