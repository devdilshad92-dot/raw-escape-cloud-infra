/** The unsaved trek being edited in the admin form, and how a saved trek becomes one. */
import type { AdminTrip } from '../types/admin';
import type {
  GalleryImage,
  PickupPoint,
  TrailCondition,
  TripAvailabilityStatus,
} from '../types/landing';
import {
  EMPTY_BROCHURE_DRAFT,
  toBrochureDraft,
  type BrochureCustomizerDraft,
} from './brochureCustomizer';
import { isoToIstInputValue } from './cmsDepthHelpers';
import { createEmptyItineraryDay, toItineraryDrafts, type ItineraryDayDraft } from './elevationProfile';
import { toGearDrafts, type GearDraft } from './gearDraft';
import { toPackageDrafts, type PackageDraft } from './packageDraft';
import { packingListToText } from './packingList';
import { toTravelNotesDraft, type TravelNotesDraft } from './travelInfo';
import { vibeBadgesToText } from './vibeBadges';

/** Pickup row being edited; coordinates stay as typed until saved. */
export type PickupPointDraft = PickupPoint & { latitudeText: string; longitudeText: string };

export const EMPTY_PICKUP: PickupPointDraft = {
  name: '',
  time: '',
  location: '',
  latitudeText: '',
  longitudeText: '',
};

export function toPickupDraft(point: PickupPoint): PickupPointDraft {
  return {
    ...point,
    latitudeText: point.latitude != null ? String(point.latitude) : '',
    longitudeText: point.longitude != null ? String(point.longitude) : '',
  };
}

export interface TripDraftState {
  editingTripId: string | null;
  slug: string;
  title: string;
  locationSummary: string;
  locationId: string | null;
  weatherLocationId: string | null;
  weatherLocationLabel: string;
  dietOptions: string[];
  bestSeasons: string[];
  durationLabel: string;
  difficulty: string;
  region: string;
  vibeBadgesText: string;
  maxAltitudeM: string;
  latitude: string;
  longitude: string;
  trailCondition: TrailCondition | '';
  trailStatusNote: string;
  travelNotes: TravelNotesDraft;
  cancellationPolicy: string;
  basePriceInr: string;
  originalPriceInr: string;
  groupDiscountMinSeats: string;
  groupDiscountPercent: string;
  advanceAmountInr: string;
  groupDiscountLabel: string;
  reportingTimeLabel: string;
  malayalamSummary: string;
  coverImageUrl: string;
  coverImageAlt: string;
  shortDescription: string;
  description: string;
  inclusionsText: string;
  exclusionsText: string;
  packingText: string;
  categoryIds: string[];
  itinerary: ItineraryDayDraft[];
  requiresPermit: boolean;
  pickupPoints: PickupPointDraft[];
  packages: PackageDraft[];
  gearItems: GearDraft[];
  isFeatured: boolean;
  isPublished: boolean;
  publishAt: string;
  unpublishAt: string;
  seoTitle: string;
  seoDescription: string;
  seoImageUrl: string;
  seoNoindex: boolean;
  structuredLoaded: boolean;
  availabilityStatus: TripAvailabilityStatus;
  reopensLabel: string;
  seasonalNotice: string;
  galleryImages: GalleryImage[];
  /** False when an older API omitted the gallery, so saving must not overwrite it. */
  galleryLoaded: boolean;
  brochure: BrochureCustomizerDraft;
}

export const EMPTY_TRIP_DRAFT: TripDraftState = {
  editingTripId: null,
  slug: '',
  title: '',
  locationSummary: '',
  locationId: null,
  weatherLocationId: null,
  weatherLocationLabel: '',
  dietOptions: [],
  bestSeasons: [],
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  region: '',
  vibeBadgesText: '',
  maxAltitudeM: '',
  latitude: '',
  longitude: '',
  trailCondition: '',
  trailStatusNote: '',
  travelNotes: toTravelNotesDraft(null),
  cancellationPolicy: '',
  basePriceInr: '2500',
  originalPriceInr: '',
  groupDiscountMinSeats: '',
  groupDiscountPercent: '',
  advanceAmountInr: '',
  groupDiscountLabel: '',
  reportingTimeLabel: '',
  malayalamSummary: '',
  coverImageUrl: '',
  coverImageAlt: '',
  shortDescription: '',
  description: '',
  inclusionsText: '',
  exclusionsText: '',
  packingText: '',
  categoryIds: [],
  itinerary: [],
  requiresPermit: false,
  pickupPoints: [{ ...EMPTY_PICKUP }],
  packages: [],
  gearItems: [],
  isFeatured: false,
  isPublished: true,
  publishAt: '',
  unpublishAt: '',
  seoTitle: '',
  seoDescription: '',
  seoImageUrl: '',
  seoNoindex: false,
  structuredLoaded: true,
  availabilityStatus: 'ACTIVE',
  reopensLabel: '',
  seasonalNotice: '',
  galleryImages: [],
  galleryLoaded: true,
  brochure: EMPTY_BROCHURE_DRAFT,
};

