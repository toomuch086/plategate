/** Setup endpoints: gates, cameras, staff whitelist, tariff, users, audit log. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { displayPlate, isPlausiblePlate, plateKey } from '@plategate/core';
import { hashPassword, newCameraKey, requireUser } from '../auth.js';
import { getSettings, saveSettings } from '../settings.js';
import { HttpError } from '../services.js';
import { parse } from '../validate.js';
import type { Ctx } from './context.js';

const uuid = z.string().uuid();
const idParam = z.object({ id: uuid });

function pgError(err: unknown, uniqueMsg: string): never {
  if ((err as { code?: string }).code === '23505') throw new HttpError(409, uniqueMsg);
  throw err;
}

export async function adminRoutes(app: FastifyInstance, { db, bus }: Ctx) {
  const user = requireUser();
  const admin = requireUser('admin');

  // ---------- Gates & cameras ----------
  const gateBody = z.object({ name: z.string().trim().min(1).max(60), staffOnly: z.boolean().default(false), active: z.boolean().default(true) });

  app.get('/api/gates', { preHandler: user }, async () => {
    const { rows } = await db.query(`
      SELECT g.id, g.name, g.staff_only AS "staffOnly", g.active,
        COALESCE(json_agg(json_build_object('id', c.id, 'name', c.name, 'direction', c.direction, 'active', c.active,
                 'keyHint', c.key_hint, 'lastSeenAt', c.last_seen_at) ORDER BY c.direction, c.name) FILTER (WHERE c.id IS NOT NULL), '[]') AS cameras
      FROM gates g LEFT JOIN cameras c ON c.gate_id = g.id GROUP BY g.id ORDER BY g.name`);
    return rows;
  });

  app.post('/api/gates', { preHandler: admin }, async (req) => {
    const b = parse(gateBody, req.body);
    try {
      const { rows } = await db.query('INSERT INTO gates (name, staff_only, active) VALUES ($1,$2,$3) RETURNING id', [b.name, b.staffOnly, b.active]);
      bus.change({ kind: 'gate' });
      return { id: rows[0].id };
    } catch (e) { pgError(e, 'A gate with that name already exists.'); }
  });

  app.put('/api/gates/:id', { preHandler: admin }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(gateBody, req.body);
    try {
      const { rowCount } = await db.query('UPDATE gates SET name=$2, staff_only=$3, active=$4 WHERE id=$1', [id, b.name, b.staffOnly, b.active]);
      if (!rowCount) throw new HttpError(404, 'Gate not found.');
    } catch (e) { if (e instanceof HttpError) throw e; pgError(e, 'A gate with that name already exists.'); }
    bus.change({ kind: 'gate', id });
    return { ok: true };
  });

  app.delete('/api/gates/:id', { preHandler: admin }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.query('DELETE FROM gates WHERE id=$1', [id]);
    bus.change({ kind: 'gate', id });
    return { ok: true };
  });

  /** Returns the camera key once. Store it in the camera or gate controller. */
  app.post('/api/gates/:id/cameras', { preHandler: admin }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(60), direction: z.enum(['entry', 'exit']) }), req.body);
    const k = newCameraKey();
    const { rows } = await db.query(
      'INSERT INTO cameras (gate_id, name, direction, key_hash, key_hint) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [id, b.name, b.direction, k.hash, k.hint],
    ).catch((e) => { if (e.code === '23503') throw new HttpError(404, 'Gate not found.'); throw e; });
    bus.change({ kind: 'gate', id });
    return { id: rows[0].id, key: k.key };
  });

  app.put('/api/cameras/:id', { preHandler: admin }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(60), direction: z.enum(['entry', 'exit']), active: z.boolean() }), req.body);
    const { rowCount } = await db.query('UPDATE cameras SET name=$2, direction=$3, active=$4 WHERE id=$1', [id, b.name, b.direction, b.active]);
    if (!rowCount) throw new HttpError(404, 'Camera not found.');
    bus.change({ kind: 'gate' });
    return { ok: true };
  });

  app.post('/api/cameras/:id/rotate-key', { preHandler: admin }, async (req) => {
    const { id } = parse(idParam, req.params);
    const k = newCameraKey();
    const { rowCount } = await db.query('UPDATE cameras SET key_hash=$2, key_hint=$3 WHERE id=$1', [id, k.hash, k.hint]);
    if (!rowCount) throw new HttpError(404, 'Camera not found.');
    return { id, key: k.key };
  });

  app.delete('/api/cameras/:id', { preHandler: admin }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.query('DELETE FROM cameras WHERE id=$1', [id]);
    bus.change({ kind: 'gate' });
    return { ok: true };
  });

  // ---------- Staff whitelist (operators can manage it) ----------
  const staffBody = z.object({
    plate: z.string().min(1).max(20).refine(isPlausiblePlate, 'That does not look like a plate number.'),
    ownerName: z.string().trim().min(1).max(80),
    department: z.string().trim().max(80).default(''),
    validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
    active: z.boolean().default(true),
  });
  const STAFF_COLS = `id, plate, owner_name AS "ownerName", department, to_char(valid_until, 'YYYY-MM-DD') AS "validUntil", active, created_at AS "createdAt"`;

  app.get('/api/staff', { preHandler: user }, async () => (await db.query(`SELECT ${STAFF_COLS} FROM staff_vehicles ORDER BY owner_name, plate`)).rows);

  app.post('/api/staff', { preHandler: user }, async (req) => {
    const b = parse(staffBody, req.body);
    try {
      const { rows } = await db.query(
        `INSERT INTO staff_vehicles (plate_key, plate, owner_name, department, valid_until, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${STAFF_COLS}`,
        [plateKey(b.plate), displayPlate(b.plate), b.ownerName, b.department, b.validUntil, b.active],
      );
      bus.change({ kind: 'staff' });
      return rows[0];
    } catch (e) { pgError(e, `${displayPlate(b.plate)} is already on the staff list.`); }
  });

  app.put('/api/staff/:id', { preHandler: user }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(staffBody, req.body);
    try {
      const { rows } = await db.query(
        `UPDATE staff_vehicles SET plate_key=$2, plate=$3, owner_name=$4, department=$5, valid_until=$6, active=$7 WHERE id=$1 RETURNING ${STAFF_COLS}`,
        [id, plateKey(b.plate), displayPlate(b.plate), b.ownerName, b.department, b.validUntil, b.active],
      );
      if (!rows[0]) throw new HttpError(404, 'Staff vehicle not found.');
      bus.change({ kind: 'staff' });
      return rows[0];
    } catch (e) { if (e instanceof HttpError) throw e; pgError(e, `${displayPlate(b.plate)} is already on the staff list.`); }
  });

  app.delete('/api/staff/:id', { preHandler: user }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.query('DELETE FROM staff_vehicles WHERE id=$1', [id]);
    bus.change({ kind: 'staff' });
    return { ok: true };
  });

  /** Bulk import from CSV text: plate,owner name,department,valid until (YYYY-MM-DD, optional). */
  app.post('/api/staff/import', { preHandler: admin }, async (req) => {
    const { csv } = parse(z.object({ csv: z.string().max(500_000) }), req.body);
    let added = 0, updated = 0;
    const errors: string[] = [];
    const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const [i, line] of lines.entries()) {
      const [plate = '', owner = '', dept = '', until = ''] = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      if (i === 0 && /plate/i.test(plate)) continue; // header row
      if (!isPlausiblePlate(plate) || !owner) { errors.push(`Line ${i + 1}: needs a plate and an owner name.`); continue; }
      if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) { errors.push(`Line ${i + 1}: date must be YYYY-MM-DD.`); continue; }
      const r = await db.query<{ inserted: boolean }>(
        `INSERT INTO staff_vehicles (plate_key, plate, owner_name, department, valid_until) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (plate_key) DO UPDATE SET owner_name = EXCLUDED.owner_name, department = EXCLUDED.department, valid_until = EXCLUDED.valid_until, active = true
         RETURNING (xmax = 0) AS inserted`,
        [plateKey(plate), displayPlate(plate), owner, dept, until || null],
      );
      if (r.rows[0].inserted) added++; else updated++;
    }
    bus.change({ kind: 'staff' });
    return { added, updated, errors };
  });

  // ---------- Settings ----------
  app.get('/api/settings', { preHandler: user }, async () => getSettings(db));
  app.put('/api/settings', { preHandler: admin }, async (req) => {
    const b = parse(z.object({
      carParkName: z.string().trim().min(1).max(80),
      currency: z.string().trim().min(1).max(4),
      hourlyRateCents: z.number().int().min(0).max(10_000_000),
      graceMinutes: z.number().int().min(0).max(1440),
      dailyCapCents: z.number().int().min(0).max(100_000_000),
      billingMode: z.enum(['per_started_hour', 'per_minute']),
      maxStayMinutes: z.number().int().min(0).max(60 * 24 * 30),
      exitWindowMinutes: z.number().int().min(0).max(240),
      dedupeSeconds: z.number().int().min(0).max(600),
      minConfidence: z.number().int().min(0).max(100),
    }), req.body);
    const s = await saveSettings(db, b);
    await db.query(`INSERT INTO audit_log (user_id, action, detail) VALUES ($1,'settings_changed',$2)`, [req.user.id, JSON.stringify(b)]);
    bus.change({ kind: 'settings' });
    return s;
  });

  // ---------- Users ----------
  app.get('/api/users', { preHandler: admin }, async () =>
    (await db.query(`SELECT id, username, display_name AS "displayName", role, active, created_at AS "createdAt" FROM users ORDER BY username`)).rows);

  app.post('/api/users', { preHandler: admin }, async (req) => {
    const b = parse(z.object({
      username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/, 'Use letters, digits, dots, dashes or underscores.'),
      displayName: z.string().trim().max(80).default(''),
      password: z.string().min(10, 'Use at least 10 characters.'),
      role: z.enum(['admin', 'operator']),
    }), req.body);
    try {
      const { rows } = await db.query(
        `INSERT INTO users (username, display_name, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id`,
        [b.username, b.displayName, await hashPassword(b.password), b.role],
      );
      return { id: rows[0].id };
    } catch (e) { pgError(e, 'That username is taken.'); }
  });

  app.put('/api/users/:id', { preHandler: admin }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      displayName: z.string().trim().max(80),
      role: z.enum(['admin', 'operator']),
      active: z.boolean(),
      password: z.string().min(10, 'Use at least 10 characters.').optional(),
    }), req.body);
    if (id === req.user.id && (!b.active || b.role !== 'admin')) throw new HttpError(400, 'You cannot remove your own admin access.');
    const { rowCount } = await db.query('UPDATE users SET display_name=$2, role=$3, active=$4 WHERE id=$1', [id, b.displayName, b.role, b.active]);
    if (!rowCount) throw new HttpError(404, 'User not found.');
    if (b.password) await db.query('UPDATE users SET password_hash=$2 WHERE id=$1', [id, await hashPassword(b.password)]);
    return { ok: true };
  });

  app.get('/api/audit', { preHandler: admin }, async (req) => {
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }), req.query);
    const { rows } = await db.query(
      `SELECT a.id, a.action, a.detail, a.created_at AS "createdAt", u.username, g.name AS gate
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN gates g ON g.id = a.gate_id
        ORDER BY a.created_at DESC LIMIT $1`, [q.limit]);
    return rows;
  });
}
