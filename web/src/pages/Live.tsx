import { useMemo, useState } from 'react';
import { calculateFee, formatDuration, formatMoney, msUntilNextCharge, type Settings, type Tariff } from '@plategate/core';
import { api, type GateInfo, type Overview, type PendingRead, type Session } from '../api';
import { useLive, useNow } from '../hooks';
import { cameraState, ConfirmButton, DECISIONS, fmtMins, fmtTime, Plate, TypePill } from '../components';
import { useMe } from '../me';

const tariffOf = (s: Settings): Tariff => ({ hourlyRateCents: s.hourlyRateCents, graceMinutes: s.graceMinutes, dailyCapCents: s.dailyCapCents, billingMode: s.billingMode });

/** Fee a parked car owes right now, allowing for anything already prepaid. */
function liveFee(s: Session, settings: Settings, now: number) {
  if (s.isStaff) return { fee: 0, due: 0 };
  if (s.status === 'awaiting_payment') return { fee: s.feeCents, due: s.feeCents - s.paidCents };
  const t = tariffOf(settings);
  const entry = new Date(s.entryAt).getTime();
  const paidAt = s.paidAt ? new Date(s.paidAt).getTime() : 0;
  const at = paidAt && now - paidAt <= settings.exitWindowMinutes * 60_000 ? paidAt : now;
  const fee = Math.max(calculateFee(at - entry, t), s.paidCents);
  return { fee, due: Math.max(0, fee - s.paidCents) };
}

