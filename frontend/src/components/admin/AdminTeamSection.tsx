import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createAdminStaff,
  fetchAdminRoleOptions,
  fetchAdminStaffPayroll,
  fetchAdminTeam,
  recordAdminStaffPayout,
  resetAdminStaffTwoFactor,
  updateAdminStaff,
} from '../../services/adminCmsApi';
import type {
  AdminRoleOption,
  AdminRoleSlug,
  AdminStaffMember,
  AdminStaffUpdateInput,
  StaffCapability,
  StaffPayrollLine,
  StaffPayrollResponse,
} from '../../types/admin';
import { formatPaise } from '../../utils/financeLedger';
import { buildWhatsAppInvite, compensationSummary, currentYearMonth } from '../../utils/staffTeam';
import { StaffPermissionsDrawer, StaffProfileDrawer, type StaffFormSubmit } from './AdminStaffDrawer';

interface AdminTeamSectionProps {
  getToken: () => Promise<string | null>;
  currentAdminId?: string;
  /** CMS site title, used in the WhatsApp invite text. */
  siteTitle?: string | null;
}

const ACTION_BTN =
  'inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-2 text-center text-xs font-semibold text-admin-gray-800 hover:border-admin-green-700 disabled:opacity-50';

const ROLE_BADGE: Record<AdminRoleSlug, string> = {
  super_admin: 'bg-admin-green-900 text-white',
  operations_manager: 'bg-admin-green-50 text-admin-green-800 border border-admin-green-200',
  trek_leader: 'bg-amber-50 text-amber-800 border border-amber-200',
  finance_manager: 'bg-sky-50 text-sky-800 border border-sky-200',
  content_manager: 'bg-violet-50 text-violet-800 border border-violet-200',
};

type Drawer =
  | { kind: 'create' }
  | { kind: 'edit'; member: AdminStaffMember }
  | { kind: 'permissions'; member: AdminStaffMember };

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function payoutBreakdown(line: StaffPayrollLine): string {
  const parts: string[] = [];
  if (line.baseSalaryPaise) parts.push(`${formatPaise(line.baseSalaryPaise)} base`);
  if (line.tripFeesPaise) {
    parts.push(`${line.tripCount} trip${line.tripCount === 1 ? '' : 's'} ${formatPaise(line.tripFeesPaise)}`);
  }
  if (line.earnedCommissionPaise) parts.push(`${formatPaise(line.earnedCommissionPaise)} commission`);
  return parts.join(' + ');
}

/**
 * Team & Roles (`/api/admin/team`, super admin only): staff cards with contact, pay, monthly
 * referral stats and payout; edit drawer, permission overrides, 1-tap salary recording into
 * Monthly Overheads, suspend/activate and a WhatsApp invite. Every change is audited server-side.
 */
