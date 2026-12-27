import { useEffect, useState } from 'react';
import { api, type BackupRunRow, type BackupSchedule, type BackupDestination, type Paged, ApiError } from '../lib/api';

export function Backups() {
  const [runs, setRuns] = useState<Paged<BackupRunRow> | null>(null);
  const [schedule, setSchedule] = useState<BackupSchedule | null>(null);
  const [destinations, setDestinations] = useState<BackupDestination[] | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const load = () => {
    setError('');
    api.backups().then(setRuns).catch(() => {});
    api.backupSchedule().then(setSchedule).catch(() => {});
    api.backupDestinations().then(setDestinations).catch(() => {});
  };

  useEffect(() => { load(); }, []);

  const runNow = async () => {
    try {
      await api.runBackup();
      setMsg('Backup started.');
      setTimeout(() => { setMsg(''); load(); }, 2000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Backup failed');
    }
  };

  const updateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    try {
      await api.updateBackupSchedule({
        enabled: fd.get('enabled') === 'on',
        interval_minutes: Number(fd.get('interval_minutes')) || 1440,
      });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update schedule');
    }
  };

  const addDestination = async (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    try {
      await api.addBackupDestination({
        kind: fd.get('kind') as string,
        path: fd.get('path') as string,
        enabled: true,
      });
      (e.target as HTMLFormElement).reset();
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to add destination');
    }
  };

  const removeDestination = async (id: string) => {
    try {
      await api.removeBackupDestination(id);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to remove destination');
    }
  };

  return (
    <>
      <div className="page-title">Backup & Restore</div>
      <div className="page-sub">Manage backup schedule, destinations, and run history.</div>
      {error && <div className="error-msg">{error}</div>}
      {msg && <div style={{ color: 'var(--accent-light)', fontSize: 14, padding: 10, marginBottom: 12 }}>{msg}</div>}

      <div className="card">
        <div className="card-title">Backup Schedule</div>
        {schedule && (
          <form onSubmit={updateSchedule}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <div className="form-row">
                <label className="label">
                  <input type="checkbox" name="enabled" defaultChecked={schedule.enabled} style={{ marginRight: 8 }} />
                  Enabled
                </label>
              </div>
              <div className="form-row">
                <label className="label">Interval (minutes)</label>
                <input className="input" type="number" name="interval_minutes" defaultValue={schedule.interval_minutes} min={5} max={10080} />
              </div>
            </div>
            <button className="btn" type="submit">Update Schedule</button>
            <button className="btn" type="button" onClick={runNow} style={{ marginLeft: 8 }}>Run Backup Now</button>
          </form>
        )}
      </div>

      <div className="card">
        <div className="card-title">Destinations</div>
        {destinations && (
          <table>
            <thead><tr><th>Kind</th><th>Path</th><th>Enabled</th><th></th></tr></thead>
            <tbody>
              {destinations.map((d) => (
                <tr key={d.id}>
                  <td>{d.kind}</td>
                  <td>{d.path}</td>
                  <td>
                    <span className={`badge ${d.enabled ? 'badge-ok' : 'badge-warn'}`}>{d.enabled ? 'Yes' : 'No'}</span>
                  </td>
                  <td>
                    <button className="btn btn-sm btn-danger" onClick={() => removeDestination(d.id)}>Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <form onSubmit={addDestination} style={{ marginTop: 16, display: 'flex', gap: 8 }}>
          <select className="select" name="kind" style={{ width: 100 }}>
            <option value="local">Local</option>
            <option value="remote">Remote</option>
          </select>
          <input className="input" name="path" required placeholder="Backup path" />
          <button className="btn" type="submit">Add</button>
        </form>
      </div>

      <div className="card">
        <div className="card-title">Backup History</div>
        {runs ? (
          <table>
            <thead><tr><th>Status</th><th>Started</th><th>File</th><th>Size</th></tr></thead>
            <tbody>
              {runs.items.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className={`badge ${r.status === 'success' ? 'badge-ok' : r.status === 'failed' ? 'badge-danger' : 'badge-warn'}`}>{r.status}</span>
                  </td>
                  <td>{r.started_at ? new Date(r.started_at).toLocaleString() : '—'}</td>
                  <td style={{ color: 'var(--text-dim)' }}>{r.file_name ?? '—'}</td>
                  <td>{r.size_bytes ? `${(r.size_bytes / 1024).toFixed(1)} KB` : '—'}</td>
                </tr>
              ))}
              {runs.items.length === 0 && <tr><td colSpan={4} className="empty">No backup runs yet.</td></tr>}
            </tbody>
          </table>
        ) : <div className="loading">Loading…</div>}
      </div>
    </>
  );
}
