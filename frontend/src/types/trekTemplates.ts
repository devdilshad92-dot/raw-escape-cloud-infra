/** Mirrors `backend/app/schemas/trek_template.py`. */
import type { BrochureSections } from './brochure';
import type { PackingCategory } from './landing';

export interface TemplateDay {
  title: string;
  description: string;
  stay?: string | null;
  meals?: string[];
  terrain?: string[];
  transport?: string[];
  notes?: string | null;
}

export interface TrekTemplateContent {
  durationLabel?: string | null;
  difficulty?: string | null;
  itinerary?: TemplateDay[] | null;
  inclusions?: string[] | null;
  exclusions?: string[] | null;
  packingList?: PackingCategory[] | null;
  dietOptions?: string[] | null;
  bestSeasons?: string[] | null;
  vibeBadges?: string[] | null;
  brochureSections?: BrochureSections | null;
}

export type TemplateSectionKey = keyof TrekTemplateContent;

export const TEMPLATE_SECTION_LABELS: Record<TemplateSectionKey, string> = {
  durationLabel: 'Duration',
  difficulty: 'Difficulty',
  itinerary: 'Itinerary days',
  inclusions: 'Inclusions',
  exclusions: 'Exclusions',
  packingList: 'Packing list',
  dietOptions: 'Food options',
  bestSeasons: 'Best seasons',
  vibeBadges: 'Vibe badges',
  brochureSections: 'Brochure sections',
};
export const TEMPLATE_SECTION_KEYS = Object.keys(TEMPLATE_SECTION_LABELS) as TemplateSectionKey[];

export interface TrekTemplateSummary {
  id: string;
  name: string;
  description: string | null;
  sections: string[];
  dayCount: number;
  isArchived: boolean;
  updatedAt: string;
}

export interface TrekTemplateDetail extends TrekTemplateSummary {
  content: TrekTemplateContent;
  createdAt: string;
}

export interface TrekTemplateWrite {
  name: string;
  description: string | null;
  content: TrekTemplateContent;
}
