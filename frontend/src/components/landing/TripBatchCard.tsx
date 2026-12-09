import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import type { BatchDiscovery, TripBatchCardData } from '../../types/landing';
import { SURFACE_ENTER_TRANSITION } from '../../styles/motion';
import { formatDay } from '../../utils/batchFilters';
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
}: TripBatchCardProps) {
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

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      whileHover={{ y: -4 }}
      transition={SURFACE_ENTER_TRANSITION}
      className="group bg-surface-container-low border border-outline-variant rounded-lg overflow-hidden flex flex-col hover:shadow-lg hover:border-secondary/60 transition-[box-shadow,border-color] duration-surface-enter ease-surface-enter"
    >
      <div className="relative aspect-video w-full bg-surface-container overflow-hidden">
        <img
          src={batch.imageUrl}
          alt={batch.imageAlt}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ease-out"
        />
        <span className="absolute top-3 left-3 px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-mono text-mono-sm tabular-nums">
          {batch.batchCode}
        </span>
      </div>

      <div className="p-3.5 sm:p-gutter-lg flex-1 flex flex-col justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-md">
          <header className="flex items-start justify-between gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <h3 className="font-headline text-title-lg text-on-surface">
                <Link
                  to={`/destinations/${batch.tripSlug}`}
                  className="hover:text-secondary transition-colors duration-state-change ease-state-change"
                >
                  {batch.title}
                </Link>
              </h3>
              <p className="font-body text-body-md text-on-surface-variant">
                {batch.locationSummary} • {batch.durationLabel}
              </p>
            </div>
            <PriceTag
              price={batch.priceFormatted}
              originalPrice={batch.originalPriceFormatted}
              className="inline-flex flex-col items-end shrink-0"
              priceClassName="font-mono text-title-md text-primary tabular-nums shrink-0"
            />
          </header>

          <VibeBadges badges={batch.vibeBadges} label={`${batch.title} ${batch.batchCode} highlights`} />

          <div className="flex flex-col gap-gutter-xs">
            <div className="flex items-center justify-between gap-gutter-sm">
              <span className="font-mono text-mono-sm text-secondary tabular-nums">
                {isSoldOut ? 'Batch full' : `${batch.seatsLeft} seats left`}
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
              className="w-full h-2.5 rounded-full bg-surface-container overflow-hidden"
            >
              {/* Animate via scaleX so only transform runs on the compositor */}
              <motion.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: fillPercent / 100 }}
                transition={{ duration: 0.6, ease: [0.2, 0, 0, 1] }}
                className="h-full w-full origin-left bg-secondary rounded-full"
              />
            </div>
          </div>

          {datePills.length > 0 && (
            <ul aria-label={`${batch.title} departures`} className="flex flex-wrap gap-gutter-xs">
              {datePills.map((pill) => {
                const isThis = pill.id === batch.id;
                return (
                  <li key={pill.id}>
                    <Link
                      to={`/destinations/${batch.tripSlug}?batch=${encodeURIComponent(pill.id)}`}
                      aria-current={isThis ? 'true' : undefined}
                      aria-label={`${batch.title}, departs ${formatDay(pill.startDate)}${
                        pill.seatsLeft <= 0 ? ', full' : `, ${pill.seatsLeft} seats left`
                      }`}
                      className={`inline-flex items-center min-h-[36px] px-gutter-md rounded-full border font-mono text-mono-sm tabular-nums transition-colors ${
                        isThis
                          ? 'border-primary bg-primary-container/40 text-on-surface'
                          : 'border-outline-variant text-on-surface-variant hover:border-secondary'
                      } ${pill.seatsLeft <= 0 ? 'line-through opacity-60' : ''}`}
                    >
                      {formatDay(pill.startDate)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="flex flex-col sm:flex-row gap-gutter-sm">
          <button
            type="button"
            disabled={isSoldOut}
            onClick={() => onReserve(batch)}
            className={
              isSoldOut
                ? 'w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-surface-container text-on-surface-variant rounded-md font-label text-label-lg opacity-60 cursor-not-allowed'
                : 'w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-primary text-on-primary rounded-md font-label text-label-lg hover:bg-secondary active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-colors duration-state-change ease-state-change'
            }
          >
            {isSoldOut ? 'Batch Full' : (discovery?.primaryCtaLabel ?? 'Reserve Seat')}
          </button>
          {whatsappHref && discovery && (
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="sm:w-auto w-full inline-flex items-center justify-center gap-gutter-xs min-h-[48px] px-gutter-lg rounded-md border border-success text-success font-label text-label-lg hover:bg-success hover:text-on-success transition-colors duration-state-change ease-state-change shrink-0"
            >
              <WhatsAppIcon className="w-5 h-5 shrink-0" />
              {discovery.whatsappCtaLabel}
            </a>
          )}
        </footer>
      </div>
    </motion.article>
  );
}
