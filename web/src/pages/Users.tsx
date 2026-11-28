import { useState } from 'react';
import { api, type User } from '../api';
import { useLive } from '../hooks';
import { fmtTime } from '../components';
import { useMe } from '../me';

export function Users() {
  const me = useMe();
  const { data, reload } = useLive<User[]>('/api/users');
  const [f, setF] = useState({ username: '', displayName: '', password: '', role: 'operator' });
  const [msg, setMsg] = useState<[string, string]>(['', '']);
  const run = async (fn: () => Promise<any>, ok: string) => {
    try { await fn(); setMsg(['ok', ok]); reload(); } catch (e) { setMsg(['bad', (e as Error).message]); }
  };
  return (
    <>
      <div className="pagehead"><h1>Users</h1></div>
      <p className="hint">Operators run the gates and take payments. Admins can also change prices, gates, cameras and users.</p>
      <form className="panel" onSubmit={(e) => { e.preventDefault(); run(() => api('POST', '/api/users', f), `${f.username} added.`).then(() => setF({ username: '', displayName: '', password: '', role: 'operator' })); }}>
        <h2>Add a user</h2>
        <div className="row">
          <label className="f">Username<input id="u-name" autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></label>
          <label className="f">Full name<input id="u-display" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label>
          <label className="f">Password (10+ characters)<input id="u-pw" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          <label className="f">Role<select id="u-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="operator">Operator</option><option value="admin">Admin</option></select></label>
          <button className="primary" disabled={!f.username || f.password.length < 10}>Add</button>
        </div>
        {msg[1] && <div className={`msg ${msg[0]}`}>{msg[1]}</div>}
      </form>
      <section className="panel">
        <div className="tablewrap"><table>
          <thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Status</th><th>Added</th><th></th></tr></thead>
          <tbody>
            {data?.map((u) => (
              <tr key={u.id}>
                <td>{u.username}</td><td>{u.displayName}</td>
                <td><span className={`pill ${u.role === 'admin' ? 'warn' : 'muted'}`}>{u.role}</span></td>
                <td>{u.active ? <span className="pill ok">Active</span> : <span className="pill muted">Disabled</span>}</td>
                <td className="mono">{fmtTime(u.createdAt)}</td>
                <td className="actions">
                  {u.id !== me.id && <>
                    <button className="small" onClick={() => run(() => api('PUT', `/api/users/${u.id}`, { displayName: u.displayName, role: u.role === 'admin' ? 'operator' : 'admin', active: u.active }), 'Role changed.')}>Make {u.role === 'admin' ? 'operator' : 'admin'}</button>
                    <button className="small" onClick={() => run(() => api('PUT', `/api/users/${u.id}`, { displayName: u.displayName, role: u.role, active: !u.active }), u.active ? 'User disabled.' : 'User enabled.')}>{u.active ? 'Disable' : 'Enable'}</button>
                  </>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
    </>
  );
}
