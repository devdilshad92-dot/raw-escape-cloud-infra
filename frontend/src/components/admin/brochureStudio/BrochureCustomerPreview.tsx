import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { downloadAdminBrochure } from '../../../services/brochureApi';
import type { AdminSettingsPayload, AdminTrip } from '../../../types/admin';
import {
  BROCHURE_TEMPLATES,
  themeTemplateKey,
  type BrochureTemplateKey,
} from '../../../types/brochure';
import { DEFAULT_BROCHURE_SECTION_COPY } from '../../../utils/brochureBranding';
import { saveBlob } from '../../../utils/download';
import { BrochureDownload } from '../../destinations/BrochureDownload';
import { LivePreviewFrame } from '../LivePreviewFrame';
import { BrochureHtmlPreviewDialog } from './BrochureHtmlPreviewDialog';

interface BrochureCustomerPreviewProps {
  draft: AdminSettingsPayload;
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
}

const PREVIEW_WIDTHS = [
  { width: 360, label: 'Small phone 360' },
  { width: 390, label: 'Phone 390' },
  { width: 430, label: 'Large phone 430' },
  { width: 768, label: 'Tablet 768' },
  { width: 1280, label: 'Desktop 1280' },
] as const;

const PREVIEW_FRAME_HEIGHT = 540;
const TEMPLATE_LABEL_BY_KEY = new Map(BROCHURE_TEMPLATES.map((t) => [t.key, t.label]));

