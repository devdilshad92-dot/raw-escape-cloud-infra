import { RosterImport } from './RosterImport';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Armchair, FileText, Wallet, Zap } from 'lucide-react';
import { seatsLeftLabel } from '../../utils/batchSeats';
import { rosterShareUrl, rosterWhatsAppUrl } from '../../utils/rosterLink';
import { AdminBookingRosterCard } from './AdminBookingRosterCard';
import { DeskDraftsDialog } from './DeskDraftsDialog';
import { PaymentLinkControl } from './PaymentLinkControl';
import { PaymentProofControl } from './PaymentProofControl';
import {
  createAdminOfflineBooking,
  fetchAdminReferralSources,
  fetchOnlineBookingStatus,
} from '../../services/adminCmsApi';
import {
  createDeskDraft,
  deleteDeskDraft,
  fetchDeskDrafts,
  updateDeskDraft,
} from '../../services/deskApi';
import { ApiError } from '../../services/apiError';
import { lookupCustomerByPhone } from '../../services/departuresApi';
import { listSeatHolds, type SeatHold } from '../../services/seatHoldsApi';
import type { CustomerLookupResponse } from '../../types/departures';
import type { DeskDraft, DeskDraftPayload } from '../../types/desk';
import { formatDateTimeIst, formatIsoDate } from '../../utils/batchLifecycle';
import type {
  AdminBatch,
  AdminBookingSummary,
  AdminTrip,
  BookingSource,
  OfflinePaymentMethod,
} from '../../types/admin';
import type { IdProofType } from '../../types/booking';
import {
  addonsTotal,
  estimateGearAddons,
  gearKey,
  gearSelections,
  gearUnitPrice,
  type GearQuantities,
} from '../../utils/gear';
import { formatInr } from '../../utils/tripPackages';
import { MAX_STAFF_SEATS, splitDialCode, type DeskPrefill } from '../../utils/deskPrefill';
import { OrganizationPicker } from './organizations/OrganizationPicker';
import type { OrganizationSummary } from '../../services/organizationsApi';

interface AdminOfflineBookingDeskProps {
  batches: AdminBatch[];
  trips: AdminTrip[];
  bookings: AdminBookingSummary[];
  getToken: () => Promise<string | null>;
  onBookingsChange: (bookings: AdminBookingSummary[]) => void;
  canRecordBalance: boolean;
  /** Overbooking raises the batch's capacity, so only batch managers may do it. */
  canOverbook?: boolean;
  /** Returning-customer lookup by phone (ops and super admin only). */
  canLookupCustomers?: boolean;
  /** Lead or waitlist details to load into the form ("Convert to Desk"). */
  prefill?: DeskPrefill | null;
  /** Called once the prefilled booking is created, so its source can be closed out. */
  onPrefillBooked?: (prefill: DeskPrefill, booking: AdminBookingSummary) => void;
  /** Set only for a trek leader: their id, to limit payment actions to their own departures. */
  leaderAdminId?: string | null;
  /** College/company and coordinator fields (operations and super admin). */
  canManageOrganizations?: boolean;
}

const RECENT_LIMIT = 12;

const CHANNELS: Array<{ value: Exclude<BookingSource, 'WEBSITE'>; label: string }> = [
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'PHONE', label: 'Phone Call' },
  { value: 'WALK_IN', label: 'Walk-in' },
  { value: 'INSTAGRAM', label: 'Instagram DM' },
];

const PAYMENT_METHODS: Array<{ value: OfflinePaymentMethod; label: string }> = [
  { value: 'UPI_DIRECT', label: 'UPI Direct' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'CASH', label: 'Cash' },
];

/** Generic channel chips shown alongside referrers loaded from past bookings. */
const CHANNEL_REFERRAL_CHIPS = ['Instagram', 'Direct'];
const ID_PROOF_TYPES: IdProofType[] = ['Aadhaar', 'PAN', 'Driving License'];
const ROSTER_PAGE = 20;
/** Set when a draft's batch is gone, so another batch is never chosen silently. */
const PICK_BATCH = 'pick-a-batch';
/** Dial codes for domestic + common NRI/international trekkers; +91 is the default. */
const COUNTRY_CODES = ['+91', '+971', '+966', '+968', '+974', '+965', '+44', '+1'];
const PHONE_MAX_DIGITS = 10;

/** Digits-only local number; strips a pasted country prefix matching the selected code. */
function toLocalDigits(raw: string, countryCode: string): string {
  let digits = raw.replace(/\D/g, '');
  const codeDigits = countryCode.slice(1);
  if (digits.length > PHONE_MAX_DIGITS && digits.startsWith(codeDigits)) digits = digits.slice(codeDigits.length);
  if (digits.length > PHONE_MAX_DIGITS && digits.startsWith('0')) digits = digits.replace(/^0+/, '');
  return digits.slice(0, PHONE_MAX_DIGITS);
}

interface CoTravelerDraft {
  fullName: string;
  dob: string;
  idProofType: IdProofType | '';
  idProofNumber: string;
}

const EMPTY_CO_TRAVELER: CoTravelerDraft = { fullName: '', dob: '', idProofType: '', idProofNumber: '' };

const INPUT =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';
const LABEL = 'flex flex-col gap-1.5 font-label text-label-sm font-semibold text-admin-gray-800';
const CHIP =
  'min-h-[44px] rounded-full border px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-admin-green-600';

