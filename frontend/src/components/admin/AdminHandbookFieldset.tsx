import type { AdminSettingsPayload } from '../../types/admin';
import type { HandbookContact } from '../../types/brochure';
import {
  HANDBOOK_HEADING_FIELDS,
  MAX_HANDBOOK_CONTACTS,
  MAX_HANDBOOK_NOTES,
} from '../../utils/brochureBranding';

interface AdminHandbookFieldsetProps {
  draft: AdminSettingsPayload;
  onChange: (patch: Partial<AdminSettingsPayload>) => void;
}

const INPUT_CLASS =
  'min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-2 text-body-md';
const LABEL_CLASS = 'flex flex-col gap-1 font-label text-label-sm text-admin-gray-500';

/** Wording, safety notes and emergency numbers of the handbook confirmed travellers download. */
export function AdminHandbookFieldset({ draft, onChange }: AdminHandbookFieldsetProps) {
  const copy = draft.handbookCopy;
  if (!copy) return null;
  const patch = (next: Partial<typeof copy>) => onChange({ handbookCopy: { ...copy, ...next } });
  const patchContact = (index: number, next: Partial<HandbookContact>) =>
    patch({
      emergencyContacts: copy.emergencyContacts.map((row, i) =>
        i === index ? { ...row, ...next } : row,
      ),
    });
  const missingSafety = copy.safetyNotes.every((note) => !note.trim());
  const missingContacts = copy.emergencyContacts.length === 0;

  return (
    <details className="rounded-md border border-admin-gray-200 bg-white p-gutter-sm">
      <summary className="min-h-[36px] cursor-pointer font-label text-label-lg text-admin-gray-900">
        Travel handbook
      </summary>
      <div className="flex flex-col gap-4">
        <p className="font-body text-body-sm text-admin-gray-500">
          Confirmed travellers download this PDF from their booking page. Dates, pickup, day plan,
          stays and packing list come from the trip.
        </p>
        {(missingSafety || missingContacts) && (
          <p className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-sm text-amber-950">
            {missingSafety && missingContacts
              ? 'No safety notes or emergency contacts yet. The handbook leaves that section out until you add them.'
              : missingSafety
                ? 'No safety notes yet.'
                : 'No emergency contacts yet.'}
          </p>
        )}
        <label className={LABEL_CLASS}>
          Safety notes (one per line, up to {MAX_HANDBOOK_NOTES})
          <textarea
            rows={5}
            value={copy.safetyNotes.join('\n')}
            onChange={(e) => patch({ safetyNotes: e.target.value.split('\n') })}
            className={`${INPUT_CLASS} py-2`}
          />
        </label>

        <fieldset className="flex flex-col gap-2">
          <legend className="font-label text-label-sm text-admin-gray-500">
            Emergency contacts (up to {MAX_HANDBOOK_CONTACTS})
          </legend>
          {copy.emergencyContacts.map((contact, index) => (
            <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <input
                type="text"
                aria-label={`Emergency contact ${index + 1} name`}
                placeholder="Who this is"
                maxLength={60}
                value={contact.label}
                onChange={(e) => patchContact(index, { label: e.target.value })}
                className={INPUT_CLASS}
              />
              <input
                type="tel"
                aria-label={`Emergency contact ${index + 1} phone`}
                placeholder="Phone number"
                maxLength={32}
                value={contact.phone}
                onChange={(e) => patchContact(index, { phone: e.target.value })}
                className={INPUT_CLASS}
              />
              <button
                type="button"
                aria-label={`Remove emergency contact ${index + 1}`}
                onClick={() =>
                  patch({
                    emergencyContacts: copy.emergencyContacts.filter((_, i) => i !== index),
                  })
                }
                className="min-h-[44px] rounded-md border border-admin-gray-200 px-3 font-label text-label-sm text-admin-gray-900"
              >
                Remove
              </button>
            </div>
          ))}
          {copy.emergencyContacts.length < MAX_HANDBOOK_CONTACTS && (
            <button
              type="button"
              onClick={() =>
                patch({ emergencyContacts: [...copy.emergencyContacts, { label: '', phone: '' }] })
              }
              className="min-h-[44px] self-start rounded-md border border-admin-gray-200 px-3 font-label text-label-sm text-admin-gray-900"
            >
              Add emergency contact
            </button>
          )}
        </fieldset>

        <label className={LABEL_CLASS}>
          Opening message (optional)
          <textarea
            rows={3}
            maxLength={600}
            value={copy.intro}
            onChange={(e) => patch({ intro: e.target.value })}
            className={`${INPUT_CLASS} py-2`}
          />
        </label>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {HANDBOOK_HEADING_FIELDS.map(({ key, label, max }) => (
            <label key={key} className={LABEL_CLASS}>
              {label}
              <input
                type="text"
                maxLength={max}
                value={copy[key]}
                onChange={(e) => patch({ [key]: e.target.value })}
                className={INPUT_CLASS}
              />
            </label>
          ))}
        </div>
      </div>
    </details>
  );
}
