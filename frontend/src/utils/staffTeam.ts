import type { AdminStaffMember, StaffCapability, StaffPayType } from '../types/admin';
import { getRoleCapabilities, type AdminRoleCapabilities } from './adminRoles';
import { formatPaise } from './financeLedger';

/** Interface labels for Team & Roles (not CMS content). */
export const PAY_TYPE_LABELS: Record<StaffPayType, string> = {
  monthly_salary: 'Monthly salary',
  per_trip_fee: 'Per-trip fee',
  commission_only: 'Commission only',
  hybrid: 'Hybrid (salary + trips + commission)',
};

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;

export const STAFF_CAPABILITIES: { key: StaffCapability; label: string; hint: string }[] = [
  { key: 'can_view_id_photos', label: 'View ID photos', hint: 'Open full customer ID images' },
  {
    key: 'can_manage_expenses',
    label: 'Manage expenses',
    hint: 'Allow: full ledger incl. overheads. Deny: read-only',
  },
  { key: 'can_issue_refunds', label: 'Issue refunds', hint: 'Start Razorpay refunds' },
  { key: 'can_manage_batches', label: 'Manage batches', hint: 'Create, edit and staff departures' },
  { key: 'can_edit_cms', label: 'Edit site CMS', hint: 'Site settings and social gallery' },
];

const CAPABILITY_FLAG: Record<StaffCapability, keyof AdminRoleCapabilities> = {
  can_view_id_photos: 'canViewIdPhotos',
  can_manage_expenses: 'canManageExpenses',
  can_issue_refunds: 'canInitiateRefund',
  can_manage_batches: 'canManageBatches',
  can_edit_cms: 'canManageSettings',
};

/** Whether the role grants a capability before any per-user override. */
export function roleDefaultFor(role: string, capability: StaffCapability): boolean {
  return Boolean(getRoleCapabilities(role)[CAPABILITY_FLAG[capability]]);
}

const SALARY_TYPES: StaffPayType[] = ['monthly_salary', 'hybrid'];
const TRIP_FEE_TYPES: StaffPayType[] = ['per_trip_fee', 'hybrid'];

/** Short pay pill, e.g. "₹15,000/mo + ₹200/seat". */
export function compensationSummary(member: AdminStaffMember): string {
  const parts: string[] = [];
  if (SALARY_TYPES.includes(member.payType) && member.monthlySalaryPaise > 0) {
    parts.push(`${formatPaise(member.monthlySalaryPaise)}/mo`);
  }
  if (TRIP_FEE_TYPES.includes(member.payType) && member.perTripFeePaise > 0) {
    parts.push(`${formatPaise(member.perTripFeePaise)}/trip`);
  }
  if (member.referralCommissionPerSeatPaise > 0) {
    parts.push(`${formatPaise(member.referralCommissionPerSeatPaise)}/seat`);
  }
  return parts.length > 0 ? parts.join(' + ') : 'No pay set';
}

/** Paise to the decimal string an INR input shows ("1500.5" → "1500.50"). */
export function paiseToInrInput(paise: number): string {
  if (!paise) return '';
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return rest ? `${rupees}.${String(rest).padStart(2, '0')}` : String(rupees);
}

/** Validate an optional INR amount input (blank means 0); returns an error or null. */
export function validateInrInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(trimmed)) return 'Use rupees with at most 2 decimals.';
  return null;
}

export function currentYearMonth(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** wa.me invite link; null when the staff member has no phone on file. */
export function buildWhatsAppInvite(
  member: Pick<AdminStaffMember, 'fullName' | 'email' | 'phone'>,
  roleName: string,
  loginUrl: string,
  siteTitle?: string | null,
): string | null {
  const digits = (member.phone ?? '').replace(/\D/g, '');
  if (!digits) return null;
  const firstName = member.fullName.split(' ')[0] || member.fullName;
  const team = siteTitle ? `the ${siteTitle} admin team` : 'the admin team';
  const text =
    `Hi ${firstName}, you have been added to ${team} as ${roleName}. ` +
    `Sign in at ${loginUrl} with ${member.email}. ` +
    'Your temporary password will be shared with you separately.';
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
