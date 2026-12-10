import type { AdminSettingsPayload } from '../types/admin';
import type { LandingSectionConfig } from '../types/landing';

/** Admin-facing names of the homepage blocks (interface text, not CMS content). */
export const LANDING_SECTION_LABELS: Record<LandingSectionConfig['key'], string> = {
  hero: 'Hero',
  upcoming_batches: 'Upcoming Batches',
  social_gallery: 'Social Gallery',
  reviews: 'Traveller Stories',
  beginner_guide: 'New to Trekking? Guide',
  faqs: 'FAQs',
};

/** Visible homepage sections in their unsaved order. */
export function orderedVisibleSections(draft: AdminSettingsPayload): LandingSectionConfig[] {
  return [...(draft.sectionsConfig ?? [])]
    .filter((section) => section.visible)
    .sort((a, b) => a.order - b.order);
}
