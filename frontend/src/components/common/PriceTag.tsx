interface PriceTagProps {
  /** Active price that will actually be charged, already formatted by the API. */
  price: string;
  /** CMS-managed reference price; the API only sends it when it exceeds the active price. */
  originalPrice?: string | null;
  /** Classes for the active price text. */
  priceClassName?: string;
  /** Wrapper classes (layout/alignment). */
  className?: string;
}

/**
 * Active price with an optional struck-through reference price.
 * Screen readers announce both values explicitly because `<s>` is not read out reliably.
 */
export function PriceTag({
  price,
  originalPrice,
  priceClassName = 'font-mono text-title-md text-primary tabular-nums',
  className = 'inline-flex flex-col items-end',
}: PriceTagProps) {
  if (!originalPrice) {
    return <span className={priceClassName}>{price}</span>;
  }

  return (
    <span className={className}>
      <s className="font-mono text-mono-sm text-on-surface-variant tabular-nums decoration-1">
        <span className="sr-only">Original price </span>
        {originalPrice}
      </s>
      <span className={priceClassName}>
        <span className="sr-only">Current price </span>
        {price}
      </span>
    </span>
  );
}
