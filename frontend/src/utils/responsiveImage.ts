const WIDTHS = [480, 800, 1200, 1600];

/**
 * Smaller versions of a photo for phones, when its host can resize on request. Other addresses,
 * including our own uploads, are stored in one size and get no `srcSet`.
 */
export function responsiveSrcSet(url: string | null | undefined): string | undefined {
  if (!url?.startsWith('https://images.unsplash.com/')) return undefined;
  const full = Number(new URL(url).searchParams.get('w')) || 1600;
  return WIDTHS.filter((width) => width <= Math.max(full, WIDTHS[0]))
    .map((width) => {
      const sized = new URL(url);
      sized.searchParams.set('w', String(width));
      sized.searchParams.set('q', '65');
      return `${sized.href} ${width}w`;
    })
    .join(', ');
}