/** Live responsive preview of the customer-facing trip brochure section using unsaved draft values. */
export function BrochureCustomerPreview({
  draft,
  trips,
  getToken,
}: BrochureCustomerPreviewProps) {
  const headingId = useId();
  const stageRef = useRef<HTMLDivElement>(null);

  const publishedTrips = useMemo(() => trips.filter((trip) => trip.isPublished), [trips]);
  const [selectedTripId, setSelectedTripId] = useState<string>(publishedTrips[0]?.id ?? '');
  const [selectedWidth, setSelectedWidth] = useState<number>(390);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const [previewTarget, setPreviewTarget] = useState<{
    template: BrochureTemplateKey | null;
  } | null>(null);
  const [isPdfLoading, setIsPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    if (publishedTrips.length === 0) {
      if (selectedTripId !== '') setSelectedTripId('');
      return;
    }
    if (!publishedTrips.some((trip) => trip.id === selectedTripId)) {
      setSelectedTripId(publishedTrips[0].id);
    }
  }, [publishedTrips, selectedTripId]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const nextWidth = entry.contentRect.width;
      if (nextWidth > 0) setContainerWidth(nextWidth);
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [publishedTrips.length]);

  const selectedTrip = useMemo(
    () => publishedTrips.find((trip) => trip.id === selectedTripId) ?? null,
    [publishedTrips, selectedTripId],
  );

  const scale =
    containerWidth > 0 && selectedWidth > containerWidth
      ? containerWidth / selectedWidth
      : 1;
  const scalePercent = Math.round(scale * 100);
  const isScaled = scalePercent < 100;

  const tripDesignLabel =
    draft.brochureSectionCopy?.tripDesignLabel?.trim() ||
    DEFAULT_BROCHURE_SECTION_COPY.tripDesignLabel;

  const previewLabel = previewTarget
    ? previewTarget.template === null
      ? tripDesignLabel
      : TEMPLATE_LABEL_BY_KEY.get(previewTarget.template) ?? previewTarget.template
    : '';

  const handlePreviewPdf = async () => {
    if (!selectedTrip) return;
    setIsPdfLoading(true);
    setPdfError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      const topPickTemplate = themeTemplateKey(draft.featuredBrochureTemplate);
      const file = await downloadAdminBrochure(token, selectedTrip.id, {
        template: topPickTemplate,
      });
      saveBlob(file.blob, file.filename);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Unable to generate the brochure PDF.');
    } finally {
      setIsPdfLoading(false);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-admin-gray-200 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 id={headingId} className="font-headline text-title-md text-admin-gray-900">
            Customer preview
          </h3>
          <p className="mt-0.5 font-body text-body-sm text-admin-gray-500">
            Updates live as you edit. Downloads open an HTML preview instead of rendering a PDF.
          </p>
        </div>

        <label className="flex w-full min-w-0 flex-col gap-1 font-label text-label-sm text-admin-gray-500 sm:w-auto sm:min-w-[180px]">
          Preview trip
          <select
            value={selectedTripId}
            disabled={publishedTrips.length === 0}
            onChange={(e) => {
              setSelectedTripId(e.target.value);
              setPdfError(null);
            }}
            className="min-h-[44px] w-full rounded-md border border-admin-gray-200 bg-white px-3 text-base sm:text-body-md text-admin-gray-900 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
          >
            {publishedTrips.length === 0 ? (
              <option value="">No published trips</option>
            ) : (
              publishedTrips.map((trip) => (
                <option key={trip.id} value={trip.id}>
                  {trip.title}
                </option>
              ))
            )}
          </select>
        </label>
      </div>

      {!selectedTrip ? (
        <p className="rounded-xl border border-dashed border-admin-gray-300 bg-admin-gray-50 p-6 text-center font-body text-body-md text-admin-gray-600">
          Publish a trip to preview the brochure section.
        </p>
      ) : (
        <>
          <div
            role="radiogroup"
            aria-label="Preview width"
            className="flex flex-wrap gap-1.5"
          >
            {PREVIEW_WIDTHS.map((option) => {
              const selected = selectedWidth === option.width;
              return (
                <button
                  key={option.width}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setSelectedWidth(option.width)}
                  className={`min-h-[40px] rounded-lg border px-2.5 font-mono text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700 ${
                    selected
                      ? 'border-admin-green-700 bg-admin-green-700 text-white'
                      : 'border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-50'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div ref={stageRef} className="w-full min-w-0 overflow-x-auto">
            <div
              style={{
                width: isScaled ? selectedWidth * scale : undefined,
                height: isScaled ? PREVIEW_FRAME_HEIGHT * scale : PREVIEW_FRAME_HEIGHT,
                maxWidth: '100%',
              }}
              className="mx-auto overflow-hidden rounded-xl border border-admin-gray-200 bg-surface shadow-sm"
            >
              <div
                data-testid="customer-preview-scale-wrapper"
                style={
                  isScaled
                    ? {
                        width: selectedWidth,
                        height: PREVIEW_FRAME_HEIGHT,
                        transform: `scale(${scale})`,
                        transformOrigin: 'top left',
                      }
                    : { width: selectedWidth, height: PREVIEW_FRAME_HEIGHT }
                }
              >
                <LivePreviewFrame
                  title={`Customer preview (${selectedWidth}px)`}
                  width={selectedWidth}
                  height={PREVIEW_FRAME_HEIGHT}
                >
                  <div className="min-h-full bg-surface px-page-margin py-gutter-lg text-on-surface md:px-gutter-xl">
                    <BrochureDownload
                      slug={selectedTrip.slug}
                      tripTitle={selectedTrip.title}
                      featuredTemplate={draft.featuredBrochureTemplate}
                      featuredBadgeLabel={draft.featuredBrochureBadgeLabel}
                      enabled={draft.brochureSectionEnabled}
                      pickerTemplates={draft.brochurePickerTemplates}
                      copy={draft.brochureSectionCopy}
                      presentation={draft.brochurePresentation}
                      onPreviewDownload={(template) => setPreviewTarget({ template })}
                    />
                  </div>
                </LivePreviewFrame>
              </div>
            </div>
          </div>

          {isScaled && (
            <p className="text-center font-mono text-[12px] text-admin-gray-500 tabular-nums">
              Shown at {scalePercent}% scale
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-admin-gray-200/70 pt-3">
            <button
              type="button"
              disabled={isPdfLoading}
              aria-busy={isPdfLoading}
              onClick={() => void handlePreviewPdf()}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-4 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
            >
              {isPdfLoading ? 'Preparing PDF…' : 'Preview PDF'}
            </button>
            {pdfError && (
              <p role="alert" className="font-body text-body-sm text-error">
                {pdfError}
              </p>
            )}
          </div>

          {previewTarget && (
            <BrochureHtmlPreviewDialog
              trip={selectedTrip}
              template={previewTarget.template}
              label={previewLabel}
              getToken={getToken}
              onClose={() => setPreviewTarget(null)}
            />
          )}
        </>
      )}
    </section>
  );
}
