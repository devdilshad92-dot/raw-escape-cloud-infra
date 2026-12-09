import { useState } from 'react';
import {
  createAdminCategory,
  createAdminTrip,
  deleteAdminCategory,
  deleteAdminTrip,
  updateAdminCategory,
  updateAdminTrip,
} from '../../services/adminCmsApi';
import { fetchPublicTripDetail } from '../../services/landingApi';
import type {
  AdminCategory,
  AdminTrip,
  AdminTripCreateInput,
  AdminTripUpdateInput,
} from '../../types/admin';
import type { ItineraryDay, PickupPoint, TrailCondition } from '../../types/landing';
import { parseGroupDiscount } from '../../utils/groupDiscount';
import { packingListToText, parsePackingListText } from '../../utils/packingList';
import {
  MAX_CANCELLATION_POLICY_LENGTH,
  MAX_TRAVEL_NOTE_LENGTH,
  TRAVEL_MODES,
  toHowToReachPayload,
  toTravelNotesDraft,
  type TravelNotesDraft,
} from '../../utils/travelInfo';
import { parseMaxAltitude } from '../../utils/altitude';
import { parseReferencePrice } from '../../utils/referencePrice';
import { BrochureStudioModal } from './BrochureStudioModal';
import { S3UploadField } from './S3UploadField';
import { TripPackagesEditor } from './TripPackagesEditor';
import { GearItemsEditor } from './GearItemsEditor';
import { parseGearDrafts, toGearDrafts, type GearDraft } from '../../utils/gearDraft';
import { parsePackageDrafts, toPackageDrafts, type PackageDraft } from '../../utils/packageDraft';

interface AdminCatalogSectionProps {
  categories: AdminCategory[];
  trips: AdminTrip[];
  canManageCategories: boolean;
  canManageTrips: boolean;
  canGenerateBrochures?: boolean;
  getToken: () => Promise<string | null>;
  onCategoriesChange: (next: AdminCategory[]) => void;
  onTripsChange: (next: AdminTrip[]) => void;
}

interface TripDraftState {
  editingTripId: string | null;
  slug: string;
  title: string;
  locationSummary: string;
  durationLabel: string;
  difficulty: string;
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
  coverImageUrl: string;
  coverImageAlt: string;
  shortDescription: string;
  description: string;
  inclusionsText: string;
  exclusionsText: string;
  packingText: string;
  categoryIds: string[];
  itinerary: ItineraryDay[];
  pickupPoints: PickupPoint[];
  packages: PackageDraft[];
  gearItems: GearDraft[];
  isFeatured: boolean;
  isPublished: boolean;
  structuredLoaded: boolean;
}

const EMPTY_TRIP_DRAFT: TripDraftState = {
  editingTripId: null,
  slug: '',
  title: '',
  locationSummary: '',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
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
  coverImageUrl: '',
  coverImageAlt: '',
  shortDescription: '',
  description: '',
  inclusionsText: '',
  exclusionsText: '',
  packingText: '',
  categoryIds: [],
  itinerary: [{ day: 1, title: '', description: '' }],
  pickupPoints: [{ name: '', time: '', location: '' }],
  packages: [],
  gearItems: [],
  isFeatured: false,
  isPublished: true,
  structuredLoaded: true,
};

function parseLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function parseCoordinatePair(
  latText: string,
  lngText: string,
  contextLabel: string,
): { ok: true; latitude: number | null; longitude: number | null } | { ok: false; error: string } {
  const latStr = latText.trim();
  const lngStr = lngText.trim();
  if (!latStr && !lngStr) {
    return { ok: true, latitude: null, longitude: null };
  }
  if (!latStr || !lngStr) {
    return { ok: false, error: `Set both latitude and longitude for ${contextLabel}, or leave both empty.` };
  }
  const lat = Number(latStr);
  const lng = Number(lngStr);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return { ok: false, error: `${contextLabel} latitude must be between -90 and 90.` };
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { ok: false, error: `${contextLabel} longitude must be between -180 and 180.` };
  }
  return { ok: true, latitude: lat, longitude: lng };
}

/**
 * Category and Trip / Itinerary CRUD manager for Content & Operations admins.
 */
