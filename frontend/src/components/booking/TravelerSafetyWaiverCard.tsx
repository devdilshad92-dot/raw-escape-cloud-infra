import { useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { fetchBookingByReference, saveSafetyProfile } from '../../services/bookingApi';
import { isRosterStale, ROSTER_RELOAD_FAILED } from '../../utils/rosterRevision';
import type { BloodGroupOption, BookingReservation, IdProofType } from '../../types/booking';

const ID_PROOF_TYPES: readonly IdProofType[] = ['Aadhaar', 'PAN', 'Driving License'];

const BLOOD_GROUPS: readonly BloodGroupOption[] = [
  'A+',
  'A-',
  'B+',
  'B-',
  'O+',
  'O-',
  'AB+',
  'AB-',
];

interface TravelerSafetyWaiverCardProps {
  booking: BookingReservation;
  auth: { email?: string; token?: string | null };
  onUpdated: (next: BookingReservation) => void;
  /** Travellers sign a real waiver on this page, so the old tick box is not shown. */
  signedWaivers?: boolean;
}

function rosterRowsFrom(booking: BookingReservation) {
  return booking.travelers.map((t) => ({
    travelerId: t.id,
    fullName: t.fullName,
    phone: t.phone ?? '',
    age: t.age !== null && t.age !== undefined ? String(t.age) : '',
    dob: t.dob ?? '',
    idProofType: (t.idProofType as IdProofType | undefined) ?? '',
    idProofNumber: t.idProofNumber ?? '',
  }));
}

/**
 * Mobile-first Traveler Safety, Medical Waiver & Co-Traveler Details card on BookingStatusPage.
 * Uses >= 16px inputs to prevent iOS zoom and >= 44px tap targets throughout.
 */
export function TravelerSafetyWaiverCard({
  booking,
  auth,
  onUpdated,
  signedWaivers = false,
}: TravelerSafetyWaiverCardProps) {
  const leadTraveler = booking.travelers[0];
  // Only what was typed here: the contacts form can change the same contact.
  const [contactEdits, setContactEdits] = useState<{
    name?: string;
    phone?: string;
    relationship?: string;
  }>({});
  const emergencyName = contactEdits.name ?? leadTraveler?.emergencyContactName ?? '';
  const emergencyPhone = contactEdits.phone ?? leadTraveler?.emergencyContactPhone ?? '';
  const emergencyRelationship =
    contactEdits.relationship ?? leadTraveler?.emergencyContactRelationship ?? '';
  const [bloodGroup, setBloodGroup] = useState<BloodGroupOption | null>(
    (booking.bloodGroup as BloodGroupOption | null) ?? null,
  );
  const [medicalNotes, setMedicalNotes] = useState(booking.medicalNotes ?? '');
  const [waiverAccepted, setWaiverAccepted] = useState(Boolean(booking.waiverAcceptedAt));
  const [rosterTravelers, setRosterTravelers] = useState(() => rosterRowsFrom(booking));
  // The revision these rows were built from: sent back so a stale form is refused.
  const [baseRevision, setBaseRevision] = useState<number>(booking.rosterRevision ?? 0);
  const [builtRows, setBuiltRows] = useState(() => rosterRowsFrom(booking));
  const [stale, setStale] = useState(false);
  const [reloading, setReloading] = useState(false);
  const untouched =
    Object.keys(contactEdits).length === 0 &&
    JSON.stringify(rosterTravelers) === JSON.stringify(builtRows);
  // Another card on this page saved: follow it when nothing has been typed here.
  useEffect(() => {
    if (untouched && !stale) {
      const rows = rosterRowsFrom(booking);
      setRosterTravelers(rows);
      setBuiltRows(rows);
      setBaseRevision(booking.rosterRevision ?? 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking.rosterRevision]);

  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setFeedback(null);

    if (emergencyName.trim().length < 2) {
      setError('Enter an emergency contact name (at least 2 characters).');
      return;
    }
    if (emergencyPhone.trim().length < 7) {
      setError('Enter a valid emergency contact phone number.');
      return;
    }
    if (emergencyRelationship.trim().length < 2) {
      setError('Enter how the emergency contact is related to the lead traveller.');
      return;
    }

    for (let i = 0; i < rosterTravelers.length; i += 1) {
      if (rosterTravelers[i].fullName.trim().length < 2) {
        setError(`Enter a valid full name for Traveler ${i + 1}.`);
        return;
      }
      if (i > 0 && rosterTravelers[i].phone.replace(/[^\d]/g, '').length < 7) {
        setError(`Enter a valid phone number for Co-Traveler ${i + 1}.`);
        return;
      }
    }

    setIsSaving(true);
    try {
      const updated = await saveSafetyProfile(
        booking.publicReference,
        {
          emergencyContactName: emergencyName.trim(),
          emergencyContactPhone: emergencyPhone.trim(),
          emergencyContactRelationship: emergencyRelationship.trim(),
          bloodGroup,
          medicalNotes: medicalNotes.trim() || null,
          waiverAccepted,
          expectedRosterRevision: baseRevision,
          travelers: rosterTravelers.map((co) => {
            const parsedAge = co.age.trim() ? Number(co.age.trim()) : null;
            return {
              travelerId: co.travelerId,
              fullName: co.fullName.trim(),
              phone: co.phone.trim() || null,
              age: parsedAge && !Number.isNaN(parsedAge) ? parsedAge : null,
              dob: co.dob.trim() || null,
              idProofType: (co.idProofType || null) as IdProofType | null,
              idProofNumber: co.idProofNumber.trim() || null,
            };
          }),
        },
        auth,
      );
      setContactEdits({});
      const rows = rosterRowsFrom(updated);
      setRosterTravelers(rows);
      setBuiltRows(rows);
      setBaseRevision(updated.rosterRevision ?? 0);
      onUpdated(updated);
      setFeedback(
        signedWaivers
          ? 'Safety details saved to your trek manifest.'
          : 'Safety details & waiver saved to your trek manifest.',
      );
    } catch (err) {
      setStale(isRosterStale(err));
      setError(err instanceof Error ? err.message : 'Unable to save safety details.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleReload = async () => {
    setReloading(true);
    try {
      const fresh = await fetchBookingByReference(booking.publicReference, auth);
      const rows = rosterRowsFrom(fresh);
      setContactEdits({});
      setRosterTravelers(rows);
      setBuiltRows(rows);
      setBaseRevision(fresh.rosterRevision ?? 0);
      setStale(false);
      setError(null);
      onUpdated(fresh);
    } catch {
      setError(ROSTER_RELOAD_FAILED);
    } finally {
      setReloading(false);
    }
  };

  return (
    <section
      aria-labelledby="safety-waiver-heading"
      data-testid="traveler-safety-waiver-card"
      className="rounded-2xl border border-[#1E4635]/20 bg-white p-4 sm:p-6 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3 border-b border-stone-200/70 pb-3.5">
        <div className="min-w-0">
          <p className="font-label text-[11px] font-semibold uppercase tracking-wider text-[#1E4635]">
            Forest Check-Post Readiness
          </p>
          <h2
            id="safety-waiver-heading"
            className="font-headline text-xl font-semibold text-[#0B1F17]"
          >
            {signedWaivers ? 'Traveler Safety Details' : <>Traveler Safety &amp; Medical Waiver</>}
          </h2>
        </div>
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF2EE] text-[#1E4635]">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </span>
      </div>

      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="font-label text-xs font-medium text-[#0B1F17]">
              Emergency Contact Name
            </span>
            <input
              type="text"
              required
              value={emergencyName}
              onChange={(e) => setContactEdits({ ...contactEdits, name: e.target.value })}
              placeholder="e.g. Suresh Nair"
              className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 font-body text-[16px] text-[#0B1F17] focus:border-[#1E4635] focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-xs font-medium text-[#0B1F17]">
              Emergency Contact Phone
            </span>
            <input
              type="tel"
              required
              value={emergencyPhone}
              onChange={(e) => setContactEdits({ ...contactEdits, phone: e.target.value })}
              placeholder="+91 98765 43210"
              className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 font-mono text-[16px] text-[#0B1F17] focus:border-[#1E4635] focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-xs font-medium text-[#0B1F17]">
              Relationship to the lead traveller
            </span>
            <input
              type="text"
              required
              maxLength={40}
              value={emergencyRelationship}
              onChange={(e) => setContactEdits({ ...contactEdits, relationship: e.target.value })}
              placeholder="e.g. Mother, friend"
              className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 font-body text-[16px] text-[#0B1F17] focus:border-[#1E4635] focus:outline-none"
            />
          </label>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="font-label text-xs font-medium text-[#0B1F17]">Blood Group</span>
          <div role="group" aria-label="Blood Group" className="grid grid-cols-4 gap-2">
            {BLOOD_GROUPS.map((group) => {
              const selected = bloodGroup === group;
              return (
                <button
                  key={group}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setBloodGroup(selected ? null : group)}
                  className={
                    selected
                      ? 'min-h-[44px] rounded-xl border-2 border-[#1E4635] bg-[#1E4635] font-mono text-sm font-bold text-white transition-colors'
                      : 'min-h-[44px] rounded-xl border border-stone-300 bg-[#F6F3EC]/60 font-mono text-sm font-semibold text-[#0B1F17] hover:border-[#1E4635] transition-colors'
                  }
                >
                  {group}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex flex-col gap-1">
          <span className="font-label text-xs font-medium text-[#0B1F17]">
            Medical Notes / Allergies (Optional)
          </span>
          <textarea
            rows={2}
            value={medicalNotes}
            onChange={(e) => setMedicalNotes(e.target.value)}
            placeholder="Asthma, altitude sensitivity, allergies, or 'None'"
            className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 font-body text-[16px] text-[#0B1F17] focus:border-[#1E4635] focus:outline-none"
          />
        </label>

        {rosterTravelers.length > 0 && (
          <div className="flex flex-col gap-3 border-t border-stone-200/70 pt-3">
            <p className="font-label text-xs font-semibold uppercase tracking-wider text-[#1E4635]">
              Traveler &amp; Co-Traveler Group Roster ({rosterTravelers.length})
            </p>
            <div className="grid grid-cols-1 gap-3">
              {rosterTravelers.map((co, idx) => (
                <div
                  key={co.travelerId}
                  className="grid grid-cols-1 gap-3 rounded-xl border border-stone-200 bg-[#F6F3EC]/50 p-3.5 sm:grid-cols-2"
                >
                  <p className="font-label text-xs font-semibold text-[#0B1F17] sm:col-span-2">
                    {idx === 0 ? 'Lead Traveler (1)' : `Co-Traveler ${idx + 1}`}
                  </p>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-xs text-stone-600">Full Name</span>
                    <input
                      type="text"
                      required
                      value={co.fullName}
                      onChange={(e) =>
                        setRosterTravelers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, fullName: e.target.value } : item,
                          ),
                        )
                      }
                      className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 font-body text-[16px] text-[#0B1F17]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-xs text-stone-600">Phone Number</span>
                    <input
                      type="tel"
                      required={idx > 0}
                      value={co.phone}
                      onChange={(e) =>
                        setRosterTravelers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, phone: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="+91 98765 43210"
                      className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 font-mono text-[16px] text-[#0B1F17]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-xs text-stone-600">Date of Birth (DOB)</span>
                    <input
                      type="date"
                      value={co.dob}
                      onChange={(e) =>
                        setRosterTravelers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, dob: e.target.value } : item,
                          ),
                        )
                      }
                      className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 font-mono text-[16px] text-[#0B1F17]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-xs text-stone-600">Age</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={120}
                      value={co.age}
                      onChange={(e) =>
                        setRosterTravelers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, age: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="e.g. 27"
                      className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 font-mono text-[16px] text-[#0B1F17]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-xs text-stone-600">ID Proof Type</span>
                    <select
                      value={co.idProofType}
                      onChange={(e) =>
                        setRosterTravelers((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, idProofType: e.target.value as IdProofType | '' }
                              : item,
                          ),
                        )
                      }
                      className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 font-body text-[16px] text-[#0B1F17]"
                    >
                      <option value="">Select ID Proof</option>
                      {ID_PROOF_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-xs text-stone-600">ID Number</span>
                    <input
                      type="text"
                      value={co.idProofNumber}
                      onChange={(e) =>
                        setRosterTravelers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, idProofNumber: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="Aadhaar / PAN / DL number"
                      className="min-h-[44px] w-full rounded-xl border border-stone-300 bg-white px-3.5 font-mono text-[16px] text-[#0B1F17]"
                    />
                  </label>
                </div>
              ))}
            </div>
          </div>
        )}

        {!signedWaivers && (
          <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-stone-200 bg-[#F6F3EC]/70 p-3.5">
            <input
              type="checkbox"
              checked={waiverAccepted}
              onChange={(e) => setWaiverAccepted(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-stone-400 accent-[#1E4635]"
            />
            <span className="font-body text-sm leading-snug text-[#0B1F17]">
              I accept the <strong>Risk &amp; Indemnity Waiver</strong> and confirm all participants
              are medically fit for high-altitude / forest trekking.
            </span>
          </label>
        )}

        {feedback && (
          <p role="status" className="font-body text-sm font-medium text-[#1E4635]">
            {feedback}
          </p>
        )}
        {error && (
          <p role="alert" className="font-body text-sm font-medium text-rose-700">
            {error}
          </p>
        )}
        {stale && (
          <button
            type="button"
            onClick={() => void handleReload()}
            disabled={reloading}
            className="min-h-[44px] rounded-full border border-primary px-4 text-sm font-semibold text-primary disabled:opacity-50"
          >
            Reload latest
          </button>
        )}

        <button
          type="submit"
          disabled={isSaving}
          className="min-h-[48px] w-full rounded-xl bg-[#1E4635] px-5 font-label text-sm font-semibold text-white transition-colors hover:bg-[#0B1F17] disabled:opacity-60"
        >
          {isSaving
            ? 'Saving Safety Profile...'
            : signedWaivers
              ? 'Save Safety Details'
              : 'Save Safety & Waiver Details'}
        </button>
      </form>
    </section>
  );
}
