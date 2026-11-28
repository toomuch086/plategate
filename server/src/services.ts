/**
 * Car park rules: what happens when a camera reads a plate, and what operators
 * can do (take payment, admit or release a car by hand, resolve a flagged read).
 */
import {
  calculateFee, displayPlate, plateKey, formatMoney,
  type Direction, type ReadDecision, type ReadResult, type Settings, type BarrierAction,
} from '@plategate/core';
import { withTx, type Db, type Tx } from './db.js';
import { getSettings, tariffOf } from './settings.js';
import type { EventBus } from './events.js';

export class HttpError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

export interface CameraRow {
  id: string;
  gate_id: string;
  name: string;
  direction: Direction;
  gate_name: string;
  staff_only: boolean;
  gate_active: boolean;
}

export interface SessionRow {
  id: string;
  plate_key: string;
  plate: string;
  is_staff: boolean;
  status: 'open' | 'awaiting_payment' | 'closed' | 'void';
  entry_at: Date;
  entry_gate_id: string | null;
  exit_at: Date | null;
  exit_gate_id: string | null;
  fee_cents: number;
  paid_cents: number;
  paid_at: Date | null;
  note: string;
}

export interface ReadInput {
  plate: string;
  confidence?: number | null;
  readAt?: Date;
  imageUrl?: string | null;
}

async function isStaffPlate(tx: Tx, key: string, at: Date): Promise<{ staff: boolean; name?: string }> {
  const { rows } = await tx.query<{ owner_name: string }>(
    `SELECT owner_name FROM staff_vehicles
      WHERE plate_key = $1 AND active AND (valid_until IS NULL OR valid_until >= $2::date)`,
    [key, at],
  );
  return rows[0] ? { staff: true, name: rows[0].owner_name } : { staff: false };
}

async function openSessionFor(tx: Tx, key: string): Promise<SessionRow | undefined> {
  const { rows } = await tx.query<SessionRow>(
    `SELECT * FROM parking_sessions WHERE plate_key = $1 AND status IN ('open','awaiting_payment') FOR UPDATE`,
    [key],
  );
  return rows[0];
}

/**
 * What the guest still owes if they left at `at`. A guest who prepaid at a pay
 * station gets `exitWindowMinutes` to leave before the meter runs again.
 */
export function amountDue(s: SessionRow, settings: Settings, at: Date): { feeCents: number; dueCents: number } {
  const t = tariffOf(settings);
  if (s.is_staff) return { feeCents: 0, dueCents: 0 };
  const inWindow = s.paid_at && at.getTime() - s.paid_at.getTime() <= settings.exitWindowMinutes * 60_000;
  const feeAt = inWindow ? s.paid_at! : at;
  const feeCents = Math.max(calculateFee(feeAt.getTime() - s.entry_at.getTime(), t), s.paid_cents);
  return { feeCents, dueCents: Math.max(0, feeCents - s.paid_cents) };
}

async function insertRead(
  tx: Tx, cam: CameraRow, input: ReadInput, at: Date, decision: ReadDecision, action: BarrierAction,
  review: 'auto' | 'pending', sessionId: string | null,
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO plate_reads (camera_id, gate_id, direction, plate, plate_key, confidence, image_url, read_at, decision, action, review, session_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [cam.id, cam.gate_id, cam.direction, displayPlate(input.plate), plateKey(input.plate), input.confidence ?? null,
     input.imageUrl ?? null, at, decision, action, review, sessionId],
  );
  return rows[0].id;
}

