import { useState } from 'react';
import { api, type StaffVehicle } from '../api';
import { useLive } from '../hooks';
import { ConfirmButton, Plate } from '../components';
import { useMe } from '../me';

const blank = { plate: '', ownerName: '', department: '', validUntil: '', active: true };

export function Staff() {
  const me = useMe();
  const { data, reload } = useLive<StaffVehicle[]>('/api/staff');
  const [form, setForm] = useState<typeof blank & { id?: string }>(blank);
  const [msg, setMsg] = useState<[string, string]>(['', '']);
  const [filter, setFilter] = useState('');
  const [csv, setCsv] = useState('');

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { ...form, validUntil: form.validUntil || null };
    try {
      if (form.id) await api('PUT', `/api/staff/${form.id}`, body);
      else await api('POST', '/api/staff', body);
      setMsg(['ok', `${form.plate.toUpperCase()} saved.`]); setForm(blank); reload();
    } catch (err) { setMsg(['bad', (err as Error).message]); }
  };
  const rows = (data ?? []).filter((s) => !filter || `${s.plate} ${s.ownerName} ${s.department}`.toLowerCase().includes(filter.toLowerCase()));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <div className="pagehead"><h1>Staff plates</h1></div>
      <p className="hint">Cars on this list park free. A plate with an end date stops being free after that day.</p>
      <form className="panel" onSubmit={save}>
        <h2>{form.id ? 'Edit staff car' : 'Add a staff car'}</h2>
        <div className="row">
          <label className="f">Plate<input id="st-plate" className="plate-in" value={form.plate} onChange={(e) => setForm({ ...form, plate: e.target.value })} placeholder="KX70 RTA" /></label>
          <label className="f">Name<input id="st-name" value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} placeholder="J. Okafor" /></label>
          <label className="f">Department<input id="st-dept" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} placeholder="IT" /></label>
          <label className="f">Free until (optional)<input id="st-until" type="date" value={form.validUntil ?? ''} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} /></label>
          <label className="check"><input id="st-active" type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Active</label>
          <button className="primary" disabled={!form.plate || !form.ownerName}>{form.id ? 'Save' : 'Add'}</button>
          {form.id && <button type="button" className="ghost" onClick={() => setForm(blank)}>Cancel</button>}
        </div>
        {msg[1] && <div className={`msg ${msg[0]}`}>{msg[1]}</div>}
      </form>

      <section className="panel">
        <div className="pagehead">
          <h2>On the list <span className="count">{data?.length ?? 0}</span></h2>
          <label className="f" style={{ flex: '0 1 220px' }}>Search<input id="st-search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Plate, name or department" /></label>
        </div>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Plate</th><th>Name</th><th>Department</th><th>Free until</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {rows.map((s) => {
                const expired = s.validUntil && s.validUntil < today;
                return (
                  <tr key={s.id}>
                    <td><Plate small plate={s.plate} /></td><td>{s.ownerName}</td><td>{s.department}</td>
                    <td className="mono">{s.validUntil ?? 'No end date'}</td>
                    <td>{!s.active ? <span className="pill muted">Off</span> : expired ? <span className="pill bad">Expired</span> : <span className="pill ok">Free parking</span>}</td>
                    <td className="actions">
                      <button className="small" onClick={() => setForm({ id: s.id, plate: s.plate, ownerName: s.ownerName, department: s.department, validUntil: s.validUntil ?? '', active: s.active })}>Edit</button>
                      <ConfirmButton label="Remove" confirm="Remove?" onConfirm={async () => { await api('DELETE', `/api/staff/${s.id}`); reload(); }} />
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={6}><div className="empty">No staff cars yet.</div></td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {me.role === 'admin' && (
        <section className="panel">
          <h2>Import from a spreadsheet</h2>
          <p className="hint">Paste rows as: plate, name, department, free-until date (YYYY-MM-DD, optional). Existing plates are updated.</p>
          <textarea id="st-csv" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'KX70 RTA,J. Okafor,IT\nLB19 MWD,S. Patel,Facilities,2027-06-30'} />
          <div><button disabled={!csv.trim()} onClick={async () => {
            try {
              const r = await api<{ added: number; updated: number; errors: string[] }>('POST', '/api/staff/import', { csv });
              setMsg([r.errors.length ? 'bad' : 'ok', `Added ${r.added}, updated ${r.updated}.${r.errors.length ? ' ' + r.errors.join(' ') : ''}`]);
              setCsv(''); reload();
            } catch (err) { setMsg(['bad', (err as Error).message]); }
          }}>Import</button></div>
        </section>
      )}
    </>
  );
}
