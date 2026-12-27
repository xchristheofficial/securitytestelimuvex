import { useState } from 'react';
import { useSession } from '../lib/session';
import { ApiError } from '../lib/api';

export function Login() {
  const { signIn } = useSession();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await signIn(identifier, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign in failed. Check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <h1>ELIMUVEX</h1>
          <p>Owner Control Centre</p>
        </div>
        {error && <div className="error-msg">{error}</div>}
        <div className="form-row">
          <label className="label" htmlFor="identifier">Email or username</label>
          <input id="identifier" className="input" type="text" autoComplete="username"
            value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
        </div>
        <div className="form-row">
          <label className="label" htmlFor="password">Password</label>
          <input id="password" className="input" type="password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <button className="btn" type="submit" disabled={loading} style={{ width: '100%', marginTop: 8 }}>
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
        <p style={{ fontSize: 11, color: 'var(--text-dim)', textAlign: 'center', marginTop: 16 }}>
          Platform owners only. Access is granted by an existing owner.
        </p>
      </form>
    </div>
  );
}
