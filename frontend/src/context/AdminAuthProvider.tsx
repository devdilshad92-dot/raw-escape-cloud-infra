import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { checkInSync } from '../services/checkInSync';
import {
  loginAdmin,
  logoutAdmin,
  refreshAdminSession,
  verifyTwoFactorLogin,
} from '../services/adminAuthApi';
import {
  ACCESS_TOKEN_REFRESH_MARGIN_MS,
  ADMIN_SESSION_INVALID_EVENT,
} from '../services/adminSession';
import type { AdminProfile } from '../types/admin';
import { AdminAuthContext, type SignInResult } from './adminAuthStore';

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
  const tokenExpiresAtRef = useRef<number>(0);
  const initPromiseRef = useRef<Promise<void> | null>(null);
  const refreshPromiseRef = useRef<Promise<string | null> | null>(null);

  const applySession = useCallback(
    (nextToken: string | null, nextAdmin: AdminProfile | null, expiresInSeconds = 0) => {
      tokenRef.current = nextToken;
      tokenExpiresAtRef.current = nextToken ? Date.now() + expiresInSeconds * 1000 : 0;
      setAccessToken(nextToken);
      setAdmin(nextAdmin);
    },
    [],
  );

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
        checkInSync.setOwner(refreshed.admin.id);
        applySession(refreshed.accessToken, refreshed.admin, refreshed.expiresIn);
        return refreshed.accessToken;
      } catch {
        // No signal or a server error is not a sign-out: keep the person in the app so work
        // on the trail is not lost. The next request tries the refresh again.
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
    async (email: string, password: string): Promise<SignInResult> => {
      const result = await loginAdmin(email, password);
      if ('twoFactorRequired' in result) {
        return { status: 'two_factor_required', challengeToken: result.challengeToken };
      }
      checkInSync.setOwner(result.admin.id);
      applySession(result.accessToken, result.admin, result.expiresIn);
      setIsInitialized(true);
      setIsInitializing(false);
      return { status: 'authenticated', admin: result.admin };
    },
    [applySession],
  );

  const completeTwoFactorSignIn = useCallback(
    async (challengeToken: string, code: string): Promise<AdminProfile> => {
      const result = await verifyTwoFactorLogin(challengeToken, code);
      checkInSync.setOwner(result.admin.id);
      applySession(result.accessToken, result.admin, result.expiresIn);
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
      checkInSync.reset();
      applySession(null, null);
      setIsInitialized(true);
    }
  }, [applySession]);

  const getValidAccessToken = useCallback(async () => {
    const isFresh = tokenExpiresAtRef.current - Date.now() > ACCESS_TOKEN_REFRESH_MARGIN_MS;
    if (tokenRef.current && isFresh) {
      return tokenRef.current;
    }
    // Expired or about to expire: rotate via the HttpOnly refresh cookie. A failed refresh
    // clears the session so RequireAdmin redirects to the login page.
    return refreshIntoMemory();
  }, [refreshIntoMemory]);

  useEffect(() => {
    const handleInvalidSession = () => {
      if (!tokenRef.current) return;
      tokenRef.current = null;
      tokenExpiresAtRef.current = 0;
      void refreshIntoMemory();
    };
    window.addEventListener(ADMIN_SESSION_INVALID_EVENT, handleInvalidSession);
    return () => window.removeEventListener(ADMIN_SESSION_INVALID_EVENT, handleInvalidSession);
  }, [refreshIntoMemory]);

  const value = useMemo(
    () => ({
      admin,
      accessToken,
      isInitialized,
      isInitializing,
      ensureInitialized,
      signIn,
      completeTwoFactorSignIn,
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
      completeTwoFactorSignIn,
      signOut,
      getValidAccessToken,
    ],
  );

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

