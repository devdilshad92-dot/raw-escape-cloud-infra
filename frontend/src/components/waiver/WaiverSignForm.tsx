import { useId, useRef, useState, type FormEvent } from 'react';
import type { WaiverSignInput, WaiverText, WaiverTraveler } from '../../types/waiver';
import { isValidPhone } from '../../utils/departureHub';
import { isUnder18, MIN_POINTS, pointCount } from '../../utils/waiver';
import { SignaturePad } from './SignaturePad';

const INPUT =
  'min-h-[44px] w-full rounded-lg border border-outline-variant bg-surface px-3 font-body text-[16px] text-on-surface';
const LABEL = 'font-label text-label-md text-on-surface';

interface WaiverSignFormProps {
  waiver: WaiverText;
  traveler: WaiverTraveler;
  /** YYYY-MM-DD; decides who counts as under 18. */
  trekStart: string;
  onSign: (input: WaiverSignInput) => Promise<void>;
  onClose: () => void;
}

/** Read, agree and sign for one traveller. Used by customers and on a leader's phone. */
export function WaiverSignForm({
  waiver,
  traveler,
  trekStart,
  onSign,
  onClose,
}: WaiverSignFormProps) {
  const id = useId();
  const [birthDate, setBirthDate] = useState('');
  const [guardian, setGuardian] = useState({
    name: '',
    relationship: '',
    phone: '',
  });
  const [kind, setKind] = useState<'DRAWN' | 'TYPED'>('DRAWN');
  const [strokes, setStrokes] = useState<number[][]>([]);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);

  const needsBirthDate = traveler.isMinor === null;
  const isMinor = traveler.isMinor ?? (birthDate ? isUnder18(birthDate, trekStart) : false);
  const signerName = isMinor ? guardian.name.trim() : traveler.fullName;

  const problem = (): string | null => {
    if (needsBirthDate && !birthDate) return `Enter ${traveler.fullName}'s date of birth.`;
    if (isMinor) {
      if (signerName.length < 2) return "Enter the parent or guardian's name.";
      if (guardian.relationship.trim().length < 2) return 'Enter how they are related.';
      if (!isValidPhone(guardian.phone)) return "Enter the guardian's phone number.";
    }
    if (!agreed) return 'Tick the box to agree to the waiver.';
    if (kind === 'DRAWN' && pointCount(strokes) < MIN_POINTS) {
      return 'Draw a signature, or choose “Type name”.';
    }
    return null;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving.current) return;
    const found = problem();
    setError(found);
    if (found) return;
    saving.current = true;
    setIsSaving(true);
    try {
      await onSign({
        waiverId: waiver.id,
        agreed: true,
        signerName,
        signatureKind: kind,
        strokes: kind === 'DRAWN' ? strokes : [],
        dateOfBirth: needsBirthDate ? birthDate : null,
        guardianRelationship: isMinor ? guardian.relationship.trim() : null,
        guardianPhone: isMinor ? guardian.phone.trim() : null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save the signature.');
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={`Waiver for ${traveler.fullName}`}
      className="flex flex-col gap-4 border-t border-outline-variant pt-4"
    >
      <div
        role="region"
        aria-labelledby={`${id}-title`}
        tabIndex={0}
        className="max-h-72 overflow-y-auto whitespace-pre-line break-words rounded-xl border border-outline-variant bg-surface p-3 font-body text-body-md text-on-surface"
      >
        <h4 id={`${id}-title`} className="mb-2 font-semibold">
          {waiver.title}
        </h4>
        {waiver.body}
        {isMinor && (
          <>
            <h5 className="mb-1 mt-4 font-semibold">Parent or guardian consent</h5>
            {waiver.guardianStatement}
          </>
        )}
      </div>

      {needsBirthDate && (
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Date of birth of {traveler.fullName}</span>
          <input
            type="date"
            value={birthDate}
            onChange={(e) => setBirthDate(e.target.value)}
            className={INPUT}
          />
        </label>
      )}

      {isMinor ? (
        <fieldset className="flex flex-col gap-3">
          <legend className={`${LABEL} mb-2`}>
            {traveler.fullName} is under 18, so a parent or guardian signs
          </legend>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>Parent or guardian&apos;s full name</span>
            <input
              type="text"
              maxLength={150}
              autoComplete="off"
              value={guardian.name}
              onChange={(e) => setGuardian({ ...guardian, name: e.target.value })}
              className={INPUT}
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Relationship</span>
              <input
                type="text"
                maxLength={40}
                placeholder="e.g. Mother"
                autoComplete="off"
                value={guardian.relationship}
                onChange={(e) => setGuardian({ ...guardian, relationship: e.target.value })}
                className={INPUT}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={LABEL}>Phone</span>
              <input
                type="tel"
                maxLength={32}
                autoComplete="off"
                value={guardian.phone}
                onChange={(e) => setGuardian({ ...guardian, phone: e.target.value })}
                className={INPUT}
              />
            </label>
          </div>
        </fieldset>
      ) : (
        <p className="font-body text-body-md text-on-surface-variant">
          Signing as <strong className="text-on-surface">{traveler.fullName}</strong>. Only{' '}
          {traveler.fullName} may sign here.
        </p>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className={`${LABEL} mb-2`}>Signature</legend>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ['DRAWN', 'Draw'],
              ['TYPED', 'Type name'],
            ] as const
          ).map(([value, text]) => (
            <button
              key={value}
              type="button"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
              className={`min-h-[44px] rounded-lg border font-label text-label-lg ${
                kind === value
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-outline-variant bg-surface text-on-surface'
              }`}
            >
              {text}
            </button>
          ))}
        </div>
        {kind === 'DRAWN' ? (
          <SignaturePad
            strokes={strokes}
            onChange={setStrokes}
            label={`Signature of ${signerName || 'the guardian'}`}
          />
        ) : (
          <p className="rounded-xl border border-outline-variant bg-surface p-3 font-body text-body-md text-on-surface-variant">
            <span className="block break-words text-2xl italic text-on-surface">
              {signerName || 'Enter the name above'}
            </span>
            This typed name will be your signature.
          </p>
        )}
      </fieldset>

      <label className="studio-raw flex min-h-[44px] cursor-pointer items-start gap-3 font-body text-body-md text-on-surface">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-[#1E4635]"
        />
        I have read this waiver and I agree to it
        {isMinor ? ` for ${traveler.fullName}` : ''}.
      </label>

      {error && (
        <p role="alert" className="font-body text-body-md text-error">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="submit"
          disabled={isSaving}
          className="min-h-[48px] rounded-lg bg-primary px-6 font-label text-label-lg text-on-primary disabled:opacity-60"
        >
          {isSaving ? 'Saving…' : 'Sign waiver'}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[48px] rounded-lg border border-outline-variant px-6 font-label text-label-lg text-on-surface"
        >
          Not now
        </button>
      </div>
    </form>
  );
}
