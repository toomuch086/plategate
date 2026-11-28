import { describe, expect, it } from 'vitest';
import { calculateFee, msUntilNextCharge, formatMoney, type Tariff } from './fees.js';

const M = 60_000;
const H = 60 * M;
const base: Tariff = { hourlyRateCents: 250, graceMinutes: 10, dailyCapCents: 1500, billingMode: 'per_started_hour' };

describe('calculateFee', () => {
  it('is free for staff', () => expect(calculateFee(10 * H, base, true)).toBe(0));
  it('is free within the grace period', () => {
    expect(calculateFee(10 * M, base)).toBe(0);
    expect(calculateFee(10 * M + 1, base)).toBe(250);
  });
  it('charges per started hour', () => {
    expect(calculateFee(59 * M, base)).toBe(250);
    expect(calculateFee(H + 1, base)).toBe(500);
    expect(calculateFee(3 * H, base)).toBe(750);
  });
  it('caps each day', () => {
    expect(calculateFee(10 * H, base)).toBe(1500);
    expect(calculateFee(24 * H, base)).toBe(1500);
    expect(calculateFee(25 * H, base)).toBe(1750);
    expect(calculateFee(48 * H + 30 * M, base)).toBe(3250);
  });
  it('charges per minute when configured', () => {
    const t: Tariff = { ...base, billingMode: 'per_minute', dailyCapCents: 0 };
    expect(calculateFee(90 * M, t)).toBe(375);
    expect(calculateFee(30 * M + 1, t)).toBe(129); // 31 started minutes
  });
  it('with no cap, a day costs 24 hours', () => {
    const t: Tariff = { ...base, dailyCapCents: 0 };
    expect(calculateFee(24 * H, t)).toBe(6000);
    expect(calculateFee(25 * H, t)).toBe(6250);
  });
  it('is zero for zero or negative durations', () => {
    expect(calculateFee(0, base)).toBe(0);
    expect(calculateFee(-5, base)).toBe(0);
  });
});

describe('msUntilNextCharge', () => {
  it('counts down to the end of grace', () => expect(msUntilNextCharge(5 * M, base)).toBe(5 * M + 1));
  it('counts down to the next hour', () => expect(msUntilNextCharge(H + 15 * M, base)).toBe(45 * M + 1));
  it('is null for staff', () => expect(msUntilNextCharge(H, base, true)).toBeNull());
  it('skips past the daily cap to the next day', () => {
    expect(msUntilNextCharge(10 * H, base)).toBe(14 * H + 1);
  });
});

describe('formatMoney', () => {
  it('formats minor units', () => {
    expect(formatMoney(1234, '£')).toBe('£12.34');
    expect(formatMoney(5, '₦')).toBe('₦0.05');
  });
});
