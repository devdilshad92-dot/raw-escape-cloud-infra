/**
 * Contracts for editable trek-form option lists (Upgrade 4.0 Stage 2).
 * Mirrors `backend/app/schemas/form_option.py` and `backend/app/models/form_option.py`.
 */

export const FORM_OPTION_GROUPS = [
  'STAY',
  'MEAL',
  'DIET',
  'TERRAIN',
  'TRANSPORT',
  'SEASON',
  'DIFFICULTY',
] as const;

export type FormOptionGroup = (typeof FORM_OPTION_GROUPS)[number];

export const FORM_OPTION_GROUP_LABELS: Record<FormOptionGroup, string> = {
  STAY: 'Stay',
  MEAL: 'Meals',
  DIET: 'Food options',
  TERRAIN: 'Terrain',
  TRANSPORT: 'Transport',
  SEASON: 'Best seasons',
  DIFFICULTY: 'Difficulty',
};

export interface FormOptionItem {
  id: string;
  label: string;
  isActive: boolean;
}

export interface FormOptionsAllResponse {
  groups: Record<FormOptionGroup, FormOptionItem[]>;
}

export interface FormOptionReplaceItem {
  id?: string | null;
  label: string;
  isActive: boolean;
}

export const MAX_FORM_OPTIONS_PER_GROUP = 60;
export const MAX_FORM_OPTION_LENGTH = 60;
export const MAX_TRIP_TAG_LIST = 8;
export const MAX_DAY_WAYPOINTS = 10;
export const MAX_DAY_TERRAIN = 8;
export const MAX_DAY_TRANSPORT = 6;
export const MAX_DAY_NOTES_LENGTH = 500;
export const MAX_DAY_TAG_LENGTH = 60;
export const MAX_ITINERARY_MEALS = 8;
export const MAX_MEAL_LENGTH = 40;
export const MAX_DAY_DURATION_HOURS = 48;