export function AdminCatalogSection({
  categories,
  trips,
  canManageCategories,
  canManageTrips,
  canGenerateBrochures = false,
  getToken,
  onCategoriesChange,
  onTripsChange,
}: AdminCatalogSectionProps) {
  const [brochureTrip, setBrochureTrip] = useState<AdminTrip | null>(null);
  // Category form state
  const [catSlug, setCatSlug] = useState('');
  const [catLabel, setCatLabel] = useState('');
  const [catOrder, setCatOrder] = useState('0');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);

  // Trip form state
  const [isTripFormOpen, setIsTripFormOpen] = useState(false);
  const [tripDraft, setTripDraft] = useState<TripDraftState>(EMPTY_TRIP_DRAFT);

  const [busyAction, setBusyAction] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    kind: 'category' | 'trip';
    id: string;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSaveCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!catLabel.trim() || (!editingCatId && !catSlug.trim())) {
      setError('Category slug and label are required.');
      return;
    }

    setError(null);
    setStatusMessage(null);
    setBusyAction(true);

    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');

      if (editingCatId) {
        const updated = await updateAdminCategory(token, editingCatId, {
          label: catLabel.trim(),
          displayOrder: Number(catOrder) || 0,
        });
        onCategoriesChange(categories.map((c) => (c.id === updated.id ? updated : c)));
        setStatusMessage(`Updated category "${updated.label}".`);
      } else {
        const created = await createAdminCategory(token, {
          slug: catSlug.trim().toLowerCase(),
          label: catLabel.trim(),
          displayOrder: Number(catOrder) || 0,
          isActive: true,
        });
        onCategoriesChange([...categories, created]);
        setStatusMessage(`Created category "${created.label}".`);
      }
      setEditingCatId(null);
      setCatSlug('');
      setCatLabel('');
      setCatOrder('0');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save category.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteCategory = async (category: AdminCategory) => {
    setError(null);
    setStatusMessage(null);
    setBusyAction(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      await deleteAdminCategory(token, category.id);
      onCategoriesChange(categories.filter((c) => c.id !== category.id));
      setStatusMessage(`Deleted category "${category.label}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete category.');
    } finally {
      setBusyAction(false);
      setPendingDelete(null);
    }
  };

  const openCreateTripForm = () => {
    setTripDraft(EMPTY_TRIP_DRAFT);
    setIsTripFormOpen(true);
    setError(null);
    setStatusMessage(null);
  };

  const openEditTripForm = async (trip: AdminTrip) => {
    setError(null);
    setStatusMessage(null);
    const baseDraft: TripDraftState = {
      editingTripId: trip.id,
      slug: trip.slug,
      title: trip.title,
      locationSummary: trip.locationSummary,
      durationLabel: trip.durationLabel,
      difficulty: trip.difficulty,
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
      coverImageUrl: trip.coverImageUrl,
      coverImageAlt: trip.coverImageAlt,
      shortDescription: trip.shortDescription ?? '',
      description: trip.description ?? '',
      inclusionsText: '',
      exclusionsText: '',
      packingText: '',
      categoryIds: trip.categoryIds,
      itinerary: [],
      pickupPoints: [],
      packages: toPackageDrafts(trip.packages),
      gearItems: toGearDrafts(trip.gearItems),
      isFeatured: trip.isFeatured,
      isPublished: trip.isPublished,
      structuredLoaded: false,
    };

    setTripDraft(baseDraft);
    setIsTripFormOpen(true);

    if (trip.isPublished) {
      try {
        const detail = await fetchPublicTripDetail(trip.slug);
        setTripDraft((curr) =>
          curr.editingTripId === trip.id
            ? {
                ...curr,
                inclusionsText: detail.inclusions.join('\n'),
                exclusionsText: detail.exclusions.join('\n'),
                packingText: packingListToText(detail.packingList),
                itinerary: detail.itinerary,
                pickupPoints: detail.pickupPoints,
                structuredLoaded: true,
              }
            : curr,
        );
      } catch {
        // Leave structuredLoaded false so untouched itinerary/pickup arrays aren't wiped.
      }
    }
  };

  const handleSaveTrip = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tripDraft.title.trim() || !tripDraft.locationSummary.trim() || !tripDraft.coverImageUrl.trim()) {
      setError('Trip title, location summary, and cover image URL are required.');
      return;
    }
    if (!tripDraft.editingTripId && !tripDraft.slug.trim()) {
      setError('Trip URL slug is required.');
      return;
    }
    const activePrice = Number(tripDraft.basePriceInr) || 0;
    const reference = parseReferencePrice(tripDraft.originalPriceInr, activePrice);
    if (!reference.ok) {
      setError(reference.error);
      return;
    }
    const groupDiscount = parseGroupDiscount(
      tripDraft.groupDiscountMinSeats,
      tripDraft.groupDiscountPercent,
    );
    if (!groupDiscount.ok) {
      setError(groupDiscount.error);
      return;
    }
    const packing = parsePackingListText(tripDraft.packingText);
    if (!packing.ok) {
      setError(packing.error);
      return;
    }
    const packages = parsePackageDrafts(tripDraft.packages);
    if (!packages.ok) {
      setError(packages.error);
      return;
    }
    const gearItems = parseGearDrafts(tripDraft.gearItems);
    if (!gearItems.ok) {
      setError(gearItems.error);
      return;
    }
    const altitude = parseMaxAltitude(tripDraft.maxAltitudeM);
    if (!altitude.ok) {
      setError(altitude.error);
      return;
    }
    const baseCoords = parseCoordinatePair(
      tripDraft.latitude,
      tripDraft.longitude,
      'base-camp weather',
    );
    if (!baseCoords.ok) {
      setError(baseCoords.error);
      return;
    }
    for (const pt of tripDraft.pickupPoints) {
      if (!pt.name.trim() && !pt.time.trim()) continue;
      if ((pt.latitude != null) !== (pt.longitude != null)) {
        setError(`Pickup point "${pt.name || 'unnamed'}" must have both latitude and longitude, or neither.`);
        return;
      }
    }
    if (Object.values(tripDraft.travelNotes).some((note) => note.trim().length > MAX_TRAVEL_NOTE_LENGTH)) {
      setError(`Each How to Reach note must be at most ${MAX_TRAVEL_NOTE_LENGTH} characters.`);
      return;
    }
    if (tripDraft.cancellationPolicy.trim().length > MAX_CANCELLATION_POLICY_LENGTH) {
      setError(`The cancellation policy must be at most ${MAX_CANCELLATION_POLICY_LENGTH} characters.`);
      return;
    }

    setError(null);
    setStatusMessage(null);
    setBusyAction(true);

    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');

      const validItinerary = tripDraft.itinerary
        .filter((d) => d.title.trim() || d.description.trim())
        .map((d, idx) => ({
          day: idx + 1,
          title: d.title.trim() || `Day ${idx + 1}`,
          description: d.description.trim(),
        }));
      const validPickups = tripDraft.pickupPoints
        .filter((p) => p.name.trim() && p.time.trim())
        .map((p) => ({
          name: p.name.trim(),
          time: p.time.trim(),
          location: p.location?.trim() || null,
          latitude: p.latitude ?? null,
          longitude: p.longitude ?? null,
        }));

      if (tripDraft.editingTripId) {
        const patch: AdminTripUpdateInput = {
          title: tripDraft.title.trim(),
          locationSummary: tripDraft.locationSummary.trim(),
          durationLabel: tripDraft.durationLabel.trim(),
          difficulty: tripDraft.difficulty.trim(),
          maxAltitudeM: altitude.value,
          latitude: baseCoords.latitude,
          longitude: baseCoords.longitude,
          trailCondition: tripDraft.trailCondition || null,
          trailStatusNote: tripDraft.trailStatusNote.trim() || null,
          howToReach: toHowToReachPayload(tripDraft.travelNotes),
          cancellationPolicy: tripDraft.cancellationPolicy.trim() || null,
          basePriceInr: activePrice,
          originalPriceInr: reference.value,
          groupDiscountMinSeats: groupDiscount.minSeats,
          groupDiscountPercent: groupDiscount.percent,
          coverImageUrl: tripDraft.coverImageUrl.trim(),
          coverImageAlt: tripDraft.coverImageAlt.trim() || tripDraft.title.trim(),
          shortDescription: tripDraft.shortDescription.trim() || null,
          description: tripDraft.description.trim() || null,
          packages: packages.value,
          gearItems: gearItems.value,
          categoryIds: tripDraft.categoryIds,
          isFeatured: tripDraft.isFeatured,
          isPublished: tripDraft.isPublished,
        };
        if (tripDraft.structuredLoaded) {
          patch.inclusions = parseLines(tripDraft.inclusionsText);
          patch.exclusions = parseLines(tripDraft.exclusionsText);
          patch.packingList = packing.value;
          patch.itinerary = validItinerary;
          patch.pickupPoints = validPickups;
        }
        const updated = await updateAdminTrip(token, tripDraft.editingTripId, patch);
        onTripsChange(trips.map((t) => (t.id === updated.id ? updated : t)));
        setStatusMessage(`Saved changes to "${updated.title}".`);
      } else {
        const payload: AdminTripCreateInput = {
          slug: tripDraft.slug.trim().toLowerCase(),
          title: tripDraft.title.trim(),
          locationSummary: tripDraft.locationSummary.trim(),
          durationLabel: tripDraft.durationLabel.trim(),
          difficulty: tripDraft.difficulty.trim(),
          maxAltitudeM: altitude.value,
          latitude: baseCoords.latitude,
          longitude: baseCoords.longitude,
          trailCondition: tripDraft.trailCondition || null,
          trailStatusNote: tripDraft.trailStatusNote.trim() || null,
          howToReach: toHowToReachPayload(tripDraft.travelNotes),
          cancellationPolicy: tripDraft.cancellationPolicy.trim() || null,
          basePriceInr: activePrice,
          originalPriceInr: reference.value,
          groupDiscountMinSeats: groupDiscount.minSeats,
          groupDiscountPercent: groupDiscount.percent,
          coverImageUrl: tripDraft.coverImageUrl.trim(),
          coverImageAlt: tripDraft.coverImageAlt.trim() || tripDraft.title.trim(),
          shortDescription: tripDraft.shortDescription.trim() || null,
          description: tripDraft.description.trim() || null,
          inclusions: parseLines(tripDraft.inclusionsText),
          exclusions: parseLines(tripDraft.exclusionsText),
          packingList: packing.value,
          itinerary: validItinerary,
          pickupPoints: validPickups,
          packages: packages.value,
          gearItems: gearItems.value,
          categoryIds: tripDraft.categoryIds,
          isFeatured: tripDraft.isFeatured,
          isPublished: tripDraft.isPublished,
        };
        const created = await createAdminTrip(token, payload);
        onTripsChange([...trips, created]);
        setStatusMessage(`Created destination "${created.title}".`);
      }
      setIsTripFormOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save destination.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteTrip = async (trip: AdminTrip) => {
    setError(null);
    setStatusMessage(null);
    setBusyAction(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      await deleteAdminTrip(token, trip.id);
      onTripsChange(trips.filter((t) => t.id !== trip.id));
      setStatusMessage(`Deleted destination "${trip.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete destination.');
    } finally {
      setBusyAction(false);
      setPendingDelete(null);
    }
  };

  return (
    <div className="flex flex-col gap-gutter-xl">
      {statusMessage && (
        <p role="status" className="p-gutter-md rounded-md bg-primary-container/30 font-body text-body-md text-primary">
          {statusMessage}
        </p>
      )}
      {error && (
        <p role="alert" className="p-gutter-md rounded-md bg-error-container/40 font-body text-body-md text-error">
          {error}
        </p>
      )}

      {/* Categories Section */}
      <section
        aria-labelledby="categories-mgr-heading"
        className="p-3.5 sm:p-gutter-lg rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-md"
      >
        <h2 id="categories-mgr-heading" className="font-headline text-title-lg text-on-surface">
          Trip Categories
        </h2>

        {categories.length === 0 && (
          <p className="font-body text-body-md text-on-surface-variant">
            No categories yet.{canManageCategories ? ' Add one below to group trips on the website.' : ''}
          </p>
        )}
        <div className="flex flex-wrap gap-gutter-xs">
          {categories.map((cat) => (
            <div
              key={cat.id}
              className="px-gutter-md py-gutter-xs rounded-full bg-surface border border-outline-variant inline-flex items-center gap-gutter-sm"
            >
              <span className="font-label text-label-md text-on-surface">
                {cat.label} ({cat.slug})
              </span>
              {canManageCategories && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCatId(cat.id);
                      setCatSlug(cat.slug);
                      setCatLabel(cat.label);
                      setCatOrder(String(cat.displayOrder));
                    }}
                    className="font-mono text-mono-sm text-primary hover:underline"
                  >
                    Edit
                  </button>
                  {pendingDelete?.kind === 'category' && pendingDelete.id === cat.id ? (
                    <>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleDeleteCategory(cat)}
                        aria-label={`Confirm delete category "${cat.label}"`}
                        className="font-mono text-mono-sm text-error font-semibold hover:underline"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setPendingDelete(null)}
                        className="font-mono text-mono-sm text-on-surface-variant hover:underline"
                      >
                        Keep
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setPendingDelete({ kind: 'category', id: cat.id })}
                      aria-label={`Delete category "${cat.label}"`}
                      className="font-mono text-mono-sm text-error hover:underline"
                    >
                      Delete
                    </button>
                  )}
                </>
              )}
            </div>
          ))}
        </div>

        {canManageCategories && (
          <form onSubmit={handleSaveCategory} className="grid grid-cols-1 sm:grid-cols-4 gap-gutter-sm items-end pt-gutter-xs">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Slug</span>
              <input
                type="text"
                disabled={Boolean(editingCatId)}
                value={catSlug}
                onChange={(e) => setCatSlug(e.target.value)}
                placeholder="coastal"
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm disabled:opacity-60"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Label</span>
              <input
                type="text"
                value={catLabel}
                onChange={(e) => setCatLabel(e.target.value)}
                placeholder="Coastal Treks"
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Order</span>
              <input
                type="number"
                min={0}
                value={catOrder}
                onChange={(e) => setCatOrder(e.target.value)}
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm"
              />
            </label>
            <button
              type="submit"
              disabled={busyAction}
              className="min-h-[40px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-md"
            >
              {editingCatId ? 'Update Category' : 'Add Category'}
            </button>
          </form>
        )}
      </section>

      {/* Trips & Itineraries Manager */}
      <section
        aria-labelledby="trips-mgr-heading"
        className="p-3.5 sm:p-gutter-lg rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-md"
      >
        <div className="flex flex-wrap items-center justify-between gap-gutter-md">
          <div>
            <h2 id="trips-mgr-heading" className="font-headline text-headline-md text-on-surface">
              Destinations &amp; Itineraries
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Manage published destinations, itineraries, pickup points, and S3 cover imagery.
            </p>
          </div>
          {canManageTrips && (
            <button
              type="button"
              onClick={openCreateTripForm}
              className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
            >
              Add Destination
            </button>
          )}
        </div>

        <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-outline-variant bg-surface-container-low font-label text-label-sm text-on-surface-variant">
                <th className="px-gutter-md py-gutter-sm">Title</th>
                <th className="px-gutter-md py-gutter-sm">Region</th>
                <th className="px-gutter-md py-gutter-sm">Duration</th>
                <th className="px-gutter-md py-gutter-sm">Base Price</th>
                <th className="px-gutter-md py-gutter-sm">Visibility</th>
                {canManageTrips && <th className="px-gutter-md py-gutter-sm text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant font-body text-body-md">
              {trips.length === 0 && (
                <tr>
                  <td
                    colSpan={canManageTrips ? 6 : 5}
                    className="px-gutter-md py-gutter-lg text-center text-on-surface-variant"
                  >
                    No destinations yet.{canManageTrips ? ' Use Add Destination to create the first trip.' : ''}
                  </td>
                </tr>
              )}
              {trips.map((trip) => (
                <tr key={trip.id}>
                  <td className="px-gutter-md py-gutter-sm font-headline text-title-sm text-on-surface">
                    {trip.title}
                  </td>
                  <td className="px-gutter-md py-gutter-sm text-on-surface-variant">
                    {trip.locationSummary}
                  </td>
                  <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm">
                    {trip.durationLabel}
                  </td>
                  <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm tabular-nums">
                    {trip.originalPriceInr != null && (
                      <s className="block text-on-surface-variant">
                        <span className="sr-only">Reference price </span>₹
                        {trip.originalPriceInr.toLocaleString('en-IN')}
                      </s>
                    )}
                    ₹{trip.basePriceInr.toLocaleString('en-IN')}
                  </td>
                  <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm">
                    {trip.isPublished ? 'Published' : 'Draft'}
                  </td>
                  {canManageTrips && (
                    <td className="px-gutter-md py-gutter-sm text-right">
                      <div className="inline-flex items-center gap-gutter-xs">
                        <button
                          type="button"
                          onClick={() => openEditTripForm(trip)}
                          className="px-gutter-sm py-1 rounded border border-outline-variant bg-surface-container-low font-label text-label-sm"
                        >
                          Edit
                        </button>
                        {canGenerateBrochures && (
                          <button
                            type="button"
                            onClick={() => setBrochureTrip(trip)}
                            aria-label={`Open brochure studio for "${trip.title}"`}
                            className="px-gutter-sm py-1 rounded border border-outline-variant bg-surface-container-low font-label text-label-sm"
                          >
                            Brochure
                          </button>
                        )}
                        {pendingDelete?.kind === 'trip' && pendingDelete.id === trip.id ? (
                          <>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleDeleteTrip(trip)}
                              aria-label={`Confirm delete destination "${trip.title}"`}
                              className="px-gutter-sm py-1 rounded bg-error text-on-error font-label text-label-sm"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => setPendingDelete(null)}
                              className="px-gutter-sm py-1 rounded border border-outline-variant font-label text-label-sm"
                            >
                              Keep
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => setPendingDelete({ kind: 'trip', id: trip.id })}
                            aria-label={`Delete destination "${trip.title}"`}
                            className="px-gutter-sm py-1 rounded bg-error-container text-on-error-container font-label text-label-sm"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {isTripFormOpen && (
          <form
            onSubmit={handleSaveTrip}
            className="mt-gutter-md p-3.5 sm:p-gutter-lg rounded-lg border border-primary/40 bg-surface flex flex-col gap-gutter-md"
          >
            <div className="flex items-center justify-between border-b border-outline-variant pb-2">
              <h3 className="font-headline text-title-lg text-on-surface">
                {tripDraft.editingTripId ? `Edit ${tripDraft.title}` : 'New Destination'}
              </h3>
              <button
                type="button"
                onClick={() => setIsTripFormOpen(false)}
                className="font-label text-label-md text-on-surface-variant"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">Slug</span>
                <input
                  type="text"
                  disabled={Boolean(tripDraft.editingTripId)}
                  value={tripDraft.slug}
                  onChange={(e) => setTripDraft((p) => ({ ...p, slug: e.target.value }))}
                  placeholder="netravathi-peak"
                  className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm disabled:opacity-60"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">Title</span>
                <input
                  type="text"
                  required
                  value={tripDraft.title}
                  onChange={(e) => setTripDraft((p) => ({ ...p, title: e.target.value }))}
                  className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">Location</span>
                <input
                  type="text"
                  required
                  value={tripDraft.locationSummary}
                  onChange={(e) => setTripDraft((p) => ({ ...p, locationSummary: e.target.value }))}
                  className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
                />
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-gutter-xs">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">Duration</span>
                  <input
                    type="text"
                    required
                    value={tripDraft.durationLabel}
                    onChange={(e) =>
                      setTripDraft((p) => ({ ...p, durationLabel: e.target.value }))
                    }
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Difficulty
                  </span>
                  <input
                    type="text"
                    required
                    value={tripDraft.difficulty}
                    onChange={(e) => setTripDraft((p) => ({ ...p, difficulty: e.target.value }))}
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Max Altitude (m, optional)
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={tripDraft.maxAltitudeM}
                    onChange={(e) => setTripDraft((p) => ({ ...p, maxAltitudeM: e.target.value }))}
                    placeholder="e.g. 3810"
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Trail Condition Badge
                  </span>
                  <select
                    value={tripDraft.trailCondition}
                    onChange={(e) =>
                      setTripDraft((p) => ({
                        ...p,
                        trailCondition: e.target.value as TrailCondition | '',
                      }))
                    }
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-sm"
                  >
                    <option value="">None</option>
                    <option value="CLEAR">CLEAR</option>
                    <option value="SNOW_COVERED">SNOW_COVERED</option>
                    <option value="MONSOON_LUSH">MONSOON_LUSH</option>
                    <option value="PERMIT_LIMITED">PERMIT_LIMITED</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Trail Status Note
                  </span>
                  <input
                    type="text"
                    maxLength={200}
                    value={tripDraft.trailStatusNote}
                    onChange={(e) =>
                      setTripDraft((p) => ({ ...p, trailStatusNote: e.target.value }))
                    }
                    placeholder="e.g. Microspikes recommended"
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Base-Camp Latitude
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={tripDraft.latitude}
                    onChange={(e) => setTripDraft((p) => ({ ...p, latitude: e.target.value }))}
                    placeholder="e.g. 31.0235"
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Base-Camp Longitude
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={tripDraft.longitude}
                    onChange={(e) => setTripDraft((p) => ({ ...p, longitude: e.target.value }))}
                    placeholder="e.g. 78.1731"
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Base Price
                  </span>
                  <input
                    type="number"
                    min={0}
                    required
                    value={tripDraft.basePriceInr}
                    onChange={(e) =>
                      setTripDraft((p) => ({ ...p, basePriceInr: e.target.value }))
                    }
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Was Price (optional)
                  </span>
                  <input
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={tripDraft.originalPriceInr}
                    placeholder="Blank = none"
                    onChange={(e) =>
                      setTripDraft((p) => ({ ...p, originalPriceInr: e.target.value }))
                    }
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Group Discount: Min Seats
                  </span>
                  <input
                    type="number"
                    min={2}
                    max={20}
                    inputMode="numeric"
                    value={tripDraft.groupDiscountMinSeats}
                    placeholder="Blank = none"
                    onChange={(e) =>
                      setTripDraft((p) => ({ ...p, groupDiscountMinSeats: e.target.value }))
                    }
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Group Discount %
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    inputMode="numeric"
                    value={tripDraft.groupDiscountPercent}
                    placeholder="Blank = none"
                    onChange={(e) =>
                      setTripDraft((p) => ({ ...p, groupDiscountPercent: e.target.value }))
                    }
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md items-start">
              <div className="flex flex-col gap-2">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Cover Image URL
                  </span>
                  <input
                    type="text"
                    required
                    value={tripDraft.coverImageUrl}
                    onChange={(e) =>
                      setTripDraft((p) => ({ ...p, coverImageUrl: e.target.value }))
                    }
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Cover Alt Text
                  </span>
                  <input
                    type="text"
                    value={tripDraft.coverImageAlt}
                    onChange={(e) =>
                      setTripDraft((p) => ({ ...p, coverImageAlt: e.target.value }))
                    }
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-sm"
                  />
                </label>
              </div>
              <S3UploadField
                category="trip_cover"
                label="Upload Cover Image to S3"
                getToken={getToken}
                onUploaded={(res) => {
                  if (res.publicUrl) {
                    setTripDraft((p) => ({ ...p, coverImageUrl: res.publicUrl! }));
                  }
                }}
              />
            </div>

            <div className="flex flex-wrap gap-gutter-md">
              {categories.map((cat) => {
                const checked = tripDraft.categoryIds.includes(cat.id);
                return (
                  <label key={cat.id} className="inline-flex items-center gap-2 text-body-sm">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setTripDraft((p) => ({
                          ...p,
                          categoryIds: checked
                            ? p.categoryIds.filter((id) => id !== cat.id)
                            : [...p.categoryIds, cat.id],
                        }))
                      }
                      className="w-4 h-4 accent-primary"
                    />
                    <span>{cat.label}</span>
                  </label>
                );
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Inclusions (one per line)
                </span>
                <textarea
                  rows={3}
                  value={tripDraft.inclusionsText}
                  onChange={(e) =>
                    setTripDraft((p) => ({
                      ...p,
                      structuredLoaded: true,
                      inclusionsText: e.target.value,
                    }))
                  }
                  className="rounded-md border border-outline-variant bg-surface p-2 font-body text-body-sm"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Exclusions (one per line)
                </span>
                <textarea
                  rows={3}
                  value={tripDraft.exclusionsText}
                  onChange={(e) =>
                    setTripDraft((p) => ({
                      ...p,
                      structuredLoaded: true,
                      exclusionsText: e.target.value,
                    }))
                  }
                  className="rounded-md border border-outline-variant bg-surface p-2 font-body text-body-sm"
                />
              </label>

              <label className="flex flex-col gap-1 md:col-span-2">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Packing List (start each group with &quot;# Category&quot;, then one item per
                  line)
                </span>
                <textarea
                  rows={6}
                  value={tripDraft.packingText}
                  placeholder={'# Clothing\nFleece jacket\n# Documents\nGovernment ID'}
                  onChange={(e) =>
                    setTripDraft((p) => ({
                      ...p,
                      structuredLoaded: true,
                      packingText: e.target.value,
                    }))
                  }
                  className="rounded-md border border-outline-variant bg-surface p-2 font-mono text-mono-sm"
                />
              </label>

              <fieldset className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
                <legend className="font-label text-label-sm text-on-surface-variant mb-1">
                  How to Reach (optional; leave a mode blank to hide it)
                </legend>
                {TRAVEL_MODES.map((mode) => (
                  <label key={mode.key} className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      {mode.label}
                    </span>
                    <textarea
                      rows={2}
                      maxLength={MAX_TRAVEL_NOTE_LENGTH}
                      value={tripDraft.travelNotes[mode.key]}
                      onChange={(e) =>
                        setTripDraft((p) => ({
                          ...p,
                          travelNotes: { ...p.travelNotes, [mode.key]: e.target.value },
                        }))
                      }
                      className="rounded-md border border-outline-variant bg-surface p-2 font-body text-body-sm"
                    />
                  </label>
                ))}
              </fieldset>

              <label className="flex flex-col gap-1 md:col-span-2">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Cancellation Policy (optional)
                </span>
                <textarea
                  rows={4}
                  maxLength={MAX_CANCELLATION_POLICY_LENGTH}
                  value={tripDraft.cancellationPolicy}
                  onChange={(e) => setTripDraft((p) => ({ ...p, cancellationPolicy: e.target.value }))}
                  className="rounded-md border border-outline-variant bg-surface p-2 font-body text-body-sm"
                />
              </label>
            </div>

            <div className="flex flex-col gap-gutter-sm pt-2 border-t border-outline-variant">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-md text-on-surface">
                  Itinerary Days
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setTripDraft((p) => ({
                      ...p,
                      structuredLoaded: true,
                      itinerary: [
                        ...p.itinerary,
                        { day: p.itinerary.length + 1, title: '', description: '' },
                      ],
                    }))
                  }
                  className="font-mono text-mono-sm text-primary hover:underline"
                >
                  + Add Day
                </button>
              </div>
              {tripDraft.itinerary.map((dayItem, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 md:grid-cols-12 gap-gutter-xs items-start"
                >
                  <input
                    type="text"
                    placeholder={`Day ${idx + 1} title`}
                    value={dayItem.title}
                    onChange={(e) =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        itinerary: p.itinerary.map((d, i) =>
                          i === idx ? { ...d, title: e.target.value } : d,
                        ),
                      }))
                    }
                    className="md:col-span-4 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
                  />
                  <input
                    type="text"
                    placeholder="Day activities description"
                    value={dayItem.description}
                    onChange={(e) =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        itinerary: p.itinerary.map((d, i) =>
                          i === idx ? { ...d, description: e.target.value } : d,
                        ),
                      }))
                    }
                    className="md:col-span-7 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        itinerary: p.itinerary.filter((_, i) => i !== idx),
                      }))
                    }
                    className="md:col-span-1 min-h-[38px] font-mono text-mono-sm text-error"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>

            <TripPackagesEditor
              packages={tripDraft.packages}
              onChange={(packages) => setTripDraft((p) => ({ ...p, packages }))}
            />

            <GearItemsEditor
              items={tripDraft.gearItems}
              onChange={(gearItems) => setTripDraft((p) => ({ ...p, gearItems }))}
            />

            <div className="flex flex-col gap-gutter-sm pt-2 border-t border-outline-variant">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-md text-on-surface">
                  Pickup Points
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setTripDraft((p) => ({
                      ...p,
                      structuredLoaded: true,
                      pickupPoints: [...p.pickupPoints, { name: '', time: '', location: '' }],
                    }))
                  }
                  className="font-mono text-mono-sm text-primary hover:underline"
                >
                  + Add Pickup
                </button>
              </div>
              {tripDraft.pickupPoints.map((pt, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 md:grid-cols-12 gap-gutter-xs items-start"
                >
                  <input
                    type="text"
                    placeholder="Stop name"
                    value={pt.name}
                    onChange={(e) =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        pickupPoints: p.pickupPoints.map((item, i) =>
                          i === idx ? { ...item, name: e.target.value } : item,
                        ),
                      }))
                    }
                    className="md:col-span-4 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
                  />
                  <input
                    type="text"
                    placeholder="Time (e.g. 09:30 PM)"
                    value={pt.time}
                    onChange={(e) =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        pickupPoints: p.pickupPoints.map((item, i) =>
                          i === idx ? { ...item, time: e.target.value } : item,
                        ),
                      }))
                    }
                    className="md:col-span-3 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                  <input
                    type="text"
                    placeholder="Landmark (optional)"
                    value={pt.location ?? ''}
                    onChange={(e) =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        pickupPoints: p.pickupPoints.map((item, i) =>
                          i === idx ? { ...item, location: e.target.value } : item,
                        ),
                      }))
                    }
                    className="md:col-span-2 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm"
                  />
                  <input
                    type="number"
                    step="any"
                    min={-90}
                    max={90}
                    placeholder="Lat"
                    aria-label={`Pickup ${idx + 1} latitude`}
                    value={pt.latitude ?? ''}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      const nextLat = val ? Number(val) : null;
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        pickupPoints: p.pickupPoints.map((item, i) =>
                          i === idx
                            ? { ...item, latitude: Number.isFinite(nextLat) ? nextLat : null }
                            : item,
                        ),
                      }));
                    }}
                    className="md:col-span-1 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                  <input
                    type="number"
                    step="any"
                    min={-180}
                    max={180}
                    placeholder="Lng"
                    aria-label={`Pickup ${idx + 1} longitude`}
                    value={pt.longitude ?? ''}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      const nextLng = val ? Number(val) : null;
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        pickupPoints: p.pickupPoints.map((item, i) =>
                          i === idx
                            ? { ...item, longitude: Number.isFinite(nextLng) ? nextLng : null }
                            : item,
                        ),
                      }));
                    }}
                    className="md:col-span-1 min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        pickupPoints: p.pickupPoints.filter((_, i) => i !== idx),
                      }))
                    }
                    className="md:col-span-1 min-h-[38px] font-mono text-mono-sm text-error"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-gutter-lg">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={tripDraft.isPublished}
                  onChange={(e) =>
                    setTripDraft((p) => ({ ...p, isPublished: e.target.checked }))
                  }
                  className="w-4 h-4 accent-primary"
                />
                <span className="font-label text-label-md">Published</span>
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={tripDraft.isFeatured}
                  onChange={(e) =>
                    setTripDraft((p) => ({ ...p, isFeatured: e.target.checked }))
                  }
                  className="w-4 h-4 accent-primary"
                />
                <span className="font-label text-label-md">Featured on Explore</span>
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busyAction}
                className="min-h-[44px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg"
              >
                {busyAction ? 'Saving...' : 'Save Destination'}
              </button>
            </div>
          </form>
        )}
      </section>

      <BrochureStudioModal
        trip={brochureTrip}
        getToken={getToken}
        onClose={() => setBrochureTrip(null)}
      />
    </div>
  );
}
