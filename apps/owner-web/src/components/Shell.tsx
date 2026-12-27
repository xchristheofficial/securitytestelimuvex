import type { ReactNode } from 'react';
import type { SessionUser } from '../lib/session';

interface NavItem { id: string; label: string; icon: string }

interface ShellProps {
  user: SessionUser;
  nav: NavItem[];
  page: string;
  onNavigate: (id: string) => void;
  children: ReactNode;
}

export function Shell({ user, nav, page, onNavigate, children }: ShellProps) {
  const initials = user.full_name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <h1>ELIMUVEX</h1>
          <p>Owner Control Centre</p>
        </div>
        {nav.map((n) => (
          <button
            key={n.id}
            className={`nav-item ${page === n.id ? 'active' : ''}`}
            onClick={() => onNavigate(n.id)}
          >
            <span className="nav-icon">{n.icon}</span>
            {n.label}
          </button>
        ))}
        <div className="sidebar-footer">
          <div>{user.full_name}</div>
          <div style={{ opacity: 0.6, marginTop: 2 }}>{user.email}</div>
          <button onClick={() => window.location.reload()}>Sign out</button>
        </div>
      </aside>
      <main className="main">
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
          <div style={{
            width: 32, height: 32, borderRadius: '50%',
            background: 'var(--accent)', display: 'flex',
            alignItems: 'center', justifyContent: 'center',
            fontSize: 13, fontWeight: 700, color: '#fff',
          }}>{initials}</div>
        </div>
        {children}
      </main>
    </div>
  );
}
