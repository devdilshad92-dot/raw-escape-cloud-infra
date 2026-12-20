import { useId } from 'react';
import type { AdminSettingsPayload } from '../../types/admin';
import {
  BROCHURE_COPY_FIELDS,
  MAX_BROCHURE_PHONES,
  MAX_WATERMARK_OPACITY,
} from '../../utils/brochureBranding';
import { AdminHandbookFieldset } from './AdminHandbookFieldset';

interface AdminBrochureBrandingFieldsetProps {
  draft: AdminSettingsPayload;
  onChange: (patch: Partial<AdminSettingsPayload>) => void;
}

const INPUT_CLASS =
  'min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-3 text-base sm:text-body-md';
const LABEL_CLASS = 'flex flex-col gap-1 font-label text-label-sm text-admin-gray-500';

/** Lines are kept as typed (blank lines included) until saved, so Enter works while editing. */
const toLines = (text: string) => text.split('\n');
const fromLines = (lines: string[] | undefined | null) => (lines ?? []).join('\n');

/** Terms, cancellation policy, contacts and watermark printed on every trip brochure. */
export function AdminBrochureBrandingFieldset({ draft, onChange }: AdminBrochureBrandingFieldsetProps) {
  const id = useId();
  const policy = draft.brochureCancellationPolicy ?? { intro: '', items: [] };
  const opacity = draft.brochureWatermarkOpacity ?? 0.06;

  return (
    <fieldset
      aria-labelledby={`${id}-legend`}
      className="flex flex-col gap-gutter-sm"
    >
      <legend id={`${id}-legend`} className="font-headline text-title-md text-admin-gray-900">
        Brochure Branding
      </legend>
      <p className="font-body text-body-sm text-admin-gray-500">
        Printed on every trip brochure and client quote. A trip&apos;s own cancellation policy
        replaces the one below on that trip&apos;s brochure.
      </p>

      <label className={LABEL_CLASS}>
        Terms &amp; conditions (one per line)
        <textarea
          rows={5}
          value={fromLines(draft.brochureTermsAndConditions)}
          onChange={(e) => onChange({ brochureTermsAndConditions: toLines(e.target.value) })}
          className={`${INPUT_CLASS} py-2`}
        />
      </label>

      <label className={LABEL_CLASS}>
        Cancellation policy introduction
        <textarea
          rows={2}
          maxLength={600}
          value={policy.intro}
          onChange={(e) =>
            onChange({ brochureCancellationPolicy: { ...policy, intro: e.target.value } })
          }
          className={`${INPUT_CLASS} py-2`}
        />
      </label>
      <label className={LABEL_CLASS}>
        Cancellation policy points (one per line)
        <textarea
          rows={4}
          value={fromLines(policy.items)}
          onChange={(e) =>
            onChange({ brochureCancellationPolicy: { ...policy, items: toLines(e.target.value) } })
          }
          className={`${INPUT_CLASS} py-2`}
        />
      </label>

      {draft.brochureCopy && (
        <details className="rounded-md border border-admin-gray-200 bg-white p-gutter-sm">
          <summary className="min-h-[36px] cursor-pointer font-label text-label-lg text-admin-gray-900">
            Raw Escape Signature headings
          </summary>
          <p className="mb-2 font-body text-body-sm text-admin-gray-500">
            Clear a heading and save to go back to the standard wording.
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {BROCHURE_COPY_FIELDS.map(({ key, label, max }) => (
              <label key={key} className={LABEL_CLASS}>
                {label}
                <input
                  type="text"
                  maxLength={max}
                  value={draft.brochureCopy?.[key] ?? ''}
                  onChange={(e) =>
                    draft.brochureCopy &&
                    onChange({ brochureCopy: { ...draft.brochureCopy, [key]: e.target.value } })
                  }
                  className={INPUT_CLASS}
                />
              </label>
            ))}
          </div>
        </details>
      )}

      <AdminHandbookFieldset draft={draft} onChange={onChange} />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className={LABEL_CLASS}>
          Brochure phone numbers (one per line, up to {MAX_BROCHURE_PHONES})
          <textarea
            rows={2}
            value={fromLines(draft.brochurePhones)}
            onChange={(e) => onChange({ brochurePhones: toLines(e.target.value) })}
            className={`${INPUT_CLASS} py-2`}
          />
        </label>
        <label className={LABEL_CLASS}>
          Brochure email
          <input
            type="email"
            maxLength={255}
            value={draft.brochureEmail ?? ''}
            onChange={(e) => onChange({ brochureEmail: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Brochure website
          <input
            type="url"
            maxLength={255}
            placeholder="https://"
            value={draft.brochureWebsite ?? ''}
            onChange={(e) => onChange({ brochureWebsite: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
      </div>
      <p className="font-body text-body-sm text-admin-gray-500">
        Blank phone, email or website fields fall back to the contact details above.
      </p>

      <label className={LABEL_CLASS}>
        Watermark opacity: <span className="tabular-nums">{Math.round(opacity * 100)}%</span>
        <input
          type="range"
          min={0}
          max={MAX_WATERMARK_OPACITY}
          step={0.01}
          value={opacity}
          onChange={(e) => onChange({ brochureWatermarkOpacity: Number(e.target.value) })}
          className="accent-primary max-w-xs"
        />
      </label>
    </fieldset>
  );
}