function isToday(iso: string): boolean {
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

/**
 * WhatsApp Desk: a full-page, phone-first workspace (360–430px) for logging offline
 * bookings in seconds — batch, lead name + phone, seats + advance, referral chip — with
 * optional co-travellers collapsed. Below it, recent offline bookings carry 1-tap roster
 * link, permit and balance actions so coordinators never switch tabs mid-chat.
 */
export function AdminOfflineBookingDesk({
  batches,
  trips,
  bookings,
  getToken,
  onBookingsChange,
  canRecordBalance,
  canOverbook = false,
  canLookupCustomers = false,
  prefill = null,
  onPrefillBooked,
  leaderAdminId = null,
  canManageOrganizations = false,
}: AdminOfflineBookingDeskProps) {
  const openBatches = useMemo(
    () => batches.filter((b) => b.status !== 'CANCELLED' && b.status !== 'CLOSED'),
    [batches],
  );
  const tripsById = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);

  const [batchId, setBatchId] = useState<string>(() => openBatches[0]?.id ?? '');
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [leadDob, setLeadDob] = useState('');
  const [leadIdProofType, setLeadIdProofType] = useState<IdProofType | ''>('');
  const [leadIdProofNumber, setLeadIdProofNumber] = useState('');
  const [seatCount, setSeatCount] = useState(1);
  const [complimentarySeats, setComplimentarySeats] = useState(0);
  const [rosterPage, setRosterPage] = useState(0);
  const [amountPaidInr, setAmountPaidInr] = useState('');
  const [referral, setReferral] = useState('');
  const [knownReferrers, setKnownReferrers] = useState<string[]>([]);
  const [isAddingReferrer, setIsAddingReferrer] = useState(false);
  const [coTravelers, setCoTravelers] = useState<CoTravelerDraft[]>([]);

  const [bookingSource, setBookingSource] = useState<Exclude<BookingSource, 'WEBSITE'>>('WHATSAPP');
  const [leadEmail, setLeadEmail] = useState('');
  const [packageId, setPackageId] = useState('');
  const [gearQuantities, setGearQuantities] = useState<GearQuantities>({});
  const [pickupPoint, setPickupPoint] = useState('');
  const [manualDiscountInr, setManualDiscountInr] = useState('');
  const [manualDiscountReason, setManualDiscountReason] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<OfflinePaymentMethod>('UPI_DIRECT');
  const [offlinePaymentNote, setOfflinePaymentNote] = useState('');
  const [allowOverbook, setAllowOverbook] = useState(false);
  const [seatHolds, setSeatHolds] = useState<SeatHold[]>([]);
  const [seatHoldId, setSeatHoldId] = useState('');
  const [organization, setOrganization] = useState<OrganizationSummary | null>(null);
  const [coordinatorName, setCoordinatorName] = useState('');
  const [coordinatorPhone, setCoordinatorPhone] = useState('');
  const [coordinatorEmail, setCoordinatorEmail] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<AdminBookingSummary | null>(null);
  const [copied, setCopied] = useState(false);
  const [activePrefill, setActivePrefill] = useState<DeskPrefill | null>(null);
  const [lookupResult, setLookupResult] = useState<CustomerLookupResponse | null>(null);
  const [redeemPoints, setRedeemPoints] = useState('');
  const lookupSeqRef = useRef(0);
  const idempotencyKeyRef = useRef<string | null>(null);

  // Task 21: Server-side drafts (never browser storage) & Razorpay config flag.
  const [drafts, setDrafts] = useState<DeskDraft[]>([]);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsError, setDraftsError] = useState<string | null>(null);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [draftJustSaved, setDraftJustSaved] = useState(false);
  /** null until the server has answered; only a real answer may say payments are off. */
  const [razorpayConfigured, setRazorpayConfigured] = useState<boolean | null>(null);
  const [paymentsPaused, setPaymentsPaused] = useState(false);
  const [groupDiscountsPaused, setGroupDiscountsPaused] = useState(false);

  const loadDrafts = async (signal?: AbortSignal) => {
    setDraftsLoading(true);
    setDraftsError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const rows = await fetchDeskDrafts(token, signal);
      if (!signal?.aborted) setDrafts(rows);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (!signal?.aborted) {
        setDraftsError(err instanceof Error ? err.message : 'Unable to load drafts.');
      }
    } finally {
      if (!signal?.aborted) setDraftsLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    void loadDrafts(controller.signal);
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const status = await fetchOnlineBookingStatus(token, controller.signal);
        if (!controller.signal.aborted) {
          setRazorpayConfigured(Boolean(status.razorpayConfigured));
          setPaymentsPaused(status.onlinePaymentsPaused === true);
          setGroupDiscountsPaused(status.groupDiscountsPaused === true);
        }
      } catch {
        // Unknown stays unknown: no link and no wrong claim about the setup.
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getToken]);

  useEffect(() => {
    if (!prefill) return;
    const { code, local } = splitDialCode(prefill.phone, COUNTRY_CODES);
    setActivePrefill(prefill);
    setLeadName(prefill.leadName);
    setCountryCode(code);
    setLeadPhone(toLocalDigits(local, code));
    setLeadEmail(prefill.email);
    setSeatCount(Math.max(1, Math.min(MAX_STAFF_SEATS, prefill.seatCount)));
    setComplimentarySeats(
      Math.max(0, Math.min(Math.max(0, prefill.seatCount - 1), prefill.complimentarySeats ?? 0)),
    );
    setRosterPage(0);
    setCoTravelers([]);
    setBookingSource(prefill.bookingSource);
    setReferral(prefill.referral);
    if (prefill.batchId) setBatchId(prefill.batchId);
    if (prefill.quotationId) {
      setPackageId('');
      setGearQuantities({});
      setManualDiscountInr('');
      setManualDiscountReason('');
      setRedeemPoints('');
    }
    idempotencyKeyRef.current = null;
    setCreated(null);
    setError(null);
    // Re-apply only when a new conversion arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill?.nonce]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        setKnownReferrers(await fetchAdminReferralSources(token, controller.signal));
      } catch {
        // Chips are a convenience; typing a referrer still works without them.
      }
    })();
    return () => controller.abort();
  }, [getToken]);

  const referralChips = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of [...knownReferrers, ...CHANNEL_REFERRAL_CHIPS, referral.trim()]) {
      const key = value.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(value.trim());
    }
    return out;
  }, [knownReferrers, referral]);

  const recentOffline = useMemo(
    () =>
      bookings
        .filter((b) => (b.bookingSource ?? 'WEBSITE') !== 'WEBSITE')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, RECENT_LIMIT),
    [bookings],
  );
  const batchesById = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches]);

  const selectedBatch =
    batchId === PICK_BATCH
      ? null
      : (openBatches.find((b) => b.id === batchId) ?? openBatches[0] ?? null);

  useEffect(() => {
    setSeatHoldId('');
    setSeatHolds([]);
    const targetBatchId = selectedBatch?.id;
    // Converting a hold needs batch management, the same right as overbooking.
    if (!targetBatchId || !canOverbook) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const rows = await listSeatHolds(
          token,
          { batchId: targetBatchId, status: 'ACTIVE' },
          controller.signal,
        );
        if (!controller.signal.aborted && Array.isArray(rows)) {
          setSeatHolds(rows);
        }
      } catch {
        // Seat holds are optional here; roles without access still book normally.
      }
    })();
    return () => controller.abort();
  }, [selectedBatch?.id, getToken, canOverbook]);

  useEffect(() => {
    if (!canLookupCustomers) {
      setLookupResult(null);
      setRedeemPoints('');
      return;
    }
    const minDigits = countryCode === '+91' ? PHONE_MAX_DIGITS : 7;
    if (leadPhone.length < minDigits) {
      lookupSeqRef.current += 1;
      setLookupResult(null);
      setRedeemPoints('');
      return;
    }
    // Never leave the previous customer's card next to a different number.
    setLookupResult(null);
    setRedeemPoints('');
    const fullPhone = `${countryCode}${leadPhone}`;
    const controller = new AbortController();
    const seq = lookupSeqRef.current + 1;
    lookupSeqRef.current = seq;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const token = await getToken();
          if (!token || controller.signal.aborted || seq !== lookupSeqRef.current) return;
          const res = await lookupCustomerByPhone(
            token,
            fullPhone,
            selectedBatch?.id ?? null,
            controller.signal,
          );
          if (controller.signal.aborted || seq !== lookupSeqRef.current) return;
          setLookupResult(res);
        } catch {
          // Lookup is a convenience; failures are silent.
          if (!controller.signal.aborted && seq === lookupSeqRef.current) {
            setLookupResult(null);
          }
        }
      })();
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [canLookupCustomers, countryCode, leadPhone, selectedBatch?.id, getToken]);

  const applySavedDetails = () => {
    if (!lookupResult?.found) return;
    if (!leadName.trim() && lookupResult.name) setLeadName(lookupResult.name);
    if (!leadEmail.trim() && lookupResult.email) setLeadEmail(lookupResult.email);
    if (!pickupPoint.trim() && lookupResult.lastPickupPoint) {
      setPickupPoint(lookupResult.lastPickupPoint);
    }
  };
  const selectedTrip = selectedBatch ? tripsById.get(selectedBatch.tripId) ?? null : null;
  const packages = selectedTrip?.packages ?? [];
  const activePackage = packages.find((p) => p.id === packageId) ?? packages[0] ?? null;
  const seatsLeft = selectedBatch
    ? Math.max(
        0,
        selectedBatch.totalSeats -
          selectedBatch.bookedSeats -
          (selectedBatch.reservedSeats ?? 0) -
          (selectedBatch.blockedSeats ?? 0) +
          // A chosen hold returns its seats to this booking, as the server does.
          (seatHolds.find((hold) => hold.id === seatHoldId)?.seats ?? 0),
      )
    : 0;
  const exceedsCapacity = seatCount > seatsLeft && !(canOverbook && allowOverbook);

  const isQuoted = Boolean(activePrefill?.quotationId);
  const chargeableSeats = Math.max(1, seatCount - complimentarySeats);
  const unitPrice = activePackage?.priceInr ?? selectedBatch?.priceInr ?? 0;
  const subtotal = unitPrice * (isQuoted ? seatCount : chargeableSeats);
  const groupDiscount =
    !isQuoted &&
    !groupDiscountsPaused &&
    selectedTrip?.groupDiscountMinSeats &&
    selectedTrip?.groupDiscountPercent &&
    chargeableSeats >= selectedTrip.groupDiscountMinSeats
      ? Math.floor((subtotal * selectedTrip.groupDiscountPercent) / 100)
      : 0;
  const gearList = isQuoted ? [] : gearSelections(selectedTrip?.gearItems, gearQuantities);
  const addons = isQuoted ? 0 : addonsTotal(estimateGearAddons(selectedTrip?.gearItems, gearList));
  const discountVal = isQuoted ? 0 : Math.max(0, Number.parseInt(manualDiscountInr || '0', 10) || 0);
  const loyalty = isQuoted ? null : (lookupResult?.loyalty ?? null);
  const pointsVal = loyalty ? Number.parseInt(redeemPoints || '0', 10) || 0 : 0;
  // toFixed removes floating-point noise (100 × 0.29) before rounding down like the server.
  const pointsInr = loyalty
    ? Math.floor(Number((pointsVal * loyalty.inrPerPoint).toFixed(4)))
    : 0;
  const pointsCapInr = loyalty
    ? Math.floor(
        (Math.max(0, subtotal - groupDiscount - discountVal) * loyalty.maxRedeemPercent) / 100,
      )
    : 0;
  const pointsError =
    !loyalty || pointsVal === 0
      ? null
      : pointsVal > loyalty.points
        ? `Only ${loyalty.points.toLocaleString('en-IN')} points are available.`
        : pointsVal < loyalty.minRedeemPoints
          ? `Use at least ${loyalty.minRedeemPoints.toLocaleString('en-IN')} points.`
          : pointsInr < 1
            ? 'These points are worth less than ₹1.'
            : pointsInr > pointsCapInr
              ? `Points can cover at most ${formatInr(pointsCapInr)} of this booking.`
              : null;
  const estimatedTotal = isQuoted
    ? Math.max(0, activePrefill?.quoteTotalInr ?? 0)
    : Math.max(
        0,
        subtotal - groupDiscount - discountVal - (pointsError ? 0 : pointsInr) + addons,
      );
  const paidVal = Math.max(0, Number.parseInt(amountPaidInr || '0', 10) || 0);

  const setSeatsClamped = (value: number) => {
    const next = Math.max(1, Math.min(MAX_STAFF_SEATS, value));
    setSeatCount(next);
    setComplimentarySeats((prev) => Math.min(prev, Math.max(0, next - 1)));
    setCoTravelers((prev) => prev.slice(0, next - 1));
    setRosterPage((page) => (page * ROSTER_PAGE >= next - 1 ? 0 : page));
  };

  const changeSeats = (delta: number) => {
    setSeatsClamped(seatCount + delta);
  };

  const updateCoTraveler = (idx: number, patch: Partial<CoTravelerDraft>) =>
    setCoTravelers((prev) => {
      const next = Array.from({ length: Math.max(prev.length, idx + 1) }, (_, i) => prev[i] ?? { ...EMPTY_CO_TRAVELER });
      next[idx] = { ...next[idx], ...patch };
      return next;
    });

  const resetForm = () => {
    setLeadName('');
    setLeadPhone('');
    setLeadDob('');
    setLeadIdProofType('');
    setLeadIdProofNumber('');
    setSeatCount(1);
    setComplimentarySeats(0);
    setRosterPage(0);
    setAmountPaidInr('');
    setReferral('');
    setCoTravelers([]);
    setLeadEmail('');
    setGearQuantities({});
    setPickupPoint('');
    setManualDiscountInr('');
    setManualDiscountReason('');
    setOfflinePaymentNote('');
    setAllowOverbook(false);
    setSeatHoldId('');
    setOrganization(null);
    setCoordinatorName('');
    setCoordinatorPhone('');
    setCoordinatorEmail('');
    setLookupResult(null);
    setRedeemPoints('');
    setActiveDraftId(null);
    setDraftJustSaved(false);
    idempotencyKeyRef.current = null;
  };

  const hasTypedText = Boolean(
    leadName.trim() ||
      leadPhone.trim() ||
      leadEmail.trim() ||
      amountPaidInr.trim() ||
      referral.trim() ||
      pickupPoint.trim() ||
      manualDiscountInr.trim() ||
      manualDiscountReason.trim() ||
      offlinePaymentNote.trim() ||
      leadIdProofNumber.trim() ||
      leadDob ||
      Object.values(gearQuantities).some((quantity) => quantity > 0) ||
      coTravelers.some((t) => t.fullName.trim()),
  );

  const buildDraftPayload = (): DeskDraftPayload => ({
    bookingSource,
    leadReferralSource: referral.trim() || null,
    seatCount,
    leadName: leadName.trim() || null,
    leadEmail: leadEmail.trim() || null,
    leadPhone: leadPhone.trim() || null,
    countryCode,
    leadDob: leadDob || null,
    leadIdProofType: leadIdProofType || null,
    leadIdProofNumber: leadIdProofNumber.trim() || null,
    pickupPoint: pickupPoint.trim() || null,
    packageId: packageId || null,
    gear: Object.keys(gearQuantities).length > 0 ? gearQuantities : null,
    travelers: coTravelers.length > 0 ? coTravelers : null,
    manualDiscountInr: manualDiscountInr || null,
    manualDiscountReason: manualDiscountReason.trim() || null,
    redeemPoints: redeemPoints || null,
    amountPaidInr: amountPaidInr || null,
    paymentMethod,
    offlinePaymentNote: offlinePaymentNote.trim() || null,
    allowOverbook,
  });

  const handleSaveDraft = async () => {
    if (savingDraft) return;
    setError(null);
    setDraftNotice(null);
    setDraftJustSaved(false);
    const label = (leadName.trim() || leadPhone.trim() || 'Untitled draft').slice(0, 80);
    setSavingDraft(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const input = {
        batchId: selectedBatch?.id ?? null,
        label,
        payload: buildDraftPayload(),
      };
      let saved: DeskDraft;
      try {
        saved = activeDraftId
          ? await updateDeskDraft(token, activeDraftId, input)
          : await createDeskDraft(token, input);
      } catch (err) {
        // The draft expired or was deleted on another device: keep the typed details as a new one.
        if (!activeDraftId || !(err instanceof ApiError) || err.status !== 404) throw err;
        saved = await createDeskDraft(token, input);
      }
      setActiveDraftId(saved.id);
      setDrafts((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)]);
      setDraftNotice(`Draft "${saved.label}" saved. Drafts hold no seats.`);
      setDraftJustSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleOpenDraft = (draft: DeskDraft) => {
    if (hasTypedText) {
      const confirmed = window.confirm('Replace the current form details with this draft?');
      if (!confirmed) return;
    }
    const p = draft.payload ?? {};
    setActiveDraftId(draft.id);
    // The draft replaces the form, so it must not complete an earlier lead conversion.
    setActivePrefill(null);
    idempotencyKeyRef.current = null;
    setBookingSource(p.bookingSource ?? 'WHATSAPP');
    setReferral(p.leadReferralSource ?? '');
    setSeatCount(Math.max(1, Math.min(MAX_STAFF_SEATS, p.seatCount ?? 1)));
    setRosterPage(0);
    setLeadName(p.leadName ?? '');
    setLeadEmail(p.leadEmail ?? '');
    const code = p.countryCode && COUNTRY_CODES.includes(p.countryCode) ? p.countryCode : '+91';
    setCountryCode(code);
    setLeadPhone(p.leadPhone ? toLocalDigits(p.leadPhone, code) : '');
    setLeadDob(p.leadDob ?? '');
    setLeadIdProofType((p.leadIdProofType as IdProofType | '') ?? '');
    setLeadIdProofNumber(p.leadIdProofNumber ?? '');
    setPickupPoint(p.pickupPoint ?? '');
    setPackageId(p.packageId ?? '');
    setGearQuantities(p.gear ?? {});
    setCoTravelers(
      (p.travelers ?? []).map((t) => ({
        fullName: t.fullName ?? '',
        dob: t.dob ?? '',
        idProofType: (t.idProofType as IdProofType | '') ?? '',
        idProofNumber: t.idProofNumber ?? '',
      })),
    );
    setManualDiscountInr(p.manualDiscountInr ?? '');
    setManualDiscountReason(p.manualDiscountReason ?? '');
    setAmountPaidInr(p.amountPaidInr ?? '');
    setPaymentMethod(p.paymentMethod ?? 'UPI_DIRECT');
    setOfflinePaymentNote(p.offlinePaymentNote ?? '');
    setAllowOverbook(Boolean(p.allowOverbook));
    setCreated(null);
    setError(null);

    const notes: string[] = [];
    const target = draft.batchId ? batchesById.get(draft.batchId) : undefined;
    if (target && openBatches.some((b) => b.id === target.id)) {
      setBatchId(target.id);
      const left =
        target.totalSeats -
        target.bookedSeats -
        (target.reservedSeats ?? 0) -
        (target.blockedSeats ?? 0);
      if (left < (p.seatCount ?? 1)) {
        notes.push(
          left <= 0
            ? `Batch ${target.batchCode} is now full.`
            : `Batch ${target.batchCode} has only ${left} ${left === 1 ? 'seat' : 'seats'} left.`,
        );
      }
      const offered = tripsById.get(target.tripId)?.packages ?? [];
      if (p.packageId && !offered.some((item) => item.id === p.packageId)) {
        notes.push('The saved package is no longer offered. Check the package and price.');
      }
    } else {
      setBatchId(PICK_BATCH);
      notes.push(
        target
          ? `Batch ${target.batchCode} is closed. Pick another batch; everything else is kept.`
          : 'The saved batch is no longer available. Pick a batch; everything else is kept.',
      );
    }
    // Points depend on today's balance, so they are never carried over from a draft.
    if (p.redeemPoints) notes.push('Enter the loyalty points again.');
    const notice = [`Opened draft "${draft.label}". Drafts hold no seats.`, ...notes].join(' ');
    setDraftNotice(notice);
    setDraftJustSaved(false);
    setDraftsOpen(false);
  };

  const handleDeleteDraft = async (draft: DeskDraft) => {
    if (!window.confirm(`Delete draft "${draft.label}"?`)) return;
    setDeletingDraftId(draft.id);
    setDraftsError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      await deleteDeskDraft(token, draft.id);
      setDrafts((prev) => prev.filter((d) => d.id !== draft.id));
      if (activeDraftId === draft.id) {
        setActiveDraftId(null);
      }
    } catch (err) {
      setDraftsError(err instanceof Error ? err.message : 'Unable to delete draft.');
    } finally {
      setDeletingDraftId(null);
    }
  };

  const replaceBooking = (updated: AdminBookingSummary) => {
    onBookingsChange(bookings.map((b) => (b.id === updated.id ? updated : b)));
    if (created?.id === updated.id) setCreated(updated);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!selectedBatch) return setError('Select an open batch.');
    if (exceedsCapacity) return;
    if (leadName.trim().length < 2) return setError('Lead name must be at least 2 characters.');
    const minDigits = countryCode === '+91' ? PHONE_MAX_DIGITS : 7;
    if (leadPhone.length < minDigits)
      return setError(countryCode === '+91' ? 'Enter a 10-digit mobile number.' : 'Enter a valid phone number.');
    const fullPhone = `${countryCode}${leadPhone}`;
    if (leadEmail.trim() && !leadEmail.includes('@')) return setError('Enter a valid email or leave it blank.');
    if (pointsError) return setError(pointsError);
    if (paidVal > estimatedTotal) return setError(`Advance cannot exceed the total (${formatInr(estimatedTotal)}).`);

    const filledCo = coTravelers.filter((t) => t.fullName.trim().length >= 2);
    const leadHasIds = Boolean(leadDob || leadIdProofType || leadIdProofNumber.trim());
    const travelers = filledCo.length || leadHasIds
      ? [
          {
            fullName: leadName.trim(),
            phone: fullPhone,
            dob: leadDob || null,
            idProofType: (leadIdProofType || null) as IdProofType | null,
            idProofNumber: leadIdProofNumber.trim() || null,
          },
          ...filledCo.map((t) => ({
            fullName: t.fullName.trim(),
            dob: t.dob || null,
            idProofType: (t.idProofType || null) as IdProofType | null,
            idProofNumber: t.idProofNumber.trim() || null,
          })),
        ]
      : [];

    setIsSaving(true);
    const idempotencyKey = idempotencyKeyRef.current ?? crypto.randomUUID();
    idempotencyKeyRef.current = idempotencyKey;
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const booking = await createAdminOfflineBooking(
        token,
        {
          batchId: selectedBatch.id,
          bookingSource,
          leadReferralSource: referral.trim() || null,
          seatCount,
          complimentarySeats,
          leadName: leadName.trim(),
          leadEmail: leadEmail.trim().toLowerCase(),
          leadPhone: fullPhone,
          pickupPoint: pickupPoint.trim() || null,
          packageId: isQuoted ? null : (activePackage?.id ?? null),
          gear: isQuoted ? [] : gearList,
          travelers,
          manualDiscountInr: isQuoted ? 0 : discountVal,
          manualDiscountReason: isQuoted ? null : (manualDiscountReason.trim() || null),
          redeemPoints: isQuoted ? 0 : pointsVal,
          amountPaidInr: paidVal,
          paymentMethod,
          offlinePaymentNote: offlinePaymentNote.trim() || null,
          allowOverbook: canOverbook && allowOverbook,
          enquiryLeadId: activePrefill?.leadId ?? null,
          quotationId: activePrefill?.quotationId ?? null,
          ...(seatHoldId ? { seatHoldId } : {}),
          ...(canManageOrganizations
            ? {
                // A quoted booking takes the quotation's organization on the server.
                organizationId: isQuoted ? null : (organization?.id ?? null),
                coordinatorName: coordinatorName.trim() || null,
                coordinatorPhone: coordinatorPhone.trim() || null,
                coordinatorEmail: coordinatorEmail.trim() || null,
              }
            : {}),
        },
        idempotencyKey,
      );
      idempotencyKeyRef.current = null;
      if (seatHoldId) {
        setSeatHolds((prev) => prev.filter((h) => h.id !== seatHoldId));
      }
      onBookingsChange([booking, ...bookings]);
      setCreated(booking);
      if (activePrefill) {
        onPrefillBooked?.(activePrefill, booking);
        setActivePrefill(null);
      }
      if (activeDraftId) {
        const consumedId = activeDraftId;
        try {
          await deleteDeskDraft(token, consumedId);
          setDrafts((prev) => prev.filter((d) => d.id !== consumedId));
        } catch {
          // Draft cleanup should never undo a confirmed booking.
        }
      }
      setDraftNotice(null);
      setCopied(false);
      resetForm();
      if (referral.trim()) {
        const value = referral.trim();
        setKnownReferrers((prev) => [value, ...prev.filter((r) => r.toLowerCase() !== value.toLowerCase())]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create offline booking.');
    } finally {
      setIsSaving(false);
    }
  };

  const copyLink = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(rosterShareUrl(created));
      setCopied(true);
    } catch {
      setCopied(false);
      setError('Copy failed. Long-press the link to copy it.');
    }
  };

  const createdBatch = created ? batchesById.get(created.batchId) ?? null : null;
  // A trek leader may book on any departure but handles payments only on their own.
  const canActOnCreated =
    leaderAdminId === null || createdBatch?.coordinatorAdminId === leaderAdminId;
  const createdTrip = createdBatch ? tripsById.get(createdBatch.tripId) ?? null : null;
  const createdDateRange = createdBatch
    ? `${formatIsoDate(createdBatch.startDate)} – ${formatIsoDate(createdBatch.endDate)}`
    : null;
  const todaysDeskCount = recentOffline.filter((b) => isToday(b.createdAt)).length;
  const deskSeatsHeld = recentOffline.reduce((acc, b) => acc + b.seatCount, 0);
  const deskPendingBalance = recentOffline.reduce((acc, b) => acc + (b.balanceDueInr ?? 0), 0);

  return (
    <section aria-labelledby="offline-desk-heading" className="w-full space-y-6" data-testid="offline-booking-desk">
      <section aria-label="Desk KPIs" className="grid grid-cols-3 gap-2 md:gap-gutter-md">
        {[
          { label: "Today's Desk", value: `${todaysDeskCount} ${todaysDeskCount === 1 ? 'Booking' : 'Bookings'}`, tone: 'text-admin-gray-900', Icon: Zap, chip: 'bg-admin-green-50 text-admin-green-600' },
          { label: 'Seats Held', value: String(deskSeatsHeld), tone: 'text-admin-green-600', Icon: Armchair, chip: 'bg-admin-green-50 text-admin-green-600' },
          { label: 'Pending Due', value: formatInr(deskPendingBalance), tone: 'text-amber-800', Icon: Wallet, chip: 'bg-admin-gold-50 text-admin-gold-800' },
        ].map(({ label, value, tone, Icon, chip }) => (
          <div
            key={label}
            className="min-w-0 rounded-xl md:rounded-2xl border border-admin-gray-200 bg-white p-3 md:p-gutter-lg shadow-sm flex items-center justify-between gap-2"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <span className="font-mono text-[10px] md:text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gray-500 truncate">
                {label}
              </span>
              <span className={`font-admin-display text-[15px] md:text-[22px] md:leading-7 font-bold tabular-nums truncate ${tone}`}>
                {value}
              </span>
            </div>
            <span aria-hidden className={`hidden md:flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${chip}`}>
              <Icon className="h-5 w-5" strokeWidth={1.8} />
            </span>
          </div>
        ))}
      </section>

      <div className="space-y-4 lg:grid lg:grid-cols-12 lg:items-start lg:gap-8 lg:space-y-0">
      <div className="space-y-4 lg:col-span-7">
      {created && (
        <div className="space-y-3 rounded-2xl border border-admin-gray-200/85 bg-white p-4 shadow-sm" data-testid="offline-booking-success" role="status">
          <div className="rounded-2xl bg-gradient-to-br from-admin-green-800 to-admin-green-950 p-4 text-white">
            <p className="text-xs uppercase tracking-wide text-white/80">Saved · Reference</p>
            <p className="font-display text-2xl font-semibold">{created.publicReference}</p>
            <p className="mt-1 text-sm text-white/90">
              {created.leadName} · {created.seatCount} {created.seatCount === 1 ? 'seat' : 'seats'} · balance{' '}
              <span className="tabular-nums">{formatInr(created.balanceDueInr ?? 0)}</span>
            </p>
          </div>
          <a
            href={rosterWhatsAppUrl(created, createdTrip?.title ?? null)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-admin-green-700 px-4 text-base font-semibold text-white"
          >
            Send Roster Link on WhatsApp
          </a>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void copyLink()}
              className="min-h-[48px] rounded-2xl border border-admin-gray-200 bg-white px-4 text-base font-semibold text-admin-gray-900"
            >
              {copied ? 'Link copied ✓' : 'Copy Roster Link'}
            </button>
            <button
              type="button"
              onClick={() => setCreated(null)}
              className="min-h-[48px] rounded-2xl px-4 text-base font-semibold text-admin-green-700"
            >
              Dismiss
            </button>
          </div>
          <p className="break-all text-xs text-admin-gray-500">{rosterShareUrl(created)}</p>
          {canActOnCreated && (created.balanceDueInr ?? 0) > 0 && (
            <div className="border-t border-admin-gray-200 pt-3">
              <PaymentLinkControl
                booking={created}
                tripTitle={createdTrip?.title ?? null}
                dateRange={createdDateRange}
                razorpayConfigured={razorpayConfigured}
                paymentsPaused={paymentsPaused}
                getToken={getToken}
              />
            </div>
          )}
          {canActOnCreated && created.latestOfflinePaymentId && (
            <div className="space-y-1.5 border-t border-admin-gray-200 pt-3">
              <p className="text-xs font-semibold text-admin-gray-700">Payment proof (optional)</p>
              <PaymentProofControl
                key={created.latestOfflinePaymentId}
                bookingId={created.id}
                paymentId={created.latestOfflinePaymentId}
                hasProof={Boolean(created.latestOfflinePaymentHasProof)}
                getToken={getToken}
                onProofChanged={(_pid, hasProof) => {
                  setCreated((prev) =>
                    prev && prev.id === created.id
                      ? { ...prev, latestOfflinePaymentHasProof: hasProof }
                      : prev,
                  );
                }}
              />
            </div>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-admin-gray-200 bg-white shadow-sm">
          <form onSubmit={handleSubmit} aria-label="Quick offline booking" className="flex flex-col">
            <div className="space-y-4 p-4 sm:p-6">
              {activePrefill && (
                <div
                  role="status"
                  data-testid={isQuoted ? 'quoted-price-banner' : undefined}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-admin-gray-200 bg-admin-gold-50 px-3 py-2 text-sm text-admin-gold-800"
                >
                  <span>
                    {isQuoted ? (
                      <>
                        Quoted price{' '}
                        <span className="font-semibold tabular-nums">
                          {formatInr(activePrefill.quoteTotalInr ?? 0)}
                        </span>{' '}
                        for {seatCount} {seatCount === 1 ? 'traveller' : 'travellers'}
                        {complimentarySeats > 0 ? ` (${complimentarySeats} complimentary)` : ''} (
                        {activePrefill.quotationReference ?? activePrefill.quotationId} rev{' '}
                        {activePrefill.quotationRevision ?? 1})
                        {activePrefill.batchId === null && ' · pick a batch'}
                      </>
                    ) : (
                      <>
                        Prefilled from {activePrefill.waitlistId ? 'waitlist' : 'lead'}:{' '}
                        <span className="font-semibold">{activePrefill.leadName}</span>
                        {activePrefill.batchId === null && ' · pick a batch'}
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActivePrefill(null);
                      resetForm();
                    }}
                    className="min-h-[36px] rounded-full px-3 font-semibold underline-offset-4 hover:underline"
                  >
                    Clear
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 id="offline-desk-heading" className="font-admin-display text-lg sm:text-[22px] sm:leading-7 font-bold tracking-tight text-admin-gray-900">
                    10-Second Offline Booking
                  </h2>
                  <p className="text-sm text-admin-gray-600">
                    Instant seat hold, advance split, and WhatsApp roster dispatch.
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDraftsOpen(true);
                      void loadDrafts();
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900 hover:border-admin-green-700"
                  >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    <span>Drafts ({drafts.length})</span>
                  </button>
                  <span className="hidden sm:inline-flex shrink-0 rounded-full bg-admin-gold-50 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gold-800">
                    Fast Desk
                  </span>
                </div>
              </div>
              {draftNotice && (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
                >
                  <span>{draftNotice}</span>
                  <button
                    type="button"
                    onClick={() => setDraftNotice(null)}
                    className="min-h-[44px] rounded-full px-3 text-xs font-semibold underline-offset-4 hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}
              <label className={LABEL}>
                Batch
                <select value={selectedBatch?.id ?? ''} onChange={(e) => setBatchId(e.target.value)} className={INPUT} required>
                  {batchId === PICK_BATCH && <option value="">Pick a batch…</option>}
                  {openBatches.length === 0 && <option value="">No open batches</option>}
                  {openBatches.map((b) => {
                    const blocked = b.blockedSeats ?? 0;
                    const left = Math.max(
                      0,
                      b.totalSeats - b.bookedSeats - (b.reservedSeats ?? 0) - blocked,
                    );
                    const tags = [
                      `${left} left`,
                      blocked > 0 ? `${blocked} held back` : null,
                      b.bookingClosed ? 'Online closed' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <option key={b.id} value={b.id}>
                        {tripsById.get(b.tripId)?.title ?? 'Trip'} · {b.startDate} · {tags}
                      </option>
                    );
                  })}
                </select>
              </label>

              {seatHolds.length > 0 && (
                <label className={LABEL}>
                  Use a seat hold
                  <select
                    aria-label="Use a seat hold"
                    value={seatHoldId}
                    onChange={(e) => setSeatHoldId(e.target.value)}
                    className={INPUT}
                  >
                    <option value="">No seat hold</option>
                    {seatHolds.map((hold) => (
                      <option key={hold.id} value={hold.id}>
                        {hold.label} · {hold.seats} seats · until {formatDateTimeIst(hold.expiresAt)}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {canManageOrganizations && (
                <details className="rounded-xl border border-admin-gray-200 p-3">
                  <summary className="min-h-[44px] cursor-pointer py-2 text-sm font-semibold text-admin-gray-900">
                    College or company group
                  </summary>
                  <div className="mt-2 space-y-3">
                    {isQuoted ? (
                      <p className="text-xs text-admin-gray-600">
                        This booking takes the organization linked to its quotation.
                      </p>
                    ) : (
                      <OrganizationPicker
                        getToken={getToken}
                        value={organization}
                        onChange={setOrganization}
                      />
                    )}
                    <p className="text-xs text-admin-gray-600">
                      The coordinator is the organizer you deal with. They are not added as a
                      traveller.
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className={LABEL}>
                        Coordinator name
                        <input
                          className={INPUT}
                          maxLength={150}
                          value={coordinatorName}
                          onChange={(e) => setCoordinatorName(e.target.value)}
                          autoComplete="off"
                        />
                      </label>
                      <label className={LABEL}>
                        Coordinator phone
                        <input
                          type="tel"
                          className={INPUT}
                          maxLength={32}
                          value={coordinatorPhone}
                          onChange={(e) => setCoordinatorPhone(e.target.value)}
                          autoComplete="off"
                        />
                      </label>
                      <label className={LABEL}>
                        Coordinator email
                        <input
                          type="email"
                          className={INPUT}
                          maxLength={255}
                          value={coordinatorEmail}
                          onChange={(e) => setCoordinatorEmail(e.target.value)}
                          autoComplete="off"
                        />
                      </label>
                    </div>
                  </div>
                </details>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className={LABEL}>
                  Lead Name
                  <input className={INPUT} value={leadName} onChange={(e) => setLeadName(e.target.value)} autoComplete="off" required />
                </label>
                <div className={LABEL}>
                  <label htmlFor="offline-lead-phone">Lead Phone</label>
                  <div className="flex min-h-[44px] overflow-hidden rounded-xl border border-admin-gray-300/90 bg-white shadow-[0_1px_0_rgba(11,31,23,0.03)] focus-within:border-admin-green-700 focus-within:ring-2 focus-within:ring-admin-green-600/15">
                    <select
                      aria-label="Lead phone country code"
                      className="studio-raw w-[4.75rem] shrink-0 border-0 border-r border-admin-gray-200 bg-admin-gray-50 pl-3 pr-2 font-mono text-base font-semibold tabular-nums text-admin-gray-900 focus:outline-none"
                      value={countryCode}
                      onChange={(e) => {
                        setCountryCode(e.target.value);
                        setLeadPhone((prev) => toLocalDigits(prev, e.target.value));
                      }}
                    >
                      {COUNTRY_CODES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                    <input
                      id="offline-lead-phone"
                      className="studio-raw min-w-0 flex-1 border-0 bg-transparent px-3 font-mono text-base tabular-nums text-admin-gray-900 placeholder:text-admin-gray-400 focus:outline-none"
                      type="tel"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={PHONE_MAX_DIGITS + 6}
                      placeholder="10-digit number"
                      value={leadPhone}
                      onChange={(e) => setLeadPhone(toLocalDigits(e.target.value, countryCode))}
                      autoComplete="off"
                      required
                    />
                  </div>
                </div>
              </div>

              {lookupResult?.found && (
                <div
                  role="status"
                  data-testid="desk-returning-customer"
                  className="flex flex-col gap-2 rounded-xl border border-admin-green-200 bg-admin-green-50 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="text-sm font-medium text-admin-green-900">
                    Returning customer · {lookupResult.tripsCount}{' '}
                    {lookupResult.tripsCount === 1 ? 'trip' : 'trips'}
                    {lookupResult.lastTripTitle ? ` · last: ${lookupResult.lastTripTitle}` : ''}
                  </p>
                  <button
                    type="button"
                    onClick={applySavedDetails}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-admin-green-700 bg-white px-3.5 text-sm font-semibold text-admin-green-800 hover:bg-admin-green-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                  >
                    Use saved details
                  </button>
                </div>
              )}

              {lookupResult && lookupResult.activeOnBatch.length > 0 && (
                <div
                  role="alert"
                  data-testid="desk-duplicate-warning"
                  className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
                >
                  <p className="font-semibold">Already booked on this batch</p>
                  <ul className="mt-1 space-y-0.5 font-mono text-xs">
                    {lookupResult.activeOnBatch.map((b) => (
                      <li key={b.id}>
                        {b.publicReference} · {b.seatCount} {b.seatCount === 1 ? 'seat' : 'seats'} ·{' '}
                        {b.status}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className={LABEL}>
                  <span id="offline-seats-label">Seats</span>
                  <div className="flex items-center rounded-xl border border-admin-gray-200 bg-white" role="group" aria-labelledby="offline-seats-label">
                    <button type="button" onClick={() => changeSeats(-1)} disabled={isQuoted || seatCount <= 1} aria-label="Remove seat" className="min-h-[44px] min-w-[44px] text-xl text-admin-gray-900 disabled:opacity-40">
                      −
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={MAX_STAFF_SEATS}
                      aria-label="Seats"
                      disabled={isQuoted}
                      value={seatCount}
                      onChange={(e) => {
                        const parsed = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(parsed)) setSeatsClamped(parsed);
                      }}
                      className="min-h-[44px] w-14 flex-1 bg-transparent text-center text-base font-semibold tabular-nums text-admin-gray-900 focus:outline-none disabled:opacity-60"
                    />
                    <span className="sr-only" aria-live="polite">{seatCount} seats</span>
                    <button type="button" onClick={() => changeSeats(1)} disabled={isQuoted || seatCount >= MAX_STAFF_SEATS} aria-label="Add seat" className="min-h-[44px] min-w-[44px] text-xl text-admin-gray-900 disabled:opacity-40">
                      +
                    </button>
                  </div>
                </div>
                <label className={LABEL}>
                  Advance Paid (₹)
                  <input
                    className={`${INPUT} tabular-nums`}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="0"
                    value={amountPaidInr}
                    onChange={(e) => setAmountPaidInr(e.target.value.replace(/[^\d]/g, ''))}
                  />
                </label>
              </div>
              {seatCount > 20 && (
                <p className="text-xs text-admin-gray-600">
                  Large group: save now and collect names later from the roster link or a CSV import.
                </p>
              )}
              <div className="rounded-xl border border-admin-gray-200 bg-admin-green-50 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-admin-green-600" data-testid="offline-booking-estimate">
                    Total <span className="tabular-nums">{formatInr(estimatedTotal)}</span> · Balance{' '}
                    <span className="tabular-nums">{formatInr(Math.max(0, estimatedTotal - paidVal))}</span>
                  </p>
                  <span className="shrink-0 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-green-600">
                    Instant Lock
                  </span>
                </div>
                {selectedBatch && exceedsCapacity && (
                  <p className="mt-1 text-sm text-red-700">Only {seatsLeftLabel(seatsLeft)}{canOverbook ? ' — enable overbook under More options.' : '. Ask a batch manager to add seats.'}</p>
                )}
              </div>

              {loyalty && (
                <label className={LABEL}>
                  Use loyalty points ({loyalty.points.toLocaleString('en-IN')} available)
                  <input
                    className={`${INPUT} tabular-nums`}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="0"
                    value={redeemPoints}
                    aria-invalid={pointsError ? true : undefined}
                    onChange={(e) => setRedeemPoints(e.target.value.replace(/[^\d]/g, ''))}
                  />
                  {pointsError ? (
                    <span role="alert" className="text-xs font-medium text-error">
                      {pointsError}
                    </span>
                  ) : (
                    <span className="text-xs font-normal text-admin-gray-600">
                      {pointsVal > 0
                        ? `Takes ${formatInr(pointsInr)} off this booking.`
                        : `Up to ${formatInr(pointsCapInr)} of this booking.`}
                    </span>
                  )}
                </label>
              )}

              <fieldset>
                <legend className="mb-2 text-xs font-semibold text-admin-gray-500">Lead / Referral Source</legend>
                <div className="flex flex-wrap gap-2">
                  {referralChips.map((chip) => {
                    const active = chip.toLowerCase() === referral.trim().toLowerCase();
                    return (
                      <button
                        key={chip}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setReferral(active ? '' : chip)}
                        className={`${CHIP} ${active ? 'border-admin-green-700 bg-admin-green-800 text-white' : 'border-admin-gray-200/50 bg-white text-admin-gray-900'}`}
                      >
                        {chip}
                      </button>
                    );
                  })}
                  {!isAddingReferrer && (
                    <button type="button" onClick={() => setIsAddingReferrer(true)} className={`${CHIP} border-dashed border-admin-gray-300 text-admin-green-700`}>
                      + Add Referrer
                    </button>
                  )}
                </div>
                {isAddingReferrer && (
                  <input
                    className={`${INPUT} mt-2`}
                    aria-label="New referrer name"
                    maxLength={80}
                    autoFocus
                    placeholder="Referrer name"
                    value={referral}
                    onChange={(e) => setReferral(e.target.value)}
                    onBlur={() => setIsAddingReferrer(false)}
                  />
                )}
              </fieldset>

              <details className="group rounded-2xl border border-admin-gray-200 bg-white">
                <summary className="flex min-h-[48px] cursor-pointer list-none items-center gap-2 px-4 text-sm font-semibold text-admin-gray-900 [&::-webkit-details-marker]:hidden">
                  <span aria-hidden="true" className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-admin-gray-100 text-admin-green-700 group-open:hidden">+</span>
                  <span aria-hidden="true" className="hidden h-6 w-6 items-center justify-center rounded-full bg-admin-gray-100 text-admin-green-700 group-open:inline-flex">−</span>
                  Import CSV or add traveler IDs &amp; DOB (optional)
                </summary>
                <div className="space-y-3 px-4 pb-4">
                  <p className="text-xs text-admin-gray-500">
                    Skip this — the customer can fill the group from the roster link. Anything entered here is saved with the booking.
                  </p>
                  <RosterImport
                    key={JSON.stringify([selectedBatch?.id, activePrefill?.nonce, created?.id])}
                    max={canOverbook && allowOverbook ? MAX_STAFF_SEATS - 1 : Math.max(0, Math.min(MAX_STAFF_SEATS, seatsLeft) - 1)}
                    getToken={getToken}
                    onApply={names => {
                      setSeatCount(names.length + 1);
                      setRosterPage(0);
                      setCoTravelers(names.map(fullName => ({ ...EMPTY_CO_TRAVELER, fullName })));
                    }}
                  />
                  <div className="space-y-2 rounded-xl border border-admin-gray-200/60 bg-admin-gray-50 p-3" data-testid="offline-lead-traveller">
                    <p className="text-xs font-semibold text-admin-green-800">
                      Traveller 1 · Lead <span className="font-normal text-admin-gray-500">(synced with Lead Name)</span>
                    </p>
                    <input
                      className={`${INPUT} bg-admin-gray-50`}
                      aria-label="Traveller 1 full name"
                      placeholder="Enter Lead Name above"
                      value={leadName}
                      readOnly
                    />
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="date"
                        className={INPUT}
                        aria-label="Traveller 1 date of birth"
                        value={leadDob}
                        onChange={(e) => setLeadDob(e.target.value)}
                      />
                      <select
                        className={INPUT}
                        aria-label="Traveller 1 ID type"
                        value={leadIdProofType}
                        onChange={(e) => setLeadIdProofType(e.target.value as IdProofType | '')}
                      >
                        <option value="">ID type</option>
                        {ID_PROOF_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {type}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      className={INPUT}
                      aria-label="Traveller 1 ID number"
                      placeholder="ID number"
                      autoComplete="off"
                      value={leadIdProofNumber}
                      onChange={(e) => setLeadIdProofNumber(e.target.value)}
                    />
                  </div>
                  {(() => {
                    const totalCo = Math.max(0, seatCount - 1);
                    const totalPages = Math.max(1, Math.ceil(totalCo / ROSTER_PAGE));
                    const safePage = Math.min(rosterPage, totalPages - 1);
                    const start = safePage * ROSTER_PAGE;
                    const end = Math.min(totalCo, start + ROSTER_PAGE);
                    const pageRows = Array.from({ length: Math.max(0, end - start) }, (_, offset) => {
                      const idx = start + offset;
                      return { idx, t: coTravelers[idx] ?? EMPTY_CO_TRAVELER };
                    });
                    return (
                      <>
                        {totalCo > ROSTER_PAGE && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-3 py-2 text-xs text-admin-gray-700">
                            <span className="tabular-nums font-medium">
                              Travellers {start + 2}–{end + 1} of {seatCount}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={safePage <= 0}
                                onClick={() => setRosterPage(Math.max(0, safePage - 1))}
                                className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 font-semibold text-admin-gray-900 disabled:opacity-40"
                              >
                                Previous
                              </button>
                              <button
                                type="button"
                                disabled={safePage >= totalPages - 1}
                                onClick={() => setRosterPage(Math.min(totalPages - 1, safePage + 1))}
                                className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 font-semibold text-admin-gray-900 disabled:opacity-40"
                              >
                                Next
                              </button>
                            </div>
                          </div>
                        )}
                        {pageRows.map(({ idx, t }) => (
                          <div key={idx} className="space-y-2 rounded-xl bg-admin-gray-50 p-3">
                            <p className="text-xs font-semibold text-admin-green-800">Traveller {idx + 2}</p>
                            <input
                              className={INPUT}
                              aria-label={`Traveller ${idx + 2} full name`}
                              placeholder="Full name"
                              value={t.fullName}
                              onChange={(e) => updateCoTraveler(idx, { fullName: e.target.value })}
                            />
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <input
                                type="date"
                                className={INPUT}
                                aria-label={`Traveller ${idx + 2} date of birth`}
                                value={t.dob}
                                onChange={(e) => updateCoTraveler(idx, { dob: e.target.value })}
                              />
                              <select
                                className={INPUT}
                                aria-label={`Traveller ${idx + 2} ID type`}
                                value={t.idProofType}
                                onChange={(e) => updateCoTraveler(idx, { idProofType: e.target.value as IdProofType | '' })}
                              >
                                <option value="">ID type</option>
                                {ID_PROOF_TYPES.map((type) => (
                                  <option key={type} value={type}>
                                    {type}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <input
                              className={INPUT}
                              aria-label={`Traveller ${idx + 2} ID number`}
                              placeholder="ID number"
                              autoComplete="off"
                              value={t.idProofNumber}
                              onChange={(e) => updateCoTraveler(idx, { idProofNumber: e.target.value })}
                            />
                          </div>
                        ))}
                      </>
                    );
                  })()}
                  {seatCount === 1 && <p className="text-xs text-admin-gray-500">Add seats to list co-travellers.</p>}
                </div>
              </details>

              <details className="group rounded-2xl border border-admin-gray-200 bg-white">
                <summary className="flex min-h-[48px] cursor-pointer list-none items-center gap-2 px-4 text-sm font-semibold text-admin-gray-900 [&::-webkit-details-marker]:hidden">
                  <span aria-hidden="true" className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-admin-gray-100 text-admin-green-700 group-open:hidden">+</span>
                  <span aria-hidden="true" className="hidden h-6 w-6 items-center justify-center rounded-full bg-admin-gray-100 text-admin-green-700 group-open:inline-flex">−</span>
                  More options: Discount, Pickup, Email
                </summary>
                <div className="grid grid-cols-1 gap-3 px-4 pb-4 sm:grid-cols-2">
                  <label className={LABEL}>
                    Booking Channel
                    <select className={INPUT} value={bookingSource} onChange={(e) => setBookingSource(e.target.value as Exclude<BookingSource, 'WEBSITE'>)}>
                      {CHANNELS.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={LABEL}>
                    Lead Email
                    <input className={INPUT} type="email" inputMode="email" value={leadEmail} onChange={(e) => setLeadEmail(e.target.value)} />
                  </label>
                  {!isQuoted && packages.length > 0 && (
                    <label className={LABEL}>
                      Package Tier
                      <select className={INPUT} value={activePackage?.id ?? ''} onChange={(e) => setPackageId(e.target.value)}>
                        {packages.map((pkg) => (
                          <option key={pkg.id} value={pkg.id}>
                            {pkg.name} ({formatInr(pkg.priceInr)})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className={LABEL}>
                    Payment Method
                    <select className={INPUT} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as OfflinePaymentMethod)}>
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!isQuoted && (
                    <>
                      <label className={LABEL}>
                        Complimentary seats
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={Math.max(0, seatCount - 1)}
                          className={`${INPUT} tabular-nums`}
                          value={complimentarySeats}
                          onChange={(e) => {
                            const parsed = Number.parseInt(e.target.value || '0', 10);
                            const next = Number.isFinite(parsed)
                              ? Math.max(0, Math.min(Math.max(0, seatCount - 1), parsed))
                              : 0;
                            setComplimentarySeats(next);
                          }}
                        />
                      </label>
                      <label className={LABEL}>
                        Manual Discount (₹)
                        <input className={`${INPUT} tabular-nums`} inputMode="numeric" value={manualDiscountInr} onChange={(e) => setManualDiscountInr(e.target.value.replace(/[^\d]/g, ''))} />
                      </label>
                      <label className={LABEL}>
                        Discount Reason
                        <input className={INPUT} maxLength={200} value={manualDiscountReason} onChange={(e) => setManualDiscountReason(e.target.value)} />
                      </label>
                    </>
                  )}
                  <label className={LABEL}>
                    Pickup Point
                    <input className={INPUT} maxLength={150} value={pickupPoint} onChange={(e) => setPickupPoint(e.target.value)} />
                  </label>
                  <label className={LABEL}>
                    Payment Note
                    <input className={INPUT} maxLength={300} value={offlinePaymentNote} onChange={(e) => setOfflinePaymentNote(e.target.value)} />
                  </label>
                  {!isQuoted && selectedTrip?.gearItems && selectedTrip.gearItems.length > 0 && (
                    <div className="space-y-2 min-[400px]:col-span-2">
                      <p className="text-xs font-semibold text-admin-gray-500">Gear Add-ons</p>
                      {selectedTrip.gearItems.map((item) => (
                        <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-admin-gray-50 p-2 text-sm">
                          <span>{item.name}</span>
                          <div className="flex gap-3">
                            {(['RENT', 'BUY'] as const).map((mode) => {
                              const price = gearUnitPrice(item, mode);
                              if (price === null) return null;
                              return (
                                <label key={mode} className="inline-flex items-center gap-1 text-xs">
                                  {mode} ({formatInr(price)})
                                  <input
                                    type="number"
                                    min={0}
                                    max={20}
                                    value={gearQuantities[gearKey(item.id, mode)] ?? 0}
                                    onChange={(e) =>
                                      setGearQuantities((prev) => ({
                                        ...prev,
                                        [gearKey(item.id, mode)]: Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0),
                                      }))
                                    }
                                    className="min-h-[44px] w-14 rounded-lg border border-admin-gray-200 px-1 text-right text-base"
                                  />
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {canOverbook && (
                    <label className="flex min-h-[44px] items-center gap-2 text-sm min-[400px]:col-span-2">
                      <input type="checkbox" checked={allowOverbook} onChange={(e) => setAllowOverbook(e.target.checked)} className="h-5 w-5" />
                      Allow overbooking (adds seats to this batch)
                    </label>
                  )}
                </div>
              </details>

              {error && (
                <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-medium text-red-800">
                  {error}
                </p>
              )}
            </div>
            <div className="border-t border-admin-gray-200 bg-white p-4 sm:px-6 lg:sticky lg:bottom-0 lg:z-10 space-y-2">
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="submit"
                  disabled={isSaving || !selectedBatch || exceedsCapacity}
                  className="min-h-[48px] flex-1 rounded-xl bg-admin-green-700 px-4 text-base font-semibold text-white disabled:opacity-50"
                >
                  {isSaving ? 'Saving…' : 'Create Offline Booking'}
                </button>
                <button
                  type="button"
                  disabled={isSaving || savingDraft}
                  onClick={() => void handleSaveDraft()}
                  className="min-h-[48px] rounded-xl border border-admin-gray-300 bg-white px-4 text-base font-semibold text-admin-gray-900 disabled:opacity-50"
                >
                  {savingDraft ? 'Saving…' : 'Save draft'}
                </button>
              </div>
              <p className="text-xs text-admin-gray-500">
                {draftJustSaved ? 'Draft saved. It holds no seats.' : 'Drafts hold no seats.'}
              </p>
            </div>
          </form>
      </div>
      </div>

      <section aria-labelledby="offline-recent-heading" className="space-y-3 lg:col-span-5">
        <div className="flex items-center justify-between gap-2">
          <h3 id="offline-recent-heading" className="font-admin-display text-lg font-semibold tracking-tight text-admin-gray-900">
            Today&apos;s / Recent Offline Bookings
          </h3>
          <span className="shrink-0 rounded-full bg-admin-gold-50 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gold-800 tabular-nums">
            {todaysDeskCount} Today
          </span>
        </div>
        {recentOffline.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-admin-gray-300 bg-white p-4 text-center text-sm text-admin-gray-600">No offline bookings yet.</p>
        ) : (
          <ul className="space-y-2">
            {recentOffline.map((b) => {
              const batch = batchesById.get(b.batchId);
              return (
                <li key={b.id}>
                  {isToday(b.createdAt) && (
                    <span className="mb-1.5 inline-block rounded-full bg-admin-green-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-admin-green-700">
                      Today
                    </span>
                  )}
                  <AdminBookingRosterCard
                    booking={b}
                    tripTitle={batch ? tripsById.get(batch.tripId)?.title ?? null : null}
                    batchLabel={batch ? `${batch.batchCode} · ${batch.startDate}` : null}
                    getToken={getToken}
                    onUpdated={replaceBooking}
                    canTogglePermit
                    canRecordBalance={canRecordBalance}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>
      </div>
      {draftsOpen && (
        <DeskDraftsDialog
          drafts={drafts}
          batchesById={batchesById}
          tripsById={tripsById}
          loading={draftsLoading}
          error={draftsError}
          deletingId={deletingDraftId}
          onClose={() => setDraftsOpen(false)}
          onRetry={() => void loadDrafts()}
          onOpenDraft={handleOpenDraft}
          onDeleteDraft={(d) => void handleDeleteDraft(d)}
        />
      )}
    </section>
  );
}
