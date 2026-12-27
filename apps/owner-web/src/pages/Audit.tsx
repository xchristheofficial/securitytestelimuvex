import { useEffect, useState } from 'react';
import { api, type AuditRow, type Paged } from '../lib/api';

export function Audit() {
  const [data, setData] = useState<Paged<AuditRow> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.audit(100).then(setData).catch((e) => setError(e.message));
  }, []);

  return (
    <>
      <div className="page-title">Audit Log</div>
      <div className="page-sub">Every platform-owner action, recorded and timestamped.</div>
      {error && <div className="error-msg">{error}</div>}

      <div className="card">
        {data ? (
          <table>
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap', color: 'var(--text-dim)' }}>{new Date(r.at).toLocaleString()}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.actor_id.slice(0, 8)}…</td>
                  <td><span className="badge badge-ok">{r.action}</span></td>
                  <td>{r.entity}</td>
                  <td style={{ color: 'var(--text-dim)', fontSize: 12, maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.details ? (typeof r.details === 'string' ? r.details : JSON.stringify(r.details)) : '—'}
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={5} className="empty">No audit entries.</td></tr>}
            </tbody>
          </table>
        ) : <div className="loading">Loading…</div>}
      </div>
    </>
  );
}
