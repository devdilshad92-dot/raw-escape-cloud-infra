import type { NavLink, NavLinkKey, NavigationConfig } from '../types/landing';

/** Every menu key, in the order missing keys are offered to admins. */
export const NAV_LINK_KEYS: NavLinkKey[] = [
  'home',
  'upcoming_treks',
  'destinations',
  'beginner_guide',
  'traveller_stories',
  'faqs',
  'verify_certificate',
];

/** Mirrors `NavLinkSchema.label` / `NavCtaSchema.label` in `backend/app/schemas/public.py`. */
export const MAX_NAV_LABEL_LENGTH = 40;

/** Stored links first (admin order), then any key not yet in the menu, switched off. */
export function toNavigationRows(navigation: NavigationConfig): NavLink[] {
  const present = new Set(navigation.links.map((link) => link.key));
  return [
    ...navigation.links,
    ...NAV_LINK_KEYS.filter((key) => !present.has(key)).map((key) => ({
      key,
      label: '',
      showOnDesktop: false,
      showOnMobile: false,
    })),
  ];
}

export function moveNavRow(rows: NavLink[], index: number, delta: -1 | 1): NavLink[] {
  const target = index + delta;
  if (target < 0 || target >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

type Result = { value: NavigationConfig | null; error: null } | { value: null; error: string };

const clean = (label: string) => label.split(/\s+/).filter(Boolean).join(' ');

/**
 * Validate the menu before saving. Unlabelled rows that are switched off everywhere are
 * dropped (the link stays hidden); a shown link or enabled button needs a label.
 */
export function normalizeNavigation(navigation: NavigationConfig | null | undefined): Result {
  if (!navigation) return { value: null, error: null };
  const links: NavLink[] = [];
  for (const row of navigation.links) {
    const label = clean(row.label);
    const shown = row.showOnDesktop || row.showOnMobile;
    if (!label) {
      if (shown) return { value: null, error: 'Give every shown menu link a label.' };
      continue;
    }
    if (label.length > MAX_NAV_LABEL_LENGTH) {
      return {
        value: null,
        error: `Menu labels must be ${MAX_NAV_LABEL_LENGTH} characters or fewer.`,
      };
    }
    links.push({ ...row, label });
  }
  const ctas = { desktopCta: navigation.desktopCta, whatsappCta: navigation.whatsappCta };
  for (const cta of Object.values(ctas)) {
    const label = clean(cta.label);
    // The API keeps a label even for a switched-off button, ready for when it is enabled.
    if (!label) return { value: null, error: 'Give each menu button a label.' };
    if (label.length > MAX_NAV_LABEL_LENGTH) {
      return {
        value: null,
        error: `Menu labels must be ${MAX_NAV_LABEL_LENGTH} characters or fewer.`,
      };
    }
  }
  return {
    value: {
      links,
      desktopCta: { ...navigation.desktopCta, label: clean(navigation.desktopCta.label) },
      whatsappCta: { ...navigation.whatsappCta, label: clean(navigation.whatsappCta.label) },
    },
    error: null,
  };
}
