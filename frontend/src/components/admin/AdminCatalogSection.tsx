import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, History, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  createAdminCategory,
  createAdminTrip,
  deleteAdminCategory,
  deleteAdminTrip,
  fetchAdminTrips,
  updateAdminCategory,
  updateAdminTrip,
} from '../../services/adminCmsApi';
import { ContentVersionDrawer } from './ContentVersionDrawer';
import { SeoFieldsPanel } from './SeoFieldsPanel';
import {
  istInputValueToIso,
  scheduleLabel,
} from '../../utils/cmsDepthHelpers';
import { fetchPublicTripDetail } from '../../services/landingApi';
import type {
  AdminCategory,
  AdminTrip,
  AdminTripCreateInput,
  AdminTripUpdateInput,
} from '../../types/admin';
import type {
  GalleryImage,
  PickupPoint,
  TrailCondition,
  TripAvailabilityStatus,
  TripSummary,
} from '../../types/landing';
import { MAX_VIBE_BADGES, parseVibeBadgesText } from '../../utils/vibeBadges';
import {
  parseItineraryDrafts,
  toItineraryDrafts,
} from '../../utils/elevationProfile';
import { addFormOption, fetchFormOptions } from '../../services/trekFormApi';
import {
  MAX_DAY_TAG_LENGTH,
  MAX_TRIP_TAG_LIST,
  type FormOptionGroup,
  type FormOptionItem,
} from '../../types/trekForm';
import { ApplySectionsDialog } from './trek-form/ApplySectionsDialog';
import { CopyTrekDialog } from './trek-form/CopyTrekDialog';
import { LocationSuggestions } from './trek-form/LocationSuggestions';
import { SaveTemplateDialog } from './trek-form/SaveTemplateDialog';
import { TrekProgress } from './trek-form/TrekProgress';
import { TrekTemplates } from './trek-form/TrekTemplates';
import { UnsavedChangesDialog } from './trek-form/UnsavedChangesDialog';
import { WeatherPlaceField } from './trek-form/WeatherPlaceField';
import { SECONDARY_BTN } from './trek-form/styles';
import { useLinkedPlaces } from '../../hooks/useLinkedPlaces';
import { keepUnsaved, peekUnsaved, setLeaveGuard } from '../../utils/leaveGuard';
import { draftAdvice, trekAdvice } from '../../utils/trekAdvice';
import { trekCompleteness } from '../../utils/trekCompleteness';
import {
  applyOffers,
  applyTrekCopy,
  copyTrekOffers,
  templateOffers,
  type SectionOffer,
} from '../../utils/trekSections';
import {
  EMPTY_PICKUP,
  EMPTY_TRIP_DRAFT,
  newTripDraft,
  sameDraft,
  toPickupDraft,
  tripToDraft,
  type TripDraftState,
} from '../../utils/tripDraft';
import { ItineraryDaysEditor } from './trek-form/ItineraryDaysEditor';
import { OptionMultiSelect, OptionSingleCombobox } from './trek-form/OptionMultiSelect';
import { FormOptionsManager } from './trek-form/FormOptionsManager';
import { parseGroupDiscount } from '../../utils/groupDiscount';
import { MAX_TRAIL_NOTE_LENGTH, parseCoordinates } from '../../utils/weather';
import { missingTrailDetails } from '../../utils/trailDetails';
import {
  addTrekEssentialsHeadings,
  packingListToText,
  parsePackingListText,
} from '../../utils/packingList';
import {
  MAX_CANCELLATION_POLICY_LENGTH,
  MAX_TRAVEL_NOTE_LENGTH,
  TRAVEL_MODES,
  toHowToReachPayload,
} from '../../utils/travelInfo';
import { parseMaxAltitude } from '../../utils/altitude';
import { parseAdvanceDeposit, parseReferencePrice } from '../../utils/referencePrice';
import { BrochureStudioModal } from './BrochureStudioModal';
import { LocationDrawer } from './locations/LocationDrawer';
import { LocationPicker } from './locations/LocationPicker';
import { S3UploadField } from './S3UploadField';
import { StickySaveBar, StudioPaneSwitch, StudioSubTabs, StudioTabPanel, type SubTab } from './StudioControls';
import { AdminPreviewDevice, type PreviewViewport } from './AdminPreviewDevice';
import { paneClass, type StudioPane } from '../../utils/studioPane';
import type { BrochureTemplateKey } from '../../types/brochure';
import {
  AdminTripCardPreview,
  TripAvailabilityFields,
  TripAvailabilityQuickSelect,
  TripGalleryEditor,
} from './TripSeasonGalleryEditors';
import { TripPackagesEditor } from './TripPackagesEditor';
import { TripBrochureCustomizer } from './TripBrochureCustomizer';
import {
  parseBrochureDraft,
} from '../../utils/brochureCustomizer';
import { GearItemsEditor } from './GearItemsEditor';
import { FieldLabel } from './InfoTip';
import { parseGearDrafts } from '../../utils/gearDraft';
import { parsePackageDrafts } from '../../utils/packageDraft';
import {
  ADMIN_TABLE_ACTION_BTN,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  RT_TABLE,
  RT_TBODY,
  RT_TD,
  RT_TD_ACTIONS,
  RT_TD_TITLE,
  RT_THEAD,
  RT_TR,
  RT_WRAP,
  statusBadgeClass,
} from './AdminFormPrimitives';


interface AdminCatalogSectionProps {
  categories: AdminCategory[];
  trips: AdminTrip[];
  canManageCategories: boolean;
  canManageTrips: boolean;
  canGenerateBrochures?: boolean;
  /** Mirrors the super-admin-only guard on DELETE /api/admin/trips/{id}. */
  canDeleteTrips?: boolean;
  /** Mirrors content/super-admin guard on /api/admin/versions. */
  canManageVersions?: boolean;
  getToken: () => Promise<string | null>;
  onCategoriesChange: (next: AdminCategory[]) => void;
  onTripsChange: (next: AdminTrip[]) => void;
  /** CMS "Top Pick" brochure edition and badge label for the template pickers. */
  featuredTemplate?: BrochureTemplateKey | null;
  featuredBadgeLabel?: string | null;
  /** Optional location library props (existing callers may omit them). */
  adminId?: string;
  canManageLocations?: boolean;
  canVerifyLocations?: boolean;
}

type TripTab = 'basics' | 'itinerary' | 'gallery' | 'brochure';

const TRIP_TABS: SubTab<TripTab>[] = [
  { key: 'basics', label: 'Basics & Off-Season' },
  { key: 'itinerary', label: 'Itinerary' },
  { key: 'gallery', label: 'Gallery & Pricing' },
  { key: 'brochure', label: 'PDF Brochure' },
];

/** Mirrors `MAX_MALAYALAM_SUMMARY_LENGTH` in `backend/app/schemas/admin_cms.py`. */
const MAX_MALAYALAM_SUMMARY_LENGTH = 6000;

const SHORT_DESCRIPTION_MAX = 1000;

interface KeptTrekWork {
  draft: TripDraftState;
  opened: TripDraftState;
}

function savedAdviceCount(trip: AdminTrip): number {
  if (!trip.itinerary?.length) return 0;
  return trekAdvice({
    durationLabel: trip.durationLabel,
    maxAltitudeM: trip.maxAltitudeM ?? null,
    latitude: trip.latitude ?? null,
    longitude: trip.longitude ?? null,
    days: trip.itinerary,
  }).length;
}

/** Storefront card data built from unsaved form values, for the live preview. */
function draftCardPreview(draft: TripDraftState, categories: AdminCategory[]): TripSummary {
  const price = Number(draft.basePriceInr) || 0;
  const original = Number(draft.originalPriceInr) || null;
  const altitude = Number(draft.maxAltitudeM) || null;
  const badges = parseVibeBadgesText(draft.vibeBadgesText);
  return {
    id: draft.editingTripId ?? 'preview',
    slug: draft.slug || 'preview',
    title: draft.title || 'Untitled trek',
    locationSummary: draft.locationSummary,
    durationLabel: draft.durationLabel,
    difficulty: draft.difficulty,
    shortDescription: draft.shortDescription || null,
    basePriceInr: price,
    priceFormatted: `₹${price.toLocaleString('en-IN')}`,
    originalPriceInr: original,
    originalPriceFormatted: original ? `₹${original.toLocaleString('en-IN')}` : null,
    advanceAmountInr: Number(draft.advanceAmountInr) || null,
    groupDiscountLabel: draft.groupDiscountLabel.trim() || null,
    coverImageUrl: draft.coverImageUrl,
    coverImageAlt: draft.coverImageAlt,
    isFeatured: draft.isFeatured,
    categories: categories
      .filter((cat) => draft.categoryIds.includes(cat.id))
      .map((cat) => ({ id: cat.id, slug: cat.slug, label: cat.label })),
    upcomingBatchesCount: 0,
    nextBatchDate: null,
    region: draft.region || null,
    maxAltitudeM: altitude,
    vibeBadges: badges.ok ? badges.value : [],
    availabilityStatus: draft.availabilityStatus,
    reopensLabel: draft.reopensLabel.trim() || null,
    seasonalNotice: draft.seasonalNotice.trim() || null,
  };
}

function parseLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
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
  canDeleteTrips = false,
  canManageVersions = false,
  getToken,
  onCategoriesChange,
  onTripsChange,
  featuredTemplate = null,
  featuredBadgeLabel = null,
  adminId,
  canManageLocations = false,
  canVerifyLocations = false,
}: AdminCatalogSectionProps) {
  const [brochureTrip, setBrochureTrip] = useState<AdminTrip | null>(null);
  const [newLocationModal, setNewLocationModal] = useState<{ initialName: string } | null>(null);
  const [isVersionDrawerOpen, setIsVersionDrawerOpen] = useState(false);
  const [tripTab, setTripTab] = useState<TripTab>('basics');
  const [tripPane, setTripPane] = useState<StudioPane>('editor');
  const [tripViewport, setTripViewport] = useState<PreviewViewport>('mobile');
  const tripTabIds = useId().replace(/:/g, '');
  // Category form state
  const [catSlug, setCatSlug] = useState('');
  const [catLabel, setCatLabel] = useState('');
  const [catOrder, setCatOrder] = useState('0');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);

  // Trip form state
  const [isTripFormOpen, setIsTripFormOpen] = useState(false);
  const [tripDraft, setTripDraft] = useState<TripDraftState>(EMPTY_TRIP_DRAFT);
  const [openedDraft, setOpenedDraft] = useState<TripDraftState>(EMPTY_TRIP_DRAFT);
  /** Raised when a place is picked in this form, which opens its suggestions. */
  const [pickedCount, setPickedCount] = useState(0);
  const [weatherUnlinked, setWeatherUnlinked] = useState(false);
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  const [startDialog, setStartDialog] = useState<'templates' | 'copy' | 'save-template' | null>(null);
  const [applying, setApplying] = useState<
    | { kind: 'template'; name: string; offers: SectionOffer[] }
    | { kind: 'copy'; name: string; offers: SectionOffer[] }
    | null
  >(null);
  const [pendingLeave, setPendingLeave] = useState<{ proceed: () => void } | null>(null);
  const keptKey = `trek-draft:${adminId ?? ''}`;
  /** Work kept in memory when the browser Back button closed the form. */
  const [keptWork, setKeptWork] = useState<KeptTrekWork | null>(() =>
    canManageTrips ? peekUnsaved<KeptTrekWork>(keptKey) : null,
  );

  const isDirty = isTripFormOpen && !sameDraft(tripDraft, openedDraft);
  const unsavedRef = useRef<KeptTrekWork | null>(null);
  useEffect(() => {
    unsavedRef.current = isDirty ? { draft: tripDraft, opened: openedDraft } : keptWork;
  });
  useEffect(() => {
    if (!isDirty) return undefined;
    setLeaveGuard((proceed) => setPendingLeave({ proceed }));
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      setLeaveGuard(null);
      window.removeEventListener('beforeunload', warn);
    };
  }, [isDirty]);
  useEffect(
    () => () => keepUnsaved(keptKey, unsavedRef.current),
    [keptKey],
  );

  const closeTripForm = () => {
    const close = () => {
      setError(null);
      setIsTripFormOpen(false);
    };
    if (isDirty) setPendingLeave({ proceed: close });
    else close();
  };

  const completeness = useMemo(
    () => trekCompleteness({ ...tripDraft, isNew: !tripDraft.editingTripId }),
    [tripDraft],
  );
  const linkedPlaces = useLinkedPlaces(
    isTripFormOpen ? [tripDraft.locationId, tripDraft.weatherLocationId] : [],
    getToken,
  );
  const linkedPlace = linkedPlaces.get(tripDraft.locationId ?? '') ?? null;
  const weatherPlace = linkedPlaces.get(tripDraft.weatherLocationId ?? '') ?? null;
  const advice = useMemo(
    () => draftAdvice(tripDraft, { place: linkedPlace, weatherPlace }),
    [tripDraft, linkedPlace, weatherPlace],
  );

  const catFormRef = useRef<HTMLFormElement>(null);
  const tripFormRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editingCatId) {
      catFormRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [editingCatId]);

  useEffect(() => {
    if (isTripFormOpen) {
      tripFormRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [isTripFormOpen, tripDraft.editingTripId]);

  const [busyAction, setBusyAction] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    kind: 'category' | 'trip';
    id: string;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problemDayIndex, setProblemDayIndex] = useState<number | null>(null);

  // Lazy-loaded editable form options so opening the form never triggers unexpected fetches.
  const [formOptionsGroups, setFormOptionsGroups] = useState<
    Partial<Record<FormOptionGroup, FormOptionItem[]>>
  >({});
  const [formOptionsError, setFormOptionsError] = useState(false);
  const formOptionsLoadedRef = useRef(false);
  const formOptionsLoadingRef = useRef(false);
  const [optionsManagerGroup, setOptionsManagerGroup] = useState<FormOptionGroup | null>(null);

  const ensureFormOptionsLoaded = async () => {
    if (formOptionsLoadedRef.current || formOptionsLoadingRef.current) return;
    formOptionsLoadingRef.current = true;
    try {
      const token = await getToken();
      if (!token) return;
      const res = await fetchFormOptions(token);
      setFormOptionsGroups(res.groups ?? {});
      setFormOptionsError(false);
      formOptionsLoadedRef.current = true;
    } catch {
      setFormOptionsError(true);
    } finally {
      formOptionsLoadingRef.current = false;
    }
  };

  const handleSaveGlobalOption = async (
    group: FormOptionGroup,
    label: string,
  ): Promise<FormOptionItem | null> => {
    const token = await getToken();
    if (!token) throw new Error('Administrator session expired.');
    const item = await addFormOption(token, group, label);
    setFormOptionsGroups((prev) => {
      const current = prev[group];
      // Not loaded yet: leave it unset, so the editor cannot mistake one item for the whole list.
      if (!current) return prev;
      const exists = current.some((o) => o.id === item.id);
      return {
        ...prev,
        [group]: exists
          ? current.map((o) => (o.id === item.id ? item : o))
          : [...current, item],
      };
    });
    return item;
  };

  const openOptionsManager = (group: FormOptionGroup) => {
    void ensureFormOptionsLoaded();
    setOptionsManagerGroup(group);
  };

  /** Open the tab holding a field that blocks Save, then put the cursor in it. */
  const showTripField = (tab: TripTab, findField: () => HTMLElement | null | undefined) => {
    setTripPane('editor');
    setTripTab(tab);
    // The tab panel is display:none until React commits, and a hidden field cannot take focus.
    setTimeout(() => {
      const field = findField();
      field?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      field?.focus({ preventScroll: true });
    }, 0);
  };

  /** Browsers block Save without a word when a required field sits in a hidden tab. */
  const handleInvalidTripField = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const field = event.target as HTMLInputElement;
    const controls = Array.from(event.currentTarget.elements) as HTMLInputElement[];
    const firstInvalid = controls.find((el) => el.willValidate && !el.validity.valid);
    if (firstInvalid !== field) return;
    const panel = field.closest('[role="tabpanel"]');
    const tab = TRIP_TABS.find(({ key }) => panel?.id === `${tripTabIds}-panel-${key}`);
    const label = field.labels?.[0]?.querySelector('span')?.textContent?.trim();
    const name = label || field.getAttribute('aria-label') || 'the highlighted field';
    const problem = field.validity?.valueMissing === false ? field.validationMessage : 'It is required.';
    setError(`Check ${name}. ${problem}`);
    showTripField(tab?.key ?? tripTab, () => field);
  };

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

  /** Typed coordinates no longer belong to the linked place, so the link goes and we say so. */
  const editCoordinate = (patch: { latitude?: string; longitude?: string }) => {
    if (tripDraft.weatherLocationId) setWeatherUnlinked(true);
    setTripDraft((p) => ({ ...p, ...patch, weatherLocationId: null }));
  };

  const pickLibraryPlace = (place: { id: string }) => {
    setTripDraft((prev) => ({ ...prev, locationId: place.id }));
    setPickedCount((n) => n + 1);
    setNewLocationModal(null);
  };

  /** Opens a draft in the form and remembers it, so later edits can be told apart. */
  const startDraft = (draft: TripDraftState, opened: TripDraftState = draft) => {
    setTripDraft(draft);
    setOpenedDraft(opened);
    setProblemDayIndex(null);
    setCopiedFrom(null);
    setWeatherUnlinked(false);
    setKeptWork(null);
    setIsTripFormOpen(true);
  };

  const openCreateTripForm = () => {
    const draft = newTripDraft();
    startDraft(draft);
    setError(null);
    setStatusMessage(null);
  };

  const openEditTripForm = async (trip: AdminTrip) => {
    setError(null);
    setStatusMessage(null);
    const hasStructured = trip.itinerary !== undefined;
    startDraft(tripToDraft(trip));

    if (!hasStructured && trip.isPublished) {
      try {
        const detail = await fetchPublicTripDetail(trip.slug);
        const loaded = {
          inclusionsText: detail.inclusions.join('\n'),
          exclusionsText: detail.exclusions.join('\n'),
          packingText: packingListToText(detail.packingList),
          itinerary: toItineraryDrafts(detail.itinerary),
          pickupPoints: detail.pickupPoints.map(toPickupDraft),
          structuredLoaded: true,
        };
        const merge = (curr: TripDraftState) =>
          curr.editingTripId === trip.id ? { ...curr, ...loaded } : curr;
        setTripDraft(merge);
        setOpenedDraft(merge);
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
    const tripAdvance = parseAdvanceDeposit(tripDraft.advanceAmountInr, activePrice);
    if (!tripAdvance.ok) {
      setError(tripAdvance.error);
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
    const vibeBadges = parseVibeBadgesText(tripDraft.vibeBadgesText);
    if (!vibeBadges.ok) {
      setError(vibeBadges.error);
      return;
    }
    const itinerary = parseItineraryDrafts(tripDraft.itinerary);
    if (!itinerary.ok) {
      setError(itinerary.error);
      return;
    }
    const brochure = parseBrochureDraft(tripDraft.brochure);
    if (!brochure.ok) {
      setError(brochure.error);
      return;
    }
    const altitude = parseMaxAltitude(tripDraft.maxAltitudeM);
    if (!altitude.ok) {
      setError(altitude.error);
      return;
    }
    const coordinates = parseCoordinates(tripDraft.latitude, tripDraft.longitude);
    if (!coordinates.ok) {
      setError(coordinates.error);
      return;
    }
    if (tripDraft.trailStatusNote.trim().length > MAX_TRAIL_NOTE_LENGTH) {
      setError(`The trail status note must be at most ${MAX_TRAIL_NOTE_LENGTH} characters.`);
      return;
    }
    if (Object.values(tripDraft.travelNotes).some((note) => note.trim().length > MAX_TRAVEL_NOTE_LENGTH)) {
      setError(`Each How to Reach note must be at most ${MAX_TRAVEL_NOTE_LENGTH} characters.`);
      return;
    }
    if (tripDraft.cancellationPolicy.trim().length > MAX_CANCELLATION_POLICY_LENGTH) {
      setError(`The cancellation policy must be at most ${MAX_CANCELLATION_POLICY_LENGTH} characters.`);
      return;
    }
    // Required on every new trek. An older trek without them can still be taken offline.
    if (!tripDraft.editingTripId || tripDraft.isPublished) {
      const missing = missingTrailDetails({
        itinerary: tripDraft.structuredLoaded ? itinerary.value : null,
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
      });
      if (missing) {
        setError(missing.message);
        const missingRow =
          missing.tab === 'itinerary'
            ? tripDraft.itinerary.findIndex(
                (d) => (d.title.trim() || d.description.trim()) && !d.altitudeText.trim(),
              )
            : -1;
        setProblemDayIndex(missingRow >= 0 ? missingRow : null);
        showTripField(missing.tab, () => {
          const form = tripFormRef.current;
          if (missing.tab === 'basics') {
            return form?.querySelector<HTMLElement>(
              coordinates.latitude === null ? '#trip-latitude' : '#trip-longitude',
            );
          }
          return form?.querySelector<HTMLElement>(
            missingRow >= 0 ? `[data-day-altitude="${missingRow}"]` : '[data-add-day]',
          );
        });
        return;
      }
    }

    const pickupRows = tripDraft.pickupPoints.filter((p) => p.name.trim() && p.time.trim());
    const validPickups: PickupPoint[] = [];
    for (const row of pickupRows) {
      const coords = parseCoordinates(row.latitudeText, row.longitudeText);
      if (!coords.ok) {
        setError(`Pickup point "${row.name.trim()}": ${coords.error}`);
        return;
      }
      validPickups.push({
        name: row.name.trim(),
        time: row.time.trim(),
        location: row.location?.trim() || null,
        latitude: coords.latitude,
        longitude: coords.longitude,
      });
    }

    setError(null);
    setStatusMessage(null);
    setBusyAction(true);

    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');

      const validItinerary = itinerary.value;
      const offerPayload = {
        advanceAmountInr: tripAdvance.value,
        groupDiscountLabel: tripDraft.groupDiscountLabel.trim() || null,
        reportingTimeLabel: tripDraft.reportingTimeLabel.trim() || null,
        malayalamSummary: tripDraft.malayalamSummary.trim() || null,
      };
      const seasonPayload = {
        availabilityStatus: tripDraft.availabilityStatus,
        reopensLabel: tripDraft.reopensLabel.trim() || null,
        seasonalNotice: tripDraft.seasonalNotice.trim() || null,
      };
      const galleryPayload: GalleryImage[] = tripDraft.galleryImages.map((image) => ({
        url: image.url,
        alt: image.alt.trim() || tripDraft.title.trim(),
        caption: image.caption?.trim() || null,
      }));
      if (tripDraft.editingTripId) {
        const patch: AdminTripUpdateInput = {
          title: tripDraft.title.trim(),
          locationSummary: tripDraft.locationSummary.trim(),
          durationLabel: tripDraft.durationLabel.trim(),
          difficulty: tripDraft.difficulty.trim(),
          region: tripDraft.region.trim() || null,
          vibeBadges: vibeBadges.value,
          maxAltitudeM: altitude.value,
          showElevationProfile: true,
          requiresPermit: tripDraft.requiresPermit,
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          trailCondition: tripDraft.trailCondition || null,
          trailStatusNote: tripDraft.trailStatusNote.trim() || null,
          howToReach: toHowToReachPayload(tripDraft.travelNotes),
          cancellationPolicy: tripDraft.cancellationPolicy.trim() || null,
          basePriceInr: activePrice,
          originalPriceInr: reference.value,
          groupDiscountMinSeats: groupDiscount.minSeats,
          groupDiscountPercent: groupDiscount.percent,
          ...offerPayload,
          coverImageUrl: tripDraft.coverImageUrl.trim(),
          coverImageAlt: tripDraft.coverImageAlt.trim() || tripDraft.title.trim(),
          shortDescription: tripDraft.shortDescription.trim() || null,
          description: tripDraft.description.trim() || null,
          packages: packages.value,
          gearItems: gearItems.value,
          categoryIds: tripDraft.categoryIds,
          isFeatured: tripDraft.isFeatured,
          isPublished: tripDraft.isPublished,
          publishAt: istInputValueToIso(tripDraft.publishAt),
          unpublishAt: istInputValueToIso(tripDraft.unpublishAt),
          seoTitle: tripDraft.seoTitle.trim() || null,
          seoDescription: tripDraft.seoDescription.trim() || null,
          seoImageUrl: tripDraft.seoImageUrl.trim() || null,
          seoNoindex: tripDraft.seoNoindex,
          ...seasonPayload,
          ...brochure.value,
        };
        if (tripDraft.galleryLoaded) patch.galleryImages = galleryPayload;
        // Links and choices are sent only when changed, so other people's edits are kept.
        if (tripDraft.locationId !== openedDraft.locationId) {
          patch.locationId = tripDraft.locationId;
        }
        if (tripDraft.weatherLocationId !== openedDraft.weatherLocationId) {
          patch.weatherLocationId = tripDraft.weatherLocationId;
        }
        if (tripDraft.weatherLocationLabel !== openedDraft.weatherLocationLabel) {
          patch.weatherLocationLabel = tripDraft.weatherLocationLabel.trim() || null;
        }
        if (tripDraft.structuredLoaded) {
          patch.inclusions = parseLines(tripDraft.inclusionsText);
          patch.exclusions = parseLines(tripDraft.exclusionsText);
          patch.packingList = packing.value;
          patch.itinerary = validItinerary;
          patch.pickupPoints = validPickups;
        }
        if (tripDraft.dietOptions.join('\n') !== openedDraft.dietOptions.join('\n')) {
          patch.dietOptions = tripDraft.dietOptions;
        }
        if (tripDraft.bestSeasons.join('\n') !== openedDraft.bestSeasons.join('\n')) {
          patch.bestSeasons = tripDraft.bestSeasons;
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
          region: tripDraft.region.trim() || null,
          vibeBadges: vibeBadges.value,
          maxAltitudeM: altitude.value,
          showElevationProfile: true,
          requiresPermit: tripDraft.requiresPermit,
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          trailCondition: tripDraft.trailCondition || null,
          trailStatusNote: tripDraft.trailStatusNote.trim() || null,
          howToReach: toHowToReachPayload(tripDraft.travelNotes),
          cancellationPolicy: tripDraft.cancellationPolicy.trim() || null,
          basePriceInr: activePrice,
          originalPriceInr: reference.value,
          groupDiscountMinSeats: groupDiscount.minSeats,
          groupDiscountPercent: groupDiscount.percent,
          ...offerPayload,
          coverImageUrl: tripDraft.coverImageUrl.trim(),
          coverImageAlt: tripDraft.coverImageAlt.trim() || tripDraft.title.trim(),
          shortDescription: tripDraft.shortDescription.trim() || null,
          description: tripDraft.description.trim() || null,
          inclusions: parseLines(tripDraft.inclusionsText),
          exclusions: parseLines(tripDraft.exclusionsText),
          ...(tripDraft.dietOptions.length > 0 ? { dietOptions: tripDraft.dietOptions } : {}),
          ...(tripDraft.bestSeasons.length > 0 ? { bestSeasons: tripDraft.bestSeasons } : {}),
          packingList: packing.value,
          itinerary: validItinerary,
          pickupPoints: validPickups,
          packages: packages.value,
          gearItems: gearItems.value,
          categoryIds: tripDraft.categoryIds,
          isFeatured: tripDraft.isFeatured,
          isPublished: tripDraft.isPublished,
          publishAt: istInputValueToIso(tripDraft.publishAt),
          unpublishAt: istInputValueToIso(tripDraft.unpublishAt),
          seoTitle: tripDraft.seoTitle.trim() || null,
          seoDescription: tripDraft.seoDescription.trim() || null,
          seoImageUrl: tripDraft.seoImageUrl.trim() || null,
          seoNoindex: tripDraft.seoNoindex,
          ...seasonPayload,
          ...brochure.value,
          galleryImages: galleryPayload,
        };
        if (tripDraft.locationId) {
          payload.locationId = tripDraft.locationId;
        }
        if (tripDraft.weatherLocationId) {
          payload.weatherLocationId = tripDraft.weatherLocationId;
        }
        if (tripDraft.weatherLocationLabel.trim()) {
          payload.weatherLocationLabel = tripDraft.weatherLocationLabel.trim();
        }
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

  const handleQuickAvailability = async (trip: AdminTrip, status: TripAvailabilityStatus) => {
    setError(null);
    setStatusMessage(null);
    setBusyAction(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await updateAdminTrip(token, trip.id, { availabilityStatus: status });
      onTripsChange(trips.map((t) => (t.id === updated.id ? updated : t)));
      setStatusMessage(`"${updated.title}" is now ${status.replace('_', ' ').toLowerCase()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change availability.');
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

  const editingTrip = trips.find((trip) => trip.id === tripDraft.editingTripId) ?? null;

  return (
    <div className="flex flex-col gap-6">
      {statusMessage && (
        <p role="status" className="rounded-xl bg-admin-green-100 px-4 py-2.5 font-body text-body-md text-admin-green-700">
          {statusMessage}
        </p>
      )}
      {error && !isTripFormOpen && (
        <p role="alert" className="rounded-xl bg-error-container px-4 py-2.5 font-body text-body-md text-danger-ink">
          {error}
        </p>
      )}

      {/* Categories Section (hidden while a destination is open in the editor) */}
      {!isTripFormOpen && (
      <section aria-labelledby="categories-mgr-heading" className="studio-card flex flex-col gap-5">
        <div>
          <h2
            id="categories-mgr-heading"
            className="font-admin-sans text-2xl font-semibold tracking-tight text-admin-gray-900"
          >
            Trip Categories
          </h2>
          <p className="mt-1 font-body text-body-md text-admin-gray-600">
            Organize storefront filter pills and destination groupings.
          </p>
        </div>

        {categories.length === 0 && (
          <p className="font-body text-body-md text-admin-gray-500">
            No categories yet.{canManageCategories ? ' Add one below to group trips on the website.' : ''}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {categories.map((cat) => (
            <div
              key={cat.id}
              className="min-h-[40px] pl-4 pr-1.5 rounded-full bg-white border border-admin-gray-300 inline-flex items-center gap-1.5"
            >
              <span className="font-label text-label-sm font-semibold text-admin-gray-900">
                {cat.label} <span className="font-mono font-normal text-admin-gray-600">({cat.slug})</span>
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
                    aria-label={`Edit category "${cat.label}"`}
                    title="Edit"
                    className="inline-flex h-11 w-11 md:h-9 md:w-9 items-center justify-center rounded-full text-admin-gray-700 hover:bg-admin-gray-100"
                  >
                    <Pencil className="h-4 w-4" aria-hidden />
                  </button>
                  {pendingDelete?.kind === 'category' && pendingDelete.id === cat.id ? (
                    <>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleDeleteCategory(cat)}
                        aria-label={`Confirm delete category "${cat.label}"`}
                        className="min-h-[32px] rounded-full bg-error px-3 font-label text-label-sm text-on-error"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setPendingDelete(null)}
                        className="min-h-[32px] rounded-full px-3 font-label text-label-sm text-admin-gray-700 hover:bg-admin-gray-100"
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
                      title="Delete"
                      className="inline-flex h-11 w-11 md:h-9 md:w-9 items-center justify-center rounded-full text-error hover:bg-error-container"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </>
              )}
            </div>
          ))}
        </div>

        {canManageCategories && (
          <form
            ref={catFormRef}
            onSubmit={handleSaveCategory}
            className="scroll-mt-24 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end pt-4 border-t border-admin-gray-200"
          >
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">Slug</span>
              <input
                type="text"
                disabled={Boolean(editingCatId)}
                value={catSlug}
                onChange={(e) => setCatSlug(e.target.value)}
                placeholder="coastal"
                className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-mono text-mono-sm disabled:opacity-60"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">Label</span>
              <input
                type="text"
                value={catLabel}
                onChange={(e) => setCatLabel(e.target.value)}
                placeholder="Coastal Treks"
                className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-body-md"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm font-semibold text-admin-gray-800">Order</span>
              <input
                type="number"
                min={0}
                value={catOrder}
                onChange={(e) => setCatOrder(e.target.value)}
                className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-mono text-mono-sm"
              />
            </label>
            <button
              type="submit"
              disabled={busyAction}
              className="min-h-[44px] px-6 rounded-xl bg-admin-green-700 text-white font-label text-label-lg shadow-sm disabled:opacity-60"
            >
              {editingCatId ? 'Update Category' : 'Add Category'}
            </button>
          </form>
        )}
      </section>
      )}

      {/* Trips & Itineraries Manager */}
      <section
        aria-labelledby={isTripFormOpen ? 'trip-editor-heading' : 'trips-mgr-heading'}
        className={isTripFormOpen ? 'flex flex-col gap-4' : 'studio-card flex flex-col gap-5'}
      >
        {!isTripFormOpen && (
        <>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="trips-mgr-heading"
                className="font-admin-sans text-2xl font-semibold tracking-tight text-admin-gray-900"
              >
                Destinations &amp; Itineraries
              </h2>
              <span className="rounded-full bg-admin-green-100 px-2.5 py-0.5 font-mono text-[11px] font-medium text-admin-green-700">
                {trips.length} {trips.length === 1 ? 'Destination' : 'Destinations'}
              </span>
            </div>
            <p className="mt-1 font-body text-body-md text-admin-gray-600">
              Manage published destinations, itineraries, pickup points, and S3 cover imagery.
            </p>
          </div>
          {canManageTrips && (
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <button type="button" onClick={() => setStartDialog('templates')} className={`${SECONDARY_BTN} min-h-[48px]`}>
              Templates
            </button>
            <button
              type="button"
              onClick={openCreateTripForm}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl bg-admin-green-700 text-white font-label text-label-lg shadow-sm hover:bg-admin-green-800"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Add Destination
            </button>
            </div>
          )}
        </div>
        {keptWork && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warning-container p-3 text-sm text-on-warning-container">
            <span className="min-w-0 break-words">
              You left {keptWork.draft.title.trim() ? `“${keptWork.draft.title.trim()}”` : 'a new trek'} without saving.
            </span>
            <span className="flex flex-wrap gap-2">
              <button type="button" onClick={() => startDraft(keptWork.draft, keptWork.opened)} className={SECONDARY_BTN}>
                Continue editing
              </button>
              <button type="button" onClick={() => setKeptWork(null)} className={SECONDARY_BTN}>
                Discard it
              </button>
            </span>
          </div>
        )}

        <div className={RT_WRAP}>
          <table className={RT_TABLE}>
            <thead className={RT_THEAD}>
              <tr className={ADMIN_TABLE_THEAD_ROW}>
                <th className={ADMIN_TABLE_TH}>Title</th>
                <th className={ADMIN_TABLE_TH}>Region</th>
                <th className={ADMIN_TABLE_TH}>Duration</th>
                <th className={ADMIN_TABLE_TH}>Base Price</th>
                <th className={ADMIN_TABLE_TH}>Visibility</th>
                {canManageTrips && <th className={`${ADMIN_TABLE_TH} text-right`}>Actions</th>}
              </tr>
            </thead>
            <tbody className={`${RT_TBODY} font-body text-body-md`}>
              {trips.length === 0 && (
                <tr className="block md:table-row">
                  <td
                    colSpan={canManageTrips ? 6 : 5}
                    className="block md:table-cell rounded-2xl border border-dashed border-admin-gray-300 bg-white px-5 py-8 text-center text-admin-gray-600 md:border-0"
                  >
                    No destinations yet.{canManageTrips ? ' Use Add Destination to create the first trip.' : ''}
                  </td>
                </tr>
              )}
              {trips.map((trip) => (
                <tr key={trip.id} className={RT_TR}>
                  <td className={`${RT_TD_TITLE} font-admin-sans text-[17px] md:text-base font-semibold text-admin-gray-900`}>
                    <span className="flex flex-wrap items-center gap-2">
                      {trip.title}
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] ${
                          trip.requiresPermit
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-admin-gray-100 text-admin-gray-600'
                        }`}
                      >
                        Permit: {trip.requiresPermit ? 'On' : 'Off'}
                      </span>
                    </span>
                    {trip.missingTrailDetails?.length ? (
                      <p className="mt-1.5 max-w-full whitespace-normal break-words rounded-md bg-warning-container px-2 py-1 font-body text-xs font-medium text-on-warning-container">
                        Missing: {trip.missingTrailDetails.join('; ')}
                      </p>
                    ) : null}
                    {savedAdviceCount(trip) > 0 && (
                      <p className="mt-1.5 font-body text-xs font-normal text-admin-gray-600">
                        {savedAdviceCount(trip)} worth checking
                      </p>
                    )}
                  </td>
                  <td data-label="Region" className={`${RT_TD} text-admin-gray-700`}>
                    {trip.locationSummary}
                  </td>
                  <td data-label="Duration" className={`${RT_TD} font-mono text-mono-sm`}>
                    {trip.durationLabel}
                  </td>
                  <td data-label="Base price" className={`${RT_TD} font-mono text-mono-sm tabular-nums`}>
                    {trip.originalPriceInr != null && (
                      <s className="block text-admin-gray-400">
                        <span className="sr-only">Reference price </span>₹
                        {trip.originalPriceInr.toLocaleString('en-IN')}
                      </s>
                    )}
                    ₹{trip.basePriceInr.toLocaleString('en-IN')}
                  </td>
                  <td data-label="Visibility" className={`${RT_TD} font-mono text-mono-sm`}>
                    <div className="flex flex-col items-end md:items-start gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={statusBadgeClass(trip.isPublished ? 'PUBLISHED' : 'DRAFT')}>
                          {trip.isPublished ? 'Published' : 'Draft'}
                        </span>
                        {scheduleLabel(trip) && (
                          <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                            {scheduleLabel(trip)}
                          </span>
                        )}
                      </div>
                      {canManageTrips && (
                        <TripAvailabilityQuickSelect
                          tripTitle={trip.title}
                          status={trip.availabilityStatus ?? 'ACTIVE'}
                          disabled={busyAction}
                          onSelect={(status) => void handleQuickAvailability(trip, status)}
                        />
                      )}
                    </div>
                  </td>
                  {canManageTrips && (
                    <td className={RT_TD_ACTIONS}>
                      <div className="flex flex-wrap md:inline-flex items-center gap-2 md:gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditTripForm(trip)}
                          className={ADMIN_TABLE_ACTION_BTN}
                        >
                          Edit
                        </button>
                        {canGenerateBrochures && (
                          <button
                            type="button"
                            onClick={() => setBrochureTrip(trip)}
                            aria-label={`Open brochure studio for "${trip.title}"`}
                            className={ADMIN_TABLE_ACTION_BTN}
                          >
                            Brochure
                          </button>
                        )}
                        {!canDeleteTrips ? null : pendingDelete?.kind === 'trip' && pendingDelete.id === trip.id ? (
                          <>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleDeleteTrip(trip)}
                              aria-label={`Confirm delete destination "${trip.title}"`}
                              className="inline-flex min-h-[44px] md:min-h-0 items-center justify-center rounded-lg bg-error px-3 md:px-2.5 py-2 md:py-1.5 text-xs font-medium text-on-error"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => setPendingDelete(null)}
                              className={ADMIN_TABLE_ACTION_BTN}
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
                            className="inline-flex min-h-[44px] md:min-h-0 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 px-3 md:px-2.5 py-2 md:py-1.5 text-xs font-medium text-rose-700 hover:border-rose-400 transition-colors"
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
        </>
        )}

        {isTripFormOpen && (
          <div ref={tripFormRef} className="scroll-mt-24 flex flex-col gap-4">
            <div className="flex items-center gap-3 rounded-2xl border border-admin-gray-200 bg-white px-3 py-2.5 sm:px-4">
              <button
                type="button"
                onClick={closeTripForm}
                aria-label="Back to destinations"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden />
              </button>
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-admin-green-500">Categories &amp; trips</p>
                <h2
                  id="trip-editor-heading"
                  className="truncate font-admin-sans text-lg sm:text-xl font-semibold tracking-tight text-admin-gray-900"
                >
                  {tripDraft.editingTripId ? `Edit ${tripDraft.title}` : 'New Destination'}
                </h2>
              </div>
              {tripDraft.editingTripId && canManageVersions && (
                <button
                  type="button"
                  onClick={() => setIsVersionDrawerOpen(true)}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-admin-gray-200 bg-white px-3.5 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
                >
                  <History className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Version history</span>
                  <span className="sm:hidden">History</span>
                </button>
              )}
            </div>
            {canManageTrips && (
              <div className="flex flex-wrap items-center gap-2">
                {tripDraft.editingTripId ? (
                  <button
                    type="button"
                    onClick={() => setStartDialog('save-template')}
                    className={SECONDARY_BTN}
                  >
                    Save as template
                  </button>
                ) : (
                  <span className="w-full text-sm text-admin-gray-600 sm:w-auto">Start blank, or from:</span>
                )}
                {!tripDraft.editingTripId && (
                  <button
                    type="button"
                    onClick={() =>
                      showTripField('basics', () =>
                        tripFormRef.current?.querySelector<HTMLElement>('#trip-library-place'),
                      )
                    }
                    className={SECONDARY_BTN}
                  >
                    A saved place
                  </button>
                )}
                <button type="button" onClick={() => setStartDialog('templates')} className={SECONDARY_BTN}>
                  {tripDraft.editingTripId ? 'Use a template' : 'A template'}
                </button>
                {!tripDraft.editingTripId && trips.length > 0 && (
                  <button type="button" onClick={() => setStartDialog('copy')} className={SECONDARY_BTN}>
                    Another trek
                  </button>
                )}
              </div>
            )}
            {copiedFrom && (
              <p role="status" className="rounded-xl bg-warning-container p-3 text-sm text-on-warning-container">
                Copied from {copiedFrom}. Check everything before publishing.
              </p>
            )}
            <TrekProgress
              completeness={completeness}
              advice={advice}
              onOpen={(item) =>
                showTripField(item.tab, () =>
                  tripFormRef.current?.querySelector<HTMLElement>(item.focusSelector),
                )
              }
            />
            <StudioPaneSwitch value={tripPane} onChange={setTripPane} />
            <div className="flex flex-col xl:grid xl:grid-cols-[minmax(0,1fr)_320px] xl:items-start gap-8">
          <form
            onSubmit={handleSaveTrip}
            onInvalidCapture={handleInvalidTripField}
            aria-label="Destination editor"
            className={`${paneClass('editor', tripPane)} ${tripPane === 'editor' ? 'flex' : ''} studio-card min-w-0 pb-40 lg:pb-24 xl:pb-8 flex-col space-y-6`}
          >
            <StudioSubTabs
              label="Destination editor sections"
              tabs={TRIP_TABS}
              value={tripTab}
              onChange={setTripTab}
              idBase={tripTabIds}
            />

            <StudioTabPanel idBase={tripTabIds} tabKey="basics" active={tripTab === 'basics'} className="gap-gutter-md">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor="trip-slug" tip={'The trek page address: /destinations/<slug>. Lowercase words joined by hyphens, e.g. netravathi-peak. Locked once the trek is created.'}>
                    Slug
                  </FieldLabel>
                  <input
                    id="trip-slug"
                    type="text"
                    disabled={Boolean(tripDraft.editingTripId)}
                    value={tripDraft.slug}
                    onChange={(e) => setTripDraft((p) => ({ ...p, slug: e.target.value }))}
                    placeholder="netravathi-peak"
                    className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-mono text-mono-sm disabled:opacity-60"
                  />
                </div>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-admin-gray-500">Title</span>
                  <input
                    id="trip-title"
                    type="text"
                    required
                    value={tripDraft.title}
                    onChange={(e) => setTripDraft((p) => ({ ...p, title: e.target.value }))}
                    className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-body-md"
                  />
                </label>

                <label className="flex flex-col gap-1 md:col-span-2">
                  <span className="font-label text-label-sm text-admin-gray-500">Location</span>
                  <input
                    id="trip-location"
                    type="text"
                    required
                    value={tripDraft.locationSummary}
                    onChange={(e) => setTripDraft((p) => ({ ...p, locationSummary: e.target.value }))}
                    className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-body-md"
                  />
                </label>

                <div className="md:col-span-2">
                  <LocationPicker
                    id="trip-library-place"
                    label="Library place (optional)"
                    value={tripDraft.locationId}
                    onChange={(place) => {
                      setTripDraft((p) => ({ ...p, locationId: place?.id ?? null }));
                      if (place) setPickedCount((n) => n + 1);
                    }}
                    getToken={getToken}
                    adminId={adminId}
                    canCreate={canManageLocations}
                    onCreate={(typed) => setNewLocationModal({ initialName: typed })}
                    helpText="Links this trek to a saved place. It does not change any trek field by itself."
                    cascade
                  />
                  <LocationSuggestions
                    locationId={tripDraft.locationId}
                    pickedCount={pickedCount}
                    draft={{ ...tripDraft, isNew: !tripDraft.editingTripId }}
                    onApply={(patch) => setTripDraft((p) => ({ ...p, ...patch }))}
                    getToken={getToken}
                  />
                </div>

                <label className="flex flex-col gap-1 md:col-span-2">
                  <span className="font-label text-label-sm text-admin-gray-500">
                    Short description (shown on trek cards)
                  </span>
                  <textarea
                    id="trip-short-description"
                    rows={2}
                    maxLength={SHORT_DESCRIPTION_MAX}
                    value={tripDraft.shortDescription}
                    onChange={(e) => setTripDraft((p) => ({ ...p, shortDescription: e.target.value }))}
                    className="rounded-md border border-admin-gray-200 bg-white p-2 font-body text-body-sm"
                  />
                </label>
                <label className="flex flex-col gap-1 md:col-span-2">
                  <span className="font-label text-label-sm text-admin-gray-500">Full description</span>
                  <textarea
                    id="trip-description"
                    rows={5}
                    value={tripDraft.description}
                    onChange={(e) => setTripDraft((p) => ({ ...p, description: e.target.value }))}
                    className="rounded-md border border-admin-gray-200 bg-white p-2 font-body text-body-sm"
                  />
                </label>
              </div>

              <fieldset className="flex flex-col gap-gutter-sm">
                <legend className="font-label text-label-lg text-admin-gray-900 mb-gutter-xs">Trip facts</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-gutter-md gap-y-gutter-sm items-start">
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-admin-gray-500">Duration</span>
                    <input
                      id="trip-duration"
                      type="text"
                      required
                      value={tripDraft.durationLabel}
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, durationLabel: e.target.value }))
                      }
                      placeholder="e.g. 2D/1N"
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-mono text-mono-sm"
                    />
                  </label>
                  <OptionSingleCombobox
                    id="trip-difficulty"
                    label="Difficulty"
                    group="DIFFICULTY"
                    required
                    value={tripDraft.difficulty}
                    onChange={(difficulty) => setTripDraft((p) => ({ ...p, difficulty }))}
                    options={formOptionsGroups.DIFFICULTY ?? []}
                    optionsError={formOptionsError}
                    onRequestOptions={() => void ensureFormOptionsLoaded()}
                    onSaveGlobalOption={
                      canManageTrips
                        ? (label) => handleSaveGlobalOption('DIFFICULTY', label)
                        : undefined
                    }
                    adminId={adminId}
                    maxLength={40}
                    placeholder="e.g. Moderate"
                  />
                  <div className="flex flex-col gap-1">
                    <FieldLabel
                      htmlFor="trip-region"
                      tip="Groups treks under a region on the homepage filter, e.g. Western Ghats. Use the same spelling across treks so they group together. Optional."
                    >
                      Region
                    </FieldLabel>
                    <input
                      id="trip-region"
                      type="text"
                      maxLength={80}
                      value={tripDraft.region}
                      placeholder="e.g. Western Ghats"
                      onChange={(e) => setTripDraft((p) => ({ ...p, region: e.target.value }))}
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-body text-body-md"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <FieldLabel
                      htmlFor="trip-vibe-badges"
                      tip="Short highlight chips on trip cards and the trek page, e.g. Sunrise Summit. A batch can add its own badges, which show first."
                    >
                      Vibe badges
                    </FieldLabel>
                    <input
                      id="trip-vibe-badges"
                      type="text"
                      value={tripDraft.vibeBadgesText}
                      placeholder="e.g. Sunrise Summit, Beginner-Friendly"
                      aria-describedby="trip-vibe-hint"
                      onChange={(e) => setTripDraft((p) => ({ ...p, vibeBadgesText: e.target.value }))}
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-body text-body-md"
                    />
                    <span id="trip-vibe-hint" className="font-body text-body-sm text-admin-gray-500">
                      Comma-separated · up to {MAX_VIBE_BADGES}
                    </span>
                  </div>
                  <div className="sm:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-gutter-md pt-2">
                    <OptionMultiSelect
                      id="trip-diet-options"
                      label="Food options"
                      group="DIET"
                      value={tripDraft.dietOptions}
                      onChange={(dietOptions) => setTripDraft((p) => ({ ...p, dietOptions }))}
                      options={formOptionsGroups.DIET ?? []}
                      optionsError={formOptionsError}
                      onRequestOptions={() => void ensureFormOptionsLoaded()}
                      onSaveGlobalOption={
                        canManageTrips
                          ? (label) => handleSaveGlobalOption('DIET', label)
                          : undefined
                      }
                      onOpenManager={canManageTrips ? () => openOptionsManager('DIET') : undefined}
                      adminId={adminId}
                      maxItems={MAX_TRIP_TAG_LIST}
                      maxLength={MAX_DAY_TAG_LENGTH}
                      placeholder="e.g. Veg, Jain, Non-veg"
                    />
                    <OptionMultiSelect
                      id="trip-best-seasons"
                      label="Best seasons"
                      group="SEASON"
                      value={tripDraft.bestSeasons}
                      onChange={(bestSeasons) => setTripDraft((p) => ({ ...p, bestSeasons }))}
                      options={formOptionsGroups.SEASON ?? []}
                      optionsError={formOptionsError}
                      onRequestOptions={() => void ensureFormOptionsLoaded()}
                      onSaveGlobalOption={
                        canManageTrips
                          ? (label) => handleSaveGlobalOption('SEASON', label)
                          : undefined
                      }
                      onOpenManager={
                        canManageTrips ? () => openOptionsManager('SEASON') : undefined
                      }
                      adminId={adminId}
                      maxItems={MAX_TRIP_TAG_LIST}
                      maxLength={MAX_DAY_TAG_LENGTH}
                      placeholder="e.g. Winter, Post-monsoon"
                    />
                  </div>
                </div>
              </fieldset>

              <fieldset className="flex flex-col gap-gutter-sm">
                <legend className="font-label text-label-lg text-admin-gray-900 mb-gutter-xs">Trail &amp; weather</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-gutter-md gap-y-gutter-sm items-start">
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="trip-max-altitude" tip={'Highest point of the trek, in metres. Shown on trip cards, the altitude scale on the trek page and trek comparisons. Optional.'}>
                      Max altitude (m)
                    </FieldLabel>
                    <input
                      id="trip-max-altitude"
                      type="text"
                      inputMode="numeric"
                      value={tripDraft.maxAltitudeM}
                      onChange={(e) => setTripDraft((p) => ({ ...p, maxAltitudeM: e.target.value }))}
                      placeholder="e.g. 3810"
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-mono text-mono-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="trip-trail-condition" tip={'Status chip on the trek page trail & weather card, e.g. Snow covered or Permit limited. Choose None to hide it.'}>
                      Trail condition
                    </FieldLabel>
                    <select
                      id="trip-trail-condition"
                      value={tripDraft.trailCondition}
                      onChange={(e) =>
                        setTripDraft((p) => ({
                          ...p,
                          trailCondition: e.target.value as TrailCondition | '',
                        }))
                      }
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-body text-body-md"
                    >
                      <option value="">None</option>
                      <option value="CLEAR">Clear</option>
                      <option value="SNOW_COVERED">Snow covered</option>
                      <option value="MONSOON_LUSH">Monsoon lush</option>
                      <option value="PERMIT_LIMITED">Permit limited</option>
                    </select>
                  </div>
                  <WeatherPlaceField
                    latitude={tripDraft.latitude}
                    longitude={tripDraft.longitude}
                    weatherLocationId={tripDraft.weatherLocationId}
                    weatherLocationLabel={tripDraft.weatherLocationLabel}
                    linked={weatherPlace}
                    tripPlace={linkedPlace}
                    onChange={(patch) => {
                      setWeatherUnlinked(false);
                      setTripDraft((p) => ({ ...p, ...patch }));
                    }}
                    getToken={getToken}
                    adminId={adminId}
                  />
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="trip-latitude" tip={'Required. Base camp position in decimal degrees; with longitude, it turns on the weather forecast on the trek page.'}>
                      Base-camp latitude (required)
                    </FieldLabel>
                    <input
                      id="trip-latitude"
                      aria-required="true"
                      type="text"
                      inputMode="decimal"
                      aria-describedby="trip-coordinates-help"
                      value={tripDraft.latitude}
                      onChange={(e) => editCoordinate({ latitude: e.target.value })}
                      placeholder="e.g. 31.08"
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-mono text-mono-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="trip-longitude" tip={'Required. Base camp position in decimal degrees; needs latitude too to turn on the trek page weather forecast.'}>
                      Base-camp longitude (required)
                    </FieldLabel>
                    <input
                      id="trip-longitude"
                      aria-required="true"
                      type="text"
                      inputMode="decimal"
                      aria-describedby="trip-coordinates-help"
                      value={tripDraft.longitude}
                      onChange={(e) => editCoordinate({ longitude: e.target.value })}
                      placeholder="e.g. 78.18"
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-mono text-mono-sm"
                    />
                  </div>
                  <p
                    id="trip-coordinates-help"
                    className="font-body text-body-sm text-admin-gray-500 sm:col-span-2"
                  >
                    Required for every trek. Fill both latitude and longitude to show the weather forecast on the trek page.
                  </p>
                  {weatherUnlinked && (
                    <p role="status" className="font-body text-body-sm text-admin-gray-800 sm:col-span-2">
                      The coordinates were typed by hand, so the saved weather place is no longer linked.
                    </p>
                  )}
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <FieldLabel htmlFor="trip-trail-note" tip={'Short trail update shown on the trek page trail & weather card, e.g. "Permits reopen 1 Oct". Optional.'}>
                      Trail status note
                    </FieldLabel>
                    <input
                      id="trip-trail-note"
                      type="text"
                      maxLength={MAX_TRAIL_NOTE_LENGTH}
                      value={tripDraft.trailStatusNote}
                      placeholder="e.g. Forest office reopens permits on 1 Oct"
                      onChange={(e) => setTripDraft((p) => ({ ...p, trailStatusNote: e.target.value }))}
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-body text-body-md"
                    />
                  </div>
                </div>
              </fieldset>
              <TripAvailabilityFields
                status={tripDraft.availabilityStatus}
                reopensLabel={tripDraft.reopensLabel}
                seasonalNotice={tripDraft.seasonalNotice}
                onChange={(patch) => setTripDraft((p) => ({ ...p, ...patch }))}
              />
              <div className="flex flex-wrap gap-gutter-md">
                {categories.map((cat) => {
                  const checked = tripDraft.categoryIds.includes(cat.id);
                  return (
                    <label key={cat.id} className="inline-flex items-center gap-2 text-body-sm">
                      <input
                        type="checkbox"
                        data-trip-category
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
                  <span className="font-label text-label-sm text-admin-gray-500">
                    Inclusions (one per line)
                  </span>
                  <textarea
                    id="trip-inclusions"
                    rows={5}
                    value={tripDraft.inclusionsText}
                    onChange={(e) =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        inclusionsText: e.target.value,
                      }))
                    }
                    className="rounded-md border border-admin-gray-200 bg-white p-2 font-body text-body-sm"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-admin-gray-500">
                    Exclusions (one per line)
                  </span>
                  <textarea
                    id="trip-exclusions"
                    rows={5}
                    value={tripDraft.exclusionsText}
                    onChange={(e) =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        exclusionsText: e.target.value,
                      }))
                    }
                    className="rounded-md border border-admin-gray-200 bg-white p-2 font-body text-body-sm"
                  />
                </label>

                <div className="flex flex-col gap-1 md:col-span-2">
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-admin-gray-500">
                      Packing List (start each group with &quot;# Category&quot;, then one item per
                      line)
                    </span>
                    <textarea
                      id="trip-packing"
                    rows={6}
                      value={tripDraft.packingText}
                      placeholder={'# Clothing\nFleece jacket\n# Footwear\nTrekking shoes\n# Accessories\nHeadlamp\n# Documents\nGovernment ID'}
                      onChange={(e) =>
                        setTripDraft((p) => ({
                          ...p,
                          structuredLoaded: true,
                          packingText: e.target.value,
                        }))
                      }
                      className="rounded-md border border-admin-gray-200 bg-white p-2 font-mono text-mono-sm"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        packingText: addTrekEssentialsHeadings(p.packingText),
                      }))
                    }
                    className="self-start font-mono text-mono-sm text-admin-gray-900 hover:underline"
                  >
                    + Add Trek Essentials categories (Clothing, Footwear, Accessories, Documents)
                  </button>
                </div>

                <fieldset className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
                  <legend className="font-label text-label-sm text-admin-gray-500 mb-1">
                    How to Reach (optional; leave a mode blank to hide it)
                  </legend>
                  {TRAVEL_MODES.map((mode) => (
                    <label key={mode.key} className="flex flex-col gap-1">
                      <span className="font-label text-label-sm text-admin-gray-500">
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
                        className="rounded-md border border-admin-gray-200 bg-white p-2 font-body text-body-sm"
                      />
                    </label>
                  ))}
                </fieldset>

                <label className="flex flex-col gap-1 md:col-span-2">
                  <span className="font-label text-label-sm text-admin-gray-500">
                    Cancellation Policy (optional)
                  </span>
                  <textarea
                    id="trip-cancellation"
                    rows={4}
                    maxLength={MAX_CANCELLATION_POLICY_LENGTH}
                    value={tripDraft.cancellationPolicy}
                    onChange={(e) => setTripDraft((p) => ({ ...p, cancellationPolicy: e.target.value }))}
                    className="rounded-md border border-admin-gray-200 bg-white p-2 font-body text-body-sm"
                  />
                </label>

                <label className="flex flex-col gap-1 md:col-span-2">
                  <span className="font-label text-label-sm text-admin-gray-500">
                    Malayalam Summary (optional; itinerary &amp; inclusions for the bilingual
                    WhatsApp share)
                  </span>
                  <textarea
                    rows={5}
                    lang="ml"
                    maxLength={MAX_MALAYALAM_SUMMARY_LENGTH}
                    value={tripDraft.malayalamSummary}
                    onChange={(e) => setTripDraft((p) => ({ ...p, malayalamSummary: e.target.value }))}
                    className="rounded-md border border-admin-gray-200 bg-white p-2 font-body text-body-sm"
                  />
                </label>
              </div>
              <div className="flex flex-col gap-gutter-sm pt-4 border-t border-admin-gray-200/60">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-admin-gray-500">
                    Reporting Time (optional, e.g. 6:30 AM at Prince Chowk, near Dehradun
                    Railway Station)
                  </span>
                  <input
                    type="text"
                    maxLength={200}
                    value={tripDraft.reportingTimeLabel}
                    onChange={(e) => setTripDraft((p) => ({ ...p, reportingTimeLabel: e.target.value }))}
                    className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-body text-body-sm"
                  />
                </label>
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-admin-gray-900">
                    Pickup Points
                  </span>
                  <button
                    data-add-pickup
                    type="button"
                    onClick={() =>
                      setTripDraft((p) => ({
                        ...p,
                        structuredLoaded: true,
                        pickupPoints: [...p.pickupPoints, { ...EMPTY_PICKUP }],
                      }))
                    }
                    className="font-mono text-mono-sm text-admin-gray-900 hover:underline"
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
                      aria-label={`Pickup ${idx + 1} name`}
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
                      className="md:col-span-4 min-h-[38px] rounded-md border border-admin-gray-200 bg-white px-2 text-body-sm"
                    />
                    <input
                      type="text"
                      aria-label={`Pickup ${idx + 1} time`}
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
                      className="md:col-span-3 min-h-[38px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
                    />
                    <input
                      type="text"
                      aria-label={`Pickup ${idx + 1} landmark`}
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
                      className="md:col-span-4 min-h-[38px] rounded-md border border-admin-gray-200 bg-white px-2 text-body-sm"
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
                      aria-label={`Remove pickup ${idx + 1}`}
                      className="md:col-span-1 min-h-[38px] font-mono text-mono-sm text-error"
                    >
                      Remove
                    </button>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Pickup ${idx + 1} latitude (optional)`}
                      placeholder="Latitude (optional)"
                      value={pt.latitudeText}
                      onChange={(e) =>
                        setTripDraft((p) => ({
                          ...p,
                          structuredLoaded: true,
                          pickupPoints: p.pickupPoints.map((item, i) =>
                            i === idx ? { ...item, latitudeText: e.target.value } : item,
                          ),
                        }))
                      }
                      className="md:col-span-3 min-h-[38px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Pickup ${idx + 1} longitude (optional)`}
                      placeholder="Longitude (optional)"
                      value={pt.longitudeText}
                      onChange={(e) =>
                        setTripDraft((p) => ({
                          ...p,
                          structuredLoaded: true,
                          pickupPoints: p.pickupPoints.map((item, i) =>
                            i === idx ? { ...item, longitudeText: e.target.value } : item,
                          ),
                        }))
                      }
                      className="md:col-span-3 min-h-[38px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
                    />
                    <span className="md:col-span-6 self-center font-body text-label-sm text-admin-gray-500">
                      Coordinates add a map link to booking passes and calendar invites.
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-gutter-lg">
                <label className="studio-raw inline-flex min-h-[44px] items-center gap-2">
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
                <label className="studio-raw inline-flex min-h-[44px] items-center gap-2">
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
              <fieldset className="rounded-xl border border-admin-gray-200 bg-admin-gray-50/60 p-4">
                <legend className="px-1 text-sm font-semibold text-admin-gray-900">
                  Publish schedule (IST)
                </legend>
                <p className="mb-3 text-xs text-admin-gray-600">
                  Optional. Times are saved in India Standard Time (+05:30).
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-admin-gray-600">
                      Publish at (IST)
                    </span>
                    <input
                      type="datetime-local"
                      value={tripDraft.publishAt}
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, publishAt: e.target.value }))
                      }
                      className="min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-admin-gray-600">
                      Unpublish at (IST)
                    </span>
                    <input
                      type="datetime-local"
                      value={tripDraft.unpublishAt}
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, unpublishAt: e.target.value }))
                      }
                      className="min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
                    />
                  </label>
                </div>
              </fieldset>
              <SeoFieldsPanel
                idPrefix="trip-seo"
                values={{
                  seoTitle: tripDraft.seoTitle,
                  seoDescription: tripDraft.seoDescription,
                  seoImageUrl: tripDraft.seoImageUrl,
                  seoNoindex: tripDraft.seoNoindex,
                }}
                fallbackTitle={tripDraft.title}
                fallbackDescription={tripDraft.shortDescription || tripDraft.locationSummary}
                fallbackImageUrl={tripDraft.coverImageUrl}
                previewPath={`/destinations/${tripDraft.slug || 'trek-slug'}`}
                onChange={(seo) => setTripDraft((p) => ({ ...p, ...seo }))}
              />
            </StudioTabPanel>

            <StudioTabPanel idBase={tripTabIds} tabKey="itinerary" active={tripTab === 'itinerary'} className="gap-gutter-md">
              <ItineraryDaysEditor
                days={tripDraft.itinerary}
                onChange={(itinerary) => {
                  setProblemDayIndex(null);
                  setTripDraft((p) => ({ ...p, structuredLoaded: true, itinerary }));
                }}
                trekMaxAltitudeM={tripDraft.maxAltitudeM}
                onUseAsTrekMax={(metres) =>
                  setTripDraft((p) => ({ ...p, maxAltitudeM: String(metres) }))
                }
                requiresPermit={tripDraft.requiresPermit}
                onRequiresPermitChange={(requiresPermit) =>
                  setTripDraft((p) => ({ ...p, requiresPermit }))
                }
                problemDayIndex={problemDayIndex}
                getToken={getToken}
                adminId={adminId}
                optionGroups={formOptionsGroups}
                optionsError={formOptionsError}
                onRequestOptions={() => void ensureFormOptionsLoaded()}
                onSaveGlobalOption={
                  canManageTrips
                    ? (group, label) => handleSaveGlobalOption(group, label)
                    : undefined
                }
                onOpenOptionsManager={canManageTrips ? openOptionsManager : undefined}
              />
            </StudioTabPanel>

            <StudioTabPanel idBase={tripTabIds} tabKey="gallery" active={tripTab === 'gallery'} className="gap-gutter-md">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md items-start">
                <div className="flex flex-col gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-admin-gray-500">
                      Cover Image URL
                    </span>
                    <input
                      id="trip-cover-url"
                      type="text"
                      required
                      value={tripDraft.coverImageUrl}
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, coverImageUrl: e.target.value }))
                      }
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-mono text-mono-sm"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-admin-gray-500">
                      Cover Alt Text
                    </span>
                    <input
                      type="text"
                      value={tripDraft.coverImageAlt}
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, coverImageAlt: e.target.value }))
                      }
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-body-sm"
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
              {tripDraft.galleryLoaded && (
                <TripGalleryEditor
                  images={tripDraft.galleryImages}
                  defaultAlt={tripDraft.title.trim()}
                  getToken={getToken}
                  onChange={(galleryImages) => setTripDraft((p) => ({ ...p, galleryImages }))}
                  onAppend={(image) =>
                    setTripDraft((p) => ({ ...p, galleryImages: [...p.galleryImages, image] }))
                  }
                />
              )}
              <fieldset className="flex flex-col gap-gutter-xs">
                <legend className="font-label text-label-lg text-admin-gray-900 mb-1">Pricing</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-x-gutter-md gap-y-gutter-sm items-start">
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-admin-gray-500">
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
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
                    />
                  </label>
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="trip-was-price" tip={'Optional "before" price shown struck through next to the price. Must be higher than the base price. Leave blank for no strikethrough.'}>
                      Was Price (optional)
                    </FieldLabel>
                    <input
                      id="trip-was-price"
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={tripDraft.originalPriceInr}
                      placeholder="Blank = none"
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, originalPriceInr: e.target.value }))
                      }
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="trip-group-min" tip={'Bookings with at least this many seats get the group discount %. Fill both group fields to turn the discount on; leave either blank to turn it off.'}>
                      Group Discount: Min Seats
                    </FieldLabel>
                    <input
                      id="trip-group-min"
                      type="number"
                      min={2}
                      max={20}
                      inputMode="numeric"
                      value={tripDraft.groupDiscountMinSeats}
                      placeholder="Blank = none"
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, groupDiscountMinSeats: e.target.value }))
                      }
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="trip-group-percent" tip={'Percent off the seat subtotal once the minimum seats is reached. Applied before any promo code.'}>
                      Group Discount %
                    </FieldLabel>
                    <input
                      id="trip-group-percent"
                      type="number"
                      min={1}
                      max={50}
                      inputMode="numeric"
                      value={tripDraft.groupDiscountPercent}
                      placeholder="Blank = none"
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, groupDiscountPercent: e.target.value }))
                      }
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="trip-advance" tip={'Deposit per seat paid online to reserve; the rest is paid later. A batch or package can set its own advance, which replaces this one. Ignored if it is not lower than the fare.'}>
                      Default Advance per Seat (₹)
                    </FieldLabel>
                    <input
                      id="trip-advance"
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={tripDraft.advanceAmountInr}
                      placeholder="Blank = none"
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, advanceAmountInr: e.target.value }))
                      }
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-mono text-mono-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="trip-group-badge" tip={'Text of the offer chip on trip cards, e.g. "Groups of 4+ save 10%". It is only a label: the discount itself comes from the two group fields. Leave blank to hide the chip.'}>
                      Group Discount Badge
                    </FieldLabel>
                    <input
                      id="trip-group-badge"
                      type="text"
                      maxLength={80}
                      value={tripDraft.groupDiscountLabel}
                      placeholder="e.g. Group Discount Available"
                      onChange={(e) =>
                        setTripDraft((p) => ({ ...p, groupDiscountLabel: e.target.value }))
                      }
                      className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-body text-body-sm"
                    />
                  </div>
                </div>
              </fieldset>
              <TripPackagesEditor
                packages={tripDraft.packages}
                onChange={(packages) => setTripDraft((p) => ({ ...p, packages }))}
              />

              <GearItemsEditor
                items={tripDraft.gearItems}
                onChange={(gearItems) => setTripDraft((p) => ({ ...p, gearItems }))}
              />
            </StudioTabPanel>

            <StudioTabPanel idBase={tripTabIds} tabKey="brochure" active={tripTab === 'brochure'} className="gap-gutter-md">
              <TripBrochureCustomizer
                draft={tripDraft.brochure}
                onChange={(brochure) => setTripDraft((p) => ({ ...p, brochure }))}
                savedSlug={tripDraft.editingTripId ? tripDraft.slug : null}
                canGenerate={canGenerateBrochures}
                getToken={getToken}
                featuredTemplate={featuredTemplate}
                featuredBadgeLabel={featuredBadgeLabel}
                alwaysOpen
              />
            </StudioTabPanel>

            <StickySaveBar>
              {error && (
                <p
                  role="alert"
                  className="w-full rounded-xl bg-error-container px-4 py-2.5 font-body text-body-md text-danger-ink"
                >
                  {error}
                </p>
              )}
              <button
                type="button"
                onClick={closeTripForm}
                className="min-h-[44px] px-gutter-md rounded-full border border-admin-gray-200 bg-white font-label text-label-md text-admin-gray-900"
              >
                Discard
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="min-h-[44px] px-gutter-xl rounded-full bg-admin-green-700 text-white font-label text-label-lg"
              >
                {busyAction ? 'Saving...' : 'Save Destination'}
              </button>
            </StickySaveBar>
          </form>

            <aside
              aria-label="Destination live preview"
              className={`${paneClass('preview', tripPane)} ${tripPane === 'preview' ? 'flex' : ''} flex-col min-w-0 w-full max-w-[320px] mx-auto xl:mx-0 xl:sticky xl:top-20`}
            >
              <AdminPreviewDevice
                heading="Live preview (unsaved)"
                viewport={tripViewport}
                onViewportChange={setTripViewport}
              >
                {() => (
                  <div className="p-4 bg-background">
                    <AdminTripCardPreview trip={draftCardPreview(tripDraft, categories)} />
                  </div>
                )}
              </AdminPreviewDevice>
            </aside>
            </div>
          </div>
        )}
      </section>

      <BrochureStudioModal
        trip={brochureTrip}
        getToken={getToken}
        onClose={() => setBrochureTrip(null)}
        featuredTemplate={featuredTemplate}
        featuredBadgeLabel={featuredBadgeLabel}
      />

      {pendingLeave && (
        <UnsavedChangesDialog
          onStay={() => setPendingLeave(null)}
          onLeave={() => {
            const { proceed } = pendingLeave;
            setPendingLeave(null);
            setOpenedDraft(tripDraft);
            unsavedRef.current = null;
            setLeaveGuard(null);
            proceed();
          }}
        />
      )}
      {startDialog === 'templates' && (
        <TrekTemplates
          getToken={getToken}
          onClose={() => setStartDialog(null)}
          onUse={(template) => {
            const base = isTripFormOpen ? tripDraft : newTripDraft();
            if (!isTripFormOpen) {
              startDraft(base);
              setError(null);
              setStatusMessage(null);
            }
            setStartDialog(null);
            setApplying({
              kind: 'template',
              name: template.name,
              offers: templateOffers(template.content, base),
            });
          }}
        />
      )}
      {startDialog === 'copy' && (
        <CopyTrekDialog
          trips={trips}
          onClose={() => setStartDialog(null)}
          onChoose={(trip) => {
            setStartDialog(null);
            setApplying({ kind: 'copy', name: trip.title, offers: copyTrekOffers(trip, tripDraft) });
          }}
        />
      )}
      {startDialog === 'save-template' && editingTrip && (
        <SaveTemplateDialog
          trip={editingTrip}
          getToken={getToken}
          onClose={() => setStartDialog(null)}
          onSaved={(name) => {
            setStartDialog(null);
            setStatusMessage(`Saved the template "${name}".`);
          }}
        />
      )}
      {applying && (
        <ApplySectionsDialog
          title={applying.kind === 'copy' ? `Copy from ${applying.name}` : `Use ${applying.name}`}
          description={
            applying.kind === 'copy'
              ? 'The copy starts as a draft with its own address. Nothing is saved until you save the trek.'
              : 'Sections you already filled are kept unless you choose otherwise. Nothing is saved until you save the trek.'
          }
          offers={applying.offers}
          onClose={() => setApplying(null)}
          onApply={(choices) => {
            const { kind, name, offers } = applying;
            setTripDraft((p) =>
              kind === 'copy' ? applyTrekCopy(p, offers, choices) : applyOffers(p, offers, choices),
            );
            setWeatherUnlinked(false);
            if (kind === 'copy') setCopiedFrom(name);
            setApplying(null);
          }}
        />
      )}

      {canManageTrips && (
        <FormOptionsManager
          isOpen={optionsManagerGroup !== null}
          initialGroup={optionsManagerGroup ?? 'MEAL'}
          groups={formOptionsGroups}
          loadFailed={formOptionsError}
          getToken={getToken}
          onGroupSaved={(group, items) =>
            setFormOptionsGroups((prev) => ({ ...prev, [group]: items }))
          }
          onClose={() => setOptionsManagerGroup(null)}
        />
      )}

      {canManageLocations && (
        <LocationDrawer
          isOpen={newLocationModal !== null}
          initialMode="create"
          initialName={newLocationModal?.initialName}
          getToken={getToken}
          adminId={adminId}
          canManage={canManageLocations}
          canVerify={canVerifyLocations}
          onClose={() => setNewLocationModal(null)}
          onCreated={pickLibraryPlace}
          onUse={pickLibraryPlace}
        />
      )}

      {tripDraft.editingTripId && (
        <ContentVersionDrawer
          isOpen={isVersionDrawerOpen}
          resourceType="TRIP"
          resourceId={tripDraft.editingTripId}
          title={tripDraft.title || tripDraft.slug}
          getToken={getToken}
          onClose={() => setIsVersionDrawerOpen(false)}
          onRestored={() => {
            void (async () => {
              try {
                const token = await getToken();
                if (!token) return;
                const refreshed = await fetchAdminTrips(token);
                onTripsChange(refreshed);
                const updated = refreshed.find((t) => t.id === tripDraft.editingTripId);
                if (updated) {
                  void openEditTripForm(updated);
                }
                setStatusMessage('Restored trip version from history.');
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : 'Restored, but failed to reload trips.',
                );
              }
            })();
          }}
        />
      )}
    </div>
  );
}
