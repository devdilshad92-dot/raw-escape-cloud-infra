interface EditorialHeadingProps {
  /** Heading id, for `aria-labelledby` on the section. */
  id: string;
  /** Heading text (usually from the CMS). The last word is set in italic serif. */
  text: string | null | undefined;
  /** Small wide-tracked label above the heading. */
  eyebrow?: string;
  /** `dark` for headings on obsidian surfaces. */
  tone?: 'light' | 'dark';
  /** Heading size: `lg` for feature sections, `md` for supporting ones. */
  size?: 'lg' | 'md';
  className?: string;
}

/** Split heading text so its final word can carry the italic emphasis. */
function splitEmphasis(text: string): { lead: string; emphasis: string } {
  const trimmed = text.trim();
  const cut = trimmed.lastIndexOf(' ');
  return cut === -1
    ? { lead: '', emphasis: trimmed }
    : { lead: trimmed.slice(0, cut), emphasis: trimmed.slice(cut + 1) };
}

/**
 * Editorial section heading: an 11px champagne eyebrow over a Fraunces display heading
 * whose last word is set in italic serif. Purely presentational; the words come from props.
 */
export function EditorialHeading({
  id,
  text,
  eyebrow,
  tone = 'light',
  size = 'lg',
  className = '',
}: EditorialHeadingProps) {
  const { lead, emphasis } = splitEmphasis(text ?? '');
  const dark = tone === 'dark';
  return (
    <div className={`flex flex-col gap-gutter-sm ${className}`.trim()}>
      {eyebrow && (
        <p
          className={`font-label text-[11px] leading-4 font-semibold uppercase tracking-[0.22em] ${
            dark ? 'text-champagne' : 'text-secondary'
          }`}
        >
          {eyebrow}
        </p>
      )}
      <h2
        id={id}
        className={`scroll-mt-28 font-display tracking-tight ${
          size === 'lg' ? 'text-display-lg-mobile md:text-display-md' : 'text-headline-lg'
        } ${dark ? 'text-on-primary' : 'text-on-surface'}`}
      >
        {lead && <>{lead} </>}
        {emphasis && (
          // Italic glyphs overhang their advance width; with the heading's tight tracking the
          // slanted last letter (or an italic "&") collided with its neighbours. Inline-block
          // plus a small end padding and normal tracking gives the overhang its own room.
          <em
            className={`inline-block pe-[0.08em] tracking-normal font-normal italic ${
              dark ? 'text-champagne' : 'text-secondary'
            }`}
          >
            {emphasis}
          </em>
        )}
      </h2>
    </div>
  );
}