export function Live() {
  const { data, error, reload } = useLive<Overview>('/api/overview');
  const now = useNow(1000);
  const [filter, setFilter] = useState<'all' | 'guest' | 'staff' | 'over'>('all');
  const [search, setSearch] = useState('');
  const [flash, setFlash] = useState<[string, string]>(['', '']);

  // Correct for any difference between this computer's clock and the server's.
  const skew = useMemo(() => (data ? new Date(data.serverTime).getTime() - Date.now() : 0), [data]);
  const t = now + skew;

  if (!data) return <div className="panel">{error ? <span className="msg bad">{error}</span> : 'Loading…'}</div>;
  const { settings, inside, pending, gates, today } = data;
  const cur = settings.currency;
  const maxMs = settings.maxStayMinutes * 60_000;

  const awaiting = inside.filter((s) => s.status === 'awaiting_payment');
  const parked = inside.filter((s) => s.status === 'open');
  const guests = parked.filter((s) => !s.isStaff);
  const owed = guests.reduce((sum, s) => sum + liveFee(s, settings, t).due, 0);
  const overstaying = maxMs ? parked.filter((s) => t - new Date(s.entryAt).getTime() > maxMs) : [];

  const shown = parked.filter((s) => {
    if (search && !s.plate.replace(/\s/g, '').includes(search.toUpperCase().replace(/\s/g, ''))) return false;
    if (filter === 'guest') return !s.isStaff;
    if (filter === 'staff') return s.isStaff;
    if (filter === 'over') return overstaying.includes(s);
    return true;
  });

  const run = async (fn: () => Promise<any>, ok: string | ((r: any) => string)) => {
    try { const r = await fn(); setFlash(['ok', typeof ok === 'string' ? ok : ok(r)]); reload(); }
    catch (e) { setFlash(['bad', (e as Error).message]); }
  };

  return (
    <>
      <div className="pagehead">
        <h1>{settings.carParkName}</h1>
        <span className="mono" style={{ font: '700 20px var(--font-mono)' }}>{new Date(t).toLocaleTimeString()}</span>
      </div>

      <div className="stats">
        <div className="stat"><div className="k">Cars inside</div><div className="v">{inside.length}</div></div>
        <div className="stat"><div className="k">Guests parked</div><div className="v">{guests.length}</div></div>
        <div className="stat"><div className="k">Owed by guests now</div><div className="v">{formatMoney(owed, cur)}</div></div>
        <div className="stat"><div className="k">Taken today</div><div className="v">{formatMoney(today.takings, cur)}</div></div>
        <div className={`stat${pending.length + awaiting.length ? ' alert' : ''}`}><div className="k">Needs attention</div><div className="v">{pending.length + awaiting.length}</div></div>
      </div>

      {flash[1] && <div className={`msg ${flash[0]}`} role="status">{flash[1]}</div>}

      {(pending.length > 0 || awaiting.length > 0) && (
        <section className="panel">
          <h2>Needs attention <span className="count">{pending.length + awaiting.length}</span></h2>
          <div className="queue">
            {awaiting.map((s) => <PayItem key={s.id} s={s} cur={cur} run={run} />)}
            {pending.map((r) => <ReviewItem key={r.id} r={r} run={run} />)}
          </div>
        </section>
      )}

      <section className="panel">
        <div className="pagehead">
          <h2>Gates <span className="count">{gates.length}</span></h2>
        </div>
        {gates.length === 0
          ? <div className="empty">No gates yet. Add your gates and cameras under Gates &amp; cameras.</div>
          : <div className="gates">{gates.map((g) => <GateTile key={g.id} g={g} run={run} />)}</div>}
      </section>

      <section className="panel">
        <div className="pagehead">
          <h2>Parked now <span className="count">{parked.length}</span></h2>
          <div className="row">
            <label className="f" style={{ flex: '0 1 160px' }}>Find plate<input id="find-plate" className="plate-in" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="AB12" /></label>
            <label className="f" style={{ flex: '0 1 170px' }}>Show
              <select id="bay-filter" value={filter} onChange={(e) => setFilter(e.target.value as any)}>
                <option value="all">All cars</option>
                <option value="guest">Guests</option>
                <option value="staff">Staff</option>
                {maxMs > 0 && <option value="over">Over max stay ({overstaying.length})</option>}
              </select>
            </label>
          </div>
        </div>
        {shown.length === 0
          ? <div className="empty">{parked.length ? 'No cars match.' : 'The car park is empty. Cars appear here as soon as an entry camera reads their plate.'}</div>
          : (
            <div className="bays">
              {shown.map((s) => {
                const ms = t - new Date(s.entryAt).getTime();
                const { fee, due } = liveFee(s, settings, t);
                const next = msUntilNextCharge(ms, tariffOf(settings), s.isStaff);
                const left = maxMs ? maxMs - ms : null;
                return (
                  <article key={s.id} className={`bay ${s.isStaff ? 'staff' : 'guest'}`}>
                    <div className="head"><Plate plate={s.plate} /><TypePill staff={s.isStaff} /></div>
                    {s.isStaff && s.staffName && <div className="hint" style={{ marginTop: -4 }}>{s.staffName}</div>}
                    <div className="live">
                      <span className="timer" title={left != null ? 'Time left of the maximum stay' : 'Time parked'}>
                        {left != null ? (left < 0 ? '-' : '') + formatDuration(Math.abs(left)) : formatDuration(ms)}
                      </span>
                      <span className={`fee${fee === 0 ? ' zero' : ''}`}>{formatMoney(fee, cur)}</span>
                    </div>
                    {left != null && left < 0 && <div className="over">Over the {fmtMins(maxMs)} maximum stay</div>}
                    <dl className="kv">
                      <dt>Entered</dt><dd>{fmtTime(s.entryAt)} · {s.entryGate ?? '–'}</dd>
                      <dt>Next charge</dt><dd>{s.isStaff ? 'Never' : s.paidAt && due === 0 ? 'Paid' : next == null ? '–' : `in ${fmtMins(next)}`}</dd>
                      {s.paidCents > 0 && <><dt>Prepaid</dt><dd>{formatMoney(s.paidCents, cur)}</dd></>}
                    </dl>
                    <div className="actions">
                      {!s.isStaff && due > 0 && (
                        <>
                          <button className="small primary" onClick={() => run(() => api('POST', `/api/sessions/${s.id}/pay`, { method: 'card' }), `Took ${formatMoney(due, cur)} by card for ${s.plate}. They have ${settings.exitWindowMinutes} minutes to leave.`)}>Prepay by card</button>
                          <button className="small" onClick={() => run(() => api('POST', `/api/sessions/${s.id}/pay`, { method: 'cash' }), `Took ${formatMoney(due, cur)} cash for ${s.plate}.`)}>Cash</button>
                        </>
                      )}
                      <ConfirmButton label="Void" confirm="Remove this car?" onConfirm={() => run(() => api('POST', `/api/sessions/${s.id}/void`, { reason: 'Removed by operator from live view' }), `${s.plate} removed.`)} />
                    </div>
                  </article>
                );
              })}
            </div>
          )}
      </section>

      <ManualEntry gates={gates} run={run} />
    </>
  );
}

type Run = (fn: () => Promise<any>, ok: string | ((r: any) => string)) => Promise<void>;

function PayItem({ s, cur, run }: { s: Session; cur: string; run: Run }) {
  const me = useMe();
  const due = s.feeCents - s.paidCents;
  return (
    <div className="qitem pay">
      <div className="top">
        <Plate plate={s.plate} /><span className="pill bad">Waiting at {s.exitGate ?? 'exit'}</span>
        <span className="amt">{formatMoney(due, cur)}</span>
      </div>
      <div className="why">Parked {fmtMins(new Date(s.exitAt!).getTime() - new Date(s.entryAt).getTime())} from {fmtTime(s.entryAt)}. The barrier opens once paid.</div>
      <div className="actions">
        <button className="go" onClick={() => run(() => api('POST', `/api/sessions/${s.id}/pay`, { method: 'card' }), `${s.plate} paid by card. Barrier opened.`)}>Card paid, open barrier</button>
        <button onClick={() => run(() => api('POST', `/api/sessions/${s.id}/pay`, { method: 'cash' }), `${s.plate} paid cash. Barrier opened.`)}>Cash paid</button>
        {me.role === 'admin' && <ConfirmButton label="Waive fee" className="small ghost" confirm={`Let ${s.plate} out free?`} onConfirm={() => run(() => api('POST', `/api/sessions/${s.id}/pay`, { method: 'waived' }), `Fee waived for ${s.plate}. Barrier opened.`)} />}
      </div>
    </div>
  );
}

