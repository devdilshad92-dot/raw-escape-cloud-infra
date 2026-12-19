import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { EyeIcon, EyeOffIcon, LockIcon, RawEscapeMark } from '../components/common/Icons';
import { useAdminAuth } from '../context/adminAuthStore';
import { fetchPublicSettings } from '../services/landingApi';
import type { SiteSettings } from '../types/landing';
import { Seo } from '../components/seo/Seo';
import { AdminThemeToggle } from '../components/admin/AdminThemeToggle';
import { useAdminTheme } from '../hooks/useAdminTheme';

interface LoginRedirectState {
  from?: {
    pathname?: string;
  };
}

/**
 * Protected Admin Login (/admin/login) view aligned with Stitch glassmorphism auth design.
 */
export function AdminLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { admin, isInitialized, ensureInitialized, signIn, completeTwoFactorSignIn } =
    useAdminAuth();
  const { preference: themePreference, setPreference: setThemePreference } = useAdminTheme();

  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [verificationCode, setVerificationCode] = useState<string>('');
  const [useRecoveryCode, setUseRecoveryCode] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<'email' | 'password' | 'code' | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const redirectTarget =
    (location.state as LoginRedirectState | null)?.from?.pathname || '/admin/dashboard';

  useEffect(() => {
    void ensureInitialized();
  }, [ensureInitialized]);

  useEffect(() => {
    if (isInitialized && admin) {
      navigate(redirectTarget, { replace: true });
    }
  }, [isInitialized, admin, navigate, redirectTarget]);

  useEffect(() => {
    const controller = new AbortController();
    fetchPublicSettings(controller.signal)
      .then((settings) => setSiteSettings(settings))
      .catch(() => {
        // Brand fallback applies if public settings request is interrupted.
      });
    return () => controller.abort();
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanedEmail = email.trim().toLowerCase();

    if (!cleanedEmail.includes('@') || !cleanedEmail.includes('.')) {
      setError('Enter a valid administrator email address.');
      setInvalidField('email');
      document.getElementById('admin-login-email')?.focus();
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      setInvalidField('password');
      document.getElementById('admin-login-password')?.focus();
      return;
    }

    setError(null);
    setInvalidField(null);
    setIsSubmitting(true);

    try {
      const result = await signIn(cleanedEmail, password);
      if (result.status === 'two_factor_required') {
        setChallengeToken(result.challengeToken);
        setVerificationCode('');
        setUseRecoveryCode(false);
        setPassword('');
        return;
      }
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to sign in. Please verify your credentials.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartAgain = (message: string | null = null) => {
    setChallengeToken(null);
    setVerificationCode('');
    setUseRecoveryCode(false);
    setInvalidField(null);
    setError(message);
  };

  const handleTwoFactorSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!challengeToken) return;
    const cleaned = verificationCode.trim();
    if (!cleaned) {
      setError(
        useRecoveryCode
          ? 'Enter a recovery code.'
          : 'Enter the 6-digit code from your authenticator app.',
      );
      setInvalidField('code');
      document.getElementById('admin-login-2fa-code')?.focus();
      return;
    }

    setError(null);
    setInvalidField(null);
    setIsSubmitting(true);
    try {
      await completeTwoFactorSignIn(challengeToken, cleaned);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to verify code. Please try again.';
      if (message.toLowerCase().includes('expired')) {
        handleStartAgain(message);
        return;
      }
      setError(message);
      setInvalidField('code');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="admin-studio relative min-h-screen flex flex-col items-center justify-center px-page-margin py-gutter-xl overflow-hidden bg-admin-gray-900 text-admin-gray-900"
    >
      <Seo title="Admin Sign In" siteTitle={siteSettings?.siteTitle} noindex />
      <div
        className="absolute inset-0 bg-gradient-to-br from-admin-gray-900 via-admin-green-950 to-admin-green-800"
        aria-hidden="true"
      />

      <main className="relative z-10 w-full max-w-md">
        <div className="rounded-xl bg-white/95 backdrop-blur-md border border-admin-gray-200 shadow-xl p-gutter-lg sm:p-gutter-xl flex flex-col gap-gutter-lg">
          <header className="flex flex-col items-center text-center gap-gutter-sm">
            <div className="w-12 h-12 rounded-lg bg-admin-green-800 text-admin-green-100 flex items-center justify-center shadow-sm overflow-hidden">
              {siteSettings?.logoUrl ? (
                <img
                  src={siteSettings.logoUrl}
                  alt={`${siteSettings.siteTitle} logo`}
                  className="w-full h-full object-cover"
                />
              ) : (
                <RawEscapeMark className="w-6 h-6" />
              )}
            </div>
            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-headline text-headline-md text-admin-gray-900">
                {siteSettings?.siteTitle ? `${siteSettings.siteTitle} CMS` : 'Operations CMS'}
              </h1>
              <p className="font-body text-body-md text-admin-gray-500">
                Sign in with an authorized administrator account to manage trips, batches, and
                bookings.
              </p>
            </div>
          </header>

          {challengeToken ? (
            <form onSubmit={handleTwoFactorSubmit} noValidate className="flex flex-col gap-gutter-md">
              <p className="font-body text-body-sm text-admin-gray-600">
                {useRecoveryCode
                  ? 'Enter one of your single-use recovery codes.'
                  : 'Enter the 6-digit code from your authenticator app.'}
              </p>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-admin-gray-500">
                  {useRecoveryCode ? 'Recovery code' : 'Verification code'}
                </span>
                <input
                  type="text"
                  required
                  inputMode={useRecoveryCode ? 'text' : 'numeric'}
                  autoComplete="one-time-code"
                  maxLength={useRecoveryCode ? 32 : 16}
                  id="admin-login-2fa-code"
                  aria-invalid={invalidField === 'code'}
                  aria-describedby={invalidField === 'code' ? 'admin-login-error' : undefined}
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value)}
                  placeholder={useRecoveryCode ? 'ABCD-EFGH' : '123456'}
                  autoFocus
                  className="w-full min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-mono text-base tracking-widest text-admin-gray-900 focus:border-admin-green-700 focus:outline-none aria-[invalid=true]:border-error"
                />
              </label>

              {error && (
                <div
                  id="admin-login-error"
                  role="alert"
                  className="p-gutter-sm rounded-md border border-error/40 bg-error-container/40 font-body text-body-sm text-error"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full inline-flex items-center justify-center gap-gutter-sm min-h-[48px] px-gutter-xl bg-admin-green-700 text-white rounded-md font-label text-label-lg hover:bg-admin-green-800 disabled:opacity-60 transition-colors"
              >
                <LockIcon className="w-4 h-4" />
                <span>{isSubmitting ? 'Verifying...' : 'Verify & Sign In'}</span>
              </button>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setUseRecoveryCode((prev) => !prev);
                    setVerificationCode('');
                    setError(null);
                    setInvalidField(null);
                  }}
                  className="min-h-[44px] sm:min-h-[36px] text-left font-label text-label-sm text-admin-green-700 hover:underline"
                >
                  {useRecoveryCode ? 'Use authenticator code' : 'Use a recovery code'}
                </button>
                <button
                  type="button"
                  onClick={() => handleStartAgain(null)}
                  className="min-h-[44px] sm:min-h-[36px] text-left sm:text-right font-label text-label-sm text-admin-gray-600 hover:text-admin-gray-900"
                >
                  Start again
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-admin-gray-500">Admin Email</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  id="admin-login-email"
                  aria-invalid={invalidField === 'email'}
                  aria-describedby={invalidField === 'email' ? 'admin-login-error' : undefined}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@domain.in"
                  className="w-full min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none aria-[invalid=true]:border-error"
                />
              </label>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-admin-gray-500">Password</span>
                <div className="relative flex items-center">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    id="admin-login-password"
                    aria-invalid={invalidField === 'password'}
                    aria-describedby={invalidField === 'password' ? 'admin-login-error' : undefined}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full min-h-[44px] rounded-md border border-admin-gray-200 bg-white pl-gutter-md pr-12 font-mono text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none aria-[invalid=true]:border-error"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-0 inline-flex items-center justify-center w-11 h-11 rounded-md text-admin-gray-500 hover:bg-admin-gray-50 transition-colors"
                  >
                    {showPassword ? (
                      <EyeOffIcon className="w-4 h-4" />
                    ) : (
                      <EyeIcon className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </label>

              {error && (
                <div
                  id="admin-login-error"
                  role="alert"
                  className="p-gutter-sm rounded-md border border-error/40 bg-error-container/40 font-body text-body-sm text-error"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full inline-flex items-center justify-center gap-gutter-sm min-h-[48px] px-gutter-xl bg-admin-green-700 text-white rounded-md font-label text-label-lg hover:bg-admin-green-800 disabled:opacity-60 transition-colors"
              >
                <LockIcon className="w-4 h-4" />
                <span>{isSubmitting ? 'Signing In...' : 'Sign In to CMS'}</span>
              </button>
            </form>
          )}

          <footer className="pt-gutter-md border-t border-admin-gray-200 flex flex-col gap-gutter-sm">
            <AdminThemeToggle value={themePreference} onChange={setThemePreference} compact />
            <div className="flex items-center justify-between gap-gutter-sm">
              <div className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full bg-success/15 text-success font-mono text-mono-sm">
                <span className="w-2 h-2 rounded-full bg-success shrink-0" aria-hidden="true" />
                <span>JWT &amp; HttpOnly Protected</span>
              </div>
              <Link
                to="/"
                className="font-label text-label-sm text-admin-gray-500 hover:text-admin-gray-900 transition-colors"
              >
                Storefront →
              </Link>
            </div>
          </footer>
        </div>
      </main>
    </div>
  );
}

