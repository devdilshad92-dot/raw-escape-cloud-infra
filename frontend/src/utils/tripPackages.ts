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

export interface CheckoutPathOptions {
  seats?: number;
  gearParam?: string | null;
}

/** Checkout link for a batch, carrying package, traveller count, and optional gear selections. */
export function checkoutPath(
  batchId: string,
  packageId: string | null | undefined,
  options?: CheckoutPathOptions,
): string {
  const parts: string[] = [];
  if (packageId) parts.push(`package=${encodeURIComponent(packageId)}`);
  if (options?.seats && options.seats > 1) parts.push(`seats=${encodeURIComponent(String(options.seats))}`);
  if (options?.gearParam) parts.push(`gear=${encodeURIComponent(options.gearParam)}`);
  return parts.length > 0 ? `/book/${batchId}?${parts.join('&')}` : `/book/${batchId}`;
}
