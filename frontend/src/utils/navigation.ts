import type { LandingSectionKey, NavLinkKey, NavigationConfig } from '../types/landing';

/** Where each CMS menu key points. Labels and placement come from site settings. */
const ROUTES: Partial<Record<NavLinkKey, string>> = {
  home: '/',
  destinations: '/destinations',
  verify_certificate: '/verify-certificate',
};

/** Menu keys that jump to a homepage section, with that section's key and anchor id. */
const SECTION_TARGETS: Partial<Record<NavLinkKey, { section: LandingSectionKey; anchor: string }>> =
  {
    upcoming_treks: { section: 'upcoming_batches', anchor: 'upcoming-batches' },
    beginner_guide: { section: 'beginner_guide', anchor: 'beginner-guide' },
    traveller_stories: { section: 'reviews', anchor: 'traveller-stories' },
    faqs: { section: 'faqs', anchor: 'faqs' },
  };

export interface ResolvedNavLink {
  key: NavLinkKey;
  label: string;
  href: string;
  /** Same-page anchor (`#…`): render a plain `<a>` rather than a router link. */
  isAnchor: boolean;
}

interface ResolveOptions {
  placement: 'desktop' | 'mobile';
  isHomepage: boolean;
  /** Visible homepage sections; when unknown, section links are kept. */
  homepageSections?: LandingSectionKey[];
}

/**
 * The CMS menu for one placement, in admin order. Section links are dropped when the
 * homepage hides that section, and point at `/#anchor` from other pages.
 */
export function resolveNavLinks(
  navigation: NavigationConfig | null | undefined,
  { placement, isHomepage, homepageSections }: ResolveOptions,
): ResolvedNavLink[] {
  if (!navigation) return [];
  return navigation.links.flatMap((link) => {
    if (placement === 'desktop' ? !link.showOnDesktop : !link.showOnMobile) return [];
    if (link.key === 'home' && isHomepage) return [];
    const route = ROUTES[link.key];
    if (route) return [{ key: link.key, label: link.label, href: route, isAnchor: false }];
    const target = SECTION_TARGETS[link.key];
    if (!target) return [];
    if (homepageSections && !homepageSections.includes(target.section)) return [];
    return [
      {
        key: link.key,
        label: link.label,
        href: isHomepage ? `#${target.anchor}` : `/#${target.anchor}`,
        isAnchor: isHomepage,
      },
    ];
  });
}
