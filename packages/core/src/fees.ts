/**
 * Guest parking fees. All money is in integer minor units (pence, cents, kobo...).
 */
export type BillingMode = 'per_started_hour' | 'per_minute';

export interface Tariff {
  /** Price of one hour, in minor units. */
  hourlyRateCents: number;
  /** Stays up to this many minutes are free. */
  graceMinutes: number;
  /** Most a guest pays per 24 hours. 0 means no cap. */
  dailyCapCents: number;
  billingMode: BillingMode;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function chargeWithinDay(ms: number, t: Tariff): number {
  if (ms <= 0) return 0;
  const raw =
    t.billingMode === 'per_started_hour'
      ? Math.ceil(ms / HOUR) * t.hourlyRateCents
      : Math.ceil(ms / MINUTE) * (t.hourlyRateCents / 60);
  const rounded = Math.round(raw);
  return t.dailyCapCents > 0 ? Math.min(rounded, t.dailyCapCents) : rounded;
}

/**
 * Fee for a stay of `durationMs`.
 * - Staff always park free.
 * - Stays within the grace period are free.
 * - Otherwise each full 24 hours costs one day's charge (the cap if set),
 *   and the remainder is charged by the billing mode, capped at the daily cap.
 */
export function calculateFee(durationMs: number, t: Tariff, isStaff = false): number {
  if (isStaff) return 0;
  if (!(durationMs > 0)) return 0;
  if (durationMs <= t.graceMinutes * MINUTE) return 0;
  const fullDays = Math.floor(durationMs / DAY);
  const remainder = durationMs - fullDays * DAY;
  const dayCharge = t.dailyCapCents > 0 ? t.dailyCapCents : chargeWithinDay(DAY, t);
  return fullDays * dayCharge + chargeWithinDay(remainder, t);
}

/** Milliseconds until the fee next goes up, or null if it never will (staff). */
export function msUntilNextCharge(durationMs: number, t: Tariff, isStaff = false): number | null {
  if (isStaff || t.hourlyRateCents <= 0) return null;
  const graceMs = t.graceMinutes * MINUTE;
  if (durationMs < graceMs) return graceMs - durationMs + 1;
  const step = t.billingMode === 'per_started_hour' ? HOUR : MINUTE;
  const current = calculateFee(durationMs, t);
  // Walk forward step by step (at most one day) to find the next increase.
  let next = Math.floor(durationMs / step) * step + step;
  for (let i = 0; i < DAY / step + 2; i++) {
    if (calculateFee(next + 1, t) > current) return next - durationMs + 1;
    next += step;
  }
  return null;
}

export function formatMoney(cents: number, currency: string): string {
  const sign = cents < 0 ? '-' : '';
  return `${sign}${currency}${(Math.abs(cents) / 100).toFixed(2)}`;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
