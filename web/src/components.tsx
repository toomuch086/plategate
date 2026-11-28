import { useState, type ReactNode } from 'react';
import { formatMoney } from '@plategate/core';

export function Plate({ plate, small }: { plate: string; small?: boolean }) {
  return <span className={`plate${small ? ' sm' : ''}`}><span className="txt">{plate}</span></span>;
}

export const Money = ({ cents, currency }: { cents: number; currency: string }) => <>{formatMoney(cents, currency)}</>;

export function TypePill({ staff }: { staff: boolean }) {
  return <span className={`pill ${staff ? 'staff' : 'guest'}`}>{staff ? 'Staff' : 'Guest'}</span>;
}

const STATUS: Record<string, [string, string]> = {
  open: ['Parked', 'muted'],
  awaiting_payment: ['Waiting to pay', 'bad'],
  closed: ['Left', 'ok'],
  void: ['Voided', 'muted'],
};
export function StatusPill({ status }: { status: string }) {
  const [label, cls] = STATUS[status] ?? [status, 'muted'];
  return <span className={`pill ${cls}`}>{label}</span>;
}

export const DECISIONS: Record<string, string> = {
  entry_open: 'Admitted',
  entry_denied_staff_only: 'Refused: staff-only gate',
  entry_review: 'Unclear plate at entry',
  already_inside: 'Already recorded inside',
  exit_open: 'Released',
  exit_pay: 'Held: payment due',
  exit_review: 'Unclear plate at exit',
  exit_no_entry: 'No entry on record',
  duplicate: 'Repeat read ignored',
};

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label={title}>
      <div className="dialog">
        <div className="pagehead"><h2>{title}</h2><button className="ghost small" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}

/** A button that asks "Are you sure?" inline instead of a browser dialog. */
export function ConfirmButton({ label, confirm, onConfirm, className = 'small danger' }: { label: string; confirm: string; onConfirm: () => void; className?: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button className={className} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="actions">
      <span className="msg">{confirm}</span>
      <button className="small danger" onClick={() => { setAsking(false); onConfirm(); }}>Yes</button>
      <button className="small ghost" onClick={() => setAsking(false)}>No</button>
    </span>
  );
}

export function CopyText({ text }: { text: string }) {
  const [done, setDone] = useState('');
  return (
    <button className="small" onClick={() => navigator.clipboard.writeText(text).then(() => setDone('Copied'), () => setDone('Select and copy it'))}>
      {done || 'Copy'}
    </button>
  );
}

export const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–');
export const fmtMins = (ms: number) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };

export function cameraState(lastSeenAt: string | null, active: boolean): ['on' | 'stale' | 'off' | '', string] {
  if (!active) return ['', 'Switched off'];
  if (!lastSeenAt) return ['off', 'Never connected'];
  const age = Date.now() - new Date(lastSeenAt).getTime();
  if (age < 5 * 60_000) return ['on', 'Online'];
  if (age < 60 * 60_000) return ['stale', `Quiet for ${Math.round(age / 60000)} min`];
  return ['off', `Last seen ${fmtTime(lastSeenAt)}`];
}
