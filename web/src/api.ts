import type { Settings, SessionStatus, Role, Direction, ReadDecision } from '@plategate/core';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401 && !url.includes('/auth/')) window.dispatchEvent(new Event('plategate:signed-out'));
    throw new ApiError(res.status, (data as any)?.error ?? `Request failed (${res.status}).`);
  }
  return data as T;
}

export interface Me { id: string; username: string; displayName: string; role: Role }

export interface CameraInfo { id: string; name: string; direction: Direction; active: boolean; lastSeenAt: string | null; keyHint?: string }
export interface GateInfo {
  id: string; name: string; staffOnly: boolean; active: boolean; cameras: CameraInfo[];
  lastRead?: { plate: string; decision: ReadDecision; action: 'open' | 'hold'; readAt: string; direction: Direction } | null;
}
export interface Session {
  id: string; plate: string; isStaff: boolean; status: SessionStatus; entryAt: string; exitAt: string | null;
  feeCents: number; paidCents: number; paidAt: string | null; note: string;
  entryGateId: string | null; entryGate: string | null; exitGateId: string | null; exitGate: string | null; staffName: string | null;
}
export interface PendingRead {
  id: string; plate: string; direction: Direction; decision: ReadDecision; confidence: number | null;
  readAt: string; imageUrl: string | null; sessionId: string | null; gate: string; gateId: string;
}
export interface Overview {
  settings: Settings; gates: GateInfo[]; inside: Session[]; pending: PendingRead[];
  today: { entries: number; exits: number; takings: number }; serverTime: string;
}
export interface StaffVehicle { id: string; plate: string; ownerName: string; department: string; validUntil: string | null; active: boolean }
export interface User { id: string; username: string; displayName: string; role: Role; active: boolean; createdAt: string }
