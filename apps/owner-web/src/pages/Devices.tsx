import { useEffect, useState } from 'react';
import { api, type DeviceRow, type Paged, ApiError } from '../lib/api';

export function Devices() {
  const [data, setData] = useState<Paged<DeviceRow> | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = (q?: string) => {
    setError('');
    api.devices(q).then(setData).catch((e) => setError(e.message));
  };

  useEffect(() => { load(); }, []);

  const revoke = async (id: string) => {
    try {
      await api.revokeDevice(id);
      load(search);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to revoke device');
    }
  };

  return (
    <>
      <div className="page-title">Sync Devices</div>
      <div className="page-sub">Devices registered across all schools. Revoke access when needed.</div>
      {error && <div className="error-msg">{error}</div>}

      <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
        <input className="input" placeholder="Search devices…" value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && load(search)} />
        <button className="btn" onClick={() => load(search)}>Search</button>
      </div>

      <div className="card">
        {data ? (
          <table>
            <thead><tr><th>Name</th><th>Kind</th><th>App Version</th><th>Last Seen</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {data.items.map((d, i) => (
                <tr key={d.device_id ?? i}>
                  <td>{d.name ?? '—'}</td>
                  <td>{d.kind ?? '—'}</td>
                  <td style={{ color: 'var(--text-dim)' }}>{d.app_version ?? '—'}</td>
                  <td>{d.last_seen ? new Date(d.last_seen).toLocaleString() : '—'}</td>
                  <td>
                    {d.revoked_at
                      ? <span className="badge badge-danger">Revoked</span>
                      : <span className="badge badge-ok">Active</span>}
                  </td>
                  <td>
                    {!d.revoked_at && (
                      <button className="btn btn-sm btn-danger" onClick={() => revoke(d.device_id ?? '')}>
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={6} className="empty">No devices found.</td></tr>}
            </tbody>
          </table>
        ) : <div className="loading">Loading…</div>}
      </div>
    </>
  );
}
