import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { downloadAdminBrochure, fetchAdminBrochurePreview } from '../../services/brochureApi';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import type { AdminTrip } from '../../types/admin';
import { BROCHURE_TEMPLATES } from '../../types/brochure';
import {
  BROCHURE_LIMITS,
  BROCHURE_SECTION_TOGGLES,
  type BrochureFormState,
  buildBrochureRequest,
  initialBrochureForm,
} from '../../utils/brochureForm';
import { saveBlob } from '../../utils/download';
import { CloseIcon } from '../common/Icons';
import { S3UploadField } from './S3UploadField';

export const PREVIEW_DEBOUNCE_MS = 500;
/** CSS width of the A4 preview document (210mm at 96dpi, plus page margins). */
const PREVIEW_DOCUMENT_WIDTH = 860;

interface BrochureStudioModalProps {
  trip: AdminTrip | null;
  getToken: () => Promise<string | null>;
  onClose: () => void;
}

const inputClass =
  'w-full min-h-[40px] px-gutter-sm rounded-md border border-outline-variant bg-surface font-body text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary';
const labelClass = 'flex flex-col gap-1 font-label text-label-md text-on-surface';
const errorClass = 'font-body text-body-sm text-error';

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * Brochure Customizer Studio: pick a template, apply quote overrides and section toggles,
 * watch a live preview, and download the PDF. Nothing entered here is saved.
 */
export function BrochureStudioModal({ trip, getToken, onClose }: BrochureStudioModalProps) {
  useEscapeKey(Boolean(trip), onClose);

  return (
    <AnimatePresence>
      {trip ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-gutter-sm md:p-gutter-lg">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_EXIT_TRANSITION}
            onClick={onClose}
            className="fixed inset-0 bg-primary/40"
            aria-hidden="true"
          />
          <BrochureStudioDialog key={trip.id} trip={trip} getToken={getToken} onClose={onClose} />
        </div>
      ) : null}
    </AnimatePresence>
  );
}

