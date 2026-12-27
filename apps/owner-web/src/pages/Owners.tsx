import { useEffect, useState } from 'react';
import { api, type OwnerRow, ApiError } from '../lib/api';

export function Owners() {
  const [owners, setOwners] = useState<OwnerRow[] | null>(null);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [userId, setUserId] = useState('');
  const [displayName, setDisplayName] = useState('');

  const load = () => {
    setError('');
    api.owners().then(setOwners).catch((e) => setError(e.message));
  };

  useEffect(() => { load(); }, []);

  const grant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.grantOwner(userId, displayName);
      setUserId(''); setDisplayName('');
      setShowForm(false);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to grant owner status');
    }
  };

  const revoke = async (userId: string) => {
    try {
      await api.revokeOwner(userId);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to revoke owner');
    }
  };

  return (
    <>
      <div className="page-title">Platform Owners</div>
      <div className="page-sub">Manage platform-wide administrative access.</div>
      {error && <div className="error-msg">{error}</div>}

      <button className="btn" onClick={() => setShowForm(!showForm)} style={{ marginBottom: 16 }}>
        {showForm ? 'Cancel' : '+ Grant Owner'}
      </button>

      {showForm && (
        <div className="card">
          <div className="card-title">Grant Platform Owner</div>
          <form onSubmit={grant}>
            <div className="form-row">
              <label className="label">User ID (UUID)</label>
              <input className="input" value={userId} onChange={(e) => setUserId(e.target.value)} required placeholder="UUID of the user" />
            </div>
            <div className="form-row">
              <label className="label">Display Name</label>
              <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
            </div>
            <button className="btn" type="submit">Grant Owner Status</button>
          </form>
        </div>
      )}

      <div className="card">
        {owners ? (
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Display Name</th><th>Granted</th><th></th></tr></thead>
            <tbody>
              {owners.map((o) => (
                <tr key={o.user_id}>
                  <td>{o.username}</td>
                  <td>{o.email}</td>
                  <td>{o.display_name}</td>
                  <td style={{ color: 'var(--text-dim)' }}>{o.created_at ? new Date(o.created_at).toLocaleDateString() : '—'}</td>
                  <td>
                    <button className="btn btn-sm btn-danger" onClick={() => revoke(o.user_id)}>Revoke</button>
                  </td>
                </tr>
              ))}
              {owners.length === 0 && <tr><td colSpan={5} className="empty">No platform owners.</td></tr>}
            </tbody>
          </table>
        ) : <div className="loading">Loading…</div>}
      </div>
    </>
  );
}
