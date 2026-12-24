import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import {
  checkAdminBrochure,
  downloadAdminBrochure,
  fetchAdminBrochurePreview,
} from '../../services/brochureApi';
import { SURFACE_ENTER_TRANSITION } from '../../styles/motion';
import type { AdminTrip } from '../../types/admin';
import {
  BROCHURE_TEMPLATES,
  LUXURY_ACCENT_PRESETS,
  type BrochureCheckResponse,
  type BrochureCoverLayout,
  type BrochureDraft,
  type BrochureExportProfile,
  type BrochureTemplateKey,
  type ItineraryDensity,
} from '../../types/brochure';
import {
  BROCHURE_LIMITS,
  BROCHURE_SECTION_TOGGLES,
  SAVED_SECTION_TOGGLE_COUNT,
  type BrochureFormState,
  brochureFormFromRequest,
  buildBrochureRequest,
  initialBrochureForm,
} from '../../utils/brochureForm';
import { saveBlob } from '../../utils/download';
import { BrochureTemplatePicker } from '../brochure/BrochureTemplatePicker';
import { CloseIcon } from '../common/Icons';
import { BrochurePresetsBar } from './BrochurePresetsBar';
import { BrochureChecks } from './brochure/BrochureChecks';
import { BrochureLinksPanel } from './brochure/BrochureLinksPanel';
import { GroupClientFields } from './brochure/GroupClientFields';
import { BrochureDraftsBar } from './brochure/BrochureDraftsBar';
import { PhotoQualityList } from './brochure/PhotoQualityList';
import { FocalPointEditor } from './FocalPointEditor';
import { PrintPreview, type RenderedPrintPreview } from './brochure/PrintPreview';
import { SectionOrderField } from './brochure/SectionOrderField';
import { S3UploadField } from './S3UploadField';
import { paneClass, type StudioPane } from '../../utils/studioPane';
import { StudioPaneSwitch, StudioSubTabs, StudioTabPanel, type SubTab } from './StudioControls';

export const PREVIEW_DEBOUNCE_MS = 500;
/** CSS width of the A4 preview document (210mm at 96dpi, plus page margins). */
const PREVIEW_DOCUMENT_WIDTH = 860;

interface BrochureStudioModalProps {
  trip: AdminTrip | null;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  /** CMS "Top Pick" edition (`featuredBrochureTemplate`, lower-cased) and badge label. */
  featuredTemplate?: BrochureTemplateKey | null;
  featuredBadgeLabel?: string | null;
}

const COVER_LAYOUTS: { value: BrochureCoverLayout; label: string }[] = [
  { value: 'FULL_BLEED', label: 'Full bleed' },
  { value: 'EDITORIAL_COLLAGE', label: 'Editorial collage' },
];
/** Signature draws the same two saved layouts in its own way. */
const SIGNATURE_COVER_LAYOUTS: typeof COVER_LAYOUTS = [
  { value: 'FULL_BLEED', label: 'Cinematic' },
  { value: 'EDITORIAL_COLLAGE', label: 'Editorial' },
];
const DENSITIES: { value: ItineraryDensity; label: string }[] = [
  { value: 'auto', label: 'Automatic (by number of days)' },
  { value: 'editorial', label: 'Spacious, with photos' },
  { value: 'compact', label: 'Compact, for long trips' },
];

const EXPORT_PROFILES: { value: BrochureExportProfile; label: string }[] = [
  { value: 'whatsapp', label: 'WhatsApp (smallest)' },
  { value: 'standard', label: 'Standard' },
  { value: 'print', label: 'Print (largest)' },
];

type PreviewMode = 'live' | 'print';

/** Common phone viewport (CSS px) clients use to open the shared brochure. */
const PHONE_PREVIEW_WIDTH = 390;
const PHONE_PREVIEW_HEIGHT = 844;
/** Room kept around the phone frame inside the preview pane. */
const PHONE_FRAME_INSET = 24;

export type PreviewDevice = 'desktop' | 'phone';
const PREVIEW_DEVICES: { value: PreviewDevice; label: string; hint: string }[] = [
  { value: 'desktop', label: 'Desktop', hint: 'Full page width' },
  { value: 'phone', label: 'Phone', hint: `Phone screen, ${PHONE_PREVIEW_WIDTH} px wide` },
];

type StudioTab = 'design' | 'client' | 'pages' | 'check';
const STUDIO_TABS: SubTab<StudioTab>[] = [
  { key: 'design', label: 'Design' },
  { key: 'client', label: 'Client and dates' },
  { key: 'pages', label: 'Pages' },
  { key: 'check', label: 'Check and export' },
];
const DESIGN_FIELDS = new Set([
  'coverTagline',
  'routeLabel',
  'watermarkOpacity',
  'accentColorHex',
  'coverImageUrl',
]);

