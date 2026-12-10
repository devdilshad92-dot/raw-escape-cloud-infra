import { useId, useState } from 'react';
import { downloadCustomBrochure } from '../../services/brochureApi';
import {
  BROCHURE_TEMPLATES,
  HIGHLIGHT_ICONS,
  type BrochureCoverLayout,
  type BrochureTheme,
  type HighlightIcon,
} from '../../types/brochure';
import {
  BROCHURE_SECTION_LABELS,
  CUSTOMIZER_LIMITS,
  EMPTY_CLIENT_QUOTE,
  EMPTY_HIGHLIGHT,
  EMPTY_HOTEL,
  buildClientQuoteRequest,
  type BrochureCustomizerDraft,
  type ClientQuoteDraft,
  type HighlightDraft,
  type HotelDraft,
} from '../../utils/brochureCustomizer';
import { saveBlob } from '../../utils/download';

interface TripBrochureCustomizerProps {
  draft: BrochureCustomizerDraft;
  onChange: (next: BrochureCustomizerDraft) => void;
  /** Slug of the saved trip; null while creating a new destination. */
  savedSlug: string | null;
  /** Whether this admin may render brochure PDFs (content or operations roles). */
  canGenerate: boolean;
  getToken: () => Promise<string | null>;
}

const INPUT_CLASS =
  'min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm';

const THEMES: { theme: BrochureTheme; key: string }[] = [
  { theme: 'EMERALD_EXPEDITION', key: 'emerald_expedition' },
  { theme: 'DESERT_ROYAL', key: 'desert_royal' },
  { theme: 'ALPINE_SNOW', key: 'alpine_snow' },
];

const COVER_LAYOUTS: { value: BrochureCoverLayout; label: string; hint: string }[] = [
  { value: 'EDITORIAL_COLLAGE', label: 'Editorial collage', hint: 'Duration and route banner with up to four gallery photos' },
  { value: 'FULL_BLEED', label: 'Full bleed', hint: 'One edge-to-edge photo with the route and Book Now' },
];

function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/**
 * Per-trip brochure settings (theme, cover, highlights, hotels, section toggles) plus
 * standard brochure and personalised client quote downloads.
 */