/** Handle one plate read from a camera and decide what the barrier does. */
export async function handleRead(
  db: Db, bus: EventBus, cam: CameraRow, input: ReadInput, opts: { skipDedupe?: boolean } = {},
): Promise<ReadResult> {
  const result = await withTx(db, async (tx) => {
    const at = input.readAt ?? new Date();
    const settings = await getSettings(tx);
    const key = plateKey(input.plate);
    const plate = displayPlate(input.plate);
    await tx.query('UPDATE cameras SET last_seen_at = now() WHERE id = $1', [cam.id]);
    // Serialize reads of the same plate so two cameras can't race each other.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);

    const done = async (
      decision: ReadDecision, action: BarrierAction, message: string, sessionId: string | null,
      opts: { review?: 'auto' | 'pending'; feeCents?: number; dueCents?: number } = {},
    ): Promise<ReadResult> => {
      const readId = await insertRead(tx, cam, input, at, decision, action, opts.review ?? 'auto', sessionId);
      return { readId, action, decision, message, sessionId, feeCents: opts.feeCents ?? 0, dueCents: opts.dueCents ?? 0 };
    };

    // 1. The same camera often reads a car several times while it waits. Repeat the earlier answer.
    if (settings.dedupeSeconds > 0 && !opts.skipDedupe) {
      const { rows } = await tx.query<{ decision: ReadDecision; action: BarrierAction; session_id: string | null }>(
        `SELECT decision, action, session_id FROM plate_reads
          WHERE camera_id = $1 AND plate_key = $2 AND decision <> 'duplicate'
            AND read_at > $3::timestamptz - make_interval(secs => $4) AND read_at <= $3::timestamptz
          ORDER BY read_at DESC LIMIT 1`,
        [cam.id, key, at, settings.dedupeSeconds],
      );
      if (rows[0]) {
        return done('duplicate', rows[0].action, `Repeat read of ${plate} ignored.`, rows[0].session_id);
      }
    }

    // 2. Unsure reads go to an operator instead of guessing.
    const lowConfidence = input.confidence != null && input.confidence < settings.minConfidence;
    const staff = await isStaffPlate(tx, key, at);

    if (cam.direction === 'entry') {
      if (lowConfidence) {
        return done('entry_review', 'hold', `Plate read as ${plate} with low confidence. Check it and admit by hand.`, null, { review: 'pending' });
      }
      if (cam.staff_only && !staff.staff) {
        return done('entry_denied_staff_only', 'hold', `${plate} is not on the staff list. ${cam.gate_name} is staff only.`, null);
      }
      const existing = await openSessionFor(tx, key);
      if (existing) {
        return done('already_inside', 'open',
          `${plate} is already recorded as inside since ${existing.entry_at.toISOString()}. Its exit was probably missed.`,
          existing.id, { review: 'pending' });
      }
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO parking_sessions (plate_key, plate, is_staff, status, entry_at, entry_gate_id)
         VALUES ($1,$2,$3,'open',$4,$5) RETURNING id`,
        [key, plate, staff.staff, at, cam.gate_id],
      );
      const msg = staff.staff
        ? `Welcome ${staff.name}. Staff park free.`
        : `Welcome. Parking costs ${formatMoney(settings.hourlyRateCents, settings.currency)} per hour after ${settings.graceMinutes} free minutes.`;
      return done('entry_open', 'open', msg, rows[0].id);
    }

    // Exit camera.
    if (lowConfidence) {
      return done('exit_review', 'hold', `Plate read as ${plate} with low confidence. Check it and release by hand.`, null, { review: 'pending' });
    }
    const session = await openSessionFor(tx, key);
    if (!session) {
      return done('exit_no_entry', 'hold', `No entry recorded for ${plate}. An operator needs to check this car.`, null, { review: 'pending' });
    }
    const isStaff = session.is_staff || staff.staff;
    const { feeCents, dueCents } = isStaff ? { feeCents: 0, dueCents: 0 } : amountDue(session, settings, at);
    if (dueCents === 0) {
      await tx.query(
        `UPDATE parking_sessions SET status='closed', exit_at=$2, exit_gate_id=$3, fee_cents=$4, is_staff=$5 WHERE id=$1`,
        [session.id, at, cam.gate_id, feeCents, isStaff],
      );
      const msg = isStaff ? 'Goodbye. Staff park free.' : feeCents > 0 ? 'Paid. Goodbye.' : 'No charge. Goodbye.';
      return done('exit_open', 'open', msg, session.id, { feeCents });
    }
    await tx.query(
      `UPDATE parking_sessions SET status='awaiting_payment', exit_at=$2, exit_gate_id=$3, fee_cents=$4 WHERE id=$1`,
      [session.id, at, cam.gate_id, feeCents],
    );
    return done('exit_pay', 'hold', `Please pay ${formatMoney(dueCents, settings.currency)}.`, session.id, { feeCents, dueCents });
  });
  bus.change({ kind: 'read', id: result.readId });
  if (result.action === 'open' && result.decision !== 'duplicate') {
    bus.barrier({ gateId: cam.gate_id, action: 'open', reason: result.decision, at: new Date().toISOString() });
  }
  return result;
}

async function audit(tx: Tx | Db, userId: string | null, gateId: string | null, action: string, detail: object) {
  await tx.query('INSERT INTO audit_log (user_id, gate_id, action, detail) VALUES ($1,$2,$3,$4)', [userId, gateId, action, JSON.stringify(detail)]);
}

export async function openBarrier(db: Db, bus: EventBus, gateId: string, userId: string, reason: string) {
  const { rowCount } = await db.query('SELECT 1 FROM gates WHERE id = $1', [gateId]);
  if (!rowCount) throw new HttpError(404, 'Gate not found.');
  await audit(db, userId, gateId, 'barrier_open', { reason });
  bus.barrier({ gateId, action: 'open', reason: `manual: ${reason}`, at: new Date().toISOString() });
  bus.change({ kind: 'gate', id: gateId });
}

export type PayMethod = 'cash' | 'card' | 'online' | 'waived';

/**
 * Take payment for a session. A car held at an exit barrier is released;
 * a car still parked (pay station) gets the exit window to leave.
 */
export async function paySession(
  db: Db, bus: EventBus, sessionId: string, method: PayMethod, userId: string | null, reference = '',
): Promise<{ session: SessionRow; amountCents: number; released: boolean }> {
  const out = await withTx(db, async (tx) => {
    const settings = await getSettings(tx);
    const { rows } = await tx.query<SessionRow>('SELECT * FROM parking_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
    const s = rows[0];
    if (!s) throw new HttpError(404, 'Parking session not found.');
    if (s.status !== 'open' && s.status !== 'awaiting_payment') throw new HttpError(409, 'This car has already left.');
    const now = new Date();
    const at = s.status === 'awaiting_payment' && s.exit_at ? s.exit_at : now;
    const { feeCents, dueCents } = amountDue(s, settings, at);
    await tx.query(
      `INSERT INTO payments (session_id, amount_cents, method, reference, taken_by) VALUES ($1,$2,$3,$4,$5)`,
      [s.id, dueCents, method, reference, userId],
    );
    const released = s.status === 'awaiting_payment';
    const upd = await tx.query<SessionRow>(
      `UPDATE parking_sessions SET paid_cents = paid_cents + $2, paid_at = $3, fee_cents = $4,
         status = CASE WHEN status = 'awaiting_payment' THEN 'closed' ELSE status END
       WHERE id = $1 RETURNING *`,
      [s.id, dueCents, now, feeCents],
    );
    if (method === 'waived') await audit(tx, userId, s.exit_gate_id, 'fee_waived', { sessionId: s.id, amountCents: dueCents });
    return { session: upd.rows[0], amountCents: dueCents, released };
  });
  bus.change({ kind: 'payment', id: sessionId });
  if (out.released && out.session.exit_gate_id) {
    bus.barrier({ gateId: out.session.exit_gate_id, action: 'open', reason: 'paid', at: new Date().toISOString() });
  }
  return out;
}

/** Record a car as inside by hand (e.g. camera missed it, or a flagged read was checked). */
export async function manualEntry(db: Db, bus: EventBus, plateRaw: string, gateId: string, userId: string, openGate: boolean) {
  const session = await withTx(db, async (tx) => {
    const key = plateKey(plateRaw);
    if (await openSessionFor(tx, key)) throw new HttpError(409, `${displayPlate(plateRaw)} is already inside.`);
    const staff = await isStaffPlate(tx, key, new Date());
    const { rows } = await tx.query<SessionRow>(
      `INSERT INTO parking_sessions (plate_key, plate, is_staff, status, entry_at, entry_gate_id, note)
       VALUES ($1,$2,$3,'open',now(),$4,'Admitted by operator') RETURNING *`,
      [key, displayPlate(plateRaw), staff.staff, gateId],
    );
    await audit(tx, userId, gateId, 'manual_entry', { sessionId: rows[0].id, plate: rows[0].plate });
    return rows[0];
  });
  bus.change({ kind: 'session', id: session.id });
  if (openGate) bus.barrier({ gateId, action: 'open', reason: 'manual entry', at: new Date().toISOString() });
  return session;
}

/** Void a session (e.g. a duplicate, or a car recorded by mistake). */
export async function voidSession(db: Db, bus: EventBus, sessionId: string, userId: string, reason: string) {
  await withTx(db, async (tx) => {
    const { rowCount } = await tx.query(
      `UPDATE parking_sessions SET status='void', exit_at = COALESCE(exit_at, now()), note = $2
        WHERE id = $1 AND status IN ('open','awaiting_payment')`,
      [sessionId, reason],
    );
    if (!rowCount) throw new HttpError(409, 'Only a car that is still inside can be voided.');
    await audit(tx, userId, null, 'session_void', { sessionId, reason });
  });
  bus.change({ kind: 'session', id: sessionId });
}

export type Resolution = 'admit' | 'release' | 'reject' | 'dismiss';

/**
 * Settle a read that was flagged for an operator.
 * - admit: (entry review) record the car as inside, optionally with a corrected plate, and open the barrier.
 * - release: (exit review / no entry) open the barrier; if a matching session exists it is charged as normal first.
 * - reject: keep the barrier shut.
 * - dismiss: acknowledge (e.g. already-inside warnings).
 */
export async function resolveRead(
  db: Db, bus: EventBus, readId: string, resolution: Resolution, userId: string, correctedPlate?: string,
): Promise<{ action: BarrierAction; message: string; sessionId: string | null; dueCents: number }> {
  const { rows } = await db.query<{ id: string; gate_id: string; camera_id: string; direction: Direction; plate: string; review: string }>(
    'SELECT id, gate_id, camera_id, direction, plate, review FROM plate_reads WHERE id = $1', [readId],
  );
  const read = rows[0];
  if (!read) throw new HttpError(404, 'Read not found.');
  if (read.review !== 'pending') throw new HttpError(409, 'This read has already been handled.');
  const plate = correctedPlate?.trim() ? correctedPlate : read.plate;

  const mark = (text: string) =>
    db.query(`UPDATE plate_reads SET review='resolved', resolved_by=$2, resolution=$3 WHERE id=$1`, [readId, userId, text]);

  let out: { action: BarrierAction; message: string; sessionId: string | null; dueCents: number };
  if (resolution === 'admit') {
    if (read.direction !== 'entry') throw new HttpError(400, 'Admit is only for entry reads.');
    const s = await manualEntry(db, bus, plate, read.gate_id, userId, true);
    out = { action: 'open', message: `${s.plate} admitted.`, sessionId: s.id, dueCents: 0 };
  } else if (resolution === 'release') {
    if (read.direction !== 'exit') throw new HttpError(400, 'Release is only for exit reads.');
    const cam = await loadCamera(db, read.camera_id);
    const inside = await db.query<{ id: string }>(
      `SELECT id FROM parking_sessions WHERE plate_key = $1 AND status IN ('open','awaiting_payment')`, [plateKey(plate)],
    );
    if (cam && inside.rows[0]) {
      // A matching car is inside: run the normal exit rules with the checked plate.
      const r = await handleRead(db, bus, cam, { plate, confidence: 100 }, { skipDedupe: true });
      out = { action: r.action, message: r.message, sessionId: r.sessionId, dueCents: r.dueCents };
    } else {
      await openBarrier(db, bus, read.gate_id, userId, `released ${displayPlate(plate)} with no entry record`);
      out = { action: 'open', message: `${displayPlate(plate)} released.`, sessionId: null, dueCents: 0 };
    }
  } else if (resolution === 'reject') {
    out = { action: 'hold', message: 'Barrier kept shut.', sessionId: null, dueCents: 0 };
  } else {
    out = { action: 'hold', message: 'Dismissed.', sessionId: null, dueCents: 0 };
  }
  await mark(resolution + (plate !== read.plate ? ` as ${displayPlate(plate)}` : ''));
  await audit(db, userId, read.gate_id, 'read_resolved', { readId, resolution, plate: displayPlate(plate) });
  bus.change({ kind: 'read', id: readId });
  return out;
}

export async function loadCamera(db: Db, id: string): Promise<CameraRow | undefined> {
  const { rows } = await db.query<CameraRow>(
    `SELECT c.id, c.gate_id, c.name, c.direction, g.name AS gate_name, g.staff_only, g.active AS gate_active
       FROM cameras c JOIN gates g ON g.id = c.gate_id WHERE c.id = $1`, [id],
  );
  return rows[0];
}