const DEFAULT_WATERMARK_OPACITY = 0.06;

const inputClass =
  'w-full min-h-[40px] px-gutter-sm rounded-md border border-admin-gray-200 bg-white font-body text-body-md text-admin-gray-900 focus:outline-none focus:ring-2 focus:ring-admin-green-600';
const labelClass = 'flex flex-col gap-1 font-label text-label-md text-admin-gray-900';
const errorClass = 'font-body text-body-sm text-error';

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * Brochure Customizer Studio: pick a template, apply quote overrides and section toggles,
 * watch a live preview, and download the PDF. Work is kept only when saved as a draft.
 */
export function BrochureStudioModal({
  trip,
  getToken,
  onClose,
  featuredTemplate,
  featuredBadgeLabel,
}: BrochureStudioModalProps) {
  return (
    <AnimatePresence>
      {trip ? (
        <div className="fixed inset-0 z-50">
          <BrochureStudioDialog
            key={trip.id}
            trip={trip}
            getToken={getToken}
            onClose={onClose}
            featuredTemplate={featuredTemplate ?? null}
            featuredBadgeLabel={featuredBadgeLabel ?? null}
          />
        </div>
      ) : null}
    </AnimatePresence>
  );
}

function BrochureStudioDialog({
  trip,
  getToken,
  onClose,
  featuredTemplate,
  featuredBadgeLabel,
}: {
  trip: AdminTrip;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  featuredTemplate: BrochureTemplateKey | null;
  featuredBadgeLabel: string | null;
}) {
  const titleId = useId();
  const tabsId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<BrochureFormState>(() => initialBrochureForm(trip));
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<BrochureCheckResponse | null>(null);
  const [checkedKey, setCheckedKey] = useState<string | null>(null);
  const [isCheckLoading, setIsCheckLoading] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>('live');
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>('desktop');
  const [renderedPrintPreview, setRenderedPrintPreview] = useState<RenderedPrintPreview | null>(
    null,
  );
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const nextBatchKey = useRef(1);
  const [pane, setPane] = useState<StudioPane>('editor');
  const [tab, setTab] = useState<StudioTab>('design');
  const [draft, setDraft] = useState<BrochureDraft | null>(null);
  // The request as it was last saved or opened; null when this is not a draft yet.
  const [savedKey, setSavedKey] = useState<string | null>(null);
  // Keep the latest token getter without re-running the preview effect when its identity changes.
  const getTokenRef = useRef(getToken);
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);

  const result = useMemo(() => buildBrochureRequest(form), [form]);
  const errors = result.ok ? {} : result.errors;
  const requestKey = result.ok ? JSON.stringify(result.request) : null;
  const template = BROCHURE_TEMPLATES.find((t) => t.key === form.template) ?? BROCHURE_TEMPLATES[0];

  const isDirty = draft !== null && requestKey !== savedKey;
  const errorTabs = [
    ...new Set(
      Object.keys(errors).map((key): StudioTab => (DESIGN_FIELDS.has(key) ? 'design' : 'client')),
    ),
  ];

  const showTab = (next: StudioTab) => {
    setTab(next);
    if (formRef.current) formRef.current.scrollTop = 0;
  };

  const openDraft = (next: BrochureDraft, preview?: BrochureDraft['config']) => {
    const nextForm = brochureFormFromRequest(trip, preview ?? next.config);
    const nextResult = buildBrochureRequest(nextForm);
    setForm(nextForm);
    setDraft(next);
    setSavedKey(!preview && nextResult.ok ? JSON.stringify(nextResult.request) : null);
    setDownloadMessage(null);
  };

  const requestClose = () => {
    if (isDirty && !window.confirm('Close the studio and lose the changes you have not saved?')) {
      return;
    }
    onClose();
  };
  useEscapeKey(true, requestClose);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!requestKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsPreviewLoading(true);
      setIsCheckLoading(true);
      const token = await getTokenRef.current().catch(() => null);
      if (controller.signal.aborted) return;
      if (!token) {
        setPreviewError('Your session has ended. Sign in again.');
        setIsPreviewLoading(false);
        setIsCheckLoading(false);
        return;
      }
      const parsedRequest = JSON.parse(requestKey);

      const previewTask = fetchAdminBrochurePreview(
        token,
        trip.id,
        parsedRequest,
        controller.signal,
      )
        .then((html) => {
          if (controller.signal.aborted) return;
          setPreviewHtml(html);
          setPreviewError(null);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setPreviewError(errorMessage(err, 'Unable to render the preview.'));
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsPreviewLoading(false);
        });

      const checkTask = checkAdminBrochure(token, trip.id, parsedRequest, controller.signal)
        .then((response) => {
          if (controller.signal.aborted) return;
          setCheckResult(response);
          setCheckedKey(requestKey);
          setCheckError(null);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setCheckResult(null);
          setCheckError(errorMessage(err, 'Unable to check the brochure.'));
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsCheckLoading(false);
        });

      await Promise.all([previewTask, checkTask]);
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [requestKey, trip.id]);

  const blockingIssues = useMemo(
    () => (checkResult ? checkResult.issues.filter((i) => i.severity === 'blocking') : []),
    [checkResult],
  );
  const hasBlockingIssues = Boolean(checkResult && !checkResult.canExport);

  const update = <K extends keyof BrochureFormState>(key: K, value: BrochureFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setDownloadMessage(null);
  };

  // A crop chosen for one photo means nothing on another.
  const setCover = (url: string) => {
    setForm((current) => ({ ...current, coverImageUrl: url, coverFocalPoint: null }));
    setDownloadMessage(null);
  };
  const coverPreview =
    form.coverImageUrl.trim() && !errors.coverImageUrl
      ? form.coverImageUrl.trim()
      : trip.coverImageUrl;

  const handleDownload = async () => {
    if (!result.ok || hasBlockingIssues) return;
    if (checkedKey !== requestKey) {
      // Clicked before the delayed check caught up with the last edit.
      const token = await getToken();
      const fresh = token
        ? await checkAdminBrochure(token, trip.id, result.request).catch(() => null)
        : null;
      if (fresh) {
        setCheckResult(fresh);
        setCheckedKey(requestKey);
        if (!fresh.canExport) return;
      }
    }
    if (renderedPrintPreview && requestKey && renderedPrintPreview.requestKey === requestKey) {
      saveBlob(renderedPrintPreview.blob, renderedPrintPreview.filename);
      setDownloadError(null);
      setDownloadMessage(`Downloaded ${renderedPrintPreview.filename}.`);
      return;
    }
    setIsDownloading(true);
    setDownloadError(null);
    setDownloadMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      const file = await downloadAdminBrochure(token, trip.id, result.request);
      saveBlob(file.blob, file.filename);
      setDownloadMessage(`Downloaded ${file.filename}.`);
    } catch (err) {
      setDownloadError(errorMessage(err, 'Unable to generate the PDF.'));
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={SURFACE_ENTER_TRANSITION}
      className="flex h-[100dvh] w-full flex-col overflow-hidden bg-white text-admin-gray-900"
    >
      <header className="flex items-center justify-between gap-gutter-md border-b border-admin-gray-200 bg-white/85 backdrop-blur-md px-3.5 sm:px-gutter-lg py-3 sm:py-gutter-md">
        <div className="flex flex-col">
          <h2 id={titleId} className="font-headline text-title-lg text-admin-gray-900">
            Brochure Studio
          </h2>
          <p className="font-body text-body-sm text-admin-gray-500">
            {trip.title}
            {draft && ` · ${draft.name}${isDirty ? ' (not saved)' : ''}`}
            {!trip.isPublished && ' · Trip not published (booking link and QR are left out)'}
          </p>
        </div>
        <button
          ref={closeRef}
          type="button"
          aria-label="Close brochure studio"
          onClick={requestClose}
          className="inline-flex shrink-0 items-center justify-center w-11 h-11 rounded-full bg-admin-gray-50 hover:bg-admin-gray-100 transition-colors"
        >
          <CloseIcon className="w-5 h-5" />
        </button>
      </header>

      <StudioPaneSwitch value={pane} onChange={setPane} hideFrom="lg" className="border-b border-admin-gray-200" />

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
        <form
          ref={formRef}
          aria-label="Brochure options"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void handleDownload();
          }}
          className={`${paneClass('editor', pane, 'lg')} min-h-0 scroll-pt-20 scroll-pb-28 overflow-y-auto lg:border-r border-admin-gray-200 px-3.5 sm:px-gutter-lg flex-col gap-gutter-md ${pane === 'editor' ? 'flex' : ''}`}
        >
          <div className="sticky top-0 z-10 -mx-3.5 shrink-0 bg-white px-3.5 py-2 sm:-mx-gutter-lg sm:px-gutter-lg">
            <StudioSubTabs
              label="Studio steps"
              tabs={STUDIO_TABS}
              value={tab}
              onChange={showTab}
              idBase={tabsId}
            />
          </div>

          <StudioTabPanel idBase={tabsId} tabKey="design" active={tab === 'design'}>
          <BrochureDraftsBar
            tripId={trip.id}
            request={result.ok ? result.request : null}
            getToken={getToken}
            current={draft}
            isDirty={isDirty}
            onOpen={openDraft}
            onSaved={(saved) => {
              setDraft(saved);
              setSavedKey(requestKey);
            }}
            onDeleted={() => setDraft(null)}
          />

          <BrochurePresetsBar
            form={form}
            getToken={getToken}
            onApply={(next) => setForm(next)}
          />

          <BrochureTemplatePicker
            value={form.template}
            onChange={(key) => update('template', key)}
            featured={featuredTemplate}
            badgeLabel={featuredBadgeLabel}
            compact
          />

          <fieldset className="flex flex-col gap-gutter-sm">
            <legend className="font-label text-label-lg text-admin-gray-900 mb-gutter-xs">
              Layout &amp; typography
            </legend>
            {!template.magazine && !template.signature && (
              <p className="font-body text-body-sm text-admin-gray-500">
                Classic editions use their own cover, so the cover layout, cover copy and
                watermark apply to the magazine templates only.
              </p>
            )}
            <div role="group" aria-label="Cover layout" className="grid grid-cols-2 gap-1 rounded-full border border-admin-gray-200 bg-admin-gray-50 p-1">
              {(template.signature ? SIGNATURE_COVER_LAYOUTS : COVER_LAYOUTS).map((layout) => (
                <button
                  key={layout.value}
                  type="button"
                  aria-pressed={form.coverLayout === layout.value}
                  onClick={() => update('coverLayout', layout.value)}
                  className={`min-h-[36px] rounded-full font-label text-label-sm transition-colors ${
                    form.coverLayout === layout.value
                      ? 'bg-admin-green-700 text-white'
                      : 'text-admin-gray-900 hover:bg-admin-gray-100'
                  }`}
                >
                  {layout.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              <label className={labelClass}>
                Cover tagline
                <input
                  type="text"
                  value={form.coverTagline}
                  maxLength={BROCHURE_LIMITS.maxCoverCopy}
                  placeholder={trip.brochureTagline || 'Uses the saved tagline'}
                  onChange={(e) => update('coverTagline', e.target.value)}
                  aria-invalid={Boolean(errors.coverTagline)}
                  className={inputClass}
                />
              </label>
              <label className={labelClass}>
                Cover route
                <input
                  type="text"
                  value={form.routeLabel}
                  maxLength={BROCHURE_LIMITS.maxCoverCopy}
                  placeholder={trip.routeLabel || trip.locationSummary}
                  onChange={(e) => update('routeLabel', e.target.value)}
                  aria-invalid={Boolean(errors.routeLabel)}
                  className={inputClass}
                />
              </label>
            </div>
            {template.signature && (
              <label className={labelClass}>
                Itinerary layout
                <select
                  value={form.itineraryDensity}
                  onChange={(e) => update('itineraryDensity', e.target.value as ItineraryDensity)}
                  className={inputClass}
                >
                  {DENSITIES.map((density) => (
                    <option key={density.value} value={density.value}>
                      {density.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {errors.coverTagline && <p className={errorClass}>{errors.coverTagline}</p>}
            {errors.routeLabel && <p className={errorClass}>{errors.routeLabel}</p>}

            <div role="group" aria-label="Accent presets" className="flex flex-wrap gap-1.5">
              {LUXURY_ACCENT_PRESETS.map((preset) => {
                const active = form.accentColorHex.toUpperCase() === preset.hex;
                return (
                  <button
                    key={preset.hex}
                    type="button"
                    title={preset.label}
                    aria-label={`Accent ${preset.label}`}
                    aria-pressed={active}
                    onClick={() => update('accentColorHex', preset.hex)}
                    className={`w-8 h-8 rounded-full border-2 transition-transform hover:scale-105 ${
                      active ? 'border-admin-green-700 ring-2 ring-admin-green-600/30' : 'border-white shadow-[0_0_0_1px_rgb(0_0_0/0.12)]'
                    }`}
                    style={{ background: preset.hex }}
                  />
                );
              })}
            </div>
            <div className="flex items-end gap-gutter-sm">
              <label className={`${labelClass} flex-1`}>
                Accent colour
                <input
                  type="text"
                  value={form.accentColorHex}
                  placeholder={template.defaultAccent}
                  onChange={(e) => update('accentColorHex', e.target.value)}
                  aria-invalid={Boolean(errors.accentColorHex)}
                  className={inputClass}
                />
              </label>
              <input
                type="color"
                aria-label="Pick accent colour"
                value={
                  /^#[0-9A-Fa-f]{6}$/.test(form.accentColorHex)
                    ? form.accentColorHex
                    : template.defaultAccent
                }
                onChange={(e) => update('accentColorHex', e.target.value.toUpperCase())}
                className="w-12 h-10 rounded border border-admin-gray-200 bg-white"
              />
              {form.accentColorHex && (
                <button
                  type="button"
                  onClick={() => update('accentColorHex', '')}
                  className="min-h-[40px] px-gutter-sm rounded-md border border-admin-gray-200 font-label text-label-sm"
                >
                  Reset
                </button>
              )}
            </div>
            {errors.accentColorHex && <p className={errorClass}>{errors.accentColorHex}</p>}

            {!template.signature && (
              <div className="flex flex-col gap-gutter-xs p-gutter-sm rounded-md border border-admin-gray-200 bg-admin-gray-50">
                <label className="flex items-center justify-between gap-gutter-sm font-label text-label-md text-admin-gray-900 min-h-[36px]">
                  Logo watermark
                  <input
                    type="checkbox"
                    role="switch"
                    checked={form.showWatermark}
                    onChange={(e) => update('showWatermark', e.target.checked)}
                    className="w-5 h-5 accent-primary"
                  />
                </label>
                {form.showWatermark && (
                  <label className={labelClass}>
                    <span>
                      Watermark opacity:{' '}
                      <span className="tabular-nums">
                        {form.watermarkOpacity === null
                          ? 'site default'
                          : `${Math.round(form.watermarkOpacity * 100)}%`}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={BROCHURE_LIMITS.maxWatermarkOpacity}
                      step={0.01}
                      value={form.watermarkOpacity ?? DEFAULT_WATERMARK_OPACITY}
                      onChange={(e) => update('watermarkOpacity', Number(e.target.value))}
                      className="accent-primary"
                    />
                  </label>
                )}
              </div>
            )}

            <label className={labelClass}>
              Cover image URL (optional)
              <input
                type="url"
                value={form.coverImageUrl}
                placeholder="Uses the trip cover when empty"
                maxLength={BROCHURE_LIMITS.maxCoverUrl}
                onChange={(e) => setCover(e.target.value)}
                aria-invalid={Boolean(errors.coverImageUrl)}
                className={inputClass}
              />
            </label>
            {errors.coverImageUrl && <p className={errorClass}>{errors.coverImageUrl}</p>}
            <S3UploadField
              category="trip_cover"
              label="Upload a cover image"
              getToken={getToken}
              onUploaded={(upload) => {
                if (upload.publicUrl) setCover(upload.publicUrl);
              }}
            />
            {coverPreview && (
              <details className="rounded-md border border-admin-gray-200 bg-admin-gray-50 p-gutter-sm">
                <summary className="min-h-[36px] cursor-pointer font-label text-label-md text-admin-gray-900">
                  Cover crop for this document
                </summary>
                <p className="mb-2 font-body text-body-sm text-admin-gray-500">
                  Click or drag to the part of the photo that must stay visible. To change it
                  everywhere, set it in the Media Library instead.
                </p>
                <FocalPointEditor
                  src={coverPreview}
                  value={form.coverFocalPoint}
                  onChange={(point) => update('coverFocalPoint', point)}
                  resetLabel="Use the saved crop"
                />
              </details>
            )}
          </fieldset>

          </StudioTabPanel>

          <StudioTabPanel idBase={tabsId} tabKey="client" active={tab === 'client'}>
          <GroupClientFields
            form={form}
            errors={errors}
            getToken={getToken}
            onChange={(next) => {
              setForm(next);
              setDownloadMessage(null);
            }}
          />

          <fieldset className="flex flex-col gap-gutter-sm">
            <legend className="font-label text-label-lg text-admin-gray-900 mb-gutter-xs">
              Client quotation
            </legend>
            <p className="font-body text-body-sm text-admin-gray-500">
              Fill any of these to print a personalised VIP quotation, ready to share on WhatsApp.
            </p>
            <label className={labelClass}>
              Client name
              <input
                type="text"
                value={form.preparedFor}
                maxLength={BROCHURE_LIMITS.maxPreparedFor}
                placeholder="Group or client name"
                onChange={(e) => update('preparedFor', e.target.value)}
                className={inputClass}
              />
            </label>
            {errors.preparedFor && <p className={errorClass}>{errors.preparedFor}</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              <label className={labelClass}>
                Custom quote price (₹ per person)
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.customPriceInr}
                  placeholder={String(trip.basePriceInr)}
                  onChange={(e) => update('customPriceInr', e.target.value)}
                  aria-invalid={Boolean(errors.customPriceInr)}
                  className={inputClass}
                />
              </label>
              <label className={labelClass}>
                Struck-through price (₹)
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.customOriginalPriceInr}
                  onChange={(e) => update('customOriginalPriceInr', e.target.value)}
                  aria-invalid={Boolean(errors.customOriginalPriceInr)}
                  className={inputClass}
                />
              </label>
            </div>
            {errors.customPriceInr && <p className={errorClass}>{errors.customPriceInr}</p>}
            {errors.customOriginalPriceInr && (
              <p className={errorClass}>{errors.customOriginalPriceInr}</p>
            )}
            <div className="grid grid-cols-2 gap-gutter-sm">
              <label className={labelClass}>
                Group size
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.groupSize}
                  placeholder="Adds a group total"
                  onChange={(e) => update('groupSize', e.target.value)}
                  aria-invalid={Boolean(errors.groupSize)}
                  className={inputClass}
                />
              </label>
              <label className={labelClass}>
                Offer valid until
                <input
                  type="date"
                  value={form.quoteValidUntil}
                  onChange={(e) => update('quoteValidUntil', e.target.value)}
                  aria-invalid={Boolean(errors.quoteValidUntil)}
                  className={inputClass}
                />
              </label>
            </div>
            {errors.groupSize && <p className={errorClass}>{errors.groupSize}</p>}
            {errors.quoteValidUntil && <p className={errorClass}>{errors.quoteValidUntil}</p>}
            <label className={labelClass}>
              Note to the client
              <textarea
                value={form.customNote}
                rows={3}
                maxLength={BROCHURE_LIMITS.maxNote}
                onChange={(e) => update('customNote', e.target.value)}
                className={`${inputClass} py-gutter-xs`}
              />
            </label>
            {errors.customNote && <p className={errorClass}>{errors.customNote}</p>}
          </fieldset>

          <fieldset className="flex flex-col gap-gutter-sm">
            <legend className="font-label text-label-lg text-admin-gray-900 mb-gutter-xs">
              Proposed departures
            </legend>
            <p className="font-body text-body-sm text-admin-gray-500">
              Leave empty to list the live published batches with seat availability.
            </p>
            {form.batchDates.map((row, index) => (
              <div key={row.key} className="grid grid-cols-[1fr_1fr_auto] gap-gutter-xs items-end">
                <label className={labelClass}>
                  Start
                  <input
                    type="date"
                    value={row.startDate}
                    onChange={(e) =>
                      update(
                        'batchDates',
                        form.batchDates.map((r) =>
                          r.key === row.key ? { ...r, startDate: e.target.value } : r,
                        ),
                      )
                    }
                    className={inputClass}
                  />
                </label>
                <label className={labelClass}>
                  End
                  <input
                    type="date"
                    value={row.endDate}
                    onChange={(e) =>
                      update(
                        'batchDates',
                        form.batchDates.map((r) =>
                          r.key === row.key ? { ...r, endDate: e.target.value } : r,
                        ),
                      )
                    }
                    className={inputClass}
                  />
                </label>
                <button
                  type="button"
                  aria-label={`Remove departure ${index + 1}`}
                  onClick={() =>
                    update(
                      'batchDates',
                      form.batchDates.filter((r) => r.key !== row.key),
                    )
                  }
                  className="min-h-[40px] px-gutter-sm rounded-md border border-admin-gray-200 font-label text-label-sm"
                >
                  Remove
                </button>
                <label className={`${labelClass} col-span-3`}>
                  Label (optional)
                  <input
                    type="text"
                    value={row.label}
                    maxLength={BROCHURE_LIMITS.maxBatchLabel}
                    onChange={(e) =>
                      update(
                        'batchDates',
                        form.batchDates.map((r) =>
                          r.key === row.key ? { ...r, label: e.target.value } : r,
                        ),
                      )
                    }
                    className={inputClass}
                  />
                </label>
              </div>
            ))}
            {errors.batchDates && <p className={errorClass}>{errors.batchDates}</p>}
            {form.batchDates.length < BROCHURE_LIMITS.maxBatchDates && (
              <button
                type="button"
                onClick={() => {
                  const key = nextBatchKey.current++;
                  update('batchDates', [
                    ...form.batchDates,
                    { key, startDate: '', endDate: '', label: '' },
                  ]);
                }}
                className="self-start min-h-[40px] px-gutter-sm rounded-md border border-admin-gray-200 font-label text-label-sm"
              >
                Add departure
              </button>
            )}
          </fieldset>

          <BrochureLinksPanel
            tripId={trip.id}
            request={result.ok ? result.request : null}
            getToken={getToken}
          />

          </StudioTabPanel>

          <StudioTabPanel idBase={tabsId} tabKey="pages" active={tab === 'pages'}>
          <fieldset className="flex flex-col gap-gutter-xs">
            <legend className="font-label text-label-lg text-admin-gray-900 mb-gutter-xs">
              Section visibility
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-gutter-md">
              {BROCHURE_SECTION_TOGGLES.map((toggle, index) => (
                <label
                  key={toggle.key}
                  className={`flex items-center justify-between gap-gutter-sm font-body text-body-md min-h-[40px] border-b border-admin-gray-200/60 ${
                    index === SAVED_SECTION_TOGGLE_COUNT ? 'sm:col-span-2 mt-gutter-xs pt-gutter-xs border-t' : ''
                  }`}
                >
                  {toggle.label}
                  <input
                    type="checkbox"
                    role="switch"
                    checked={form.toggles[toggle.key]}
                    onChange={(e) =>
                      update('toggles', { ...form.toggles, [toggle.key]: e.target.checked })
                    }
                    className="w-5 h-5 accent-primary shrink-0"
                  />
                </label>
              ))}
            </div>
          </fieldset>

          {template.signature ? (
            <SectionOrderField
              order={form.sectionOrder}
              onChange={(order) => update('sectionOrder', order)}
            />
          ) : (
            <p className="font-body text-body-sm text-admin-gray-500">
              Page order can be changed in the Signature design. The other designs keep their own
              order.
            </p>
          )}
          </StudioTabPanel>

          <StudioTabPanel idBase={tabsId} tabKey="check" active={tab === 'check'}>
          <BrochureChecks
            issues={checkResult ? checkResult.issues : null}
            error={checkError}
            isLoading={isCheckLoading}
          />
          <PhotoQualityList photos={checkResult?.images ?? []} />

          <fieldset className="flex flex-col gap-1.5">
            <legend className="font-label text-label-sm text-admin-gray-900">
              Export size
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {EXPORT_PROFILES.map((profile) => {
                const selected = form.exportProfile === profile.value;
                return (
                  <label
                    key={profile.value}
                    className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border px-2.5 font-body text-body-sm transition-colors ${
                      selected
                        ? 'border-admin-green-700 bg-admin-green-50 text-admin-green-900'
                        : 'border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="exportProfile"
                      value={profile.value}
                      checked={selected}
                      onChange={() => update('exportProfile', profile.value)}
                      className="h-4 w-4 accent-primary shrink-0"
                    />
                    <span>{profile.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          </StudioTabPanel>

          <div className="sticky bottom-0 -mx-3.5 sm:-mx-gutter-lg mt-auto px-3.5 sm:px-gutter-lg py-gutter-md bg-white/95 backdrop-blur-md border-t border-admin-gray-200 flex flex-col gap-gutter-sm">
            <button
              type="submit"
              disabled={!result.ok || hasBlockingIssues || isDownloading}
              className="min-h-[48px] w-full rounded-md bg-admin-green-700 text-white font-label text-label-lg disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isDownloading ? 'Generating PDF…' : 'Download PDF'}
            </button>
            {hasBlockingIssues && (
              <p role="alert" className={errorClass}>
                Download disabled: {blockingIssues.map((i) => i.message).join(' ')}
              </p>
            )}
            {!result.ok && (
              <p className={errorClass}>
                Fix the highlighted fields to update the preview:{' '}
                {errorTabs.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => showTab(key)}
                    className="mr-2 min-h-[32px] font-semibold underline underline-offset-4"
                  >
                    {STUDIO_TABS.find((item) => item.key === key)?.label}
                  </button>
                ))}
              </p>
            )}
            <div aria-live="polite">
              {downloadMessage && (
                <p className="font-body text-body-sm text-admin-gray-900">{downloadMessage}</p>
              )}
              {downloadError && (
                <p role="alert" className={errorClass}>
                  {downloadError}
                </p>
              )}
            </div>
          </div>
        </form>

        <section
          aria-label="Brochure preview"
          aria-busy={previewMode === 'live' ? isPreviewLoading : undefined}
          className={`${paneClass('preview', pane, 'lg')} min-h-0 bg-admin-gray-100 flex-col ${pane === 'preview' ? 'flex' : ''}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-admin-gray-200 bg-white font-label text-label-sm text-admin-gray-500">
            <div
              role="group"
              aria-label="Preview mode"
              className="inline-flex rounded-lg border border-admin-gray-200 bg-admin-gray-50 p-1 gap-1"
            >
              <button
                type="button"
                aria-pressed={previewMode === 'live'}
                onClick={() => setPreviewMode('live')}
                className={`min-h-[44px] rounded-md px-3 font-label text-label-sm transition-colors ${
                  previewMode === 'live'
                    ? 'bg-admin-green-700 text-white'
                    : 'text-admin-gray-900 hover:bg-admin-gray-100'
                }`}
              >
                Live preview
              </button>
              <button
                type="button"
                aria-pressed={previewMode === 'print'}
                onClick={() => setPreviewMode('print')}
                className={`min-h-[44px] rounded-md px-3 font-label text-label-sm transition-colors ${
                  previewMode === 'print'
                    ? 'bg-admin-green-700 text-white'
                    : 'text-admin-gray-900 hover:bg-admin-gray-100'
                }`}
              >
                Print preview
              </button>
            </div>
            {previewMode === 'live' && (
              <div className="flex items-center gap-2">
                <span aria-live="polite">{isPreviewLoading ? 'Updating…' : ''}</span>
                <div
                  role="group"
                  aria-label="Preview device"
                  className="inline-flex rounded-lg border border-admin-gray-200 bg-admin-gray-50 p-1 gap-1"
                >
                  {PREVIEW_DEVICES.map((device) => {
                    const selected = previewDevice === device.value;
                    return (
                      <button
                        key={device.value}
                        type="button"
                        aria-pressed={selected}
                        title={device.hint}
                        onClick={() => setPreviewDevice(device.value)}
                        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3 font-label text-label-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-600 ${
                          selected
                            ? 'bg-admin-green-700 text-white'
                            : 'text-admin-gray-900 hover:bg-admin-gray-100'
                        }`}
                      >
                        <DeviceIcon device={device.value} />
                        {device.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <div className={previewMode === 'live' ? 'flex flex-1 min-h-0 flex-col' : 'hidden'}>
            {previewError && (
              <p role="alert" className="m-gutter-md px-gutter-md py-gutter-sm rounded-md bg-error-container text-on-error-container font-body text-body-sm">
                {previewError}
              </p>
            )}
            <ScaledPreview
              html={previewHtml}
              hasError={Boolean(previewError)}
              device={previewDevice}
            />
          </div>
          <div className={previewMode === 'print' ? 'flex flex-1 min-h-0 flex-col' : 'hidden'}>
            <PrintPreview
              tripId={trip.id}
              requestKey={requestKey}
              request={result.ok ? result.request : null}
              getToken={getToken}
              isActive={previewMode === 'print'}
              rendered={renderedPrintPreview}
              onRendered={setRenderedPrintPreview}
            />
          </div>
        </section>
      </div>
    </motion.div>
  );
}

function DeviceIcon({ device }: { device: PreviewDevice }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4 shrink-0"
    >
      {device === 'phone' ? (
        <>
          <rect x="7" y="2.5" width="10" height="19" rx="2" />
          <path d="M11 18.5h2" />
        </>
      ) : (
        <>
          <rect x="3" y="4" width="18" height="12" rx="1.5" />
          <path d="M8 20h8M12 16v4" />
        </>
      )}
    </svg>
  );
}

/**
 * Sandboxed iframe (no scripts, no same-origin access) scaled to fit the preview pane,
 * or to the width of a phone screen so staff see how small the page reads for a client.
 */
function ScaledPreview({
  html,
  hasError,
  device,
}: {
  html: string | null;
  hasError: boolean;
  device: PreviewDevice;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0) setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const isPhone = device === 'phone';
  const frameWidth = size
    ? Math.max(1, Math.min(PHONE_PREVIEW_WIDTH, size.width - PHONE_FRAME_INSET * 2))
    : PHONE_PREVIEW_WIDTH;
  const frameHeight =
    size && size.height > 0
      ? Math.max(1, Math.min(PHONE_PREVIEW_HEIGHT, size.height - PHONE_FRAME_INSET * 2))
      : PHONE_PREVIEW_HEIGHT;
  const scale = isPhone
    ? frameWidth / PREVIEW_DOCUMENT_WIDTH
    : size
      ? Math.min(1, size.width / PREVIEW_DOCUMENT_WIDTH)
      : 0.6;

  const frame = html ? (
    <iframe
      title={isPhone ? 'Brochure preview on a phone screen' : 'Brochure preview'}
      sandbox=""
      srcDoc={html}
      style={{
        width: PREVIEW_DOCUMENT_WIDTH,
        height: isPhone ? frameHeight / scale : `${100 / scale}%`,
        transform: `scale(${scale})`,
        transformOrigin: '0 0',
      }}
      className="absolute top-0 left-0 border-0 bg-white"
    />
  ) : null;

  return (
    <div
      ref={containerRef}
      data-preview-device={device}
      className={`relative flex-1 min-h-[20rem] overflow-hidden ${
        isPhone ? 'flex items-center justify-center' : ''
      }`}
    >
      {!html ? (
        hasError ? null : (
          <p className="p-gutter-lg font-body text-body-md text-admin-gray-500">
            Preparing preview…
          </p>
        )
      ) : isPhone ? (
        <figure className="m-0 flex flex-col items-center gap-2">
          <div
            data-testid="phone-preview-frame"
            className="relative box-content overflow-hidden rounded-[1.75rem] border-[6px] border-admin-gray-900 bg-white shadow-xl"
            style={{ width: frameWidth, height: frameHeight }}
          >
            {frame}
          </div>
          <figcaption className="sr-only">
            Phone screen, {PHONE_PREVIEW_WIDTH} pixels wide. Scroll inside the frame to read
            every page.
          </figcaption>
        </figure>
      ) : (
        frame
      )}
    </div>
  );
}
