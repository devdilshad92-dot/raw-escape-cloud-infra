import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BatchAvailability, TripDetail, TripPackage } from '../types/landing';
import { canBookOnline } from '../utils/batchSeats';
import { parseGearParam, parseTravellersParam } from '../utils/costSplit';
import type { GearQuantities } from '../utils/gear';
import { cheapestPackage, findPackage } from '../utils/tripPackages';

/** Choices carried by a shared link (`?batch=&package=&travellers=&gear=`). */
export interface RequestedSelection {
  batchId: string | null;
  packageId: string | null;
  travellers: string | null;
  gear: string | null;
}

export interface TrekBookingSelection {
  selectedBatch: BatchAvailability | null;
  /** The chosen package, defaulting to the cheapest; null for trips without packages. */
  selectedPackage: TripPackage | null;
  travellers: number;
  gear: GearQuantities;
  /** Why the choice changed or stopped being bookable after an availability refresh. */
  notice: string | null;
  selectBatch: (batchId: string) => void;
  selectPackage: (packageId: string) => void;
  setTravellers: (travellers: number) => void;
  setGear: (gear: GearQuantities) => void;
  /** Start again for a newly loaded trip. */
  initialise: (trip: TripDetail, requested: RequestedSelection) => void;
  /** Check the current choice against fresher availability. */
  reconcile: (next: TripDetail) => void;
}

const GONE = 'The date you chose is no longer available. Please check the new date.';
const GONE_NO_DATES = 'The date you chose is no longer available.';
const FULL = 'The date you chose has just filled up.';
const CLOSED = 'Bookings for the date you chose have closed.';
const PACKAGE_GONE = 'The package you chose is no longer offered. Please check the new one.';

function firstBookable(batches: BatchAvailability[]): BatchAvailability | null {
  return batches.find(canBookOnline) ?? batches[0] ?? null;
}

/**
 * The one booking choice behind the departure cards, package cards, booking card, booking
 * sheet, cost splitter and action bar, so they can never disagree.
 */
export function useTrekBookingSelection(trip: TripDetail | null): TrekBookingSelection {
  const [batchId, setBatchId] = useState<string | null>(null);
  const [packageId, setPackageId] = useState<string | null>(null);
  const [travellers, setTravellers] = useState(1);
  const [gear, setGear] = useState<GearQuantities>({});
  const [notice, setNotice] = useState<string | null>(null);

  const selectedBatch = useMemo(
    () => trip?.batches.find((batch) => batch.id === batchId) ?? trip?.batches[0] ?? null,
    [trip, batchId],
  );
  const selectedPackage = findPackage(trip?.packages, packageId) ?? cheapestPackage(trip?.packages);

  // `reconcile` runs from a tab-visibility listener, so it reads the latest choice from a ref.
  const latest = useRef({ selectedBatch, packageId });
  useEffect(() => {
    latest.current = { selectedBatch, packageId };
  });

  const initialise = useCallback((loaded: TripDetail, requested: RequestedSelection) => {
    const wanted = loaded.batches.find((batch) => batch.id === requested.batchId);
    setBatchId((wanted ?? firstBookable(loaded.batches))?.id ?? null);
    setPackageId(findPackage(loaded.packages, requested.packageId)?.id ?? null);
    setTravellers(parseTravellersParam(requested.travellers) ?? 1);
    setGear(parseGearParam(requested.gear, loaded.gearItems));
    setNotice(null);
  }, []);

  const reconcile = useCallback((next: TripDetail) => {
    const { selectedBatch: before, packageId: chosenPackage } = latest.current;
    if (before) {
      const now = next.batches.find((batch) => batch.id === before.id);
      if (!now) {
        const replacement = firstBookable(next.batches);
        setBatchId(replacement?.id ?? null);
        setNotice(replacement ? GONE : GONE_NO_DATES);
      } else if (canBookOnline(before) && !canBookOnline(now)) {
        setNotice(now.bookingClosed ? CLOSED : FULL);
      }
    }
    if (chosenPackage && !findPackage(next.packages, chosenPackage)) {
      setPackageId(null);
      setNotice(PACKAGE_GONE);
    }
  }, []);

  const selectBatch = useCallback((id: string) => {
    setBatchId(id);
    setNotice(null);
  }, []);
  const selectPackage = useCallback((id: string) => {
    setPackageId(id);
    setNotice(null);
  }, []);

  return {
    selectedBatch,
    selectedPackage,
    travellers,
    gear,
    notice,
    selectBatch,
    selectPackage,
    setTravellers,
    setGear,
    initialise,
    reconcile,
  };
}
