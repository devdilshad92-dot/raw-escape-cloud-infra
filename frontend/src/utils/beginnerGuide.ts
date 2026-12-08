import type { BeginnerGuide, BeginnerGuideStep } from '../types/landing';

/** Mirrors `BeginnerGuideSchema` limits. */
export const BEGINNER_GUIDE_LIMITS = {
  steps: 3,
  heading: 160,
  subtitle: 300,
  title: 80,
  description: 300,
} as const;

export const EMPTY_GUIDE_STEP: BeginnerGuideStep = { title: '', description: '' };

/** Editable copy with exactly three step slots. */
export function toGuideDraft(guide: BeginnerGuide | null | undefined): BeginnerGuide {
  const steps = [...(guide?.steps ?? [])];
  while (steps.length < BEGINNER_GUIDE_LIMITS.steps) steps.push({ ...EMPTY_GUIDE_STEP });
  return {
    heading: guide?.heading ?? '',
    subtitle: guide?.subtitle ?? '',
    steps: steps.slice(0, BEGINNER_GUIDE_LIMITS.steps),
  };
}

/**
 * Normalize the guide for saving: an all-empty guide becomes `null` (hidden), blank step
 * slots are dropped, and incomplete steps or a missing heading are reported.
 */
export function normalizeBeginnerGuide(
  guide: BeginnerGuide | null,
): { value: BeginnerGuide | null; error: string | null } {
  if (!guide) return { value: null, error: null };
  const heading = guide.heading.trim();
  const subtitle = guide.subtitle.trim();
  const steps = guide.steps
    .map((step) => ({ title: step.title.trim(), description: step.description.trim() }))
    .filter((step) => step.title || step.description);

  if (!heading && !subtitle && steps.length === 0) return { value: null, error: null };
  const value = { heading, subtitle, steps };
  if (!heading) return { value, error: 'The beginner guide needs a heading.' };
  if (steps.length === 0) return { value, error: 'Add at least one beginner guide step.' };
  if (steps.some((step) => !step.title || !step.description)) {
    return { value, error: 'Each beginner guide step needs a title and a description.' };
  }
  return { value, error: null };
}
