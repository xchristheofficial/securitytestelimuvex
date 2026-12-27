import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import { api, getToken, setToken, clearToken } from './api';

export interface SessionUser {
  id: string;
  email: string;
  full_name: string;
}

interface SessionCtx {
  user: SessionUser | null;
  loading: boolean;
  signIn: (identifier: string, password: string) => Promise<void>;
  signOut: () => void;
}

const Ctx = createContext<SessionCtx>(null as unknown as SessionCtx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    // Verify the token by fetching the overview (owner-only endpoint).
    api.overview().then(() => {
      // Token is valid; we already know the user is an owner from the API.
      // The login response gives us the user, but for a refreshed session
      // we just keep the token. The user info is stored in sessionStorage.
      const saved = sessionStorage.getItem('evx_owner_user');
      if (saved) setUser(JSON.parse(saved));
    }).catch(() => {
      clearToken();
    }).finally(() => setLoading(false));
  }, []);

  const signIn = async (identifier: string, password: string) => {
    const res = await api.login(identifier, password);
    setToken(res.token);
    const u: SessionUser = { id: res.user.id, email: res.user.email, full_name: res.user.full_name };
    setUser(u);
    sessionStorage.setItem('evx_owner_user', JSON.stringify(u));
  };

  const signOut = () => {
    clearToken();
    sessionStorage.removeItem('evx_owner_user');
    setUser(null);
  };

  return <Ctx.Provider value={{ user, loading, signIn, signOut }}>{children}</Ctx.Provider>;
}

export function useSession() {
  return useContext(Ctx);
}
