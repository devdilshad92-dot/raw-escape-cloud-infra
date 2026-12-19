import { canBookOnline } from '../../utils/batchSeats';
import { motion } from 'framer-motion';
import { Clock, MapPin, Mountain } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { BatchDiscovery, TripBatchCardData } from '../../types/landing';
import {
  CINEMATIC_REVEAL_TRANSITION,
  REVEAL_FLOAT_PX,
  SURFACE_ENTER_TRANSITION,
} from '../../styles/motion';
import { formatDay } from '../../utils/batchFilters';
import { formatAltitude } from '../../utils/altitude';
import { useMotionPreset } from '../../hooks/useMotionPreset';
import { buildTripEnquiryMessage, buildWhatsAppPrefillUrl } from '../../utils/whatsappPrefill';
import { WhatsAppIcon } from '../common/Icons';
import { PriceTag } from '../common/PriceTag';
import { VibeBadges } from '../common/VibeBadges';

interface TripBatchCardProps {
  batch: TripBatchCardData;
  onReserve: (batch: TripBatchCardData) => void;
  /** CMS card controls (date pills, button labels); older APIs may omit them. */
  discovery?: BatchDiscovery | null;
  whatsappUrl?: string | null;
  siteTitle?: string | null;
  /** Position in the grid, for the staggered entrance. */
  index?: number;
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
}: TripBatchCardProps) {
  const preset = useMotionPreset();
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
      className="h-full"
    >
      {/* The lift lives on an inner element: framer writes inline transforms on the article. */}
      <div className="group motion-lift relative h-full flex flex-col rounded-2xl overflow-hidden bg-surface-container-lowest border border-champagne/25 shadow-card hover:shadow-card-hover">
        <div className="relative aspect-[4/3] w-full bg-surface-container overflow-hidden">
          <img
            src={batch.imageUrl || undefined}
            alt={batch.imageAlt}
            loading="lazy"
            className="w-full h-full object-cover transition-transform duration-1000 ease-luxe group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-scrim/45 via-transparent to-scrim/10" />

          <div className="absolute top-gutter-md left-gutter-md right-28 flex flex-wrap gap-gutter-xs">
            {batch.difficulty && (
              <span className="inline-flex items-center rounded-full border border-white/25 bg-scrim/40 backdrop-blur-md px-gutter-sm py-0.5 font-label text-label-sm text-white">
                {batch.difficulty}
              </span>
            )}
            <VibeBadges
              badges={batch.vibeBadges}
              label={`${batch.title} ${batch.batchCode} highlights`}
              variant="glass"
            />
          </div>

          <div className="absolute top-gutter-md right-gutter-md rounded-2xl bg-surface-container-lowest/90 backdrop-blur-md px-gutter-md py-1 shadow-glass">
            <PriceTag
              price={batch.priceFormatted}
              originalPrice={batch.originalPriceFormatted}
              className="inline-flex flex-col items-end"
              priceClassName="font-mono text-title-md text-primary tabular-nums"
            />
          </div>

          <div className="absolute bottom-gutter-md left-gutter-md right-gutter-md flex items-end justify-between gap-gutter-sm">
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

        <div className="p-6 flex-1 flex flex-col justify-between gap-gutter-lg">
          <div className="flex flex-col gap-gutter-md">
            <header className="flex flex-col gap-gutter-xs">
              <p className="font-label text-label-sm uppercase tracking-[0.14em] text-accent-ink">
                {batch.locationSummary}
              </p>
              <h3 className="font-display text-headline-sm text-on-surface tracking-tight">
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
                <div key={key} className="flex items-center gap-gutter-xs text-on-surface-variant">
                  <Icon className="h-4 w-4 shrink-0 text-secondary" aria-hidden="true" />
                  <dt className="sr-only">{label}</dt>
                  <dd className="font-body text-body-sm tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>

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
                      : `${batch.seatsLeft} seats left`}
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {batch.seatsFilled} / {batch.totalSeats} filled
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={fillPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${batch.title} ${batch.batchCode} seat availability`}
                className="w-full h-2 rounded-full bg-surface-container overflow-hidden"
              >
                {/* Animate via scaleX so only transform runs on the compositor */}
                <motion.div
                  initial={preset === 'NONE' ? false : { scaleX: 0 }}
                  animate={{ scaleX: fillPercent / 100 }}
                  transition={{
                    duration: preset === 'NONE' ? 0 : 0.6,
                    ease: [0.2, 0, 0, 1],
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
                          pill.bookingClosed ? ', bookings closed' : pill.seatsLeft <= 0 ? ', full' : `, ${pill.seatsLeft} seats left`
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

          <footer className="relative z-10 flex flex-col sm:flex-row gap-gutter-sm">
            {isClosed ? (
              <span className="w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-surface-container text-on-surface-variant rounded-full font-label text-label-lg">
                Bookings closed
              </span>
            ) : (
              <button
                type="button"
                disabled={isSoldOut}
                onClick={() => onReserve(batch)}
                className={
                  isSoldOut
                    ? 'w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-surface-container text-on-surface-variant rounded-full font-label text-label-lg opacity-60 cursor-not-allowed'
                    : 'w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-pine-gradient text-on-primary rounded-full font-label text-label-lg shadow-card hover:brightness-110 active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-[filter,transform] duration-state-change ease-state-change'
                }
              >
                {isSoldOut ? 'Batch Full' : (discovery?.primaryCtaLabel ?? 'Reserve Seat')}
              </button>
            )}
            {whatsappHref && discovery && (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="sm:w-auto w-full inline-flex items-center justify-center gap-gutter-xs min-h-[48px] px-gutter-lg rounded-full border border-success text-success font-label text-label-lg hover:bg-success hover:text-on-success transition-colors duration-state-change ease-state-change shrink-0"
              >
                <WhatsAppIcon className="w-5 h-5 shrink-0" />
                {discovery.whatsappCtaLabel}
              </a>
            )}
          </footer>
        </div>
      </div>
    </motion.article>
  );
}
