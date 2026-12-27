import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';

export function AISettings() {
  const [model, setModel] = useState('');
  const [provider, setProvider] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    api.aiSettings().then((d) => {
      setModel(d.model);
      setProvider(d.provider);
    }).catch((e) => setError(e.message));
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.updateAISettings({ 'ai.model': model, 'ai.provider': provider });
      setMsg('AI settings updated.');
      setTimeout(() => setMsg(''), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update AI settings');
    }
  };

  return (
    <>
      <div className="page-title">Private AI Management</div>
      <div className="page-sub">Configure the private LearnLive AI model and provider for all schools.</div>
      {error && <div className="error-msg">{error}</div>}
      {msg && <div style={{ color: 'var(--accent-light)', fontSize: 14, padding: 10, marginBottom: 12 }}>{msg}</div>}

      <div className="card">
        <div className="card-title">AI Configuration</div>
        <form onSubmit={save}>
          <div className="form-row">
            <label className="label">Model</label>
            <input className="input" value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. local-model" />
          </div>
          <div className="form-row">
            <label className="label">Provider</label>
            <input className="input" value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="e.g. openai, local" />
          </div>
          <button className="btn" type="submit">Save Changes</button>
        </form>
      </div>
    </>
  );
}
