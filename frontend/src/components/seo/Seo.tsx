import { Helmet } from 'react-helmet-async';
import {
  buildPageTitle,
  getPublicSiteUrl,
  serializeJsonLd,
  toAbsoluteUrl,
  truncateDescription,
} from '../../utils/seo';

export interface SeoProps {
  /** Page-specific title; combined with `siteTitle` as "Title | Site". */
  title?: string | null;
  /** CMS-managed site title (`SiteSettings.siteTitle`). */
  siteTitle?: string | null;
  /** Put the site title first, e.g. "Raw Escape | Tours & Expeditions" on the homepage. */
  siteTitleFirst?: boolean;
  description?: string | null;
  /** Path for canonical and `og:url`, e.g. `/destinations/netravathi-peak`. */
  path?: string;
  image?: string | null;
  imageAlt?: string | null;
  type?: 'website' | 'article';
  /** Private or user-specific pages (checkout, booking, admin) must not be indexed. */
  noindex?: boolean;
  /** Schema.org structured data rendered as JSON-LD. */
  jsonLd?: Record<string, unknown> | null;
}

/**
 * Per-page `<title>`, description, canonical, OpenGraph/Twitter tags, robots, and JSON-LD.
 * All business text comes from CMS-backed API data passed in by the page.
 */
export function Seo({
  title,
  siteTitle,
  siteTitleFirst = false,
  description,
  path,
  image,
  imageAlt,
  type = 'website',
  noindex = false,
  jsonLd,
}: SeoProps) {
  const fullTitle = buildPageTitle(title, siteTitle, siteTitleFirst);
  const metaDescription = truncateDescription(description);
  const origin = getPublicSiteUrl();
  const canonicalUrl = !noindex && origin && path ? `${origin}${path}` : null;
  const imageUrl = image ? toAbsoluteUrl(image, origin) : null;

  return (
    <Helmet>
      {fullTitle && <title>{fullTitle}</title>}
      {metaDescription && <meta name="description" content={metaDescription} />}
      {noindex && <meta name="robots" content="noindex, nofollow" />}
      {canonicalUrl && <link rel="canonical" href={canonicalUrl} />}

      {!noindex && fullTitle && <meta property="og:title" content={fullTitle} />}
      {!noindex && metaDescription && (
        <meta property="og:description" content={metaDescription} />
      )}
      {!noindex && <meta property="og:type" content={type} />}
      {!noindex && siteTitle && <meta property="og:site_name" content={siteTitle} />}
      {canonicalUrl && <meta property="og:url" content={canonicalUrl} />}
      {!noindex && imageUrl && <meta property="og:image" content={imageUrl} />}
      {!noindex && imageUrl && imageAlt && <meta property="og:image:alt" content={imageAlt} />}
      {!noindex && (
        <meta name="twitter:card" content={imageUrl ? 'summary_large_image' : 'summary'} />
      )}

      {!noindex && jsonLd && (
        <script type="application/ld+json">{serializeJsonLd(jsonLd)}</script>
      )}
    </Helmet>
  );
}
