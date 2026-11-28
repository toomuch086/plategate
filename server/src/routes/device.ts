/**
 * Endpoints for cameras and gate controllers. Each camera authenticates with
 * its own key: "Authorization: Bearer pgcam_...".
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isPlausiblePlate } from '@plategate/core';
import { cameraFromRequest } from '../auth.js';
import { handleRead, HttpError } from '../services.js';
import { parse } from '../validate.js';
import { openStream } from './sse.js';
import type { Ctx } from './context.js';

const readSchema = z.object({
  plate: z.string().min(1).max(20),
  /** 0-100. Omit if the camera does not report it. */
  confidence: z.number().min(0).max(100).optional(),
  /** ISO time the camera saw the car. Defaults to now. Rejected if more than 10 minutes off. */
  readAt: z.string().datetime({ offset: true }).optional(),
  imageUrl: z.string().url().max(500).optional(),
});

export async function deviceRoutes(app: FastifyInstance, { db, bus }: Ctx) {
  app.post('/api/device/reads', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const cam = await cameraFromRequest(db, req);
    const body = parse(readSchema, req.body);
    if (!isPlausiblePlate(body.plate)) throw new HttpError(400, 'That does not look like a plate number.');
    let readAt: Date | undefined;
    if (body.readAt) {
      readAt = new Date(body.readAt);
      if (Math.abs(readAt.getTime() - Date.now()) > 10 * 60_000) {
        throw new HttpError(400, 'readAt is more than 10 minutes from server time. Check the camera clock.');
      }
    }
    return handleRead(db, bus, cam, { plate: body.plate, confidence: body.confidence, readAt, imageUrl: body.imageUrl });
  });

  app.post('/api/device/heartbeat', async (req) => {
    const cam = await cameraFromRequest(db, req);
    await db.query('UPDATE cameras SET last_seen_at = now() WHERE id = $1', [cam.id]);
    return { ok: true, camera: cam.name, gate: cam.gate_name, direction: cam.direction };
  });

  /** Gate controllers listen here for "open" commands (paid at booth, opened by operator). */
  app.get('/api/device/commands', async (req, reply) => {
    const cam = await cameraFromRequest(db, req);
    await db.query('UPDATE cameras SET last_seen_at = now() WHERE id = $1', [cam.id]);
    let off = () => {};
    const send = openStream(req, reply, () => off());
    send('hello', { camera: cam.name, gate: cam.gate_name });
    off = bus.onBarrier((cmd) => {
      if (cmd.gateId === cam.gate_id) send('barrier', cmd);
    });
  });
}
