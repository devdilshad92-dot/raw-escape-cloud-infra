import { createContext, useContext } from 'react';
import type { AdminProfile } from '../types/admin';

export type SignInResult =
  | { status: 'authenticated'; admin: AdminProfile }
  | { status: 'two_factor_required'; challengeToken: string };

export interface AdminAuthContextValue {
  admin: AdminProfile | null;
  accessToken: string | null;
  isInitialized: boolean;
  isInitializing: boolean;
  ensureInitialized: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  completeTwoFactorSignIn: (challengeToken: string, code: string) => Promise<AdminProfile>;
  signOut: () => Promise<void>;
  getValidAccessToken: () => Promise<string | null>;
}

export const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

/**
 * Access in-memory administrator authentication state and token helpers.
 */
export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used inside AdminAuthProvider.');
  }
  return ctx;
}

