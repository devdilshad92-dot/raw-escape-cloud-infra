import { KeyRound } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { changeOwnPassword } from '../../services/adminAuthApi';
import { STAFF_PASSWORD_MIN_LENGTH } from './AdminStaffDrawer';

interface AdminChangePasswordPanelProps {
  isOpen: boolean;
  getToken: () => Promise<string | null>;
  /** Changing the password signs the other devices out, so their list must reload. */
  onOtherSessionsEnded?: () => unknown;
}

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none';

/** Own-account password change. Typed passwords live only in component state. */
export function AdminChangePasswordPanel({
  isOpen,
  getToken,
  onOtherSessionsEnded,
}: AdminChangePasswordPanelProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reset = () => {
    setIsEditing(false);
    setCurrent('');
    setNext('');
    setConfirm('');
    setError(null);
  };

  useEffect(() => {
    if (!isOpen) {
      reset();
      setNotice(null);
    }
  }, [isOpen]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!current) {
      setError('Enter your current password.');
      return;
    }
    if (next.length < STAFF_PASSWORD_MIN_LENGTH) {
      setError(`New password must be at least ${STAFF_PASSWORD_MIN_LENGTH} characters.`);
      return;
    }
    if (next !== confirm) {
      setError('The new passwords do not match.');
      return;
    }
    if (next === current) {
      setError('Choose a new password that differs from the current one.');
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your sign-in has ended. Please sign in again.');
      await changeOwnPassword(token, current, next);
      reset();
      setNotice('Password changed. Your other devices have been signed out.');
      void onOtherSessionsEnded?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change your password.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="change-password-panel-heading"
      className="rounded-2xl border border-admin-gray-200 bg-admin-gray-50 p-4 flex flex-col gap-3"
    >
      <div className="flex items-center gap-2 min-w-0">
        <KeyRound className="h-4 w-4 shrink-0 text-admin-green-700" aria-hidden="true" />
        <h3
          id="change-password-panel-heading"
          className="font-label text-sm font-semibold text-admin-gray-900"
        >
          Password
        </h3>
      </div>

      {notice && (
        <p role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}

      {isEditing ? (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            Current password
            <input
              type="password"
              autoComplete="current-password"
              maxLength={128}
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            New password
            <input
              type="password"
              autoComplete="new-password"
              minLength={STAFF_PASSWORD_MIN_LENGTH}
              maxLength={128}
              value={next}
              onChange={(e) => setNext(e.target.value)}
              aria-describedby="change-password-hint"
              className={INPUT_CLASS}
            />
            <span id="change-password-hint" className="font-normal text-admin-gray-500">
              At least {STAFF_PASSWORD_MIN_LENGTH} characters.
            </span>
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            Confirm new password
            <input
              type="password"
              autoComplete="new-password"
              maxLength={128}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isBusy}
              className="flex-1 min-h-[44px] rounded-xl bg-admin-green-700 px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              {isBusy ? 'Saving…' : 'Change password'}
            </button>
            <button
              type="button"
              onClick={reset}
              className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-700"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-admin-gray-600">
            Changing your password signs you out on every other device.
          </p>
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setIsEditing(true);
            }}
            className="self-start min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800"
          >
            Change password
          </button>
        </div>
      )}
    </section>
  );
}
