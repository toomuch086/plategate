import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, type GateInfo } from '../api';
import { useLive } from '../hooks';
import { cameraState, ConfirmButton, CopyText, Dialog } from '../components';
import { useMe } from '../me';

export function Gates() {
  const me = useMe();
  const admin = me.role === 'admin';
  const { data, reload } = useLive<GateInfo[]>('/api/gates');
  const [name, setName] = useState('');
  const [staffOnly, setStaffOnly] = useState(false);
  const [msg, setMsg] = useState<[string, string]>(['', '']);
  const [key, setKey] = useState<{ camera: string; key: string } | null>(null);

  const run = async (fn: () => Promise<any>, ok?: string) => {
    try { const r = await fn(); if (ok) setMsg(['ok', ok]); reload(); return r; }
    catch (e) { setMsg(['bad', (e as Error).message]); }
  };

  return (
    <>
      <div className="pagehead"><h1>Gates &amp; cameras</h1></div>
      <p className="hint">
        Each gate can have entry and exit cameras. A car can come in at one gate and leave by another.
        Every camera gets its own key, which it sends with each plate read. See the camera setup guide in the project docs.
      </p>
      {msg[1] && <div className={`msg ${msg[0]}`}>{msg[1]}</div>}

      {admin && (
        <form className="panel" onSubmit={(e) => { e.preventDefault(); run(() => api('POST', '/api/gates', { name, staffOnly }), `${name} added.`).then(() => setName('')); }}>
          <h2>Add a gate</h2>
          <div className="row">
            <label className="f">Gate name<input id="g-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="North Gate" /></label>
            <label className="check"><input id="g-staff" type="checkbox" checked={staffOnly} onChange={(e) => setStaffOnly(e.target.checked)} /> Staff only (guests are refused)</label>
            <button className="primary" disabled={!name.trim()}>Add gate</button>
          </div>
        </form>
      )}

      {data?.length === 0 && <div className="empty">No gates yet.{admin ? ' Add your first gate above.' : ' Ask an admin to add them.'}</div>}
      {data?.map((g) => <GateCard key={g.id} g={g} admin={admin} run={run} onKey={setKey} />)}

      {key && <KeyDialog camera={key.camera} cameraKey={key.key} onClose={() => setKey(null)} />}
    </>
  );
}

