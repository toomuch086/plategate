import { useEffect, useState } from 'react';
import { calculateFee, formatMoney, type Settings } from '@plategate/core';
import { api } from '../api';
import { useLive } from '../hooks';
import { useMe } from '../me';

export function SettingsPage() {
  const me = useMe();
  const admin = me.role === 'admin';
  const { data, reload } = useLive<Settings>('/api/settings');
  const [f, setF] = useState<Settings | null>(null);
  const [msg, setMsg] = useState<[string, string]>(['', '']);
  useEffect(() => { if (data && !f) setF(data); }, [data, f]);
  if (!f) return <div className="panel">Loading…</div>;

  const money = (k: 'hourlyRateCents' | 'dailyCapCents') => (
    <input id={k} type="number" min={0} step="0.01" disabled={!admin} value={f[k] / 100}
      onChange={(e) => setF({ ...f, [k]: Math.round((parseFloat(e.target.value) || 0) * 100) })} />
  );
  const int = (k: keyof Settings) => (
    <input id={k} type="number" min={0} step={1} disabled={!admin} value={f[k] as number}
      onChange={(e) => setF({ ...f, [k]: Math.max(0, parseInt(e.target.value, 10) || 0) })} />
  );
  const examples = [5, 30, 60, 90, 180, 300, 480, 1440, 1500];

  return (
    <>
      <div className="pagehead"><h1>Tariff &amp; rules</h1></div>
      {!admin && <p className="hint">Only an admin can change these.</p>}
      <form className="panel" onSubmit={async (e) => {
        e.preventDefault();
        try { setF(await api<Settings>('PUT', '/api/settings', f)); setMsg(['ok', 'Saved. New prices apply to fees worked out from now on.']); reload(); }
        catch (err) { setMsg(['bad', (err as Error).message]); }
      }}>
        <h2>Guest prices</h2>
        <div className="row">
          <label className="f">Car park name<input id="carParkName" disabled={!admin} value={f.carParkName} onChange={(e) => setF({ ...f, carParkName: e.target.value })} /></label>
          <label className="f">Currency symbol<input id="currency" disabled={!admin} maxLength={4} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} /></label>
          <label className="f">Price per hour ({f.currency}){money('hourlyRateCents')}</label>
          <label className="f">Daily maximum ({f.currency}, 0 = none){money('dailyCapCents')}</label>
        </div>
        <div className="row">
          <label className="f">Free minutes on arrival{int('graceMinutes')}</label>
          <label className="f">Charge by
            <select id="billingMode" disabled={!admin} value={f.billingMode} onChange={(e) => setF({ ...f, billingMode: e.target.value as Settings['billingMode'] })}>
              <option value="per_started_hour">Each started hour</option>
              <option value="per_minute">The minute</option>
            </select>
          </label>
          <label className="f">Minutes to leave after paying{int('exitWindowMinutes')}</label>
        </div>
        <h2>Gate rules</h2>
        <div className="row">
          <label className="f">Maximum stay in minutes (0 = none){int('maxStayMinutes')}</label>
          <label className="f">Ignore repeat reads within (seconds){int('dedupeSeconds')}</label>
          <label className="f">Ask an operator below this confidence (%){int('minConfidence')}</label>
        </div>
        {msg[1] && <div className={`msg ${msg[0]}`}>{msg[1]}</div>}
        {admin && <div><button className="primary">Save</button></div>}
      </form>

      <section className="panel">
        <h2>What a guest pays</h2>
        <div className="tablewrap"><table>
          <thead><tr>{examples.map((m) => <th key={m} className="num">{m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`}</th>)}</tr></thead>
          <tbody><tr>{examples.map((m) => <td key={m} className="num">{formatMoney(calculateFee(m * 60_000, f), f.currency)}</td>)}</tr></tbody>
        </table></div>
      </section>
    </>
  );
}
