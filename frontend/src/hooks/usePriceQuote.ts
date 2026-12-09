import { useEffect, useState } from 'react';
import { fetchPriceQuote } from '../services/bookingApi';
import type { GearSelection, PriceQuote } from '../types/booking';

export const QUOTE_DEBOUNCE_MS = 300;

interface PriceQuoteParams {
  batchId: string | null;
  seatCount: number;
  promoCode: string | null;
  referralCode?: string | null;
  /** Chosen trip package; required by the server when the trip has packages. */
  packageId?: string | null;
  /** Gear add-on lines; the server prices them. */
  gear?: GearSelection[];
  enabled: boolean;
}

interface PriceQuoteState {
  /** Quote for exactly the current parameters, or null while loading or unavailable. */
  quote: PriceQuote | null;
  isLoading: boolean;
}

function isPriceQuote(value: unknown): value is PriceQuote {
  const quote = value as Partial<PriceQuote> | null;
  return (
    typeof quote === 'object' &&
    quote !== null &&
    typeof quote.totalInr === 'number' &&
    typeof quote.subtotalInr === 'number' &&
    typeof quote.seatCount === 'number'
  );
}

function quoteKey(
  batchId: string | null,
  seatCount: number,
  promoCode: string | null,
  referralCode: string | null,
  packageId: string | null,
  gearJson: string,
): string {
  return `${batchId ?? ''}|${seatCount}|${promoCode ?? ''}|${referralCode ?? ''}|${packageId ?? ''}|${gearJson}`;
}

/**
 * Debounced live price breakdown for checkout. Failures fall back to `quote: null` so the
 * page can show the undiscounted price; the server prices the reservation either way.
 */
export function usePriceQuote({
  batchId,
  seatCount,
  promoCode,
  referralCode = null,
  packageId = null,
  gear,
  enabled,
}: PriceQuoteParams): PriceQuoteState {
  // Serialized so a new array with the same lines does not trigger another request.
  const gearJson = JSON.stringify(gear ?? []);
  const [result, setResult] = useState<{ key: string; quote: PriceQuote | null } | null>(null);
  const key = quoteKey(batchId, seatCount, promoCode, referralCode, packageId, gearJson);

  useEffect(() => {
    if (!enabled || !batchId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const quote = await fetchPriceQuote(
          {
            batchId,
            seatCount,
            promoCode: promoCode || null,
            ...(referralCode ? { referralCode } : {}),
            packageId: packageId || null,
            gear: JSON.parse(gearJson) as GearSelection[],
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setResult({ key, quote: isPriceQuote(quote) ? quote : null });
        }
      } catch {
        if (!controller.signal.aborted) setResult({ key, quote: null });
      }
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [batchId, seatCount, promoCode, referralCode, packageId, gearJson, enabled, key]);

  const isCurrent = result?.key === key;
  return {
    quote: enabled && isCurrent ? result.quote : null,
    isLoading: enabled && Boolean(batchId) && !isCurrent,
  };
}
