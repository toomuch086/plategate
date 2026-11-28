import { useState } from 'react';
import { api } from '../api';

export function Account() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<[string, string]>(['', '']);
  return (
    <>
      <div className="pagehead"><h1>Your account</h1></div>
      <form className="panel" style={{ maxWidth: 460 }} onSubmit={async (e) => {
        e.preventDefault();
        try { await api('POST', '/api/auth/password', { current, next }); setMsg(['ok', 'Password changed.']); setCurrent(''); setNext(''); }
        catch (err) { setMsg(['bad', (err as Error).message]); }
      }}>
        <h2>Change password</h2>
        <label className="f">Current password<input id="cur-pw" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
        <label className="f">New password (at least 10 characters)<input id="new-pw" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
        {msg[1] && <div className={`msg ${msg[0]}`}>{msg[1]}</div>}
        <div><button className="primary" disabled={!current || next.length < 10}>Change password</button></div>
      </form>
    </>
  );
}
