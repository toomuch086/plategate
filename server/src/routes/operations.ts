/** Day-to-day operator endpoints: live overview, sessions, payments, flagged reads. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isPlausiblePlate, plateKey } from '@plategate/core';
import { requireUser } from '../auth.js';
import { getSettings } from '../settings.js';
import { amountDue, HttpError, manualEntry, openBarrier, paySession, resolveRead, voidSession, type SessionRow } from '../services.js';
import { parse } from '../validate.js';
import { openStream } from './sse.js';
import type { Ctx } from './context.js';

const uuid = z.string().uuid();
const idParam = z.object({ id: uuid });

const SESSION_COLS = `s.id, s.plate, s.is_staff AS "isStaff", s.status, s.entry_at AS "entryAt", s.exit_at AS "exitAt",
  s.fee_cents AS "feeCents", s.paid_cents AS "paidCents", s.paid_at AS "paidAt", s.note,
  s.entry_gate_id AS "entryGateId", eg.name AS "entryGate", s.exit_gate_id AS "exitGateId", xg.name AS "exitGate",
  sv.owner_name AS "staffName"`;
const SESSION_FROM = `parking_sessions s
  LEFT JOIN gates eg ON eg.id = s.entry_gate_id
  LEFT JOIN gates xg ON xg.id = s.exit_gate_id
  LEFT JOIN staff_vehicles sv ON sv.plate_key = s.plate_key AND s.is_staff`;

export async function operationRoutes(app: FastifyInstance, { db, bus }: Ctx) {
  const user = requireUser();

  app.get('/api/overview', { preHandler: user }, async () => {
    const settings = await getSettings(db);
    const [gates, inside, pending, today] = await Promise.all([
      db.query(`
        SELECT g.id, g.name, g.staff_only AS "staffOnly", g.active,
          COALESCE(json_agg(json_build_object('id', c.id, 'name', c.name, 'direction', c.direction, 'active', c.active, 'lastSeenAt', c.last_seen_at)
                   ORDER BY c.direction, c.name) FILTER (WHERE c.id IS NOT NULL), '[]') AS cameras,
          (SELECT json_build_object('plate', r.plate, 'decision', r.decision, 'action', r.action, 'readAt', r.read_at, 'direction', r.direction)
             FROM plate_reads r WHERE r.gate_id = g.id ORDER BY r.read_at DESC LIMIT 1) AS "lastRead"
        FROM gates g LEFT JOIN cameras c ON c.gate_id = g.id
        GROUP BY g.id ORDER BY g.name`),
      db.query(`SELECT ${SESSION_COLS} FROM ${SESSION_FROM} WHERE s.status IN ('open','awaiting_payment') ORDER BY s.entry_at DESC`),
      db.query(`
        SELECT r.id, r.plate, r.direction, r.decision, r.confidence, r.read_at AS "readAt", r.image_url AS "imageUrl",
               r.session_id AS "sessionId", g.name AS "gate", r.gate_id AS "gateId"
          FROM plate_reads r LEFT JOIN gates g ON g.id = r.gate_id
         WHERE r.review = 'pending' ORDER BY r.read_at`),
      db.query<{ entries: number; exits: number; takings: number }>(`
        SELECT (SELECT count(*) FROM parking_sessions WHERE entry_at >= date_trunc('day', now())) AS entries,
               (SELECT count(*) FROM parking_sessions WHERE status = 'closed' AND exit_at >= date_trunc('day', now())) AS exits,
               (SELECT COALESCE(sum(amount_cents), 0) FROM payments WHERE method <> 'waived' AND created_at >= date_trunc('day', now())) AS takings`),
    ]);
    return { settings, gates: gates.rows, inside: inside.rows, pending: pending.rows, today: today.rows[0], serverTime: new Date().toISOString() };
  });

  const listQuery = z.object({
    plate: z.string().optional(),
    status: z.enum(['open', 'awaiting_payment', 'closed', 'void', 'inside', 'all']).default('all'),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    limit: z.coerce.number().int().min(1).max(5000).default(100),
    offset: z.coerce.number().int().min(0).default(0),
  });

  async function listSessions(q: z.infer<typeof listQuery>) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.plate) { args.push(`%${plateKey(q.plate)}%`); where.push(`s.plate_key LIKE $${args.length}`); }
    if (q.status === 'inside') where.push(`s.status IN ('open','awaiting_payment')`);
    else if (q.status !== 'all') { args.push(q.status); where.push(`s.status = $${args.length}`); }
    if (q.from) { args.push(q.from); where.push(`s.entry_at >= $${args.length}`); }
    if (q.to) { args.push(q.to); where.push(`s.entry_at < $${args.length}`); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM parking_sessions s ${w}`, args);
    args.push(q.limit, q.offset);
    const rows = await db.query(
      `SELECT ${SESSION_COLS} FROM ${SESSION_FROM} ${w} ORDER BY s.entry_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args,
    );
    return { total: total.rows[0].n, rows: rows.rows };
  }

  app.get('/api/sessions', { preHandler: user }, async (req) => listSessions(parse(listQuery, req.query)));

  app.get('/api/sessions.csv', { preHandler: user }, async (req, reply) => {
    const q = parse(listQuery, { ...(req.query as object), limit: 5000, offset: 0 });
    const { rows } = await listSessions(q);
    const esc = (v: unknown) => {
      const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const head = ['plate', 'type', 'staff_name', 'status', 'entry_at', 'entry_gate', 'exit_at', 'exit_gate', 'minutes', 'fee', 'paid'];
    const lines = rows.map((r: any) => [
      r.plate, r.isStaff ? 'staff' : 'guest', r.staffName ?? '', r.status, r.entryAt, r.entryGate ?? '', r.exitAt ?? '', r.exitGate ?? '',
      r.exitAt ? Math.round((new Date(r.exitAt).getTime() - new Date(r.entryAt).getTime()) / 60000) : '',
      (r.feeCents / 100).toFixed(2), (r.paidCents / 100).toFixed(2),
    ].map(esc).join(','));
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="parking-sessions.csv"`);
    return [head.join(','), ...lines].join('\n');
  });

  app.get('/api/sessions/:id', { preHandler: user }, async (req) => {
    const { id } = parse(idParam, req.params);
    const s = await db.query(`SELECT ${SESSION_COLS} FROM ${SESSION_FROM} WHERE s.id = $1`, [id]);
    if (!s.rows[0]) throw new HttpError(404, 'Parking session not found.');
    const [reads, payments] = await Promise.all([
      db.query(`SELECT r.id, r.plate, r.direction, r.decision, r.action, r.confidence, r.read_at AS "readAt", r.image_url AS "imageUrl", g.name AS gate
                  FROM plate_reads r LEFT JOIN gates g ON g.id = r.gate_id WHERE r.session_id = $1 ORDER BY r.read_at`, [id]),
      db.query(`SELECT p.id, p.amount_cents AS "amountCents", p.method, p.reference, p.created_at AS "createdAt", u.username AS "takenBy"
                  FROM payments p LEFT JOIN users u ON u.id = p.taken_by WHERE p.session_id = $1 ORDER BY p.created_at`, [id]),
    ]);
    return { ...s.rows[0], reads: reads.rows, payments: payments.rows };
  });

  /** What a car owes right now (for a pay station or the exit screen). */
  app.get('/api/sessions/:id/quote', { preHandler: user }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { rows } = await db.query<SessionRow>('SELECT * FROM parking_sessions WHERE id = $1', [id]);
    if (!rows[0]) throw new HttpError(404, 'Parking session not found.');
    const settings = await getSettings(db);
    const at = rows[0].status === 'awaiting_payment' && rows[0].exit_at ? rows[0].exit_at : new Date();
    return { ...amountDue(rows[0], settings, at), currency: settings.currency, at };
  });

  app.post('/api/sessions/:id/pay', { preHandler: user }, async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ method: z.enum(['cash', 'card', 'online', 'waived']), reference: z.string().max(100).default('') }), req.body);
    if (body.method === 'waived' && req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can waive a fee.');
    return paySession(db, bus, id, body.method, req.user.id, body.reference);
  });

  app.post('/api/sessions/:id/void', { preHandler: user }, async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ reason: z.string().min(3, 'Give a short reason.').max(200) }), req.body);
    await voidSession(db, bus, id, req.user.id, body.reason);
    return { ok: true };
  });

  app.post('/api/sessions', { preHandler: user }, async (req) => {
    const body = parse(z.object({ plate: z.string().min(1).max(20), gateId: uuid, openBarrier: z.boolean().default(false) }), req.body);
    if (!isPlausiblePlate(body.plate)) throw new HttpError(400, 'That does not look like a plate number.');
    return manualEntry(db, bus, body.plate, body.gateId, req.user.id, body.openBarrier);
  });

  app.post('/api/reads/:id/resolve', { preHandler: user }, async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ resolution: z.enum(['admit', 'release', 'reject', 'dismiss']), plate: z.string().max(20).optional() }), req.body);
    if (body.plate && !isPlausiblePlate(body.plate)) throw new HttpError(400, 'That does not look like a plate number.');
    return resolveRead(db, bus, id, body.resolution, req.user.id, body.plate);
  });

  app.get('/api/reads', { preHandler: user }, async (req) => {
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(500).default(50), gateId: uuid.optional() }), req.query);
    const args: unknown[] = [q.limit];
    const w = q.gateId ? (args.push(q.gateId), 'WHERE r.gate_id = $2') : '';
    const { rows } = await db.query(
      `SELECT r.id, r.plate, r.direction, r.decision, r.action, r.review, r.resolution, r.confidence, r.read_at AS "readAt",
              r.session_id AS "sessionId", g.name AS gate, c.name AS camera
         FROM plate_reads r LEFT JOIN gates g ON g.id = r.gate_id LEFT JOIN cameras c ON c.id = r.camera_id
         ${w} ORDER BY r.read_at DESC LIMIT $1`, args);
    return rows;
  });

  app.post('/api/gates/:id/open', { preHandler: user }, async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ reason: z.string().min(3, 'Give a short reason.').max(200) }), req.body);
    await openBarrier(db, bus, id, req.user.id, body.reason);
    return { ok: true };
  });

  /** Dashboards listen here and refetch when something changes. */
  app.get('/api/stream', { preHandler: user }, async (req, reply) => {
    let off = () => {};
    const send = openStream(req, reply, () => off());
    off = bus.onChange((e) => send('change', e));
  });
}
