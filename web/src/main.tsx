import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { api, type Me } from './api';
import { closeServerStream, useStreamStatus } from './hooks';
import { Login } from './pages/Login';
import { Live } from './pages/Live';
import { Sessions } from './pages/Sessions';
import { Staff } from './pages/Staff';
import { Gates } from './pages/Gates';
import { SettingsPage } from './pages/Settings';
import { Users } from './pages/Users';
import { Audit } from './pages/Audit';
import { Account } from './pages/Account';
import { GatePage } from './gate/GatePage';
import { MeContext } from './me';
import './styles.css';


function Shell({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const live = useStreamStatus();
  const admin = me.role === 'admin';
  return (
    <MeContext.Provider value={me}>
      <div className="shell">
        <aside className="side">
          <div className="brand"><div className="psign" aria-hidden="true">P</div><div><b>PlateGate</b><small>Car park control</small></div></div>
          <nav className="nav">
            <NavLink to="/" end>Live</NavLink>
            <NavLink to="/sessions">Sessions</NavLink>
            <NavLink to="/staff">Staff plates</NavLink>
            <NavLink to="/gates">Gates &amp; cameras</NavLink>
            <NavLink to="/settings">Tariff</NavLink>
            {admin && <NavLink to="/users">Users</NavLink>}
            {admin && <NavLink to="/audit">Audit log</NavLink>}
          </nav>
          <div className="foot">
            <span className={`live-dot${live ? '' : ' off'}`}><i />{live ? 'Live' : 'Reconnecting…'}</span>
            <NavLink to="/account" style={{ color: 'inherit' }}>{me.displayName || me.username} ({me.role})</NavLink>
            <button className="small" onClick={onSignOut}>Sign out</button>
          </div>
        </aside>
        <main className="main">
          <Routes>
            <Route path="/" element={<Live />} />
            <Route path="/sessions" element={<Sessions />} />
            <Route path="/staff" element={<Staff />} />
            <Route path="/gates" element={<Gates />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/account" element={<Account />} />
            {admin && <Route path="/users" element={<Users />} />}
            {admin && <Route path="/audit" element={<Audit />} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </MeContext.Provider>
  );
}

function Root() {
  // The gate camera page signs in with a camera key, not a user login.
  if (location.pathname === '/gate') return <GatePage />;
  return <App />;
}

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    api<Me>('GET', '/api/auth/me').then(setMe, () => setMe(null));
    const out = () => { closeServerStream(); setMe(null); };
    window.addEventListener('plategate:signed-out', out);
    return () => window.removeEventListener('plategate:signed-out', out);
  }, []);
  if (me === undefined) return null;
  if (!me) return <Login onSignedIn={setMe} />;
  return (
    <Shell me={me} onSignOut={async () => { await api('POST', '/api/auth/logout').catch(() => {}); closeServerStream(); setMe(null); }} />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter><Root /></BrowserRouter>
  </StrictMode>,
);
