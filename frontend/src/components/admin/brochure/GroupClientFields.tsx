import { Plus } from 'lucide-react';
import {
  BROCHURE_AUDIENCES,
  BROCHURE_LIMITS,
  MAX_PRICE_TIERS,
  withAudience,
  type BrochureFormState,
  type BrochurePriceTierDraft,
} from '../../../utils/brochureForm';
import type { UploadCategory } from '../../../types/admin';
import { S3UploadField } from '../S3UploadField';

const LABEL = 'flex flex-col gap-1 font-label text-label-md text-admin-gray-900';
const INPUT =
  'min-h-[44px] w-full rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-body text-body-md text-admin-gray-900';
const ERROR = 'font-body text-body-sm text-error';
const LOGO_CATEGORY: UploadCategory = 'trip_gallery';

/** Who the brochure is for, their logo, and prices that depend on the group size. */
export function GroupClientFields({
  form,
  errors,
  getToken,
  onChange,
}: {
  form: BrochureFormState;
  errors: Partial<Record<string, string>>;
  getToken: () => Promise<string | null>;
  onChange: (next: BrochureFormState) => void;
}) {
  const setTiers = (priceTiers: BrochurePriceTierDraft[]) => onChange({ ...form, priceTiers });
  const setTier = (key: number, change: Partial<BrochurePriceTierDraft>) =>
    setTiers(form.priceTiers.map((tier) => (tier.key === key ? { ...tier, ...change } : tier)));
  const isGroup = form.audience !== 'retail';

  return (
    <>
      <fieldset className="flex flex-col gap-gutter-sm">
        <legend className="mb-gutter-xs font-label text-label-lg text-admin-gray-900">
          Who is this for?
        </legend>
        <div className="grid grid-cols-2 gap-2">
          {BROCHURE_AUDIENCES.map((option) => (
            <label
              key={option.value}
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-label text-label-md text-admin-gray-900 has-[:checked]:border-admin-green-700 has-[:checked]:bg-admin-gray-50"
            >
              <input
                type="radio"
                name="brochure-audience"
                checked={form.audience === option.value}
                onChange={() => onChange(withAudience(form, option.value))}
                className="h-4 w-4 accent-primary"
              />
              {option.label}
            </label>
          ))}
        </div>
        {isGroup && (
          <>
            <p className="font-body text-body-sm text-admin-gray-600">
              The cover says who it is for. Public departure dates are hidden and the booking button
              only opens the trip page, because groups book with your team.
            </p>
            <label className={LABEL}>
              Client logo link (optional)
              <input
                type="url"
                value={form.clientLogoUrl}
                maxLength={BROCHURE_LIMITS.maxCoverUrl}
                placeholder="https://"
                onChange={(e) => onChange({ ...form, clientLogoUrl: e.target.value })}
                aria-invalid={Boolean(errors.clientLogoUrl)}
                className={INPUT}
              />
            </label>
            <S3UploadField
              category={LOGO_CATEGORY}
              label="Upload the client's logo"
              getToken={getToken}
              onUploaded={(upload) => {
                if (upload.publicUrl) onChange({ ...form, clientLogoUrl: upload.publicUrl });
              }}
            />
          </>
        )}
        {errors.clientLogoUrl && <p className={ERROR}>{errors.clientLogoUrl}</p>}
      </fieldset>

      <fieldset className="flex flex-col gap-gutter-sm">
        <legend className="mb-gutter-xs font-label text-label-lg text-admin-gray-900">
          Prices by group size
        </legend>
        <p className="font-body text-body-sm text-admin-gray-600">
          Optional. With a group size below, the matching price sets the group total.
        </p>
        {form.priceTiers.map((tier, index) => (
          <div key={tier.key} className="grid grid-cols-[1fr_1fr_auto] items-end gap-gutter-xs">
            <label className={LABEL}>
              People from
              <input
                type="text"
                inputMode="numeric"
                value={tier.minPeople}
                aria-label={`Group price ${index + 1}: people from`}
                onChange={(e) => setTier(tier.key, { minPeople: e.target.value })}
                className={INPUT}
              />
            </label>
            <label className={LABEL}>
              ₹ per person
              <input
                type="text"
                inputMode="numeric"
                value={tier.priceInr}
                aria-label={`Group price ${index + 1}: rupees per person`}
                onChange={(e) => setTier(tier.key, { priceInr: e.target.value })}
                className={INPUT}
              />
            </label>
            <button
              type="button"
              aria-label={`Remove group price ${index + 1}`}
              onClick={() => setTiers(form.priceTiers.filter((row) => row.key !== tier.key))}
              className="min-h-[44px] rounded-md border border-admin-gray-200 px-gutter-sm font-label text-label-sm"
            >
              Remove
            </button>
          </div>
        ))}
        {errors.priceTiers && <p className={ERROR}>{errors.priceTiers}</p>}
        {form.priceTiers.length < MAX_PRICE_TIERS && (
          <button
            type="button"
            onClick={() =>
              setTiers([
                ...form.priceTiers,
                {
                  key: Math.max(0, ...form.priceTiers.map((tier) => tier.key)) + 1,
                  minPeople: '',
                  priceInr: '',
                },
              ])
            }
            className="inline-flex min-h-[44px] items-center gap-2 self-start rounded-md border border-admin-gray-200 px-gutter-sm font-label text-label-md text-admin-gray-900"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Add a group price
          </button>
        )}
      </fieldset>
    </>
  );
}
