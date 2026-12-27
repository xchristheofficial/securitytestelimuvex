import { useEffect, useState } from 'react';
import { api, type SchoolRow, type Paged, ApiError } from '../lib/api';

export function Schools() {
  const [data, setData] = useState<Paged<SchoolRow> | null>(null);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState('');

  const load = (q?: string) => {
    setError('');
    api.schools(q).then(setData).catch((e) => setError(e.message));
  };

  useEffect(() => { load(); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const fd = new FormData(form);
    const body = {
      name: fd.get('name') as string,
      slug: fd.get('slug') as string,
      currency: (fd.get('currency') as string) || 'KES',
      timezone: (fd.get('timezone') as string) || 'Africa/Nairobi',
      locale: (fd.get('locale') as string) || 'en',
      country: (fd.get('country') as string) || 'KE',
    };
    try {
      await api.createSchool(body);
      form.reset();
      setShowForm(false);
      load(search);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create school');
    }
  };

  return (
    <>
      <div className="page-title">Schools</div>
      <div className="page-sub">Register and manage schools across the platform.</div>
      {error && <div className="error-msg">{error}</div>}

      <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
        <input className="input" placeholder="Search schools…" value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && load(search)} />
        <button className="btn" onClick={() => load(search)}>Search</button>
        <button className="btn" onClick={() => setShowForm(!showForm)} style={{ marginLeft: 'auto' }}>
          {showForm ? 'Cancel' : '+ New School'}
        </button>
      </div>

      {showForm && (
        <div className="card">
          <div className="card-title">Register New School</div>
          <form onSubmit={submit}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <div className="form-row">
                <label className="label">School Name</label>
                <input className="input" name="name" required />
              </div>
              <div className="form-row">
                <label className="label">Slug</label>
                <input className="input" name="slug" required placeholder="lowercase-with-dashes" />
              </div>
              <div className="form-row">
                <label className="label">Currency</label>
                <input className="input" name="currency" defaultValue="KES" />
              </div>
              <div className="form-row">
                <label className="label">Country</label>
                <input className="input" name="country" defaultValue="KE" />
              </div>
              <div className="form-row">
                <label className="label">Timezone</label>
                <input className="input" name="timezone" defaultValue="Africa/Nairobi" />
              </div>
              <div className="form-row">
                <label className="label">Locale</label>
                <input className="input" name="locale" defaultValue="en" />
              </div>
            </div>
            <button className="btn" type="submit">Create School</button>
          </form>
        </div>
      )}

      <div className="card">
        {data ? (
          <table>
            <thead><tr><th>Name</th><th>Slug</th><th>Currency</th><th>Country</th><th>Locale</th></tr></thead>
            <tbody>
              {data.items.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td style={{ color: 'var(--text-dim)' }}>{s.slug}</td>
                  <td>{s.currency}</td>
                  <td>{s.country}</td>
                  <td>{s.locale}</td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={5} className="empty">No schools found.</td></tr>}
            </tbody>
          </table>
        ) : <div className="loading">Loading…</div>}
      </div>
    </>
  );
}
