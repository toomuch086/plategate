import type { Settings, Tariff } from '@plategate/core';
import type { Queryable } from './db.js';

interface Row {
  car_park_name: string;
  currency: string;
  hourly_rate_cents: number;
  grace_minutes: number;
  daily_cap_cents: number;
  billing_mode: Settings['billingMode'];
  max_stay_minutes: number;
  exit_window_minutes: number;
  dedupe_seconds: number;
  min_confidence: number;
}

export async function getSettings(db: Queryable): Promise<Settings> {
  const { rows } = await db.query<Row>('SELECT * FROM settings WHERE id = 1');
  const r = rows[0];
  return {
    carParkName: r.car_park_name,
    currency: r.currency,
    hourlyRateCents: r.hourly_rate_cents,
    graceMinutes: r.grace_minutes,
    dailyCapCents: r.daily_cap_cents,
    billingMode: r.billing_mode,
    maxStayMinutes: r.max_stay_minutes,
    exitWindowMinutes: r.exit_window_minutes,
    dedupeSeconds: r.dedupe_seconds,
    minConfidence: r.min_confidence,
  };
}

export async function saveSettings(db: Queryable, s: Settings): Promise<Settings> {
  await db.query(
    `UPDATE settings SET car_park_name=$1, currency=$2, hourly_rate_cents=$3, grace_minutes=$4, daily_cap_cents=$5,
       billing_mode=$6, max_stay_minutes=$7, exit_window_minutes=$8, dedupe_seconds=$9, min_confidence=$10, updated_at=now()
     WHERE id = 1`,
    [s.carParkName, s.currency, s.hourlyRateCents, s.graceMinutes, s.dailyCapCents, s.billingMode,
     s.maxStayMinutes, s.exitWindowMinutes, s.dedupeSeconds, s.minConfidence],
  );
  return getSettings(db);
}

export function tariffOf(s: Settings): Tariff {
  return {
    hourlyRateCents: s.hourlyRateCents,
    graceMinutes: s.graceMinutes,
    dailyCapCents: s.dailyCapCents,
    billingMode: s.billingMode,
  };
}
