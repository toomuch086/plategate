/** Shapes shared by the API and the dashboard. */
import type { BillingMode } from './fees.js';

export type Direction = 'entry' | 'exit';
export type Role = 'admin' | 'operator';

export interface Settings {
  carParkName: string;
  currency: string;
  hourlyRateCents: number;
  graceMinutes: number;
  dailyCapCents: number;
  billingMode: BillingMode;
  /** 0 = no limit. Cars over this show as overstaying. */
  maxStayMinutes: number;
  /** After paying at a pay station, a guest has this long to leave. */
  exitWindowMinutes: number;
  /** Repeat reads of the same plate at the same camera within this window are ignored. */
  dedupeSeconds: number;
  /** Reads below this confidence (0-100) go to an operator instead of opening the barrier. */
  minConfidence: number;
}

export type SessionStatus = 'open' | 'awaiting_payment' | 'closed' | 'void';

/** What the gate should do with the barrier after a plate read. */
export type BarrierAction = 'open' | 'hold';

export type ReadDecision =
  | 'entry_open'
  | 'entry_denied_staff_only'
  | 'entry_review'
  | 'already_inside'
  | 'exit_open'
  | 'exit_pay'
  | 'exit_review'
  | 'exit_no_entry'
  | 'duplicate';

export interface ReadResult {
  readId: string;
  action: BarrierAction;
  decision: ReadDecision;
  message: string;
  sessionId: string | null;
  feeCents: number;
  dueCents: number;
}