function BrochureStudioDialog({
  trip,
  getToken,
  onClose,
}: {
  trip: AdminTrip;
  getToken: () => Promise<string | null>;
  onClose: () => void;
}) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [form, setForm] = useState<BrochureFormState>(() => initialBrochureForm(trip));
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const nextBatchKey = useRef(1);
  // Keep the latest token getter without re-running the preview effect when its identity changes.
  const getTokenRef = useRef(getToken);
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);

  const result = useMemo(() => buildBrochureRequest(form), [form]);
  const errors = result.ok ? {} : result.errors;
  const requestKey = result.ok ? JSON.stringify(result.request) : null;
  const template = BROCHURE_TEMPLATES.find((t) => t.key === form.template) ?? BROCHURE_TEMPLATES[0];

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!requestKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsPreviewLoading(true);
      try {
        const token = await getTokenRef.current();
        if (!token) throw new Error('Your session has ended. Sign in again.');
        const html = await fetchAdminBrochurePreview(
          token,
          trip.id,
          JSON.parse(requestKey),
          controller.signal,
        );
        setPreviewHtml(html);
        setPreviewError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setPreviewError(errorMessage(err, 'Unable to render the preview.'));
      } finally {
        if (!controller.signal.aborted) setIsPreviewLoading(false);
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [requestKey, trip.id]);

  const update = <K extends keyof BrochureFormState>(key: K, value: BrochureFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setDownloadMessage(null);
  };

  const handleDownload = async () => {
    if (!result.ok) return;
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
      initial={{ opacity: 0, scale: 0.98, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98, y: 8 }}
      transition={SURFACE_ENTER_TRANSITION}
      className="relative z-10 w-full max-w-7xl h-[92dvh] bg-surface text-on-surface border border-outline-variant rounded-xl shadow-xl flex flex-col overflow-hidden"
    >
      <header className="flex items-center justify-between gap-gutter-md border-b border-outline-variant px-3.5 sm:px-gutter-lg py-3 sm:py-gutter-md">
        <div className="flex flex-col">
          <h2 id={titleId} className="font-headline text-title-lg text-on-surface">
            Brochure Studio
          </h2>
          <p className="font-body text-body-sm text-on-surface-variant">
            {trip.title}
            {!trip.isPublished && ' · Draft (the QR code links to a page customers cannot see yet)'}
          </p>
        </div>
        <button
          ref={closeRef}
          type="button"
          aria-label="Close brochure studio"
          onClick={onClose}
          className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface-container-low hover:bg-surface-container transition-colors"
        >
          <CloseIcon className="w-5 h-5" />
        </button>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <form
          aria-label="Brochure options"
          onSubmit={(event) => {
            event.preventDefault();
            void handleDownload();
          }}
          className="min-h-0 overflow-y-auto border-b lg:border-b-0 lg:border-r border-outline-variant px-3.5 sm:px-gutter-lg py-gutter-md flex flex-col gap-gutter-lg"
        >
          <fieldset className="flex flex-col gap-gutter-sm">
            <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">Template</legend>
            <div className="grid grid-cols-1 gap-gutter-sm">
              {BROCHURE_TEMPLATES.map((option) => {
                const selected = option.key === form.template;
                return (
                  <label
                    key={option.key}
                    className={`flex items-start gap-gutter-sm p-gutter-sm rounded-lg border cursor-pointer transition-colors ${
                      selected
                        ? 'border-primary bg-primary-container/40'
                        : 'border-outline-variant hover:bg-surface-container-low'
                    }`}
                  >
                    <input
                      type="radio"
                      name="brochure-template"
                      value={option.key}
                      checked={selected}
                      onChange={() => update('template', option.key)}
                      className="mt-1"
                    />
                    <span
                      aria-hidden="true"
                      className="shrink-0 w-12 h-14 rounded border border-outline-variant flex flex-col overflow-hidden"
                      style={{ background: option.swatch[0] }}
                    >
                      <span className="h-1/2" style={{ background: option.swatch[1] }} />
                      <span className="m-1 h-1 w-6" style={{ background: option.swatch[2] }} />
                    </span>
                    <span className="flex flex-col">
                      <span className="font-label text-label-lg">{option.label}</span>
                      <span className="font-body text-body-sm text-on-surface-variant">
                        {option.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-gutter-sm">
            <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">Look</legend>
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
                className="w-12 h-10 rounded border border-outline-variant bg-surface"
              />
              {form.accentColorHex && (
                <button
                  type="button"
                  onClick={() => update('accentColorHex', '')}
                  className="min-h-[40px] px-gutter-sm rounded-md border border-outline-variant font-label text-label-sm"
                >
                  Reset
                </button>
              )}
            </div>
            {errors.accentColorHex && <p className={errorClass}>{errors.accentColorHex}</p>}

            <label className={labelClass}>
              Cover image URL (optional)
              <input
                type="url"
                value={form.coverImageUrl}
                placeholder="Uses the trip cover when empty"
                maxLength={BROCHURE_LIMITS.maxCoverUrl}
                onChange={(e) => update('coverImageUrl', e.target.value)}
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
                if (upload.publicUrl) update('coverImageUrl', upload.publicUrl);
              }}
            />
          </fieldset>

          <fieldset className="flex flex-col gap-gutter-sm">
            <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">
              Personalised quote
            </legend>
            <label className={labelClass}>
              Prepared for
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
                Quoted price (₹ per person)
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
            {errors.groupSize && <p className={errorClass}>{errors.groupSize}</p>}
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
            <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">
              Proposed departures
            </legend>
            <p className="font-body text-body-sm text-on-surface-variant">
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
                  className="min-h-[40px] px-gutter-sm rounded-md border border-outline-variant font-label text-label-sm"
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
                className="self-start min-h-[40px] px-gutter-sm rounded-md border border-outline-variant font-label text-label-sm"
              >
                Add departure
              </button>
            )}
          </fieldset>

          <fieldset className="flex flex-col gap-gutter-xs">
            <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">Sections</legend>
            {BROCHURE_SECTION_TOGGLES.map((toggle) => (
              <label
                key={toggle.key}
                className="flex items-center gap-gutter-sm font-body text-body-md min-h-[32px]"
              >
                <input
                  type="checkbox"
                  checked={form.toggles[toggle.key]}
                  onChange={(e) =>
                    update('toggles', { ...form.toggles, [toggle.key]: e.target.checked })
                  }
                />
                {toggle.label}
              </label>
            ))}
          </fieldset>

          <div className="sticky bottom-0 -mx-gutter-lg px-gutter-lg py-gutter-md bg-surface border-t border-outline-variant flex flex-col gap-gutter-xs">
            <button
              type="submit"
              disabled={!result.ok || isDownloading}
              className="min-h-[48px] w-full rounded-md bg-primary text-on-primary font-label text-label-lg disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isDownloading ? 'Generating PDF…' : 'Download PDF'}
            </button>
            {!result.ok && (
              <p className={errorClass}>Fix the highlighted fields to update the preview.</p>
            )}
            <div aria-live="polite">
              {downloadMessage && (
                <p className="font-body text-body-sm text-primary">{downloadMessage}</p>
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
          aria-busy={isPreviewLoading}
          className="min-h-0 bg-surface-container flex flex-col"
        >
          <div className="flex items-center justify-between px-gutter-md py-gutter-xs border-b border-outline-variant font-label text-label-sm text-on-surface-variant">
            <span>Live preview</span>
            <span aria-live="polite">{isPreviewLoading ? 'Updating…' : ''}</span>
          </div>
          {previewError && (
            <p role="alert" className="m-gutter-md px-gutter-md py-gutter-sm rounded-md bg-error-container text-on-error-container font-body text-body-sm">
              {previewError}
            </p>
          )}
          <ScaledPreview html={previewHtml} hasError={Boolean(previewError)} />
        </section>
      </div>
    </motion.div>
  );
}

/** Sandboxed iframe (no scripts, no same-origin access) scaled to fit the preview pane. */
function ScaledPreview({ html, hasError }: { html: string | null; hasError: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width > 0) setScale(Math.min(1, width / PREVIEW_DOCUMENT_WIDTH));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="relative flex-1 min-h-[20rem] overflow-hidden">
      {html ? (
        <iframe
          title="Brochure preview"
          sandbox=""
          srcDoc={html}
          style={{
            width: PREVIEW_DOCUMENT_WIDTH,
            height: `${100 / scale}%`,
            transform: `scale(${scale})`,
            transformOrigin: '0 0',
          }}
          className="absolute top-0 left-0 border-0 bg-surface"
        />
      ) : hasError ? null : (
        <p className="p-gutter-lg font-body text-body-md text-on-surface-variant">
          Preparing preview…
        </p>
      )}
    </div>
  );
}
