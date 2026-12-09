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

/** Checkout link for a batch, carrying the chosen package when there is one. */
export function checkoutPath(batchId: string, packageId: string | null | undefined): string {
  const base = `/book/${batchId}`;
  return packageId ? `${base}?package=${encodeURIComponent(packageId)}` : base;
}
