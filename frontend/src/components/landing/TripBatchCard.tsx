import { canBookOnline, seatsLeftLabel } from '../../utils/batchSeats';
import { motion } from 'framer-motion';
import { ArrowRight, Clock, Heart, MapPin, Mountain } from 'lucide-react';
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import type { BatchDiscovery, TripBatchCardData } from '../../types/landing';
import {
  CINEMATIC_REVEAL_TRANSITION,
  REVEAL_FLOAT_PX,
  SURFACE_ENTER_TRANSITION,
} from '../../styles/motion';
import { formatDay } from '../../utils/batchFilters';
import { formatAltitude } from '../../utils/altitude';
import { useInView } from '../../hooks/useInView';
import { useMotionPreset } from '../../hooks/useMotionPreset';
import { buildTripEnquiryMessage, buildWhatsAppPrefillUrl } from '../../utils/whatsappPrefill';
import { WhatsAppIcon } from '../common/Icons';
import { EditorialImage } from '../common/EditorialImage';
import { PriceTag } from '../common/PriceTag';
import { VibeBadges } from '../common/VibeBadges';

interface TripBatchCardProps {
  batch: TripBatchCardData;
  onReserve?: (batch: TripBatchCardData) => void;
  /** CMS card controls (date pills, button labels); older APIs may omit them. */
  discovery?: BatchDiscovery | null;
  whatsappUrl?: string | null;
  siteTitle?: string | null;
  /** Position in the grid, for the staggered entrance. */
  index?: number;
  /** Optional device-local saved state toggle. */
  isSaved?: boolean;
  onToggleSave?: (tripSlug: string) => void;
}

/**
 * Expedition batch card displaying live seat availability and reserve action.
 */
