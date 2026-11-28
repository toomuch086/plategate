import { useEffect, useState } from 'react';
import { formatMoney } from '@plategate/core';
import { api, type Session } from '../api';
import { useLive } from '../hooks';
import { DECISIONS, Dialog, fmtMins, fmtTime, Plate, StatusPill, TypePill } from '../components';

const PAGE = 50;

export function Sessions() {
  const [plate, setPlate] = useState('');
  const [status, setStatus] = useState('all');
  const [day, setDay] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const settings = useLive<{ currency: string }>('/api/settings').data;

  const q = new URLSearchParams({ status, limit: String(PAGE), offset: String(page * PAGE) });
  if (plate.trim()) q.set('plate', plate.trim());
  if (day) {
    const from = new Date(`${day}T00:00:00`);
    q.set('from', from.toISOString());
    q.set('to', new Date(from.getTime() + 86_400_000).toISOString());
  }
  const { data, error } = useLive<{ total: number; rows: Session[] }>(`/api/sessions?${q}`);
  useEffect(() => setPage(0), [plate, status, day]);
  const cur = settings?.currency ?? '';
  const csv = new URLSearchParams(q); csv.delete('limit'); csv.delete('offset');

  return (
    <>
      <div className="pagehead"><h1>Sessions</h1><a href={`/api/sessions.csv?${csv}`}><button className="small">Download CSV</button></a></div>
      <section className="panel">
        <div className="row">
          <label className="f">Plate<input id="s-plate" className="plate-in" value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="Any" /></label>
          <label className="f">Status
            <select id="s-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">Any</option><option value="inside">Inside now</option><option value="awaiting_payment">Waiting to pay</option>
              <option value="closed">Left</option><option value="void">Voided</option>
            </select>
          </label>
          <label className="f">Entry date<input id="s-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
        </div>
        {error && <div className="msg bad">{error}</div>}
        <div className="tablewrap">
          <table>
            <thead><tr><th>Plate</th><th>Type</th><th>Status</th><th>Entered</th><th>Left</th><th className="num">Stay</th><th className="num">Fee</th><th className="num">Paid</th></tr></thead>
            <tbody>
              {data?.rows.map((s) => (
                <tr key={s.id} className="click" onClick={() => setOpen(s.id)}>
                  <td><Plate small plate={s.plate} /></td>
                  <td><TypePill staff={s.isStaff} /></td>
                  <td><StatusPill status={s.status} /></td>
                  <td className="mono">{fmtTime(s.entryAt)} <span className="hint">{s.entryGate}</span></td>
                  <td className="mono">{fmtTime(s.exitAt)} <span className="hint">{s.exitGate}</span></td>
                  <td className="num">{s.exitAt ? fmtMins(new Date(s.exitAt).getTime() - new Date(s.entryAt).getTime()) : '–'}</td>
                  <td className="num">{formatMoney(s.feeCents, cur)}</td>
                  <td className="num">{formatMoney(s.paidCents, cur)}</td>
                </tr>
              ))}
              {data && data.rows.length === 0 && <tr><td colSpan={8}><div className="empty">No sessions match.</div></td></tr>}
            </tbody>
          </table>
        </div>
        {data && data.total > PAGE && (
          <div className="actions">
            <button className="small" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button>
            <span className="hint">{page * PAGE + 1}–{Math.min(data.total, (page + 1) * PAGE)} of {data.total}</span>
            <button className="small" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Older</button>
          </div>
        )}
      </section>
      {open && <SessionDetail id={open} cur={cur} onClose={() => setOpen(null)} />}
    </>
  );
}

function SessionDetail({ id, cur, onClose }: { id: string; cur: string; onClose: () => void }) {
  const [s, setS] = useState<any>(null);
  useEffect(() => { api('GET', `/api/sessions/${id}`).then(setS); }, [id]);
  return (
    <Dialog title="Parking session" onClose={onClose}>
      {!s ? 'Loading…' : (
        <>
          <div className="actions"><Plate plate={s.plate} /><TypePill staff={s.isStaff} /><StatusPill status={s.status} /></div>
          <dl className="kv">
            {s.staffName && <><dt>Staff member</dt><dd>{s.staffName}</dd></>}
            <dt>Entered</dt><dd>{fmtTime(s.entryAt)} · {s.entryGate ?? '–'}</dd>
            <dt>Left</dt><dd>{fmtTime(s.exitAt)} · {s.exitGate ?? '–'}</dd>
            <dt>Fee</dt><dd>{formatMoney(s.feeCents, cur)}</dd>
            <dt>Paid</dt><dd>{formatMoney(s.paidCents, cur)}</dd>
            {s.note && <><dt>Note</dt><dd>{s.note}</dd></>}
          </dl>
          <h3>Camera reads</h3>
          <div className="tablewrap"><table><tbody>
            {s.reads.map((r: any) => <tr key={r.id}><td className="mono">{fmtTime(r.readAt)}</td><td>{r.gate}</td><td>{r.direction}</td><td>{DECISIONS[r.decision] ?? r.decision}</td><td className="num">{r.confidence ?? ''}</td></tr>)}
            {s.reads.length === 0 && <tr><td className="hint">Recorded by hand.</td></tr>}
          </tbody></table></div>
          {s.payments.length > 0 && <>
            <h3>Payments</h3>
            <div className="tablewrap"><table><tbody>
              {s.payments.map((p: any) => <tr key={p.id}><td className="mono">{fmtTime(p.createdAt)}</td><td>{p.method}</td><td className="num">{formatMoney(p.amountCents, cur)}</td><td>{p.takenBy ?? ''}</td></tr>)}
            </tbody></table></div>
          </>}
        </>
      )}
    </Dialog>
  );
}
