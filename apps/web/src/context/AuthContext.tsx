import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { TOKEN_LIFETIMES, type AuthIntent, type AuthUser, type SessionErrorCode } from '@saathi/shared';
import {
  fetchSession,
  logoutEverywhere,
  logoutThisDevice,
  refreshSession,
  saveUserIntent,
} from '../api/authApi.js';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  sessionNotice: SessionErrorCode | null;
  clearSessionNotice: () => void;
  setSessionFromAuth: (user: AuthUser, expiresAtEpochSec?: number) => void;
  chooseIntent: (intent: AuthIntent) => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  reloadSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionNotice, setSessionNotice] = useState<SessionErrorCode | null>(null);
  const refreshTimerRef = useRef<number | null>(null);
  const sessionEpochRef = useRef(0);

  const clearTimer = () => {
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  };

  const scheduleSilentRefresh = useCallback((expiresAtEpochSec?: number) => {
    clearTimer();
    if (!expiresAtEpochSec) return;

    const nowSec = Math.floor(Date.now() / 1000);
    const delaySec = Math.max(
      30,
      expiresAtEpochSec - nowSec - TOKEN_LIFETIMES.silentRefreshLeadSeconds,
    );

    refreshTimerRef.current = window.setTimeout(async () => {
      try {
        const next = await refreshSession();
        if (next.authenticated && next.user) {
          setUser(next.user);
          scheduleSilentRefresh(next.expiresAtEpochSec);
        } else {
          setUser(null);
          setSessionNotice(next.errorCode ?? 'SESSION_EXPIRED');
        }
      } catch {
        // Keep current state; next API interaction or session reload will retry
      }
    }, delaySec * 1000);
  }, []);

  const reloadSession = useCallback(async () => {
    const startEpoch = sessionEpochRef.current;
    setLoading(true);
    try {
      const state = await fetchSession();
      if (startEpoch !== sessionEpochRef.current) {
        return;
      }
      if (state.authenticated && state.user) {
        setUser(state.user);
        setSessionNotice(null);
        scheduleSilentRefresh(state.expiresAtEpochSec);
      } else {
        setUser(null);
        if (state.errorCode === 'SESSION_EXPIRED' || state.errorCode === 'SESSION_REVOKED') {
          setSessionNotice(state.errorCode);
        }
      }
    } catch {
      if (startEpoch === sessionEpochRef.current) {
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, [scheduleSilentRefresh]);

  useEffect(() => {
    void reloadSession();
    return () => clearTimer();
  }, [reloadSession]);

  const setSessionFromAuth = useCallback(
    (nextUser: AuthUser, expiresAtEpochSec?: number) => {
      sessionEpochRef.current += 1;
      setLoading(false);
      setUser(nextUser);
      setSessionNotice(null);
      scheduleSilentRefresh(expiresAtEpochSec);
    },
    [scheduleSilentRefresh],
  );

  const chooseIntent = useCallback(async (intent: AuthIntent) => {
    const updated = await saveUserIntent(intent);
    if (updated.user) {
      sessionEpochRef.current += 1;
      setUser(updated.user);
    }
  }, []);

  const logout = useCallback(async () => {
    sessionEpochRef.current += 1;
    clearTimer();
    await logoutThisDevice();
    setUser(null);
    setSessionNotice(null);
  }, []);

  const logoutAll = useCallback(async () => {
    sessionEpochRef.current += 1;
    clearTimer();
    await logoutEverywhere();
    setUser(null);
    setSessionNotice(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sessionNotice,
        clearSessionNotice: () => setSessionNotice(null),
        setSessionFromAuth,
        chooseIntent,
        logout,
        logoutAll,
        reloadSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
