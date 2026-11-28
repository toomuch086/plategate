import { useState } from 'react';
import { api, type Me } from '../api';

export function Login({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <form
        className="panel"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true); setError('');
          try { onSignedIn(await api<Me>('POST', '/api/auth/login', { username, password })); }
          catch (err) { setError((err as Error).message); }
          finally { setBusy(false); }
        }}
      >
        <div className="brand"><div className="psign" aria-hidden="true">P</div><div><b>PlateGate</b><small>Car park control</small></div></div>
        <label className="f">Username<input id="username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus /></label>
        <label className="f">Password<input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <div className="msg bad" role="alert">{error}</div>}
        <button className="primary" disabled={busy || !username || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
