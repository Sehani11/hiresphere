import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { authAPI } from '../services/api';
import { User } from '../types';
import { queryClient } from '../lib/queryClient';

// ── Env switch ────────────────────────────────────────────────────────────────
const IS_LOCAL = !import.meta.env.VITE_PROJECT_ENV || import.meta.env.VITE_PROJECT_ENV === 'local';

// In cloud mode, Amplify must be configured BEFORE any auth call. Hold a
// promise that resolves once configureAmplify() has run, then await it in
// every effect/handler that touches Amplify Auth. Without this, a hard refresh
// races: fetchAuthSession() runs before configure() → no tokens → user gets
// kicked back to /login even though they're signed in.
const amplifyReady: Promise<void> = IS_LOCAL
  ? Promise.resolve()
  : import('../lib/amplifyConfig').then(({ configureAmplify }) => configureAmplify());

// ── Types ─────────────────────────────────────────────────────────────────────
interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (token: string, userData: User) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// ── Provider ──────────────────────────────────────────────────────────────────
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (IS_LOCAL) {
      // ── Local: restore session from stored JWT ──────────────────────────
      const token = localStorage.getItem('hiresphere_token');
      if (token) {
        authAPI.me()
          .then((res) => setUser(res.data.user))
          .catch(() => {
            localStorage.removeItem('hiresphere_token');
            localStorage.removeItem('hiresphere_user');
          })
          .finally(() => setLoading(false));
      } else {
        setLoading(false);
      }
    } else {
      // ── Cloud: restore session from Cognito (Amplify persists it) ───────
      (async () => {
        try {
          await amplifyReady;
          const { fetchAuthSession, fetchUserAttributes } = await import('aws-amplify/auth');
          // forceRefresh: true → exchange the refresh token for a brand-new
          // ID token. Without this, an existing session keeps its original JWT
          // forever, even if Cognito attributes (like custom:userType) were
          // updated server-side after sign-in. Stale JWTs cause backend to
          // default custom:userType to 'candidate' and silently corrupt
          // interviewer profiles on every save.
          const session = await fetchAuthSession({ forceRefresh: true });
          if (session.tokens?.idToken) {
            const attrs = await fetchUserAttributes();
            // Persist the freshly-refreshed ID token to localStorage so the
            // axios interceptor sends the new JWT (with custom:userType)
            // instead of the stale one from before the refresh.
            const idToken = session.tokens.idToken.toString();
            localStorage.setItem('hiresphere_token', idToken);
            setUser({
              userId: attrs.sub ?? '',
              email: attrs.email ?? '',
              name: attrs.name ?? attrs.email ?? '',
              userType: (attrs['custom:userType'] as 'candidate' | 'interviewer') ?? 'candidate',
            });
          }
        } catch {
          // Not signed in
        } finally {
          setLoading(false);
        }
      })();
    }
  }, []);

  // login() — only called in local mode (Amplify handles cloud login internally)
  const login = (token: string, userData: User): void => {
    localStorage.setItem('hiresphere_token', token);
    localStorage.setItem('hiresphere_user', JSON.stringify(userData));
    setUser(userData);
  };

  const logout = async (): Promise<void> => {
    if (IS_LOCAL) {
      try { await authAPI.signout(); } catch { /* ignore */ }
    } else {
      try {
        await amplifyReady;
        const { signOut } = await import('aws-amplify/auth');
        await signOut();
      } catch { /* ignore */ }
    }
    // Always clear our own localStorage (set by login()), in both modes.
    // Without this, switching accounts in the same browser leaves the
    // previous user's JWT in localStorage and the next API call sends it.
    localStorage.removeItem('hiresphere_token');
    localStorage.removeItem('hiresphere_user');
    queryClient.clear();
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