export function AdminTeamSection({ getToken, currentAdminId, siteTitle }: AdminTeamSectionProps) {
  const [staff, setStaff] = useState<AdminStaffMember[]>([]);
  const [roles, setRoles] = useState<AdminRoleOption[]>([]);
  const [month, setMonth] = useState<string>(() => currentYearMonth());
  const [payroll, setPayroll] = useState<StaffPayrollResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [payrollError, setPayrollError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      try {
        const token = await getToken();
        if (!token) return;
        const [team, roleOptions] = await Promise.all([
          fetchAdminTeam(token, signal),
          fetchAdminRoleOptions(token, signal),
        ]);
        setStaff(team);
        setRoles(roleOptions);
        setLoadError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadError(errorText(err, 'Unable to load the team.'));
      } finally {
        setIsLoading(false);
      }
    },
    [getToken],
  );

  const loadPayroll = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const token = await getToken();
        if (!token) return;
        setPayroll(await fetchAdminStaffPayroll(token, month, signal));
        setPayrollError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setPayrollError(errorText(err, 'Unable to load payroll.'));
      }
    },
    [getToken, month],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    void loadPayroll(controller.signal);
    return () => controller.abort();
  }, [loadPayroll]);

  const lineById = useMemo(
    () => new Map((payroll?.lines ?? []).map((line) => [line.staffId, line])),
    [payroll],
  );
  const loginUrl = typeof window !== 'undefined' ? `${window.location.origin}/admin/login` : '/admin/login';

  const replaceMember = (updated: AdminStaffMember) =>
    setStaff((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));

  const patchMember = async (member: AdminStaffMember, input: AdminStaffUpdateInput, done: string) => {
    setBusyId(member.id);
    setActionError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) return;
      replaceMember(await updateAdminStaff(token, member.id, input));
      setNotice(`${member.fullName}: ${done}.`);
      void loadPayroll();
    } catch (err) {
      setActionError(errorText(err, 'Unable to update the staff member.'));
    } finally {
      setBusyId(null);
    }
  };

  const closeDrawer = () => {
    setDrawer(null);
    setDrawerError(null);
  };

  const handleProfileSubmit = async (values: StaffFormSubmit) => {
    if (!drawer || drawer.kind === 'permissions') return;
    setIsSaving(true);
    setDrawerError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const { fullName, email, role, password, ...profile } = values;
      if (drawer.kind === 'create') {
        const created = await createAdminStaff(token, { fullName, email, role, password, ...profile });
        setStaff((prev) => [...prev, created]);
        setNotice(`${created.fullName} was added as ${created.roleName}.`);
      } else {
        const input: AdminStaffUpdateInput = { fullName, role, ...profile };
        if (password) input.password = password;
        replaceMember(await updateAdminStaff(token, drawer.member.id, input));
        setNotice(`${fullName}: profile and pay saved.`);
      }
      closeDrawer();
      void loadPayroll();
    } catch (err) {
      setDrawerError(errorText(err, 'Unable to save the staff member.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handlePermissionsSubmit = async (overrides: Partial<Record<StaffCapability, boolean>>) => {
    if (drawer?.kind !== 'permissions') return;
    setIsSaving(true);
    setDrawerError(null);
    try {
      const token = await getToken();
      if (!token) return;
      replaceMember(await updateAdminStaff(token, drawer.member.id, { permissionOverrides: overrides }));
      setNotice(`${drawer.member.fullName}: permissions saved.`);
      closeDrawer();
    } catch (err) {
      setDrawerError(errorText(err, 'Unable to save permissions.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleRecordPayout = async (member: AdminStaffMember) => {
    setBusyId(member.id);
    setActionError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) return;
      const line = await recordAdminStaffPayout(token, member.id, month);
      setNotice(`${member.fullName}: ${formatPaise(line.totalPaise)} recorded in Monthly Overheads for ${month}.`);
    } catch (err) {
      setActionError(errorText(err, 'Unable to record the payout.'));
    } finally {
      setBusyId(null);
      void loadPayroll();
    }
  };

  const handleResetTwoFactor = async (member: AdminStaffMember) => {
    if (member.id === currentAdminId) return;
    if (
      !window.confirm(
        `Reset two-factor sign-in for ${member.fullName}? Their open sessions will be ended.`,
      )
    ) {
      return;
    }
    setBusyId(member.id);
    setActionError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) return;
      replaceMember(await resetAdminStaffTwoFactor(token, member.id));
      setNotice(`${member.fullName}: two-factor sign-in reset.`);
    } catch (err) {
      setActionError(errorText(err, 'Unable to reset two-factor sign-in.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="min-w-0 space-y-4" aria-labelledby="team-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="team-heading" className="font-display text-xl font-semibold text-admin-gray-900">
            Team &amp; Roles
          </h2>
          <p className="text-sm text-admin-gray-500">
            Staff, pay, permissions and payroll. Every change is written to the audit log.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDrawer({ kind: 'create' })}
          className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-admin-green-800 px-4 text-sm font-semibold text-white sm:w-auto"
        >
          Add Staff Member
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-champagne/40 bg-white p-3">
        <label className="flex items-center gap-2 text-xs font-semibold text-admin-gray-700">
          Payroll month
          <input
            type="month"
            value={month}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
          />
        </label>
        {payroll && (
          <p className="text-sm text-admin-gray-700">
            Due <span className="font-semibold tabular-nums text-admin-gray-900">{formatPaise(payroll.totalDuePaise)}</span>
            {' · '}Paid{' '}
            <span className="font-semibold tabular-nums text-admin-green-800">{formatPaise(payroll.totalPaidPaise)}</span>
          </p>
        )}
        {payrollError && (
          <p role="alert" className="text-sm text-rose-700">
            {payrollError}
          </p>
        )}
      </div>

      {notice && (
        <p role="status" className="rounded-xl bg-admin-green-50 px-4 py-2.5 text-sm text-admin-green-800">
          {notice}
        </p>
      )}
      {actionError && (
        <p role="alert" className="rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-800">
          {actionError}
        </p>
      )}

      {isLoading ? (
        <p className="rounded-2xl border border-admin-gray-200 bg-white p-6 text-center text-sm text-admin-gray-500">
          Loading team…
        </p>
      ) : loadError ? (
        <div role="alert" className="rounded-2xl bg-rose-50 p-4 text-sm text-rose-800">
          <p>{loadError}</p>
          <button type="button" onClick={() => void load()} className={`${ACTION_BTN} mt-2 sm:w-auto`}>
            Try again
          </button>
        </div>
      ) : staff.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-admin-gray-300 bg-white p-6 text-center text-sm text-admin-gray-500">
          No staff accounts yet. Use Add Staff Member to create the first one.
        </p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {staff.map((member) => {
            const isSelf = member.id === currentAdminId;
            const isBusy = busyId === member.id;
            const line = lineById.get(member.id);
            const invite = buildWhatsAppInvite(member, member.roleName, loginUrl, siteTitle);
            const canPay = Boolean(line && !line.payout && line.totalPaise > 0);
            return (
              <li
                key={member.id}
                data-testid={`staff-card-${member.email}`}
                className="flex min-w-0 flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-admin-gray-900">
                      {member.fullName}
                      {isSelf && <span className="ml-1.5 text-xs font-normal text-admin-gray-500">(you)</span>}
                    </p>
                    <p className="truncate text-xs text-admin-gray-500">{member.email}</p>
                    {member.phone && (
                      <a href={`tel:${member.phone}`} className="text-xs font-medium tabular-nums text-admin-green-800">
                        {member.phone}
                      </a>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      member.isActive ? 'bg-admin-green-50 text-admin-green-800' : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {member.isActive ? 'Active' : 'Suspended'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${ROLE_BADGE[member.role]}`}>
                    {member.roleName}
                  </span>
                  <span className="rounded-full border border-champagne/60 bg-admin-gold-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-admin-gold-800">
                    {compensationSummary(member)}
                  </span>
                  {Object.keys(member.permissionOverrides).length > 0 && (
                    <span className="rounded-full bg-admin-gray-100 px-2.5 py-0.5 text-[11px] font-semibold text-admin-gray-700">
                      {Object.keys(member.permissionOverrides).length} override
                      {Object.keys(member.permissionOverrides).length === 1 ? '' : 's'}
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      member.twoFactorEnabled
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                        : 'bg-admin-gray-100 border border-admin-gray-200 text-admin-gray-600'
                    }`}
                  >
                    {member.twoFactorEnabled ? 'Two-factor on' : 'Two-factor off'}
                  </span>
                </div>

                {line && (
                  <dl className="grid grid-cols-3 gap-2 rounded-xl bg-admin-gray-50 p-2 text-center">
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-admin-gray-500">Referrals</dt>
                      <dd className="text-sm font-semibold tabular-nums text-admin-gray-900">{line.referredBookingsCount}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-admin-gray-500">Seats</dt>
                      <dd className="text-sm font-semibold tabular-nums text-admin-gray-900">{line.referredSeatsCount}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-admin-gray-500">Earned</dt>
                      <dd className="text-sm font-semibold tabular-nums text-admin-gray-900">
                        {formatPaise(line.earnedCommissionPaise)}
                      </dd>
                    </div>
                  </dl>
                )}

                {line && (
                  <div className="text-xs text-admin-gray-600" data-testid={`payout-${member.email}`}>
                    {line.payout ? (
                      <span className="font-semibold text-admin-green-800">
                        Paid {formatPaise(line.payout.totalPaise)} for {month} ✓
                      </span>
                    ) : (
                      <>
                        <span className="font-semibold tabular-nums text-admin-gray-900">
                          Due {formatPaise(line.totalPaise)}
                        </span>
                        {line.totalPaise > 0 && <span className="block">{payoutBreakdown(line)}</span>}
                      </>
                    )}
                    {member.upiId && <span className="block truncate">UPI {member.upiId}</span>}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setDrawer({ kind: 'edit', member })} className={ACTION_BTN}>
                    Edit Profile &amp; Pay
                  </button>
                  <button type="button" onClick={() => setDrawer({ kind: 'permissions', member })} className={ACTION_BTN}>
                    Permissions
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || !canPay}
                    onClick={() => void handleRecordPayout(member)}
                    aria-label={`Record salary paid for ${member.fullName}`}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-admin-green-800 px-2 text-xs font-semibold text-white disabled:bg-admin-gray-200 disabled:text-admin-gray-500"
                  >
                    {line?.payout ? 'Paid ✓' : 'Record Payout'}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void patchMember(
                        member,
                        { isActive: !member.isActive },
                        member.isActive ? 'suspended' : 'reactivated',
                      )
                    }
                    className={
                      member.isActive
                        ? 'inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-2 text-xs font-semibold text-rose-700 disabled:opacity-50'
                        : ACTION_BTN
                    }
                  >
                    {member.isActive ? 'Suspend' : 'Activate'}
                  </button>
                  {!isSelf && member.twoFactorEnabled && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleResetTwoFactor(member)}
                      className={`${ACTION_BTN} col-span-2`}
                    >
                      Reset two-factor
                    </button>
                  )}
                  {invite ? (
                    <a
                      href={invite}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="col-span-2 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-green-200 bg-admin-green-50 px-2 text-xs font-semibold text-admin-green-800"
                    >
                      Send Invite on WhatsApp
                    </a>
                  ) : (
                    <p className="col-span-2 text-center text-[11px] text-admin-gray-500">
                      Add a phone number to send a WhatsApp invite.
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {drawer && drawer.kind !== 'permissions' && (
        <StaffProfileDrawer
          key={drawer.kind === 'edit' ? drawer.member.id : 'create'}
          member={drawer.kind === 'edit' ? drawer.member : undefined}
          roles={roles}
          isSaving={isSaving}
          error={drawerError}
          onSubmit={(values) => void handleProfileSubmit(values)}
          onClose={closeDrawer}
        />
      )}
      {drawer?.kind === 'permissions' && (
        <StaffPermissionsDrawer
          member={drawer.member}
          isSaving={isSaving}
          error={drawerError}
          onSubmit={(overrides) => void handlePermissionsSubmit(overrides)}
          onClose={closeDrawer}
        />
      )}
    </section>
  );
}
