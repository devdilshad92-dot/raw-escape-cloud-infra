import { useCallback, useEffect, useState } from 'react';
import {
  createAdminStaff,
  fetchAdminRoleOptions,
  fetchAdminTeam,
  updateAdminStaff,
} from '../../services/adminCmsApi';
import type {
  AdminRoleOption,
  AdminRoleSlug,
  AdminStaffMember,
  AdminStaffUpdateInput,
} from '../../types/admin';

interface AdminTeamSectionProps {
  getToken: () => Promise<string | null>;
  currentAdminId?: string;
}

/** Mirrors the backend minimum for staff passwords. */
export const STAFF_PASSWORD_MIN_LENGTH = 12;

const INPUT_CLASS =
  'w-full min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-sm text-admin-gray-900';
const BTN_SECONDARY =
  'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800 hover:border-admin-green-700 disabled:opacity-50';

const ROLE_BADGE: Record<AdminRoleSlug, string> = {
  super_admin: 'bg-admin-green-900 text-white',
  operations_manager: 'bg-admin-green-50 text-admin-green-800 border border-admin-green-200',
  trek_leader: 'bg-amber-50 text-amber-800 border border-amber-200',
  finance_manager: 'bg-sky-50 text-sky-800 border border-sky-200',
  content_manager: 'bg-violet-50 text-violet-800 border border-violet-200',
};

const EMPTY_FORM = { fullName: '', email: '', role: 'trek_leader' as AdminRoleSlug, password: '' };

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function formatLastLogin(value: string | null): string {
  if (!value) return 'Never signed in';
  return `Last sign-in ${new Date(value).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

/**
 * Team & Roles (`/api/admin/team`, super admin only): staff cards with role switcher,
 * suspend/reactivate, password reset, and an Add Staff Member form.
 * The API refuses to demote or suspend the last active super admin.
 */
export function AdminTeamSection({ getToken, currentAdminId }: AdminTeamSectionProps) {
  const [staff, setStaff] = useState<AdminStaffMember[]>([]);
  const [roles, setRoles] = useState<AdminRoleOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');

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

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const applyUpdate = async (member: AdminStaffMember, input: AdminStaffUpdateInput, done: string) => {
    setBusyId(member.id);
    setActionError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) return;
      const updated = await updateAdminStaff(token, member.id, input);
      setStaff((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
      setNotice(`${updated.fullName}: ${done}.`);
      return true;
    } catch (err) {
      setActionError(errorText(err, 'Unable to update the staff member.'));
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.fullName.trim() || !form.email.trim()) {
      setFormError('Name and email are required.');
      return;
    }
    if (form.password.length < STAFF_PASSWORD_MIN_LENGTH) {
      setFormError(`Password must be at least ${STAFF_PASSWORD_MIN_LENGTH} characters.`);
      return;
    }
    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) return;
      const created = await createAdminStaff(token, {
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        role: form.role,
        password: form.password,
      });
      setStaff((prev) => [...prev, created]);
      setForm(EMPTY_FORM);
      setIsFormOpen(false);
      setNotice(`${created.fullName} was added as ${created.roleName}.`);
    } catch (err) {
      setFormError(errorText(err, 'Unable to add the staff member.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetPassword = async (member: AdminStaffMember) => {
    if (resetPassword.length < STAFF_PASSWORD_MIN_LENGTH) {
      setActionError(`Password must be at least ${STAFF_PASSWORD_MIN_LENGTH} characters.`);
      return;
    }
    const ok = await applyUpdate(member, { password: resetPassword }, 'password reset');
    if (ok) {
      setResetTargetId(null);
      setResetPassword('');
    }
  };

  const roleName = (slug: AdminRoleSlug) => roles.find((r) => r.slug === slug)?.name ?? slug;

  return (
    <section className="space-y-4" aria-labelledby="team-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="team-heading" className="font-display text-xl font-semibold text-admin-gray-900">
            Team &amp; Roles
          </h2>
          <p className="text-sm text-admin-gray-500">
            Staff accounts and what each role can open. Changes are written to the audit log.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setIsFormOpen((open) => !open);
            setFormError(null);
          }}
          aria-expanded={isFormOpen}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-800 px-4 text-sm font-semibold text-white"
        >
          {isFormOpen ? 'Close form' : 'Add Staff Member'}
        </button>
      </div>

      {isFormOpen && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="grid gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4 sm:grid-cols-2"
          aria-label="Add staff member"
        >
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            Full name
            <input
              className={INPUT_CLASS}
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              autoComplete="off"
              required
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            Email
            <input
              type="email"
              className={INPUT_CLASS}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              autoComplete="off"
              required
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            Role
            <select
              className={INPUT_CLASS}
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as AdminRoleSlug })}
            >
              {roles.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            Temporary password
            <input
              type="password"
              className={INPUT_CLASS}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              autoComplete="new-password"
              minLength={STAFF_PASSWORD_MIN_LENGTH}
              required
            />
            <span className="font-normal text-admin-gray-500">
              At least {STAFF_PASSWORD_MIN_LENGTH} characters. Share it privately.
            </span>
          </label>
          {formError && (
            <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800 sm:col-span-2">
              {formError}
            </p>
          )}
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-admin-green-800 px-4 text-sm font-semibold text-white disabled:opacity-60 sm:w-auto"
            >
              {isSaving ? 'Adding…' : 'Add staff member'}
            </button>
          </div>
        </form>
      )}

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
          <button type="button" onClick={() => void load()} className={`${BTN_SECONDARY} mt-2`}>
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
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      member.isActive
                        ? 'bg-admin-green-50 text-admin-green-800'
                        : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {member.isActive ? 'Active' : 'Suspended'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${ROLE_BADGE[member.role]}`}>
                    {member.roleName}
                  </span>
                  <span className="text-[11px] text-admin-gray-500">{formatLastLogin(member.lastLoginAt)}</span>
                </div>

                <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                  Role
                  <select
                    className={INPUT_CLASS}
                    value={member.role}
                    disabled={isBusy}
                    aria-label={`Role for ${member.fullName}`}
                    onChange={(e) => {
                      const next = e.target.value as AdminRoleSlug;
                      void applyUpdate(member, { role: next }, `role changed to ${roleName(next)}`);
                    }}
                  >
                    {roles.map((r) => (
                      <option key={r.slug} value={r.slug}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void applyUpdate(
                        member,
                        { isActive: !member.isActive },
                        member.isActive ? 'suspended' : 'reactivated',
                      )
                    }
                    className={
                      member.isActive
                        ? 'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 disabled:opacity-50'
                        : BTN_SECONDARY
                    }
                  >
                    {member.isActive ? 'Suspend' : 'Reactivate'}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-expanded={resetTargetId === member.id}
                    onClick={() => {
                      setResetTargetId(resetTargetId === member.id ? null : member.id);
                      setResetPassword('');
                    }}
                    className={BTN_SECONDARY}
                  >
                    Reset password
                  </button>
                </div>

                {resetTargetId === member.id && (
                  <div className="flex flex-col gap-2">
                    <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                      New password
                      <input
                        type="password"
                        className={INPUT_CLASS}
                        value={resetPassword}
                        onChange={(e) => setResetPassword(e.target.value)}
                        autoComplete="new-password"
                        minLength={STAFF_PASSWORD_MIN_LENGTH}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleResetPassword(member)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-800 px-3 text-xs font-semibold text-white disabled:opacity-60"
                    >
                      Save new password
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
