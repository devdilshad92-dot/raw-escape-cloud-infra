import { Copy, Download, Shield } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  confirmTwoFactor,
  disableTwoFactor,
  fetchTwoFactorStatus,
  regenerateRecoveryCodes,
  setupTwoFactor,
} from '../../services/adminAuthApi';
import type { AdminTwoFactorSetupPayload, AdminTwoFactorStatus } from '../../types/admin';
import { QrCodeBadge } from '../booking/QrCodeBadge';

interface AdminTwoFactorPanelProps {
  isOpen: boolean;
  getToken: () => Promise<string | null>;
  /** Turning two-factor on or off signs the other devices out, so their list must reload. */
  onOtherSessionsEnded?: () => unknown;
}

type PanelMode = 'idle' | 'setup_password' | 'setup_verify' | 'recovery_codes' | 'regen' | 'disable';

const INPUT_CLASS =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none';

/**
 * Own-account TOTP two-factor security panel.
 * Secrets and recovery codes live strictly in component state and are cleared on close.
 */
export function AdminTwoFactorPanel({
  isOpen,
  getToken,
  onOtherSessionsEnded,
}: AdminTwoFactorPanelProps) {
  const [status, setStatus] = useState<AdminTwoFactorStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<PanelMode>('idle');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setupData, setSetupData] = useState<AdminTwoFactorSetupPayload | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const seqRef = useRef(0);

  const clearSensitiveState = useCallback(() => {
    setMode('idle');
    setPassword('');
    setCode('');
    setSetupData(null);
    setRecoveryCodes(null);
    setError(null);
  }, []);

  const loadStatus = useCallback(async () => {
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    setIsLoading(true);
    setLoadError(null);
    try {
      const token = await getToken();
      if (!token) {
        if (seq === seqRef.current) setLoadError('Session expired. Please sign in again.');
        return;
      }
      const res = await fetchTwoFactorStatus(token);
      if (seq === seqRef.current) setStatus(res);
    } catch (err) {
      if (seq === seqRef.current) {
        setLoadError(err instanceof Error ? err.message : 'Unable to load two-factor status.');
      }
    } finally {
      if (seq === seqRef.current) setIsLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    if (!isOpen) {
      clearSensitiveState();
      setNotice(null);
      return;
    }
    void loadStatus();
  }, [isOpen, loadStatus, clearSensitiveState]);

  const handleStartSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Enter your current password.');
      return;
    }
    setIsBusy(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const res = await setupTwoFactor(token, password);
      setSetupData(res);
      setPassword('');
      setCode('');
      setMode('setup_verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start two-factor setup.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const res = await confirmTwoFactor(token, code.trim());
      setSetupData(null);
      setCode('');
      setRecoveryCodes(res.recoveryCodes);
      setMode('recovery_codes');
      onOtherSessionsEnded?.();
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || !code.trim()) {
      setError('Enter your current password and a verification or recovery code.');
      return;
    }
    if (!window.confirm('Turn off two-factor sign-in for your account?')) return;
    setIsBusy(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await disableTwoFactor(token, password, code.trim());
      clearSensitiveState();
      setNotice('Two-factor sign-in is now off. Your other devices were signed out.');
      onOtherSessionsEnded?.();
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to turn off two-factor sign-in.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleRegenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || !code.trim()) {
      setError('Enter your current password and a 6-digit authenticator code.');
      return;
    }
    if (!window.confirm('Replace all existing recovery codes? Old codes will stop working.')) {
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const res = await regenerateRecoveryCodes(token, password, code.trim());
      setPassword('');
      setCode('');
      setRecoveryCodes(res.recoveryCodes);
      setMode('recovery_codes');
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create new recovery codes.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopyCodes = async () => {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setNotice('Recovery codes copied.');
    } catch {
      setError('Unable to copy codes. Select them or download the text file.');
    }
  };

  const handleDownloadCodes = () => {
    if (!recoveryCodes) return;
    const blob = new Blob([`${recoveryCodes.join('\n')}\n`], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'raw-escape-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      aria-labelledby="two-factor-panel-heading"
      className="rounded-2xl border border-admin-gray-200 bg-admin-gray-50 p-4 flex flex-col gap-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Shield className="h-4 w-4 shrink-0 text-admin-green-700" aria-hidden="true" />
          <h3
            id="two-factor-panel-heading"
            className="font-label text-sm font-semibold text-admin-gray-900"
          >
            Two-factor sign-in
          </h3>
        </div>
        {status && (
          <span
            className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
              status.enabled
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                : 'bg-admin-gray-100 border border-admin-gray-200 text-admin-gray-700'
            }`}
          >
            {status.enabled ? 'On' : 'Off'}
          </span>
        )}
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

      {/* Shown first: a failed status reload must never hide codes that appear only once. */}
      {mode === 'recovery_codes' && recoveryCodes ? (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-admin-gray-700">
            Save these single-use recovery codes now. They will not be shown again.
          </p>
          <ul
            aria-label="Recovery codes"
            className="grid grid-cols-2 gap-1.5 rounded-xl border border-admin-gray-200 bg-white p-3 font-mono text-xs text-admin-gray-900"
          >
            {recoveryCodes.map((rc) => (
              <li key={rc} className="tabular-nums">
                {rc}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopyCodes()}
              className="inline-flex flex-1 min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCodes}
              className="inline-flex flex-1 min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              clearSensitiveState();
              setNotice('Two-factor sign-in is ready.');
            }}
            className="w-full min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800"
          >
            I saved these codes
          </button>
        </div>
      ) : isLoading ? (
        <p className="text-xs text-admin-gray-500">Checking two-factor status…</p>
      ) : loadError ? (
        <div role="alert" className="flex items-center justify-between gap-2 text-xs text-rose-800">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadStatus()}
            className="min-h-[44px] sm:min-h-[32px] rounded-lg bg-admin-green-700 px-3 text-xs font-semibold text-white"
          >
            Retry
          </button>
        </div>
      ) : mode === 'setup_password' ? (
        <form onSubmit={handleStartSetup} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            Current password
            <input
              type="password"
              autoComplete="current-password"
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={INPUT_CLASS}
              required
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isBusy}
              className="flex-1 min-h-[44px] rounded-xl bg-admin-green-700 px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              {isBusy ? 'Starting…' : 'Continue'}
            </button>
            <button
              type="button"
              onClick={clearSensitiveState}
              className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-700"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : mode === 'setup_verify' && setupData ? (
        <form onSubmit={handleConfirmSetup} className="flex flex-col gap-3">
          <p className="text-xs text-admin-gray-700">
            Scan this code in your authenticator app, or enter the key manually.
          </p>
          <div className="flex justify-center">
            <div className="admin-light-preserve rounded-xl border border-admin-gray-200 bg-white p-2">
              <QrCodeBadge value={setupData.otpauthUri} label="Authenticator setup QR code" size={176} />
            </div>
          </div>
          <div className="rounded-xl border border-admin-gray-200 bg-white p-2.5 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
              Manual key
            </p>
            <p className="mt-0.5 font-mono text-xs font-semibold text-admin-gray-900 break-all select-all">
              {setupData.secret}
            </p>
          </div>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            6-digit code
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={16}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              className={`${INPUT_CLASS} font-mono tracking-widest`}
              required
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isBusy}
              className="flex-1 min-h-[44px] rounded-xl bg-admin-green-700 px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              {isBusy ? 'Confirming…' : 'Turn on two-factor'}
            </button>
            <button
              type="button"
              onClick={clearSensitiveState}
              className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-700"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : mode === 'regen' || mode === 'disable' ? (
        <form
          onSubmit={mode === 'regen' ? handleRegenerate : handleDisable}
          className="flex flex-col gap-3"
        >
          <p className="text-xs text-admin-gray-700">
            {mode === 'regen'
              ? 'Confirm your password and a live authenticator code to replace all recovery codes.'
              : 'Confirm your password and either a 6-digit authenticator code or a recovery code.'}
          </p>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            Current password
            <input
              type="password"
              autoComplete="current-password"
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={INPUT_CLASS}
              required
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            {mode === 'regen' ? '6-digit code' : 'Verification or recovery code'}
            <input
              type="text"
              autoComplete="one-time-code"
              inputMode={mode === 'regen' ? 'numeric' : 'text'}
              maxLength={mode === 'regen' ? 16 : 32}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={`${INPUT_CLASS} font-mono`}
              required
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isBusy}
              className={`flex-1 min-h-[44px] rounded-xl px-3 text-xs font-semibold disabled:opacity-50 ${
                mode === 'disable'
                  ? 'border border-rose-200 bg-rose-50 text-rose-800'
                  : 'bg-admin-green-700 text-white'
              }`}
            >
              {isBusy
                ? 'Saving…'
                : mode === 'regen'
                  ? 'Replace recovery codes'
                  : 'Turn off two-factor'}
            </button>
            <button
              type="button"
              onClick={clearSensitiveState}
              className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-700"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : status?.enabled ? (
        <div className="flex flex-col gap-2.5">
          <p className="text-xs text-admin-gray-600 tabular-nums">
            Recovery codes remaining: <strong className="text-admin-gray-900">{status.recoveryCodesRemaining}</strong>
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                clearSensitiveState();
                setMode('regen');
              }}
              className="flex-1 min-h-[44px] sm:min-h-[36px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800"
            >
              New recovery codes
            </button>
            <button
              type="button"
              onClick={() => {
                clearSensitiveState();
                setMode('disable');
              }}
              className="flex-1 min-h-[44px] sm:min-h-[36px] rounded-xl border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-800"
            >
              Turn off
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <p className="text-xs text-admin-gray-600">
            Add an extra code step when you sign in using an authenticator app.
          </p>
          <button
            type="button"
            onClick={() => {
              clearSensitiveState();
              setMode('setup_password');
            }}
            className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl bg-admin-green-700 px-4 text-xs font-semibold text-white hover:bg-admin-green-800"
          >
            Set up two-factor
          </button>
        </div>
      )}
    </section>
  );
}
