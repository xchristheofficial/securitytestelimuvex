import { useEffect, useState } from 'react';
import { api, type UserRow, type Paged } from '../lib/api';

export function Users() {
  const [data, setData] = useState<Paged<UserRow> | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = (q?: string) => {
    setError('');
    api.users(q).then(setData).catch((e) => setError(e.message));
  };

  useEffect(() => { load(); }, []);

  return (
    <>
      <div className="page-title">Platform Users</div>
      <div className="page-sub">All users across every school.</div>
      {error && <div className="error-msg">{error}</div>}

      <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
        <input className="input" placeholder="Search users…" value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && load(search)} />
        <button className="btn" onClick={() => load(search)}>Search</button>
      </div>

      <div className="card">
        {data ? (
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Username</th><th>Status</th></tr></thead>
            <tbody>
              {data.items.map((u) => (
                <tr key={u.id}>
                  <td>{u.full_name || '—'}</td>
                  <td>{u.email}</td>
                  <td style={{ color: 'var(--text-dim)' }}>{u.username}</td>
                  <td>
                    <span className={`badge ${u.status === 'active' ? 'badge-ok' : 'badge-warn'}`}>
                      {u.status ?? '—'}
                    </span>
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={4} className="empty">No users found.</td></tr>}
            </tbody>
          </table>
        ) : <div className="loading">Loading…</div>}
      </div>
    </>
  );
}
