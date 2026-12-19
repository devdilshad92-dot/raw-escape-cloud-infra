/**
 * TypeScript contracts mirroring `backend/app/schemas/location.py`
 * and enums in `backend/app/models/location.py` (camelCase JSON).
 */

export const LOCATION_TYPES = [
  'COUNTRY',
  'STATE',
  'DISTRICT',
  'REGION',
  'CITY',
  'VILLAGE',
  'DESTINATION',
  'PEAK',
  'PASS',
  'BASE_CAMP',
  'CAMPSITE',
  'TREK_START',
  'TREK_END',
  'VIEWPOINT',
  'WATERFALL',
  'LAKE',
  'BEACH',
  'FOREST_CHECKPOINT',
  'PICKUP_POINT',
  'DROP_POINT',
  'RAILWAY_STATION',
  'AIRPORT',
  'ACCOMMODATION',
  'HOSPITAL',
  'EMERGENCY_SERVICE',
  'CUSTOM',
] as const;

export type LocationType = (typeof LOCATION_TYPES)[number];

export const LOCATION_TYPE_LABELS: Record<LocationType, string> = {
  COUNTRY: 'Country',
  STATE: 'State',
  DISTRICT: 'District',
  REGION: 'Region',
  CITY: 'City',
  VILLAGE: 'Village',
  DESTINATION: 'Destination',
  PEAK: 'Peak',
  PASS: 'Mountain pass',
  BASE_CAMP: 'Base camp',
  CAMPSITE: 'Campsite',
  TREK_START: 'Trek start',
  TREK_END: 'Trek end',
  VIEWPOINT: 'Viewpoint',
  WATERFALL: 'Waterfall',
  LAKE: 'Lake',
  BEACH: 'Beach',
  FOREST_CHECKPOINT: 'Forest checkpoint',
  PICKUP_POINT: 'Pickup point',
  DROP_POINT: 'Drop point',
  RAILWAY_STATION: 'Railway station',
  AIRPORT: 'Airport',
  ACCOMMODATION: 'Accommodation',
  HOSPITAL: 'Hospital',
  EMERGENCY_SERVICE: 'Emergency service',
  CUSTOM: 'Other',
};

export type LocationStatus = 'REVIEW' | 'VERIFIED';

export const LOCATION_STATUS_LABELS: Record<LocationStatus, string> = {
  REVIEW: 'Needs review',
  VERIFIED: 'Verified',
};

export const LOCATION_RELATIONS = [
  'BASE_CAMP',
  'SUMMIT',
  'START',
  'END',
  'PICKUP',
  'STAY',
  'NEARBY',
] as const;

export type LocationRelation = (typeof LOCATION_RELATIONS)[number];

export const LOCATION_RELATION_LABELS: Record<LocationRelation, string> = {
  BASE_CAMP: 'Base camp',
  SUMMIT: 'Summit',
  START: 'Start point',
  END: 'End point',
  PICKUP: 'Pickup point',
  STAY: 'Stay',
  NEARBY: 'Nearby place',
};

export type LocationArchivedFilter = 'active' | 'archived' | 'all';

/** Enum subsets for the cascading area browser in `LocationPicker`. */
export const DESTINATION_PICKER_TYPES: LocationType[] = [
  'DESTINATION',
  'CITY',
  'VILLAGE',
  'REGION',
];
export const LANDMARK_PICKER_TYPES: LocationType[] = [
  'PEAK',
  'PASS',
  'VIEWPOINT',
  'WATERFALL',
  'LAKE',
  'BEACH',
];
export const BASE_CAMP_PICKER_TYPES: LocationType[] = [
  'BASE_CAMP',
  'CAMPSITE',
  'TREK_START',
  'ACCOMMODATION',
];

export interface LocationRelatedInput {
  locationId: string;
  relation: LocationRelation;
}

export interface LocationWriteRequest {
  name: string;
  altNames: string[];
  types: LocationType[];
  parentId: string | null;
  country: string | null;
  countryCode: string | null;
  state: string | null;
  districts: string[];
  region: string | null;
  town: string | null;
  latitude: number | null;
  longitude: number | null;
  elevationM: number | null;
  timezone: string | null;
  description: string | null;
  source: string | null;
  sourceReference: string | null;
  isPublic: boolean;
  related: LocationRelatedInput[];
  confirmDuplicate: boolean;
}

export interface LocationSummary {
  id: string;
  name: string;
  altNames: string[];
  types: LocationType[];
  parentId: string | null;
  parentName: string | null;
  country: string | null;
  countryCode: string | null;
  state: string | null;
  districts: string[];
  region: string | null;
  town: string | null;
  latitude: number | null;
  longitude: number | null;
  elevationM: number | null;
  timezone: string | null;
  status: LocationStatus;
  isPublic: boolean;
  isArchived: boolean;
  mapUrl: string | null;
  missing: string[];
  tripCount: number;
  updatedAt: string;
}

export interface LocationRelatedItem {
  id: string;
  name: string;
  types: LocationType[];
  relation: LocationRelation;
  direction: 'out' | 'in';
  isArchived: boolean;
}

export interface LocationChildItem {
  id: string;
  name: string;
  types: LocationType[];
  isArchived: boolean;
}

export interface LocationDetail extends LocationSummary {
  description: string | null;
  source: string | null;
  sourceReference: string | null;
  verifiedAt: string | null;
  verifiedByName: string | null;
  createdAt: string;
  related: LocationRelatedItem[];
  children: LocationChildItem[];
}

export interface LocationListResponse {
  items: LocationSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface LocationUsageTripItem {
  id: string;
  title: string;
  slug: string;
  isPublished: boolean;
}

export interface LocationUsageResponse {
  trips: LocationUsageTripItem[];
}

export interface LocationFacetsResponse {
  countries: string[];
  states: string[];
  districts: string[];
}

export interface LocationDuplicate {
  id: string;
  name: string;
  state: string | null;
  districts: string[];
  distanceM: number | null;
  reason: 'same_name' | 'nearby';
  isArchived: boolean;
}

export interface LocationListParams {
  search?: string;
  country?: string;
  state?: string;
  district?: string;
  type?: LocationType[];
  status?: LocationStatus;
  archived?: LocationArchivedFilter;
  relatedTo?: string;
  ids?: string[];
  page?: number;
  pageSize?: number;
}

export interface LocationFacetsParams {
  country?: string;
  state?: string;
}

export interface LocationDuplicateParams {
  name?: string;
  state?: string;
  districts?: string[];
  latitude?: number | null;
  longitude?: number | null;
  excludeId?: string;
}

/** Shared helper for displaying area strings without inventing missing data. */
export function formatLocationArea(place: {
  districts?: string[];
  state?: string | null;
  country?: string | null;
}): string {
  const parts: string[] = [];
  if (place.districts && place.districts.length > 0) {
    parts.push(place.districts.join(', '));
  }
  if (place.state) parts.push(place.state);
  if (place.country) parts.push(place.country);
  return parts.join(', ');
}

/** Format elevation in metres (0 is valid and displays as "0 m"). */
export function formatElevationM(elevationM: number | null | undefined): string | null {
  if (elevationM === null || elevationM === undefined || !Number.isFinite(elevationM)) {
    return null;
  }
  return `${elevationM.toLocaleString('en-IN')} m`;
}

/** Convert metres to rounded feet (0 stays 0). */
export function metresToFeet(elevationM: number): number {
  return Math.round(elevationM * 3.28084);
}
