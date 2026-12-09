import type { TripPackage } from '../types/landing';

/** Whole-rupee amount in Indian digit grouping, e.g. `₹12,500`. */
export function formatInr(amountInr: number): string {
  return `₹${amountInr.toLocaleString('en-IN')}`;
}

/** The trip package with this id, or `null` (also for trips without packages). */
export function findPackage(
  packages: TripPackage[] | null | undefined,
  packageId: string | null | undefined,
): TripPackage | null {
  if (!packages?.length || !packageId) return null;
  return packages.find((item) => item.id === packageId) ?? null;
}

/** The cheapest package, used as the default choice and the "starting from" price. */
export function cheapestPackage(packages: TripPackage[] | null | undefined): TripPackage | null {
  if (!packages?.length) return null;
  return packages.reduce((best, item) => (item.priceInr < best.priceInr ? item : best));
}

/** Per-seat price text for a package, with its reference price only when genuinely higher. */
export function packagePriceLabels(item: TripPackage): {
  price: string;
  originalPrice: string | null;
} {
  return {
    price: formatInr(item.priceInr),
    originalPrice:
      item.originalPriceInr && item.originalPriceInr > item.priceInr
        ? formatInr(item.originalPriceInr)
        : null,
  };
}

/** Checkout link for a batch, carrying the chosen package and group size when set. */
export function checkoutPath(
  batchId: string,
  packageId: string | null | undefined,
  seats = 1,
): string {
  const params = [
    packageId ? `package=${encodeURIComponent(packageId)}` : null,
    seats > 1 ? `seats=${seats}` : null,
  ].filter(Boolean);
  return params.length > 0 ? `/book/${batchId}?${params.join('&')}` : `/book/${batchId}`;
}

/** Seats requested by a checkout link, clamped to what can be reserved (1 when absent). */
export function requestedSeats(raw: string | null, maxSeats: number): number {
  const value = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(value)) return 1;
  return Math.min(Math.max(1, maxSeats), Math.max(1, value));
}
