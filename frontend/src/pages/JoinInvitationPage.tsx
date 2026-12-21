import { Calendar, CheckCircle2, ShieldAlert } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { ApiError } from '../services/apiError';
import { completeInvitation, resolveInvitation } from '../services/invitationsApi';
import type { InvitationPublic } from '../types/booking';
import { formatIsoDate } from '../utils/batchLifecycle';

const DEFAULT_UNAVAILABLE =
  'This invitation link has expired or was withdrawn. Ask your group coordinator for a new one.';

function readHashToken(): string {
  const hash = window.location.hash || '';
  const match = hash.match(/(?:^#|&)t=([^&]+)/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return match[1].trim();
  }
}

export function JoinInvitationPage() {
  // Capture token in memory once so StrictMode re-effects still have it after stripping the hash.
  const [token] = useState<string>(() => readHashToken());

  const [loading, setLoading] = useState(Boolean(token));
  const [unavailableMessage, setUnavailableMessage] = useState<string | null>(
    token ? null : DEFAULT_UNAVAILABLE,
  );
  const [invite, setInvite] = useState<InvitationPublic | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const [fullName, setFullName] = useState('');
  const [dob, setDob] = useState('');
  const [gender, setGender] = useState('');
  const [phone, setPhone] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [emergencyContactRelationship, setEmergencyContactRelationship] = useState('');
  const [medicalNotes, setMedicalNotes] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoading(true);
    setUnavailableMessage(null);
    resolveInvitation(token, controller.signal)
      .then((data) => {
        setInvite(data);
        if (data.myDetails) {
          setFullName(data.myDetails.fullName || '');
          setDob(data.myDetails.dob || '');
          setGender(data.myDetails.gender || '');
          setEmergencyContactName(data.myDetails.emergencyContactName || '');
          setEmergencyContactRelationship(data.myDetails.emergencyContactRelationship || '');
          setMedicalNotes('');
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 410) {
          setUnavailableMessage(err.message || DEFAULT_UNAVAILABLE);
        } else {
          setUnavailableMessage(err instanceof Error ? err.message : DEFAULT_UNAVAILABLE);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const cleanedName = fullName.trim().replace(/\s+/g, ' ');
    if (cleanedName.length < 2) {
      setFormError('Enter your full name (at least 2 characters).');
      return;
    }
    if (medicalNotes.length > 500) {
      setFormError('Medical notes must be 500 characters or fewer.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const updated = await completeInvitation(token, {
        fullName: cleanedName,
        dob: dob || null,
        gender: gender.trim() || null,
        phone: phone.trim() || null,
        emergencyContactName: emergencyContactName.trim() || null,
        emergencyContactPhone: emergencyContactPhone.trim() || null,
        emergencyContactRelationship: emergencyContactRelationship.trim() || null,
        medicalNotes: medicalNotes.trim() || null,
      });
      setInvite(updated);
      setPhone('');
      setEmergencyContactPhone('');
      setMedicalNotes('');
      setSubmitted(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) {
        setInvite(null);
        setUnavailableMessage(err.message || DEFAULT_UNAVAILABLE);
      } else {
        setFormError(err instanceof Error ? err.message : 'Unable to save your details.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface">
      <Helmet>
        <title>Join Your Trek | Raw Escape</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>

      <header className="border-b border-champagne/30 bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-4">
          <Link to="/" className="font-headline text-xl font-semibold text-primary">
            Raw Escape
          </Link>
          <span className="text-xs font-medium uppercase tracking-wider text-champagne-ink">
            Participant details
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
        {loading && (
          <div role="status" aria-live="polite" className="rounded-2xl border border-champagne/30 bg-white p-8 text-center shadow-sm">
            <p className="text-sm text-on-surface-variant">Checking your invitation link…</p>
          </div>
        )}

        {!loading && unavailableMessage && (
          <section
            role="alert"
            className="space-y-4 rounded-2xl border border-champagne/40 bg-white p-6 text-center shadow-sm sm:p-8"
          >
            <ShieldAlert className="mx-auto h-10 w-10 text-accent-ink" aria-hidden="true" />
            <h1 className="font-headline text-2xl font-semibold text-primary">Link unavailable</h1>
            <p className="text-sm leading-relaxed text-on-surface-variant">{unavailableMessage}</p>
            <Link
              to="/"
              className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white"
            >
              Back to home
            </Link>
          </section>
        )}

        {!loading && invite && (
          <div className="space-y-6">
            <section className="space-y-2 rounded-2xl border border-champagne/40 bg-white p-5 shadow-sm sm:p-6">
              <p className="font-mono text-xs font-semibold uppercase tracking-wider text-champagne-ink">
                {invite.batchCode}
                {invite.label ? ` · ${invite.label}` : ''}
              </p>
              <h1 className="font-headline text-2xl font-semibold text-primary sm:text-3xl">
                {invite.tripTitle}
              </h1>
              <p className="flex items-center gap-2 text-sm text-on-surface-variant">
                <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {formatIsoDate(invite.startDate)} – {formatIsoDate(invite.endDate)}
                </span>
              </p>
              <p className="text-sm text-on-surface-variant">
                Invited by <strong className="text-on-surface">{invite.organizerFirstName}</strong>. Only you can see or edit the details you enter here.
              </p>
            </section>

            {submitted ? (
              <section
                role="status"
                aria-live="polite"
                className="space-y-4 rounded-2xl border border-emerald-200 bg-white p-6 text-center shadow-sm sm:p-8"
              >
                <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-700" aria-hidden="true" />
                <h2 className="font-headline text-2xl font-semibold text-primary">
                  You&apos;re on the list
                </h2>
                <p className="text-sm text-on-surface-variant">
                  We&apos;ve saved your details for <strong>{invite.tripTitle}</strong>. Your group coordinator can now see that you&apos;ve completed your spot.
                </p>
                <button
                  type="button"
                  onClick={() => setSubmitted(false)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-primary/30 bg-white px-6 text-sm font-semibold text-primary hover:bg-surface"
                >
                  Edit my details
                </button>
              </section>
            ) : (
              <form
                onSubmit={(e) => void handleSubmit(e)}
                noValidate
                className="space-y-4 rounded-2xl border border-champagne/40 bg-white p-5 shadow-sm sm:p-6"
              >
                <h2 className="font-headline text-xl font-semibold text-primary">Your details</h2>

                {formError && (
                  <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                    {formError}
                  </p>
                )}

                <label className="flex flex-col gap-1">
                  <span className="text-sm font-medium text-on-surface">
                    Full name <span className="text-rose-700">*</span>
                  </span>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="As on your government ID"
                    className="min-h-[44px] rounded-xl border border-champagne/50 bg-white px-3.5 text-base text-on-surface focus:border-primary focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-sm font-medium text-on-surface">Date of birth</span>
                    <input
                      type="date"
                      value={dob}
                      onChange={(e) => setDob(e.target.value)}
                      className="min-h-[44px] rounded-xl border border-champagne/50 bg-white px-3.5 text-base text-on-surface focus:border-primary focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-sm font-medium text-on-surface">Gender</span>
                    <select
                      value={gender}
                      onChange={(e) => setGender(e.target.value)}
                      className="min-h-[44px] rounded-xl border border-champagne/50 bg-white px-3.5 text-base text-on-surface focus:border-primary focus:outline-none"
                    >
                      <option value="">Prefer not to say</option>
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Other">Other</option>
                    </select>
                  </label>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-sm font-medium text-on-surface">Mobile number</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={invite.myDetails?.phone ? `Saved: ${invite.myDetails.phone}` : '98450 12345'}
                    className="min-h-[44px] rounded-xl border border-champagne/50 bg-white px-3.5 text-base text-on-surface focus:border-primary focus:outline-none"
                  />
                </label>

                <fieldset className="space-y-3 rounded-xl border border-champagne/30 bg-surface p-4">
                  <legend className="px-1 text-sm font-semibold text-primary">
                    Emergency contact
                  </legend>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-sm font-medium text-on-surface">Contact name</span>
                      <input
                        type="text"
                        value={emergencyContactName}
                        onChange={(e) => setEmergencyContactName(e.target.value)}
                        className="min-h-[44px] rounded-xl border border-champagne/50 bg-white px-3.5 text-base text-on-surface focus:border-primary focus:outline-none"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-sm font-medium text-on-surface">Relationship</span>
                      <input
                        type="text"
                        value={emergencyContactRelationship}
                        onChange={(e) => setEmergencyContactRelationship(e.target.value)}
                        placeholder="Parent / Sibling / Friend"
                        className="min-h-[44px] rounded-xl border border-champagne/50 bg-white px-3.5 text-base text-on-surface focus:border-primary focus:outline-none"
                      />
                    </label>
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="text-sm font-medium text-on-surface">Emergency phone</span>
                    <input
                      type="tel"
                      inputMode="tel"
                      value={emergencyContactPhone}
                      onChange={(e) => setEmergencyContactPhone(e.target.value)}
                      placeholder={
                        invite.myDetails?.emergencyContactPhone
                          ? `Saved: ${invite.myDetails.emergencyContactPhone}`
                          : '98450 98765'
                      }
                      className="min-h-[44px] rounded-xl border border-champagne/50 bg-white px-3.5 text-base text-on-surface focus:border-primary focus:outline-none"
                    />
                  </label>
                </fieldset>

                <label className="flex flex-col gap-1">
                  <span className="text-sm font-medium text-on-surface">
                    Medical notes or allergies (optional)
                  </span>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={medicalNotes}
                    onChange={(e) => setMedicalNotes(e.target.value)}
                    placeholder={
                      invite.myDetails?.hasMedicalNotes
                        ? 'Notes on file — type to replace'
                        : 'Anything your trek leader should know'
                    }
                    className="rounded-xl border border-champagne/50 bg-white px-3.5 py-2.5 text-base text-on-surface focus:border-primary focus:outline-none"
                  />
                </label>

                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-[48px] w-full items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save my details'}
                </button>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
