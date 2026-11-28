import { useLive } from '../hooks';
import { fmtTime } from '../components';

const LABELS: Record<string, string> = {
  barrier_open: 'Opened barrier by hand',
  manual_entry: 'Recorded a car by hand',
  session_void: 'Voided a session',
  fee_waived: 'Waived a fee',
  read_resolved: 'Handled a flagged read',
  settings_changed: 'Changed tariff or rules',
};

export function Audit() {
  const { data } = useLive<any[]>('/api/audit?limit=300');
  return (
    <>
      <div className="pagehead"><h1>Audit log</h1></div>
      <p className="hint">Every manual barrier opening, waived fee and setting change, with who did it.</p>
      <section className="panel">
        <div className="tablewrap"><table>
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Gate</th><th>Details</th></tr></thead>
          <tbody>
            {data?.map((a) => (
              <tr key={a.id}>
                <td className="mono">{fmtTime(a.createdAt)}</td><td>{a.username ?? 'system'}</td><td>{LABELS[a.action] ?? a.action}</td><td>{a.gate ?? ''}</td>
                <td style={{ whiteSpace: 'normal', minWidth: 240 }} className="hint">{a.detail.reason ?? a.detail.plate ?? a.detail.resolution ?? ''}</td>
              </tr>
            ))}
            {data?.length === 0 && <tr><td colSpan={5}><div className="empty">Nothing yet.</div></td></tr>}
          </tbody>
        </table></div>
      </section>
    </>
  );
}