export function TripBrochureCustomizer({
  draft,
  onChange,
  savedSlug,
  canGenerate,
  getToken,
}: TripBrochureCustomizerProps) {
  const baseId = useId();
  const [quote, setQuote] = useState<ClientQuoteDraft>(EMPTY_CLIENT_QUOTE);
  const [busy, setBusy] = useState<'standard' | 'quote' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof BrochureCustomizerDraft>(key: K, value: BrochureCustomizerDraft[K]) =>
    onChange({ ...draft, [key]: value });
  const updateHighlight = (index: number, patch: Partial<HighlightDraft>) =>
    set('highlights', draft.highlights.map((h, i) => (i === index ? { ...h, ...patch } : h)));
  const updateHotel = (index: number, patch: Partial<HotelDraft>) =>
    set('hotels', draft.hotels.map((h, i) => (i === index ? { ...h, ...patch } : h)));

  const download = async (kind: 'standard' | 'quote') => {
    if (!savedSlug) return;
    setMessage(null);
    setError(null);
    let body = {};
    if (kind === 'quote') {
      const result = buildClientQuoteRequest(quote, todayIso());
      if (!result.ok) {
        setError(result.error);
        return;
      }
      body = result.value;
    }
    setBusy(kind);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      const file = await downloadCustomBrochure(token, savedSlug, body);
      saveBlob(file.blob, file.filename);
      setMessage(`Downloaded ${file.filename}.`);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Unable to generate the PDF.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <details
      data-testid="brochure-customizer"
      className="group rounded-md border border-outline-variant bg-surface-container-low"
    >
      <summary className="flex items-center justify-between gap-gutter-sm min-h-[48px] px-gutter-md cursor-pointer font-label text-label-lg text-on-surface">
        <span>Brochure &amp; PDF Customizer</span>
        <span aria-hidden="true" className="material-symbols-outlined transition-transform group-open:rotate-180">
          expand_more
        </span>
      </summary>

      <div className="flex flex-col gap-gutter-md p-gutter-md border-t border-outline-variant">
        <fieldset className="flex flex-col gap-gutter-xs">
          <legend className="font-label text-label-lg text-on-surface mb-1">Visual theme</legend>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-xs">
            {THEMES.map(({ theme, key }) => {
              const option = BROCHURE_TEMPLATES.find((t) => t.key === key);
              const selected = draft.theme === theme;
              return (
                <label
                  key={theme}
                  className={`flex flex-col gap-1 p-gutter-sm rounded-md border cursor-pointer ${
                    selected ? 'border-primary ring-2 ring-primary/30 bg-surface' : 'border-outline-variant bg-surface'
                  }`}
                >
                  <input
                    type="radio"
                    name={`${baseId}-theme`}
                    value={theme}
                    checked={selected}
                    onChange={() => set('theme', theme)}
                    className="sr-only"
                  />
                  <span className="flex gap-1" aria-hidden="true">
                    {option?.swatch.map((colour) => (
                      <span
                        key={colour}
                        className="w-5 h-5 rounded-sm border border-outline-variant"
                        style={{ background: colour }}
                      />
                    ))}
                  </span>
                  <span className="font-label text-label-lg text-on-surface">{option?.label ?? theme}</span>
                  <span className="font-body text-body-sm text-on-surface-variant">{option?.description}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-gutter-xs">
          <legend className="font-label text-label-lg text-on-surface mb-1">Cover layout</legend>
          <div className="flex flex-wrap gap-gutter-sm">
            {COVER_LAYOUTS.map((layout) => (
              <label key={layout.value} className="flex items-start gap-2 min-h-[44px] cursor-pointer">
                <input
                  type="radio"
                  name={`${baseId}-layout`}
                  value={layout.value}
                  checked={draft.coverLayout === layout.value}
                  onChange={() => set('coverLayout', layout.value)}
                  className="mt-1"
                />
                <span className="flex flex-col">
                  <span className="font-label text-label-lg text-on-surface">{layout.label}</span>
                  <span className="font-body text-body-sm text-on-surface-variant">{layout.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
          <label className="flex flex-col gap-1 font-label text-label-lg text-on-surface">
            Route label
            <input
              type="text"
              maxLength={CUSTOMIZER_LIMITS.maxRouteLabel}
              placeholder="Srinagar → Gulmarg → Pahalgam"
              value={draft.routeLabel}
              onChange={(e) => set('routeLabel', e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 font-label text-label-lg text-on-surface">
            Brochure tagline
            <input
              type="text"
              maxLength={CUSTOMIZER_LIMITS.maxTagline}
              placeholder="Defaults to the short description"
              value={draft.tagline}
              onChange={(e) => set('tagline', e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
        </div>

        <div role="group" aria-labelledby={`${baseId}-highlights`} className="flex flex-col gap-gutter-xs">
          <div className="flex items-center justify-between">
            <span id={`${baseId}-highlights`} className="font-label text-label-lg text-on-surface">
              Trip highlights ({draft.highlights.length}/{CUSTOMIZER_LIMITS.maxHighlights})
            </span>
            <button
              type="button"
              disabled={draft.highlights.length >= CUSTOMIZER_LIMITS.maxHighlights}
              onClick={() => set('highlights', [...draft.highlights, { ...EMPTY_HIGHLIGHT }])}
              className="font-mono text-mono-sm text-primary hover:underline disabled:opacity-40"
            >
              + Add Highlight
            </button>
          </div>
          {draft.highlights.map((row, idx) => (
            <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-gutter-xs">
              <select
                aria-label={`Highlight ${idx + 1} icon`}
                value={row.icon}
                onChange={(e) => updateHighlight(idx, { icon: e.target.value as HighlightIcon })}
                className={`md:col-span-3 ${INPUT_CLASS}`}
              >
                {HIGHLIGHT_ICONS.map((icon) => (
                  <option key={icon} value={icon}>
                    {icon}
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label={`Highlight ${idx + 1} label`}
                placeholder="Label (e.g. Max Altitude)"
                maxLength={CUSTOMIZER_LIMITS.maxHighlightLabel}
                value={row.label}
                onChange={(e) => updateHighlight(idx, { label: e.target.value })}
                className={`md:col-span-4 ${INPUT_CLASS}`}
              />
              <input
                type="text"
                aria-label={`Highlight ${idx + 1} value`}
                placeholder="Value (e.g. 12,500 ft)"
                maxLength={CUSTOMIZER_LIMITS.maxHighlightValue}
                value={row.value}
                onChange={(e) => updateHighlight(idx, { value: e.target.value })}
                className={`md:col-span-4 ${INPUT_CLASS}`}
              />
              <button
                type="button"
                onClick={() => set('highlights', draft.highlights.filter((_, i) => i !== idx))}
                className="md:col-span-1 min-h-[38px] font-mono text-mono-sm text-error"
              >
                Remove
              </button>
            </div>
          ))}
        </div>

        <div role="group" aria-labelledby={`${baseId}-hotels`} className="flex flex-col gap-gutter-xs">
          <div className="flex items-center justify-between">
            <span id={`${baseId}-hotels`} className="font-label text-label-lg text-on-surface">
              Hotels &amp; stays
            </span>
            <button
              type="button"
              disabled={draft.hotels.length >= CUSTOMIZER_LIMITS.maxHotels}
              onClick={() => set('hotels', [...draft.hotels, { ...EMPTY_HOTEL }])}
              className="font-mono text-mono-sm text-primary hover:underline disabled:opacity-40"
            >
              + Add Hotel
            </button>
          </div>
          {draft.hotels.map((row, idx) => (
            <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-gutter-xs">
              <input
                type="text"
                aria-label={`Hotel ${idx + 1} city`}
                placeholder="City"
                maxLength={CUSTOMIZER_LIMITS.maxHotelCity}
                value={row.city}
                onChange={(e) => updateHotel(idx, { city: e.target.value })}
                className={`md:col-span-3 ${INPUT_CLASS}`}
              />
              <input
                type="number"
                min={0}
                max={CUSTOMIZER_LIMITS.maxHotelNights}
                step={1}
                aria-label={`Hotel ${idx + 1} nights`}
                placeholder="Nights"
                value={row.nightsText}
                onChange={(e) => updateHotel(idx, { nightsText: e.target.value })}
                className={`md:col-span-2 ${INPUT_CLASS}`}
              />
              <input
                type="text"
                aria-label={`Hotel ${idx + 1} property name`}
                placeholder="Property name"
                maxLength={CUSTOMIZER_LIMITS.maxHotelName}
                value={row.propertyName}
                onChange={(e) => updateHotel(idx, { propertyName: e.target.value })}
                className={`md:col-span-4 ${INPUT_CLASS}`}
              />
              <input
                type="text"
                aria-label={`Hotel ${idx + 1} room basis`}
                placeholder="Room basis"
                maxLength={CUSTOMIZER_LIMITS.maxRoomBasis}
                value={row.roomBasis}
                onChange={(e) => updateHotel(idx, { roomBasis: e.target.value })}
                className={`md:col-span-2 ${INPUT_CLASS}`}
              />
              <button
                type="button"
                onClick={() => set('hotels', draft.hotels.filter((_, i) => i !== idx))}
                className="md:col-span-1 min-h-[38px] font-mono text-mono-sm text-error"
              >
                Remove
              </button>
            </div>
          ))}
        </div>

        <fieldset className="flex flex-col gap-gutter-xs">
          <legend className="font-label text-label-lg text-on-surface mb-1">Brochure sections</legend>
          <p className="font-body text-body-sm text-on-surface-variant">
            The packing checklist uses this trip&apos;s Packing List field. Terms and the
            cancellation policy come from Site Settings unless this trip has its own policy.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-gutter-md">
            {BROCHURE_SECTION_LABELS.map(({ key, label }) => (
              <label key={key} className="flex items-center gap-2 min-h-[40px] cursor-pointer font-body text-body-md">
                <input
                  type="checkbox"
                  checked={draft.sections[key]}
                  onChange={(e) => set('sections', { ...draft.sections, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        {canGenerate && (
          <div className="flex flex-col gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
            {savedSlug ? (
              <p className="font-body text-body-sm text-on-surface-variant">
                PDFs use the saved settings. Save this destination first to include your latest
                changes.
              </p>
            ) : (
              <p className="font-body text-body-sm text-on-surface-variant">
                Save the destination to generate brochure PDFs.
              </p>
            )}
            <button
              type="button"
              disabled={!savedSlug || busy !== null}
              onClick={() => void download('standard')}
              className="self-start min-h-[44px] px-gutter-md rounded-md border border-primary text-primary font-label text-label-lg hover:bg-primary/5 disabled:opacity-50"
            >
              {busy === 'standard' ? 'Generating…' : 'Preview Standard Brochure PDF'}
            </button>

            <fieldset className="flex flex-col gap-gutter-xs p-gutter-sm rounded-md bg-surface">
              <legend className="font-label text-label-lg text-on-surface px-1">Personalised client quote</legend>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-gutter-xs">
                <label className="flex flex-col gap-1 font-body text-body-sm">
                  Client name
                  <input
                    type="text"
                    value={quote.clientName}
                    onChange={(e) => setQuote((q) => ({ ...q, clientName: e.target.value }))}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1 font-body text-body-sm">
                  Group size
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={quote.groupSize}
                    onChange={(e) => setQuote((q) => ({ ...q, groupSize: e.target.value }))}
                    className={INPUT_CLASS}
                  />
                </label>
                <label className="flex flex-col gap-1 font-body text-body-sm">
                  Custom price per person (₹)
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={quote.customPriceInr}
                    onChange={(e) => setQuote((q) => ({ ...q, customPriceInr: e.target.value }))}
                    className={`${INPUT_CLASS} tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1 font-body text-body-sm">
                  Valid until
                  <input
                    type="date"
                    min={todayIso()}
                    value={quote.validUntil}
                    onChange={(e) => setQuote((q) => ({ ...q, validUntil: e.target.value }))}
                    className={INPUT_CLASS}
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={!savedSlug || busy !== null}
                onClick={() => void download('quote')}
                className="self-start min-h-[44px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-50"
              >
                {busy === 'quote' ? 'Generating…' : 'Generate Personalized Client Quote PDF'}
              </button>
            </fieldset>

            <div aria-live="polite" className="min-h-[1.25rem]">
              {message && <p className="font-body text-body-sm text-primary">{message}</p>}
              {error && (
                <p role="alert" className="font-body text-body-sm text-error">
                  {error}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
