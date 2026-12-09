import { useCountUp } from '../../hooks/useCountUp';

const NUMBER_PATTERN = /(\d[\d,]*)/;

/**
 * Animates the first whole number in a CMS label ("2,000+ happy trekkers") when it scrolls
 * into view; the rest of the text is unchanged. Screen readers always get the final text.
 */
export function CountUpText({ text, className }: { text: string; className?: string }) {
  const match = NUMBER_PATTERN.exec(text);
  const target = match ? Number.parseInt(match[1].replace(/,/g, ''), 10) : Number.NaN;
  const { ref, value } = useCountUp<HTMLSpanElement>(Number.isFinite(target) ? target : 0);

  if (!match || !Number.isFinite(target)) {
    return <span className={className}>{text}</span>;
  }
  const before = text.slice(0, match.index);
  const after = text.slice(match.index + match[1].length);
  const shown = match[1].includes(',') ? value.toLocaleString('en-IN') : String(value);
  return (
    <span ref={ref} className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {before}
        <span className="tabular-nums">{shown}</span>
        {after}
      </span>
    </span>
  );
}
