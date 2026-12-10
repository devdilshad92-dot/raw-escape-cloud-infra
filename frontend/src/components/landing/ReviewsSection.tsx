import { useState } from 'react';
import type { Review, SectionCopy, SectionLayout } from '../../types/landing';
import { SnapCarousel } from '../common/SnapCarousel';
import { MotionReveal } from '../motion/MotionReveal';
import { CheckCircleIcon } from '../common/Icons';
import { ShareStoryModal } from './ShareStoryModal';
import { EditorialHeading } from '../common/EditorialHeading';

interface ReviewsSectionProps {
  reviews: Review[] | null | undefined;
  /** Show the "Share Your Trek Story" form; the section then renders even with no reviews. */
  allowSubmissions?: boolean;
  /** CMS layout: swipeable carousel (default) or grid. */
  layout?: SectionLayout;
  /** CMS heading and share-button label. */
  copy?: SectionCopy | null;
}

function StarRating({ rating }: { rating: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(rating)));
  return (
    <span role="img" aria-label={`Rated ${clamped} out of 5`} className="inline-flex gap-0.5">
      {[1, 2, 3, 4, 5].map((star) => (
        <svg
          key={star}
          viewBox="0 0 24 24"
          aria-hidden="true"
          className={star <= clamped ? 'w-4 h-4 text-accent' : 'w-4 h-4 text-outline-variant'}
          fill="currentColor"
        >
          <path d="m12 17.3 6.2 3.7-1.6-7 5.4-4.7-7.1-.6L12 2 9.1 8.7 2 9.3l5.4 4.7-1.6 7z" />
        </svg>
      ))}
    </span>
  );
}

function ReviewCard({ review }: { review: Review }) {
  return (
    <article className="h-full p-6 md:p-8 rounded-2xl bg-surface-container-lowest border border-champagne/25 shadow-card flex flex-col gap-gutter-md">
      <StarRating rating={review.rating} />
      <blockquote className="font-display text-title-lg font-normal leading-relaxed text-on-surface whitespace-pre-line before:content-['“'] after:content-['”']">
        {review.comment}
      </blockquote>
      <footer className="mt-auto flex flex-col gap-0.5 pt-gutter-md border-t border-champagne/25">
        <span className="font-label text-title-sm text-on-surface">{review.authorName}</span>
        {review.tripTitle && (
          <span className="font-label text-label-sm uppercase tracking-[0.12em] text-accent-ink">
            {review.tripTitle}
          </span>
        )}
        {review.isVerified && (
          <span className="inline-flex items-center gap-gutter-xs font-label text-label-sm text-success">
            <CheckCircleIcon className="w-4 h-4" />
            Verified traveller
          </span>
        )}
      </footer>
    </article>
  );
}

/**
 * CMS-managed traveller reviews. Without `allowSubmissions` it is hidden until administrators
 * publish at least one review.
 */
export function ReviewsSection({
  reviews,
  allowSubmissions = false,
  layout = 'CAROUSEL',
  copy,
}: ReviewsSectionProps) {
  const [isShareOpen, setIsShareOpen] = useState(false);
  const items = reviews ?? [];
  if (items.length === 0 && !allowSubmissions) return null;

  const average =
    items.length > 0 ? items.reduce((sum, review) => sum + review.rating, 0) / items.length : 0;

  return (
    <section
      id="traveller-stories"
      aria-labelledby="reviews-heading"
      className="flex flex-col gap-gutter-lg scroll-mt-28"
    >
      <div className="flex flex-wrap items-end justify-between gap-gutter-sm">
        <EditorialHeading id="reviews-heading" eyebrow="Traveller stories" text={copy?.storiesHeading} />
        <div className="flex flex-wrap items-center gap-gutter-md">
          {items.length > 0 && (
            <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {average.toFixed(1)} / 5 average from {items.length}{' '}
              {items.length === 1 ? 'review' : 'reviews'}
            </p>
          )}
          {allowSubmissions && (
            <button
              type="button"
              onClick={() => setIsShareOpen(true)}
              className="min-h-[44px] px-gutter-lg rounded-full border border-primary text-primary font-label text-label-md hover:bg-primary hover:text-on-primary transition-colors"
            >
              {copy?.shareStoryLabel}
            </button>
          )}
        </div>
      </div>

      {items.length === 0 && (
        <p className="font-body text-body-md text-on-surface-variant">
          Trekked with us? Be the first to share your story.
        </p>
      )}

      {items.length > 0 &&
        (layout === 'CAROUSEL' ? (
          <SnapCarousel label="Traveller stories" testId="stories-carousel">
            {items.map((review) => (
              <ReviewCard key={review.id} review={review} />
            ))}
          </SnapCarousel>
        ) : (
          <ul data-testid="stories-grid" className="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg">
            {items.map((review, index) => (
              <MotionReveal as="li" key={review.id} index={index} className="h-full">
                <ReviewCard review={review} />
              </MotionReveal>
            ))}
          </ul>
        ))}
      {allowSubmissions && (
        <ShareStoryModal isOpen={isShareOpen} onClose={() => setIsShareOpen(false)} />
      )}
    </section>
  );
}
