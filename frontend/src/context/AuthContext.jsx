import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(getToken()));

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const { user: u } = await api('/auth/me');
      setUser(u);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const onLogout = () => setUser(null);
    window.addEventListener('jm:logout', onLogout);
    return () => window.removeEventListener('jm:logout', onLogout);
  }, [refresh]);

  const value = useMemo(
    () => ({
      user,
      loading,
      setUser,
      async login(email, password) {
        const r = await api('/auth/login', { method: 'POST', body: { email, password } });
        setToken(r.token);
        setUser(r.user);
      },
      async register(name, email, password) {
        const r = await api('/auth/register', { method: 'POST', body: { name, email, password } });
        setToken(r.token);
        setUser(r.user);
      },
      logout() {
        setToken(null);
        setUser(null);
      },
    }),
    [user, loading]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