function ReviewItem({ r, run }: { r: PendingRead; run: Run }) {
  const [plate, setPlate] = useState(r.plate);
  const corrected = plate.trim() && plate.trim().toUpperCase() !== r.plate ? plate : undefined;
  const resolve = (resolution: string, ok: string) => run(() => api('POST', `/api/reads/${r.id}/resolve`, { resolution, plate: corrected }), (res) => res?.message ?? ok);
  return (
    <div className="qitem">
      <div className="top">
        <Plate plate={r.plate} />
        <span className="pill warn">{DECISIONS[r.decision] ?? r.decision}</span>
        <span className="hint">{r.gate} · {r.direction} · {fmtTime(r.readAt)}{r.confidence != null ? ` · ${r.confidence}% sure` : ''}</span>
      </div>
      {r.imageUrl && <a href={r.imageUrl} target="_blank" rel="noreferrer">View camera image</a>}
      {r.decision === 'already_inside' ? (
        <div className="actions">
          <span className="why">The barrier opened. This car's last exit was probably missed, so its time is still running from the earlier entry.</span>
          <button className="small" onClick={() => resolve('dismiss', 'Dismissed.')}>OK</button>
        </div>
      ) : (
        <div className="row">
          <label className="f" style={{ flex: '0 1 180px' }}>Check the plate<input id={`fix-${r.id}`} className="plate-in" value={plate} onChange={(e) => setPlate(e.target.value)} /></label>
          {r.direction === 'entry'
            ? <button className="go" onClick={() => resolve('admit', 'Admitted.')}>Admit and open</button>
            : <button className="go" onClick={() => resolve('release', 'Released.')}>Check fee and release</button>}
          <button onClick={() => resolve('reject', 'Barrier kept shut.')}>Keep barrier shut</button>
        </div>
      )}
    </div>
  );
}

function GateTile({ g, run }: { g: GateInfo; run: Run }) {
  const [opening, setOpening] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <div className="gate">
      <div className="pagehead">
        <b style={{ font: '600 18px var(--font-display)' }}>{g.name}</b>
        <span className="actions">{g.staffOnly && <span className="pill staff">Staff only</span>}{!g.active && <span className="pill muted">Off</span>}</span>
      </div>
      <div className="cams">
        {g.cameras.length === 0 && <span className="hint">No cameras.</span>}
        {g.cameras.map((c) => {
          const [cls, label] = cameraState(c.lastSeenAt, c.active);
          return <span key={c.id} className="cam"><i className={`dot ${cls}`} />{c.name} <span className="hint">({c.direction}) {label}</span></span>;
        })}
      </div>
      {g.lastRead && (
        <div className="hint">Last: <Plate small plate={g.lastRead.plate} /> {DECISIONS[g.lastRead.decision] ?? g.lastRead.decision} · {fmtTime(g.lastRead.readAt)}</div>
      )}
      {opening ? (
        <form className="row" onSubmit={(e) => { e.preventDefault(); run(() => api('POST', `/api/gates/${g.id}/open`, { reason }), `${g.name} barrier opened.`).then(() => { setOpening(false); setReason(''); }); }}>
          <label className="f">Reason<input id={`reason-${g.id}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Delivery van" autoFocus /></label>
          <button className="primary" disabled={reason.trim().length < 3}>Open</button>
          <button type="button" className="ghost" onClick={() => setOpening(false)}>Cancel</button>
        </form>
      ) : <div><button className="small" onClick={() => setOpening(true)}>Open barrier by hand</button></div>}
    </div>
  );
}

function ManualEntry({ gates, run }: { gates: GateInfo[]; run: Run }) {
  const [plate, setPlate] = useState('');
  const [gateId, setGateId] = useState('');
  const [open, setOpen] = useState(true);
  if (!gates.length) return null;
  const gid = gateId || gates[0].id;
  return (
    <section className="panel">
      <h2>Record a car by hand</h2>
      <p className="hint">Use this when a camera missed a car, for example during a power cut.</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); run(() => api('POST', '/api/sessions', { plate, gateId: gid, openBarrier: open }), `${plate.toUpperCase()} recorded as inside.`).then(() => setPlate('')); }}>
        <label className="f">Plate<input id="manual-plate" className="plate-in" value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="AB12 CDE" /></label>
        <label className="f">Gate<select id="manual-gate" value={gid} onChange={(e) => setGateId(e.target.value)}>{gates.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        <label className="check"><input id="manual-open" type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Open the barrier</label>
        <button className="primary" disabled={plate.trim().length < 2}>Record entry</button>
      </form>
    </section>
  );
}
