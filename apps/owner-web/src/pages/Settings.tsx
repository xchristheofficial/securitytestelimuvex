import { useEffect, useState } from 'react';
import { api, type PlatformSetting, ApiError } from '../lib/api';

export function Settings() {
  const [settings, setSettings] = useState<PlatformSetting[] | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const load = () => {
    setError('');
    api.settings().then(setSettings).catch((e) => setError(e.message));
  };

  useEffect(() => { load(); }, []);

  const save = async (key: string, value: string) => {
    try {
      let parsed: unknown = value;
      try { parsed = JSON.parse(value); } catch { /* keep as string */ }
      await api.updateSetting(key, parsed);
      setMsg(`Setting "${key}" updated.`);
      setTimeout(() => setMsg(''), 3000);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update setting');
    }
  };

  return (
    <>
      <div className="page-title">Platform Settings</div>
      <div className="page-sub">Key-value configuration for the entire platform.</div>
      {error && <div className="error-msg">{error}</div>}
      {msg && <div style={{ color: 'var(--accent-light)', fontSize: 14, padding: 10, marginBottom: 12 }}>{msg}</div>}

      <div className="card">
        <div className="card-title">Configuration</div>
        {settings ? (
          settings.length > 0 ? (
            settings.map((s) => (
              <div key={s.key} style={{ marginBottom: 16, paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
                <label className="label">{s.key}</label>
                <input
                  className="input"
                  defaultValue={typeof s.value === 'string' ? s.value : JSON.stringify(s.value)}
                  onBlur={(e) => {
                    if (e.target.value !== (typeof s.value === 'string' ? s.value : JSON.stringify(s.value))) {
                      save(s.key, e.target.value);
                    }
                  }}
                />
              </div>
            ))
          ) : <div className="empty">No platform settings configured.</div>
        ) : <div className="loading">Loading…</div>}
      </div>
    </>
  );
}
