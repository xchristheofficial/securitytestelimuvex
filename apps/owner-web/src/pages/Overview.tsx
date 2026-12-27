import { useEffect, useState } from 'react';
import { api, type PlatformOverview } from '../lib/api';

export function Overview() {
  const [data, setData] = useState<PlatformOverview | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.overview().then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="error-msg">{error}</div>;
  if (!data) return <div className="loading">Loading overview…</div>;

  const lastBackup = data.last_backup
    ? new Date(data.last_backup.started_at).toLocaleString()
    : 'Never';

  return (
    <>
      <div className="page-title">Platform Overview</div>
      <div className="page-sub">Real-time snapshot of the entire ELIMUVEX installation.</div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">Schools</div>
          <div className="stat-value">{data.schools}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Users</div>
          <div className="stat-value">{data.users}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Active Devices</div>
          <div className="stat-value">{data.active_devices}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Platform Owners</div>
          <div className="stat-value">{data.platform_owners}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Pending Sync</div>
          <div className="stat-value">{data.pending_sync}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Failed Backups (30d)</div>
          <div className="stat-value">{data.failed_backups_30d}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">System Status</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Last Backup</div>
            <div style={{ fontSize: 15, marginTop: 4 }}>{lastBackup}</div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Database Size</div>
            <div style={{ fontSize: 15, marginTop: 4 }}>{data.database_size ?? '—'}</div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Platform Version</div>
            <div style={{ fontSize: 15, marginTop: 4 }}>v{data.version}</div>
          </div>
        </div>
      </div>
    </>
  );
}
