import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { loginAdmin, logoutAdmin, refreshAdminSession } from '../services/adminAuthApi';
import type { AdminProfile } from '../types/admin';
import { AdminAuthContext } from './adminAuthStore';

/**
 * Provides in-memory administrator session state backed by an HttpOnly refresh cookie.
 * Access tokens are never persisted to localStorage or sessionStorage.
 */
export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isInitialized, setIsInitialized] = useState<boolean>(false);
  const [isInitializing, setIsInitializing] = useState<boolean>(false);

  const tokenRef = useRef<string | null>(null);
  const initPromiseRef = useRef<Promise<void> | null>(null);
  const refreshPromiseRef = useRef<Promise<string | null> | null>(null);

  const applySession = useCallback((nextToken: string | null, nextAdmin: AdminProfile | null) => {
    tokenRef.current = nextToken;
    setAccessToken(nextToken);
    setAdmin(nextAdmin);
  }, []);

  const refreshIntoMemory = useCallback(async (): Promise<string | null> => {
    if (refreshPromiseRef.current) {
      return refreshPromiseRef.current;
    }

    const pending = (async () => {
      try {
        const refreshed = await refreshAdminSession();
        if (!refreshed) {
          applySession(null, null);
          return null;
        }
        applySession(refreshed.accessToken, refreshed.admin);
        return refreshed.accessToken;
      } catch {
        applySession(null, null);
        return null;
      } finally {
        refreshPromiseRef.current = null;
      }
    })();

    refreshPromiseRef.current = pending;
    return pending;
  }, [applySession]);

  const ensureInitialized = useCallback(async () => {
    if (isInitialized) {
      return;
    }
    if (initPromiseRef.current) {
      return initPromiseRef.current;
    }

    setIsInitializing(true);
    const pending = (async () => {
      try {
        await refreshIntoMemory();
      } finally {
        setIsInitialized(true);
        setIsInitializing(false);
        initPromiseRef.current = null;
      }
    })();

    initPromiseRef.current = pending;
    return pending;
  }, [isInitialized, refreshIntoMemory]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<AdminProfile> => {
      const result = await loginAdmin(email, password);
      applySession(result.accessToken, result.admin);
      setIsInitialized(true);
      setIsInitializing(false);
      return result.admin;
    },
    [applySession],
  );

  const signOut = useCallback(async () => {
    try {
      await logoutAdmin();
    } finally {
      applySession(null, null);
      setIsInitialized(true);
    }
  }, [applySession]);

  const getValidAccessToken = useCallback(async () => {
    if (tokenRef.current) {
      return tokenRef.current;
    }
    return refreshIntoMemory();
  }, [refreshIntoMemory]);

  const value = useMemo(
    () => ({
      admin,
      accessToken,
      isInitialized,
      isInitializing,
      ensureInitialized,
      signIn,
      signOut,
      getValidAccessToken,
    }),
    [
      admin,
      accessToken,
      isInitialized,
      isInitializing,
      ensureInitialized,
      signIn,
      signOut,
      getValidAccessToken,
    ],
  );

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