/** A blank new trek with one empty day, as "Add Destination" opens it. */
export function newTripDraft(): TripDraftState {
  return {
    ...EMPTY_TRIP_DRAFT,
    itinerary: [createEmptyItineraryDay()],
    pickupPoints: [{ ...EMPTY_PICKUP }],
  };
}

export function tripToDraft(trip: AdminTrip): TripDraftState {
  const hasStructured = trip.itinerary !== undefined;
  return {
    editingTripId: trip.id,
    slug: trip.slug,
    title: trip.title,
    locationSummary: trip.locationSummary,
    locationId: trip.locationId ?? null,
    weatherLocationId: trip.weatherLocationId ?? null,
    weatherLocationLabel: trip.weatherLocationLabel ?? '',
    dietOptions: [...(trip.dietOptions ?? [])],
    bestSeasons: [...(trip.bestSeasons ?? [])],
    durationLabel: trip.durationLabel,
    difficulty: trip.difficulty,
    region: trip.region ?? '',
    vibeBadgesText: vibeBadgesToText(trip.vibeBadges),
    maxAltitudeM: trip.maxAltitudeM != null ? String(trip.maxAltitudeM) : '',
    latitude: trip.latitude != null ? String(trip.latitude) : '',
    longitude: trip.longitude != null ? String(trip.longitude) : '',
    trailCondition: trip.trailCondition ?? '',
    trailStatusNote: trip.trailStatusNote ?? '',
    travelNotes: toTravelNotesDraft(trip.howToReach),
    cancellationPolicy: trip.cancellationPolicy ?? '',
    basePriceInr: String(trip.basePriceInr),
    originalPriceInr: trip.originalPriceInr != null ? String(trip.originalPriceInr) : '',
    groupDiscountMinSeats:
      trip.groupDiscountMinSeats != null ? String(trip.groupDiscountMinSeats) : '',
    groupDiscountPercent:
      trip.groupDiscountPercent != null ? String(trip.groupDiscountPercent) : '',
    advanceAmountInr: trip.advanceAmountInr != null ? String(trip.advanceAmountInr) : '',
    groupDiscountLabel: trip.groupDiscountLabel ?? '',
    reportingTimeLabel: trip.reportingTimeLabel ?? '',
    malayalamSummary: trip.malayalamSummary ?? '',
    coverImageUrl: trip.coverImageUrl,
    coverImageAlt: trip.coverImageAlt,
    shortDescription: trip.shortDescription ?? '',
    description: trip.description ?? '',
    inclusionsText: hasStructured ? (trip.inclusions ?? []).join('\n') : '',
    exclusionsText: hasStructured ? (trip.exclusions ?? []).join('\n') : '',
    packingText: hasStructured ? packingListToText(trip.packingList ?? []) : '',
    categoryIds: trip.categoryIds,
    itinerary: hasStructured ? toItineraryDrafts(trip.itinerary ?? []) : [],
    requiresPermit: trip.requiresPermit ?? false,
    pickupPoints: hasStructured ? (trip.pickupPoints ?? []).map(toPickupDraft) : [],
    packages: toPackageDrafts(trip.packages),
    gearItems: toGearDrafts(trip.gearItems),
    isFeatured: trip.isFeatured,
    isPublished: trip.isPublished,
    publishAt: isoToIstInputValue(trip.publishAt),
    unpublishAt: isoToIstInputValue(trip.unpublishAt),
    seoTitle: trip.seoTitle ?? '',
    seoDescription: trip.seoDescription ?? '',
    seoImageUrl: trip.seoImageUrl ?? '',
    seoNoindex: Boolean(trip.seoNoindex),
    structuredLoaded: hasStructured,
    availabilityStatus: trip.availabilityStatus ?? 'ACTIVE',
    reopensLabel: trip.reopensLabel ?? '',
    seasonalNotice: trip.seasonalNotice ?? '',
    galleryImages: trip.galleryImages ?? [],
    galleryLoaded: trip.galleryImages !== undefined,
    brochure: toBrochureDraft(trip),
  };
}

/** Same content, ignoring client-only row keys, so just opening a trek is not a change. */
export function sameDraft(a: TripDraftState, b: TripDraftState): boolean {
  const plain = (draft: TripDraftState) =>
    JSON.stringify(draft, (key, value: unknown) => (key === 'draftId' ? undefined : value));
  return a === b || plain(a) === plain(b);
}
