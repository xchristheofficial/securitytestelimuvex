import { useEffect, useState } from 'react';
import { api, type MonitorServer, type SyncMonitor } from '../lib/api';

export function Monitor() {
  const [server, setServer] = useState<MonitorServer | null>(null);
  const [sync, setSync] = useState<SyncMonitor | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.monitorServer().then(setServer).catch((e) => setError(e.message));
    api.monitorSync().then(setSync).catch(() => {});
  }, []);

  return (
    <>
      <div className="page-title">Server Monitoring</div>
      <div className="page-sub">Infrastructure health and synchronization status.</div>
      {error && <div className="error-msg">{error}</div>}

      <div className="card">
        <div className="card-title">Server Health</div>
        {server ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Status</div>
              <div style={{ fontSize: 15, marginTop: 4 }}><span className="badge badge-ok">Operational</span></div>
            </div>
            <div>
              <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Version</div>
              <div style={{ fontSize: 15, marginTop: 4 }}>{server.version ?? '—'}</div>
            </div>
            <div>
              <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Database</div>
              <div style={{ fontSize: 15, marginTop: 4 }}>{server.database ?? '—'}</div>
            </div>
            <div>
              <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Uptime</div>
              <div style={{ fontSize: 15, marginTop: 4 }}>
                {server.uptime_seconds ? `${Math.floor(server.uptime_seconds / 3600)}h ${Math.floor((server.uptime_seconds % 3600) / 60)}m` : '—'}
              </div>
            </div>
          </div>
        ) : <div className="loading">Loading…</div>}
      </div>

      <div className="card">
        <div className="card-title">Synchronization Coverage</div>
        {sync ? (
          <table>
            <thead><tr><th>Table</th><th>Mode</th><th>Reason</th></tr></thead>
            <tbody>
              {(sync.tables ?? []).map((t, i) => (
                <tr key={i}>
                  <td>{t.table_name}</td>
                  <td>
                    <span className={`badge ${t.mode === 'full' ? 'badge-ok' : 'badge-warn'}`}>{t.mode}</span>
                  </td>
                  <td style={{ color: 'var(--text-dim)' }}>{t.reason}</td>
                </tr>
              ))}
              {(sync.tables ?? []).length === 0 && <tr><td colSpan={3} className="empty">No sync coverage data.</td></tr>}
            </tbody>
          </table>
        ) : <div className="loading">Loading…</div>}
      </div>
    </>
  );
}