function GateCard({ g, admin, run, onKey }: {
  g: GateInfo; admin: boolean;
  run: (fn: () => Promise<any>, ok?: string) => Promise<any>;
  onKey: (k: { camera: string; key: string }) => void;
}) {
  const [camName, setCamName] = useState('');
  const [dir, setDir] = useState<'entry' | 'exit'>('entry');
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(g.name);
  const [staffOnly, setStaffOnly] = useState(g.staffOnly);
  const [active, setActive] = useState(g.active);

  return (
    <section className="panel">
      <div className="pagehead">
        {edit ? (
          <form className="row" style={{ flex: 1 }} onSubmit={(e) => { e.preventDefault(); run(() => api('PUT', `/api/gates/${g.id}`, { name, staffOnly, active }), 'Gate saved.').then(() => setEdit(false)); }}>
            <label className="f">Name<input id={`gn-${g.id}`} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="check"><input id={`gs-${g.id}`} type="checkbox" checked={staffOnly} onChange={(e) => setStaffOnly(e.target.checked)} /> Staff only</label>
            <label className="check"><input id={`ga-${g.id}`} type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> In use</label>
            <button className="primary small">Save</button><button type="button" className="ghost small" onClick={() => setEdit(false)}>Cancel</button>
          </form>
        ) : (
          <>
            <h2>{g.name} {g.staffOnly && <span className="pill staff">Staff only</span>} {!g.active && <span className="pill muted">Not in use</span>}</h2>
            {admin && <span className="actions">
              <button className="small" onClick={() => setEdit(true)}>Edit</button>
              <ConfirmButton label="Delete gate" confirm="Delete this gate and its cameras?" onConfirm={() => run(() => api('DELETE', `/api/gates/${g.id}`), `${g.name} deleted.`)} />
            </span>}
          </>
        )}
      </div>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Camera</th><th>Lane</th><th>Status</th><th>Key ends</th>{admin && <th></th>}</tr></thead>
          <tbody>
            {g.cameras.map((c) => {
              const [cls, label] = cameraState(c.lastSeenAt, c.active);
              return (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td><span className={`pill ${c.direction === 'entry' ? 'muted' : 'warn'}`}>{c.direction}</span></td>
                  <td><span className="cam" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><i className={`dot ${cls}`} />{label}</span></td>
                  <td className="mono">…{c.keyHint}</td>
                  {admin && <td className="actions">
                    <button className="small" onClick={() => run(() => api('PUT', `/api/cameras/${c.id}`, { name: c.name, direction: c.direction, active: !c.active }), c.active ? 'Camera switched off.' : 'Camera switched on.')}>{c.active ? 'Switch off' : 'Switch on'}</button>
                    <ConfirmButton label="New key" className="small" confirm="The old key stops working. Continue?" onConfirm={async () => { const r = await run(() => api('POST', `/api/cameras/${c.id}/rotate-key`)); if (r) onKey({ camera: c.name, key: r.key }); }} />
                    <ConfirmButton label="Remove" confirm="Remove camera?" onConfirm={() => run(() => api('DELETE', `/api/cameras/${c.id}`), 'Camera removed.')} />
                  </td>}
                </tr>
              );
            })}
            {g.cameras.length === 0 && <tr><td colSpan={5}><div className="empty">No cameras on this gate yet.</div></td></tr>}
          </tbody>
        </table>
      </div>
      {admin && (
        <form className="row" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => api('POST', `/api/gates/${g.id}/cameras`, { name: camName, direction: dir }));
          if (r) { onKey({ camera: camName, key: r.key }); setCamName(''); }
        }}>
          <label className="f">New camera name<input id={`cn-${g.id}`} value={camName} onChange={(e) => setCamName(e.target.value)} placeholder="Lane 1 entry" /></label>
          <label className="f">Lane<select id={`cd-${g.id}`} value={dir} onChange={(e) => setDir(e.target.value as 'entry' | 'exit')}><option value="entry">Entry</option><option value="exit">Exit</option></select></label>
          <button disabled={!camName.trim()}>Add camera</button>
        </form>
      )}
    </section>
  );
}

const ORIGIN_STORE = 'plategate.phoneOrigin';

/** Shows a new camera key once, with a QR code that sets up a phone as that camera. */
function KeyDialog({ camera, cameraKey, onClose }: { camera: string; cameraKey: string; onClose: () => void }) {
  const [origin, setOrigin] = useState(() => {
    try { return localStorage.getItem(ORIGIN_STORE) || location.origin; } catch { return location.origin; }
  });
  const [qr, setQr] = useState('');
  const link = `${origin.replace(/\/$/, '')}/gate#key=${cameraKey}`;
  useEffect(() => {
    QRCode.toDataURL(link, { margin: 1, width: 260 }).then(setQr, () => setQr(''));
    try { localStorage.setItem(ORIGIN_STORE, origin); } catch { /* ignore */ }
  }, [link, origin]);
  const local = /localhost|127\.0\.0\.1/.test(origin);
  return (
    <Dialog title="Camera key" onClose={onClose}>
      <p>This is the key for <b>{camera}</b>. It will not be shown again.</p>
      <h3>Use a phone or laptop as this camera</h3>
      <p className="hint">Scan this with the phone's camera app. It opens the gate camera page already set up.</p>
      {qr && <img src={qr} alt="QR code that opens the gate camera page" width={260} height={260} style={{ alignSelf: 'center', background: '#fff', padding: 6, borderRadius: 8 }} />}
      <label className="f">Address phones use to reach this server
        <input id="phone-origin" value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="https://192.168.1.20:8443" />
      </label>
      {local && <p className="msg bad">Phones can't reach "localhost". Enter this computer's Wi-Fi address, for example https://192.168.1.20:8443.</p>}
      <h3>Or use a real ANPR camera</h3>
      <div className="keybox">{cameraKey}</div>
      <div className="actions"><CopyText text={cameraKey} /><button className="primary small" onClick={onClose}>Done</button></div>
      <p className="hint">The camera sends plate reads to <code>POST /api/device/reads</code> with the header <code>Authorization: Bearer &lt;key&gt;</code>.</p>
    </Dialog>
  );
}
