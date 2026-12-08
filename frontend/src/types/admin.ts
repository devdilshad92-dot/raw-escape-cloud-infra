/**
 * Administrator authentication and role-based access control contracts
 * aligned with FastAPI `AdminProfileSchema` and `AdminTokenResponse`.
 */

export type AdminRoleSlug =
  | 'super_admin'
  | 'operations_manager'
  | 'finance_manager'
  | 'content_manager';

export interface AdminProfile {
  id: string;
  email: string;
  fullName: string;
  role: string;
  permissions: string[];
  lastLoginAt: string | null;
}

export interface AdminTokenPayload {
  accessToken: string;
  tokenType: 'bearer';
  expiresIn: number;
  admin: AdminProfile;
}

