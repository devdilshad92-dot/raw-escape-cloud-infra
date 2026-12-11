import { useEffect, useRef, useState } from 'react';
import type {
  AdminRoleOption,
  AdminRoleSlug,
  AdminStaffMember,
  AdminStaffProfileInput,
  StaffCapability,
  StaffPayType,
} from '../../types/admin';
import {
  BLOOD_GROUPS,
  PAY_TYPE_LABELS,
  STAFF_CAPABILITIES,
  paiseToInrInput,
  roleDefaultFor,
  validateInrInput,
} from '../../utils/staffTeam';

/** Mirrors the backend minimum for staff passwords. */
export const STAFF_PASSWORD_MIN_LENGTH = 12;

// 16px inputs stop iOS Safari zooming on focus; 44px keeps them thumb-friendly.
const INPUT =
  'w-full min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-200';
const LABEL = 'flex min-w-0 flex-col gap-1 text-xs font-semibold text-admin-gray-700';
const PRIMARY_BTN =
  'inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-admin-green-800 px-4 text-sm font-semibold text-white disabled:opacity-60 sm:w-auto';

export interface StaffFormSubmit extends AdminStaffProfileInput {
  fullName: string;
  email: string;
  role: AdminRoleSlug;
  password: string;
}

interface DrawerShellProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

/** Bottom sheet on phones, right-hand drawer from md up. Escape and the backdrop close it. */
function DrawerShell({ title, subtitle, onClose, children }: DrawerShellProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    panelRef.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-stretch md:justify-end">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 bg-admin-gray-900/40"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-xl md:max-h-none md:w-[28rem] md:rounded-none md:rounded-l-3xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate font-display text-lg font-semibold text-admin-gray-900">{title}</h3>
            {subtitle && <p className="truncate text-xs text-admin-gray-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-sm font-semibold text-admin-gray-600"
          >
            Close
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-4 py-4">{children}</div>
      </div>
    </div>
  );
}

interface StaffProfileDrawerProps {
  /** Omit to create a new staff member. */
  member?: AdminStaffMember;
  roles: AdminRoleOption[];
  isSaving: boolean;
  error: string | null;
  onSubmit: (values: StaffFormSubmit) => void;
  onClose: () => void;
}

