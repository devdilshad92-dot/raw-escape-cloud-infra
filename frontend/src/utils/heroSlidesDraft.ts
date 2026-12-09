import type { HeroSlide } from '../types/landing';

/** Mirrors the API limits in `HeroSlideSchema` / `AdminSettingsUpdate`. */
export const MAX_HERO_SLIDES = 8;
export const HERO_AUTOPLAY_MIN_MS = 2000;
export const HERO_AUTOPLAY_MAX_MS = 20000;

const SLIDE_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

/** A fresh, URL-safe slide id that is not already used in `existing`. */
export function newHeroSlideId(existing: HeroSlide[]): string {
  const used = new Set(existing.map((slide) => slide.id));
  for (let n = existing.length + 1; ; n += 1) {
    const id = `slide-${n}`;
    if (!used.has(id)) return id;
  }
}

export function emptyHeroSlide(existing: HeroSlide[]): HeroSlide {
  return {
    id: newHeroSlideId(existing),
    imageUrl: '',
    imageAlt: '',
    badgeText: '',
    headline: '',
    subheadline: '',
    primaryCtaLabel: '',
    primaryCtaHref: '',
    secondaryCtaLabel: '',
    secondaryCtaHref: '',
  };
}

/** Moves the slide at `index` one step up (-1) or down (+1); out-of-range moves are no-ops. */
export function moveHeroSlide(slides: HeroSlide[], index: number, step: -1 | 1): HeroSlide[] {
  const target = index + step;
  if (target < 0 || target >= slides.length) return slides;
  const next = [...slides];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Trims every slide and reports the first problem the API would reject. */
export function normalizeHeroSlides(slides: HeroSlide[] | undefined): {
  value: HeroSlide[];
  error: string | null;
} {
  const list = slides ?? [];
  if (list.length > MAX_HERO_SLIDES) {
    return { value: [], error: `The hero carousel can have at most ${MAX_HERO_SLIDES} slides.` };
  }
  const value: HeroSlide[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of list.entries()) {
    const slide = Object.fromEntries(
      Object.entries(raw).map(([key, text]) => [key, String(text ?? '').trim()]),
    ) as unknown as HeroSlide;
    const name = `Hero slide ${index + 1}`;
    if (!SLIDE_ID_PATTERN.test(slide.id)) {
      return { value: [], error: `${name} has an invalid id.` };
    }
    if (ids.has(slide.id)) return { value: [], error: `${name} repeats another slide's id.` };
    ids.add(slide.id);
    if (!slide.imageUrl) return { value: [], error: `${name} needs an image URL.` };
    if (!slide.imageAlt) return { value: [], error: `${name} needs image alt text.` };
    if (!slide.headline) return { value: [], error: `${name} needs a headline.` };
    for (const [which, label, href] of [
      ['main', slide.primaryCtaLabel, slide.primaryCtaHref],
      ['second', slide.secondaryCtaLabel, slide.secondaryCtaHref],
    ] as const) {
      if (Boolean(label) !== Boolean(href)) {
        return { value: [], error: `${name}: the ${which} button needs both a label and a link.` };
      }
    }
    value.push(slide);
  }
  return { value, error: null };
}

export function validateHeroAutoplay(ms: number | undefined): string | null {
  const value = ms ?? 0;
  if (value === 0) return null;
  if (!Number.isInteger(value) || value < HERO_AUTOPLAY_MIN_MS || value > HERO_AUTOPLAY_MAX_MS) {
    return `Slide duration must be 0 (off) or between ${HERO_AUTOPLAY_MIN_MS / 1000} and ${HERO_AUTOPLAY_MAX_MS / 1000} seconds.`;
  }
  return null;
}
