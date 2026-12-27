import { useState, useEffect, type ReactNode } from 'react';
import { useSession } from './lib/session';
import { Login } from './pages/Login';
import { Shell } from './components/Shell';
import { Overview } from './pages/Overview';
import { Schools } from './pages/Schools';
import { Users } from './pages/Users';
import { Devices } from './pages/Devices';
import { Owners } from './pages/Owners';
import { Monitor } from './pages/Monitor';
import { Backups } from './pages/Backups';
import { Audit } from './pages/Audit';
import { AISettings as AIPage } from './pages/AISettings';
import { Settings } from './pages/Settings';

type Page = 'overview' | 'schools' | 'users' | 'devices' | 'owners' | 'monitor' | 'backups' | 'audit' | 'ai' | 'settings';

const NAV: { id: Page; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: '◆' },
  { id: 'schools', label: 'Schools', icon: '🏫' },
  { id: 'users', label: 'Users', icon: '👥' },
  { id: 'devices', label: 'Devices', icon: '📱' },
  { id: 'owners', label: 'Owners', icon: '🛡' },
  { id: 'monitor', label: 'Monitor', icon: '📊' },
  { id: 'backups', label: 'Backups', icon: '💾' },
  { id: 'audit', label: 'Audit Log', icon: '📋' },
  { id: 'ai', label: 'Private AI', icon: '🤖' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
];

export function App() {
  const { user, loading } = useSession();
  const [page, setPage] = useState<Page>('overview');

  // Read initial page from URL hash for deep links
  useEffect(() => {
    const hash = window.location.hash.replace('#/', '').replace('#', '') as string;
    if (NAV.some((n) => n.id === hash)) setPage(hash as Page);
  }, []);

  const go = (p: string) => {
    window.location.hash = `/${p}`;
    setPage(p as Page);
  };

  if (loading) return <div className="loading">Loading…</div>;
  if (!user) return <Login />;

  return <Shell user={user} nav={NAV} page={page} onNavigate={go}>{renderPage(page)}</Shell>;
}

function renderPage(page: Page): ReactNode {
  switch (page) {
    case 'overview': return <Overview />;
    case 'schools': return <Schools />;
    case 'users': return <Users />;
    case 'devices': return <Devices />;
    case 'owners': return <Owners />;
    case 'monitor': return <Monitor />;
    case 'backups': return <Backups />;
    case 'audit': return <Audit />;
    case 'ai': return <AIPage />;
    case 'settings': return <Settings />;
  }
}