export function StaffProfileDrawer({
  member,
  roles,
  isSaving,
  error,
  onSubmit,
  onClose,
}: StaffProfileDrawerProps) {
  const isCreate = !member;
  const [form, setForm] = useState({
    fullName: member?.fullName ?? '',
    email: member?.email ?? '',
    role: (member?.role ?? 'trek_leader') as AdminRoleSlug,
    password: '',
    phone: member?.phone ?? '',
    bloodGroup: member?.bloodGroup ?? '',
    emergencyContactName: member?.emergencyContactName ?? '',
    emergencyContactPhone: member?.emergencyContactPhone ?? '',
    certificationNote: member?.certificationNote ?? '',
    payType: (member?.payType ?? 'monthly_salary') as StaffPayType,
    monthlySalaryInr: paiseToInrInput(member?.monthlySalaryPaise ?? 0),
    perTripFeeInr: paiseToInrInput(member?.perTripFeePaise ?? 0),
    referralCommissionPerSeatInr: paiseToInrInput(member?.referralCommissionPerSeatPaise ?? 0),
    upiId: member?.upiId ?? '',
  });
  const [localError, setLocalError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!form.fullName.trim() || (isCreate && !form.email.trim())) {
      setLocalError('Name and email are required.');
      return;
    }
    if ((isCreate || form.password) && form.password.length < STAFF_PASSWORD_MIN_LENGTH) {
      setLocalError(`Password must be at least ${STAFF_PASSWORD_MIN_LENGTH} characters.`);
      return;
    }
    for (const key of ['monthlySalaryInr', 'perTripFeeInr', 'referralCommissionPerSeatInr'] as const) {
      const problem = validateInrInput(form[key]);
      if (problem) {
        setLocalError(problem);
        return;
      }
    }
    const blankToNull = (v: string) => (v.trim() ? v.trim() : null);
    onSubmit({
      fullName: form.fullName.trim(),
      email: form.email.trim(),
      role: form.role,
      password: form.password,
      phone: blankToNull(form.phone),
      bloodGroup: blankToNull(form.bloodGroup),
      emergencyContactName: blankToNull(form.emergencyContactName),
      emergencyContactPhone: blankToNull(form.emergencyContactPhone),
      certificationNote: blankToNull(form.certificationNote),
      payType: form.payType,
      monthlySalaryInr: form.monthlySalaryInr.trim() || '0',
      perTripFeeInr: form.perTripFeeInr.trim() || '0',
      referralCommissionPerSeatInr: form.referralCommissionPerSeatInr.trim() || '0',
      upiId: blankToNull(form.upiId),
    });
  };

  const shownError = localError ?? error;

  return (
    <DrawerShell
      title={isCreate ? 'Add staff member' : 'Edit profile & pay'}
      subtitle={member?.email}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} aria-label={isCreate ? 'Add staff member' : 'Edit staff member'} className="flex flex-col gap-5">
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 font-mono text-[11px] uppercase tracking-[0.08em] text-champagne-ink">Account</legend>
          <label className={LABEL}>
            Full name
            <input className={INPUT} value={form.fullName} onChange={set('fullName')} required />
          </label>
          {isCreate && (
            <label className={LABEL}>
              Email
              <input type="email" className={INPUT} value={form.email} onChange={set('email')} autoComplete="off" required />
            </label>
          )}
          <label className={LABEL}>
            Role
            <select className={INPUT} value={form.role} onChange={set('role')}>
              {roles.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label className={LABEL}>
            {isCreate ? 'Temporary password' : 'New password (optional)'}
            <input
              type="password"
              className={INPUT}
              value={form.password}
              onChange={set('password')}
              autoComplete="new-password"
              minLength={STAFF_PASSWORD_MIN_LENGTH}
              required={isCreate}
            />
            <span className="font-normal text-admin-gray-500">At least {STAFF_PASSWORD_MIN_LENGTH} characters.</span>
          </label>
        </fieldset>

        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 font-mono text-[11px] uppercase tracking-[0.08em] text-champagne-ink">Contact & field safety</legend>
          <label className={LABEL}>
            Phone (with country code)
            <input type="tel" inputMode="tel" className={INPUT} value={form.phone} onChange={set('phone')} placeholder="+91 98470 12345" />
          </label>
          <label className={LABEL}>
            Blood group
            <select className={INPUT} value={form.bloodGroup} onChange={set('bloodGroup')}>
              <option value="">Not recorded</option>
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className={LABEL}>
            Emergency contact name
            <input className={INPUT} value={form.emergencyContactName} onChange={set('emergencyContactName')} />
          </label>
          <label className={LABEL}>
            Emergency contact phone
            <input type="tel" inputMode="tel" className={INPUT} value={form.emergencyContactPhone} onChange={set('emergencyContactPhone')} />
          </label>
          <label className={`${LABEL} sm:col-span-2`}>
            Certifications
            <input className={INPUT} value={form.certificationNote} onChange={set('certificationNote')} placeholder="First Aid, BMC" />
          </label>
        </fieldset>

        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 font-mono text-[11px] uppercase tracking-[0.08em] text-champagne-ink">Compensation & payout</legend>
          <label className={`${LABEL} sm:col-span-2`}>
            Pay type
            <select className={INPUT} value={form.payType} onChange={set('payType')}>
              {(Object.keys(PAY_TYPE_LABELS) as StaffPayType[]).map((t) => (
                <option key={t} value={t}>
                  {PAY_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label className={LABEL}>
            Monthly salary (₹)
            <input inputMode="decimal" className={`${INPUT} tabular-nums`} value={form.monthlySalaryInr} onChange={set('monthlySalaryInr')} placeholder="0" />
          </label>
          <label className={LABEL}>
            Per-trip fee (₹)
            <input inputMode="decimal" className={`${INPUT} tabular-nums`} value={form.perTripFeeInr} onChange={set('perTripFeeInr')} placeholder="0" />
          </label>
          <label className={LABEL}>
            Referral commission per seat (₹)
            <input
              inputMode="decimal"
              className={`${INPUT} tabular-nums`}
              value={form.referralCommissionPerSeatInr}
              onChange={set('referralCommissionPerSeatInr')}
              placeholder="0"
            />
          </label>
          <label className={LABEL}>
            Payout UPI ID
            <input className={INPUT} value={form.upiId} onChange={set('upiId')} placeholder="name@okhdfcbank" autoCapitalize="none" />
          </label>
          <p className="text-xs text-admin-gray-500 sm:col-span-2">
            Salary counts for monthly and hybrid pay, trip fees for per-trip and hybrid. Referral commission applies to
            every pay type for desk bookings whose referral source is this person&apos;s name.
          </p>
        </fieldset>

        {shownError && (
          <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
            {shownError}
          </p>
        )}
        <button type="submit" disabled={isSaving} className={PRIMARY_BTN}>
          {isSaving ? 'Saving…' : isCreate ? 'Add staff member' : 'Save changes'}
        </button>
      </form>
    </DrawerShell>
  );
}

type OverrideChoice = 'default' | 'allow' | 'deny';

interface StaffPermissionsDrawerProps {
  member: AdminStaffMember;
  isSaving: boolean;
  error: string | null;
  onSubmit: (overrides: Partial<Record<StaffCapability, boolean>>) => void;
  onClose: () => void;
}

export function StaffPermissionsDrawer({
  member,
  isSaving,
  error,
  onSubmit,
  onClose,
}: StaffPermissionsDrawerProps) {
  const [choices, setChoices] = useState<Record<StaffCapability, OverrideChoice>>(() => {
    const initial = {} as Record<StaffCapability, OverrideChoice>;
    for (const { key } of STAFF_CAPABILITIES) {
      const value = member.permissionOverrides[key];
      initial[key] = value === undefined ? 'default' : value ? 'allow' : 'deny';
    }
    return initial;
  });
  const isSuper = member.role === 'super_admin';

  const handleSave = () => {
    const overrides: Partial<Record<StaffCapability, boolean>> = {};
    for (const { key } of STAFF_CAPABILITIES) {
      if (choices[key] !== 'default') overrides[key] = choices[key] === 'allow';
    }
    onSubmit(overrides);
  };

  return (
    <DrawerShell title="Permissions" subtitle={`${member.fullName} · ${member.roleName}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {isSuper && (
          <p className="rounded-xl bg-admin-gold-50 p-3 text-sm text-admin-gold-800">
            Super admins always have every permission; overrides do not apply to them.
          </p>
        )}
        <ul className="flex flex-col gap-3">
          {STAFF_CAPABILITIES.map(({ key, label, hint }) => {
            const roleDefault = roleDefaultFor(member.role, key);
            return (
              <li key={key} className="rounded-2xl border border-admin-gray-200 p-3">
                <p className="text-sm font-semibold text-admin-gray-900">{label}</p>
                <p className="text-xs text-admin-gray-500">{hint}</p>
                <div role="radiogroup" aria-label={label} className="mt-2 grid grid-cols-3 gap-1.5">
                  {(['default', 'allow', 'deny'] as OverrideChoice[]).map((choice) => {
                    const selected = choices[key] === choice;
                    const text =
                      choice === 'default' ? `Role (${roleDefault ? 'on' : 'off'})` : choice === 'allow' ? 'Allow' : 'Deny';
                    return (
                      <button
                        key={choice}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={isSuper}
                        onClick={() => setChoices((prev) => ({ ...prev, [key]: choice }))}
                        className={`min-h-[44px] rounded-xl border px-2 text-xs font-semibold disabled:opacity-50 ${
                          selected
                            ? choice === 'deny'
                              ? 'border-rose-300 bg-rose-50 text-rose-800'
                              : 'border-admin-green-700 bg-admin-green-50 text-admin-green-800'
                            : 'border-admin-gray-200 bg-white text-admin-gray-700'
                        }`}
                      >
                        {text}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
        {error && (
          <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
            {error}
          </p>
        )}
        <button type="button" disabled={isSaving || isSuper} onClick={handleSave} className={PRIMARY_BTN}>
          {isSaving ? 'Saving…' : 'Save permissions'}
        </button>
      </div>
    </DrawerShell>
  );
}
