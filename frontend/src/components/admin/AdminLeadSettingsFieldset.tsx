import type { AdminSettingsPayload } from '../../types/admin';
import type { EnquiryPageCopy, SectionCopy } from '../../types/landing';

interface AdminLeadSettingsFieldsetProps {
  draft: AdminSettingsPayload;
  /** Whether a social webhook secret is already stored (the secret is never returned). */
  secretIsSet: boolean;
  onChange: (patch: Partial<AdminSettingsPayload>) => void;
}

const INPUT_CLASS =
  'min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 text-body-md';
const LABEL_CLASS = 'font-label text-label-sm text-on-surface-variant';
const GROUP_CLASS = 'flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant';

const ENQUIRY_FIELDS: [keyof EnquiryPageCopy, string, number][] = [
  ['heading', 'Heading', 120],
  ['subtitle', 'Supporting text', 300],
  ['submitLabel', 'Submit button', 40],
  ['successHeading', 'Success heading', 120],
  ['successMessage', 'Success message', 300],
  ['brochureCtaLabel', 'Brochure button', 60],
  ['whatsappCtaLabel', 'WhatsApp button', 60],
  ['whatsappMessage', 'WhatsApp message ({name} and {trip} are filled in)', 500],
];

const SECTION_FIELDS: [keyof SectionCopy, string, number][] = [
  ['storiesHeading', 'Traveller stories heading', 120],
  ['shareStoryLabel', 'Share-your-story button', 60],
  ['questionsHeading', 'Trek Q&A heading', 120],
  ['questionsSubtitle', 'Trek Q&A subtitle ({trip} is filled in)', 300],
  ['allTripsLabel', '"All trips" category pill', 40],
];

/**
 * Lead concierge popup, `/enquire` page copy, section labels, Google Sheets sync and the
 * ManyChat/Meta webhook secret. The copy blocks are always loaded from the API (defaults
 * included); `null` means the settings record has not loaded.
 */
export function AdminLeadSettingsFieldset({ draft, secretIsSet, onChange }: AdminLeadSettingsFieldsetProps) {
  const enquiry = draft.enquiryPage;
  const sections = draft.sectionCopy;
  const secret = draft.socialWebhookSecret;

  return (
    <fieldset data-testid="lead-settings-fieldset" className={GROUP_CLASS}>
      <legend className="font-label text-label-lg text-on-surface">Leads, Enquiries &amp; Sheets Sync</legend>

      <label className="inline-flex items-center gap-gutter-xs font-label text-label-md">
        <input
          type="checkbox"
          checked={draft.leadPopupEnabled ?? true}
          onChange={(e) => onChange({ leadPopupEnabled: e.target.checked })}
        />
        Show the lead concierge popup
      </label>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>Popup delay (seconds)</span>
          <input
            type="number"
            min={0}
            max={120}
            value={draft.leadPopupDelaySeconds ?? 6}
            onChange={(e) => onChange({ leadPopupDelaySeconds: Number(e.target.value) })}
            className={INPUT_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>Popup badge</span>
          <input
            type="text"
            maxLength={40}
            value={draft.leadPopupBadge ?? ''}
            onChange={(e) => onChange({ leadPopupBadge: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>Popup title</span>
          <input
            type="text"
            maxLength={120}
            value={draft.leadPopupTitle ?? ''}
            onChange={(e) => onChange({ leadPopupTitle: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>Popup button</span>
          <input
            type="text"
            maxLength={40}
            value={draft.leadPopupCtaLabel ?? ''}
            onChange={(e) => onChange({ leadPopupCtaLabel: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
        <label className="flex flex-col gap-1 md:col-span-2">
          <span className={LABEL_CLASS}>Popup supporting text</span>
          <input
            type="text"
            maxLength={300}
            value={draft.leadPopupSubtitle ?? ''}
            onChange={(e) => onChange({ leadPopupSubtitle: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
      </div>

      {enquiry && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
          <p className="md:col-span-2 font-label text-label-md text-on-surface">/enquire page</p>
          {ENQUIRY_FIELDS.map(([field, label, max]) => (
            <label key={field} className="flex flex-col gap-1">
              <span className={LABEL_CLASS}>{label}</span>
              <input
                type="text"
                maxLength={max}
                value={enquiry[field]}
                onChange={(e) => onChange({ enquiryPage: { ...enquiry, [field]: e.target.value } })}
                className={INPUT_CLASS}
              />
            </label>
          ))}
        </div>
      )}

      {sections && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
          <p className="md:col-span-2 font-label text-label-md text-on-surface">Section labels</p>
          {SECTION_FIELDS.map(([field, label, max]) => (
            <label key={field} className="flex flex-col gap-1">
              <span className={LABEL_CLASS}>{label}</span>
              <input
                type="text"
                maxLength={max}
                value={sections[field]}
                onChange={(e) => onChange({ sectionCopy: { ...sections, [field]: e.target.value } })}
                className={INPUT_CLASS}
              />
            </label>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-gutter-sm">
        <label className="inline-flex items-center gap-gutter-xs font-label text-label-md">
          <input
            type="checkbox"
            checked={draft.enableGoogleSheetsSync ?? false}
            onChange={(e) => onChange({ enableGoogleSheetsSync: e.target.checked })}
          />
          Copy new leads to Google Sheets
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>Google Apps Script web app URL</span>
          <input
            type="url"
            maxLength={500}
            placeholder="https://script.google.com/macros/s/…/exec"
            value={draft.googleSheetsWebhookUrl ?? ''}
            onChange={(e) => onChange({ googleSheetsWebhookUrl: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
      </div>

      <div className="flex flex-col gap-1">
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS}>
            Social DM webhook secret (ManyChat / Meta, sent as X-Webhook-Secret)
          </span>
          <input
            type="password"
            autoComplete="new-password"
            maxLength={128}
            placeholder={secretIsSet ? 'Stored. Type a new secret to replace it.' : 'Not set'}
            value={secret ?? ''}
            onChange={(e) => onChange({ socialWebhookSecret: e.target.value || undefined })}
            className={INPUT_CLASS}
          />
        </label>
        {secretIsSet && (
          <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm text-on-surface-variant">
            <input
              type="checkbox"
              checked={secret === ''}
              onChange={(e) => onChange({ socialWebhookSecret: e.target.checked ? '' : undefined })}
            />
            Remove the stored secret (the webhook will refuse all requests)
          </label>
        )}
      </div>
    </fieldset>
  );
}