export function TripBatchCard({
  batch,
  onReserve,
  discovery,
  whatsappUrl,
  siteTitle,
  index = 0,
  isSaved = false,
  onToggleSave,
}: TripBatchCardProps) {
  const preset = useMotionPreset();
  const progressRef = useRef<HTMLDivElement>(null);
  const progressInView = useInView(progressRef, { threshold: 0.2, enabled: preset !== 'NONE' });
  const datePills = (batch.datePills ?? []).slice(0, discovery?.datePillLimit ?? 0);
  const whatsappHref =
    discovery?.whatsappCtaEnabled && whatsappUrl
      ? buildWhatsAppPrefillUrl(
          whatsappUrl,
          buildTripEnquiryMessage({
            siteTitle,
            tripTitle: batch.title,
            batchDates:
              batch.startDate && batch.endDate
                ? `${formatDay(batch.startDate)} – ${formatDay(batch.endDate)}`
                : null,
            batchCode: batch.batchCode,
            travellers: 1,
          }),
        )
      : null;
  const safeTotal = Math.max(batch.totalSeats, 1);
  const fillPercent = Math.min(100, Math.max(0, Math.round((batch.seatsFilled / safeTotal) * 100)));
  const isSoldOut = batch.seatsLeft <= 0;
  const isClosed = Boolean(batch.bookingClosed);
  const isLowSeats = !isClosed && !isSoldOut && batch.seatsLeft <= 4;

  const fillingFastSeats = discovery?.fillingFastSeats ?? 0;
  const isFillingFast =
    !isClosed &&
    !isSoldOut &&
    fillingFastSeats > 0 &&
    batch.seatsLeft <= fillingFastSeats &&
    Boolean(discovery?.fillingFastLabel);
  const meta = [
    {
      key: 'duration',
      icon: Clock,
      label: 'Duration',
      value: batch.durationLabel,
    },
    batch.maxAltitudeM
      ? {
          key: 'altitude',
          icon: Mountain,
          label: 'Max altitude',
          value: formatAltitude(batch.maxAltitudeM),
        }
      : null,
    {
      key: 'region',
      icon: MapPin,
      label: 'Region',
      value: batch.region || batch.locationSummary,
    },
  ].filter((item): item is NonNullable<typeof item> => Boolean(item && item.value));

  const batchCode = batch.batchCode?.trim();
  const showBatchCode = Boolean(batchCode && batchCode !== '??');

  return (
    <motion.article
      layout={preset !== 'NONE'}
      initial={preset === 'NONE' ? false : { opacity: 0, y: REVEAL_FLOAT_PX[preset] }}
      animate={{ opacity: 1, y: 0 }}
      exit={preset === 'NONE' ? undefined : { opacity: 0, y: -8 }}
      transition={{
        ...(preset === 'CINEMATIC' ? CINEMATIC_REVEAL_TRANSITION : SURFACE_ENTER_TRANSITION),
        duration: preset === 'CINEMATIC' ? 0.8 : 0.3,
        delay: preset === 'NONE' ? 0 : Math.min(index, 6) * (preset === 'CINEMATIC' ? 0.08 : 0.04),
      }}
      className="h-full min-w-0"
    >
      {/* The lift lives on an inner element: framer writes inline transforms on the article. */}
      <div className="group motion-lift relative h-full min-w-0 flex flex-col rounded-2xl overflow-hidden bg-surface-container-lowest border border-champagne/25 hover:border-champagne/50 shadow-card hover:shadow-card-hover">
        <div className="relative aspect-[4/3] w-full bg-[#EAE5DA] overflow-hidden">
          <EditorialImage
            src={batch.imageUrl || null}
            alt={batch.imageAlt}
            className="w-full h-full"
            imgClassName="transition-transform duration-500 ease-luxe group-hover:scale-[1.045] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-scrim/45 via-transparent to-scrim/10" />

          {/* Clean photo overlay: difficulty left, 44px save toggle right. */}
          <div className="absolute top-3 left-3 right-16 flex items-center gap-gutter-xs">
            {batch.difficulty && (
              <span className="inline-flex items-center max-w-full truncate rounded-full border border-white/25 bg-scrim/50 backdrop-blur-md px-gutter-sm py-1 font-label text-label-sm text-white">
                {batch.difficulty}
              </span>
            )}
          </div>

          {onToggleSave && (
            <motion.button
              type="button"
              whileTap={preset === 'NONE' ? undefined : { scale: 0.88 }}
              aria-pressed={isSaved}
              aria-label={isSaved ? `Remove ${batch.title} from saved trips` : `Save ${batch.title}`}
              onClick={(event) => {
                event.stopPropagation();
                onToggleSave(batch.tripSlug);
              }}
              className={`absolute top-2.5 right-2.5 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md border transition-colors ${
                isSaved
                  ? 'bg-accent text-on-accent border-accent'
                  : 'bg-scrim/45 text-white border-white/25 hover:bg-scrim/65'
              }`}
            >
              <Heart className="h-[18px] w-[18px]" fill={isSaved ? 'currentColor' : 'none'} aria-hidden="true" />
            </motion.button>
          )}

          <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-gutter-sm">
            {showBatchCode && (
              <span className="px-gutter-sm py-gutter-xs rounded-full bg-scrim/60 backdrop-blur-md text-white font-mono text-mono-sm tabular-nums">
                {batchCode}
              </span>
            )}
            {isFillingFast && (
              <span
                data-testid="filling-fast-badge"
                className="ml-auto motion-shimmer inline-flex items-center rounded-full bg-accent px-gutter-md py-1 font-label text-label-sm uppercase tracking-[0.12em] text-on-accent"
              >
                {discovery?.fillingFastLabel}
              </span>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-6 flex-1 min-w-0 flex flex-col gap-gutter-md sm:gap-gutter-lg">
          <div className="flex flex-col gap-gutter-md min-w-0">
            <header className="flex flex-col gap-gutter-xs min-w-0">
              <p className="font-label text-label-sm uppercase tracking-[0.14em] text-accent-ink truncate">
                {batch.locationSummary}
              </p>
              <h3 className="font-display text-headline-sm text-on-surface tracking-tight line-clamp-2 break-words min-h-[2.6em]">
                {/* Stretched link: the whole card opens the trek's itinerary; buttons sit above it. */}
                <Link
                  to={`/destinations/${batch.tripSlug}#itinerary`}
                  data-testid="batch-card-link"
                  className="hover:text-secondary transition-colors duration-state-change ease-state-change after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-primary"
                >
                  {batch.title}
                </Link>
              </h3>
            </header>

            <dl className="flex flex-wrap gap-x-gutter-lg gap-y-gutter-xs">
              {meta.map(({ key, icon: Icon, label, value }) => (
                <div key={key} className="flex items-center gap-gutter-xs text-on-surface-variant min-w-0">
                  <Icon className="h-4 w-4 shrink-0 text-secondary" aria-hidden="true" />
                  <dt className="sr-only">{label}</dt>
                  <dd className="font-body text-body-sm tabular-nums truncate">{value}</dd>
                </div>
              ))}
            </dl>

            <VibeBadges
              badges={batch.vibeBadges}
              label={`${batch.title} ${batch.batchCode} highlights`}
            />

            <div className="flex flex-col gap-gutter-xs">
              <div className="flex items-center justify-between gap-gutter-sm">
                <span
                  className={`inline-flex items-center gap-1.5 font-mono text-mono-sm tabular-nums ${
                    isLowSeats ? 'text-accent-ink font-medium' : 'text-secondary'
                  }`}
                >
                  {isLowSeats && (
                    <motion.span
                      aria-hidden="true"
                      animate={
                        preset === 'NONE'
                          ? undefined
                          : { scale: [1, 1.45, 1], opacity: [0.9, 0.35, 0.9] }
                      }
                      transition={
                        preset === 'NONE'
                          ? undefined
                          : { duration: 1.8, repeat: Infinity, ease: 'easeInOut' }
                      }
                      className="inline-block h-2 w-2 rounded-full bg-accent"
                    />
                  )}
                  {isClosed
                    ? 'Bookings closed'
                    : isSoldOut
                      ? 'Batch full'
                      : seatsLeftLabel(batch.seatsLeft)}
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {batch.seatsFilled} / {batch.totalSeats} filled
                </span>
              </div>
              <div
                ref={progressRef}
                role="progressbar"
                aria-valuenow={fillPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${batch.title} ${batch.batchCode} seat availability`}
                className="w-full h-2 rounded-full bg-surface-container overflow-hidden"
              >
                {/* Animate via scaleX once on viewport entry so only transform runs on the compositor */}
                <motion.div
                  initial={preset === 'NONE' ? false : { scaleX: 0 }}
                  animate={{ scaleX: progressInView ? fillPercent / 100 : 0 }}
                  transition={{
                    duration: preset === 'NONE' ? 0 : 0.65,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className={`h-full w-full origin-left rounded-full ${isFillingFast ? 'bg-accent' : 'bg-secondary'}`}
                />
              </div>
            </div>

            {datePills.length > 0 && (
              <ul aria-label={`${batch.title} departures`} className="relative z-10 flex flex-wrap gap-gutter-xs">
                {datePills.map((pill) => {
                  const isThis = pill.id === batch.id;
                  return (
                    <li key={pill.id}>
                      <Link
                        to={`/destinations/${batch.tripSlug}?batch=${encodeURIComponent(pill.id)}`}
                        aria-current={isThis ? 'true' : undefined}
                        aria-label={`${batch.title}, departs ${formatDay(pill.startDate)}${
                          pill.bookingClosed ? ', bookings closed' : pill.seatsLeft <= 0 ? ', full' : `, ${seatsLeftLabel(pill.seatsLeft)}`
                        }`}
                        className={`inline-flex items-center min-h-[36px] px-gutter-md rounded-full border font-mono text-mono-sm tabular-nums transition-colors ${
                          isThis
                            ? 'border-primary bg-primary-container/40 text-on-surface'
                            : 'border-outline-variant text-on-surface-variant hover:border-secondary'
                        } ${!canBookOnline(pill) ? 'line-through opacity-60' : ''}`}
                      >
                        {formatDay(pill.startDate)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <footer className="relative z-10 mt-auto flex flex-col gap-gutter-sm pt-gutter-sm border-t border-champagne/20">
            <div className="flex items-baseline justify-between gap-gutter-sm">
              <PriceTag
                price={batch.priceFormatted}
                originalPrice={batch.originalPriceFormatted}
                className="inline-flex flex-wrap items-baseline gap-x-2"
                priceClassName="font-mono text-title-lg text-primary tabular-nums"
              />
              <span className="font-body text-label-sm text-on-surface-variant">per person</span>
            </div>
            <div className="flex flex-col sm:flex-row gap-gutter-sm">
            {isClosed || !onReserve ? (
              <span className="w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-surface-container text-on-surface-variant rounded-full font-label text-label-lg">
                {isClosed ? "Bookings closed" : "Online booking paused"}
              </span>
            ) : (
              <button
                type="button"
                disabled={isSoldOut}
                onClick={() => onReserve(batch)}
                className={
                  isSoldOut
                    ? 'flex-1 w-full inline-flex items-center justify-center min-h-[48px] px-gutter-md bg-surface-container text-on-surface-variant rounded-full font-label text-label-md sm:text-label-lg whitespace-nowrap opacity-60 cursor-not-allowed'
                    : 'group/btn flex-1 w-full inline-flex items-center justify-center gap-1.5 min-h-[48px] px-gutter-md bg-pine-gradient text-on-primary rounded-full font-label text-label-md sm:text-label-lg whitespace-nowrap shadow-card hover:brightness-110 active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-[filter,transform] duration-state-change ease-state-change'
                }
              >
                <span>{isSoldOut ? 'Batch Full' : (discovery?.primaryCtaLabel ?? 'Reserve Seat')}</span>
                {!isSoldOut && (
                  <ArrowRight
                    className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover/btn:translate-x-0.5 motion-reduce:transform-none"
                    aria-hidden="true"
                  />
                )}
              </button>
            )}
            {whatsappHref && discovery && (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="sm:w-auto w-full inline-flex items-center justify-center gap-gutter-xs min-h-[48px] px-gutter-md rounded-full border border-success text-success font-label text-label-md sm:text-label-lg whitespace-nowrap hover:bg-success hover:text-on-success transition-colors duration-state-change ease-state-change shrink-0"
              >
                <WhatsAppIcon className="w-5 h-5 shrink-0" />
                {discovery.whatsappCtaLabel}
              </a>
            )}
            </div>
          </footer>
        </div>
      </div>
    </motion.article>
  );
}
