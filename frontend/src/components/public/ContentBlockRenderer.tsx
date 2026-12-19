import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { PageBlock } from '../../types/cmsDepth';
import type { TripSummary } from '../../types/landing';
import { isSafeSiteUrl } from '../../utils/cmsDepthHelpers';

interface ContentBlockRendererProps {
  blocks: PageBlock[];
  /** Public catalog trips used to hydrate `trip_cards` blocks. Only catalog trips are shown. */
  catalogTrips?: TripSummary[];
}

function SafeImageBlock({
  url,
  alt,
  caption,
}: {
  url: string;
  alt: string;
  caption?: string | null;
}) {
  const [failed, setFailed] = useState(false);
  if (!isSafeSiteUrl(url) || failed) {
    return (
      <figure className="my-6 rounded-2xl border border-dashed border-primary/20 bg-surface-container-low p-6 text-center text-sm text-on-surface-variant">
        {alt || 'Image unavailable'}
        {caption && <figcaption className="mt-2 text-xs">{caption}</figcaption>}
      </figure>
    );
  }
  return (
    <figure className="my-6">
      <img
        src={url}
        alt={alt}
        loading="lazy"
        onError={() => setFailed(true)}
        className="w-full rounded-2xl border border-primary/10 object-cover max-h-[520px]"
      />
      {caption && (
        <figcaption className="mt-2 text-center text-xs text-on-surface-variant">
          {caption}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * Safe plain-text block renderer for CMS landing pages and journal articles.
 * Never uses dangerouslySetInnerHTML.
 */
export function ContentBlockRenderer({ blocks, catalogTrips = [] }: ContentBlockRendererProps) {
  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-5 text-on-surface">
      {blocks.map((block, index) => {
        const key = `${block.type}-${index}`;
        switch (block.type) {
          case 'heading': {
            if (block.level === 3) {
              return (
                <h3 key={key} className="mt-3 font-headline text-xl font-semibold text-primary sm:text-2xl">
                  {block.text}
                </h3>
              );
            }
            if (block.level === 4) {
              return (
                <h4 key={key} className="mt-2 font-headline text-lg font-semibold text-primary">
                  {block.text}
                </h4>
              );
            }
            return (
              <h2 key={key} className="mt-4 font-headline text-2xl font-semibold text-primary sm:text-3xl">
                {block.text}
              </h2>
            );
          }

          case 'paragraph':
            return (
              <p
                key={key}
                className="whitespace-pre-line font-body text-base leading-relaxed text-on-surface/90"
              >
                {block.text}
              </p>
            );

          case 'list': {
            const items = block.items.map((item, itemIdx) => (
              <li key={`${key}-item-${itemIdx}`} className="leading-relaxed">
                {item}
              </li>
            ));
            return block.ordered ? (
              <ol
                key={key}
                className="list-decimal space-y-1.5 pl-6 font-body text-base text-on-surface/90"
              >
                {items}
              </ol>
            ) : (
              <ul
                key={key}
                className="list-disc space-y-1.5 pl-6 font-body text-base text-on-surface/90"
              >
                {items}
              </ul>
            );
          }

          case 'image':
            return (
              <SafeImageBlock key={key} url={block.url} alt={block.alt} caption={block.caption} />
            );

          case 'quote':
            return (
              <blockquote
                key={key}
                className="my-2 rounded-r-2xl border-l-4 border-champagne bg-surface-container-low px-5 py-4"
              >
                <p className="font-headline text-lg italic leading-relaxed text-primary">
                  “{block.text}”
                </p>
                {block.author && (
                  <footer className="mt-2 font-body text-xs font-medium uppercase tracking-wider text-champagne-ink">
                    — {block.author}
                  </footer>
                )}
              </blockquote>
            );

          case 'trip_cards': {
            const matchedTrips = block.tripSlugs
              .map((slug) => catalogTrips.find((t) => t.slug === slug))
              .filter((t): t is TripSummary => Boolean(t));
            if (matchedTrips.length === 0) return null;
            return (
              <section key={key} className="my-4">
                {block.heading && (
                  <h3 className="mb-3 font-headline text-xl font-semibold text-primary">
                    {block.heading}
                  </h3>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {matchedTrips.map((trip) => (
                    <Link
                      key={trip.id}
                      to={`/destinations/${encodeURIComponent(trip.slug)}`}
                      className="group flex flex-col overflow-hidden rounded-2xl border border-champagne/40 bg-white transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      {trip.coverImageUrl && (
                        <img
                          src={trip.coverImageUrl}
                          alt={trip.coverImageAlt || trip.title}
                          loading="lazy"
                          className="h-44 w-full object-cover"
                        />
                      )}
                      <div className="flex flex-1 flex-col gap-1 p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-champagne-ink">
                          {trip.durationLabel} · {trip.difficulty}
                        </p>
                        <h4 className="font-headline text-lg font-semibold text-primary group-hover:underline">
                          {trip.title}
                        </h4>
                        <p className="text-xs text-on-surface-variant">{trip.locationSummary}</p>
                        <p className="mt-auto pt-2 font-body text-sm font-semibold tabular-nums text-primary">
                          {trip.priceFormatted}
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            );
          }

          case 'cta': {
            if (!isSafeSiteUrl(block.href)) return null;
            const isExternal = block.href.startsWith('https://');
            return (
              <div
                key={key}
                className="my-4 flex flex-col gap-3 rounded-2xl border border-champagne/40 bg-primary p-5 text-white sm:flex-row sm:items-center sm:justify-between sm:p-6"
              >
                <div className="space-y-1">
                  {block.heading && (
                    <h3 className="font-headline text-xl font-semibold">{block.heading}</h3>
                  )}
                  {block.body && <p className="text-sm text-white/85">{block.body}</p>}
                </div>
                {isExternal ? (
                  <a
                    href={block.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-on-accent hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    {block.label}
                  </a>
                ) : (
                  <Link
                    to={block.href}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-on-accent hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    {block.label}
                  </Link>
                )}
              </div>
            );
          }

          default:
            return null;
        }
      })}
    </div>
  );
}
