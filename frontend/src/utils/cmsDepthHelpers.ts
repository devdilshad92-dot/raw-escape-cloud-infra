/** Pure helpers for IST scheduling inputs, media sizes, and slugs. */

import type { PageBlock } from '../types/cmsDepth';
import { formatDateTimeIst } from './batchLifecycle';

/** Convert an ISO timestamp (with any offset) to `YYYY-MM-DDTHH:mm` in IST for datetime-local. */
export function isoToIstInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  // Format parts explicitly in Asia/Kolkata so device timezone never skews the input.
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}

/** Convert a `YYYY-MM-DDTHH:mm` IST input value into an ISO string with explicit `+05:30` offset. */
export function istInputValueToIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}:00+05:30`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}+05:30`;
  }
  return trimmed;
}

/** Human-friendly label for camelCase field keys shown in version history diffs. */
export function formatFieldLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * What a publish window means right now, or null when there is nothing to say.
 * "Published" alone would be wrong for a trip that is not live yet or already hidden again.
 */
export function scheduleLabel(
  item: { isPublished: boolean; publishAt?: string | null; unpublishAt?: string | null },
  nowMs: number = Date.now(),
): string | null {
  if (!item.isPublished) return null;
  const publishMs = item.publishAt ? Date.parse(item.publishAt) : NaN;
  const unpublishMs = item.unpublishAt ? Date.parse(item.unpublishAt) : NaN;
  if (item.unpublishAt && unpublishMs <= nowMs) {
    return `Hidden since ${formatDateTimeIst(item.unpublishAt)}`;
  }
  if (item.publishAt && publishMs > nowMs) {
    return `Scheduled: goes live ${formatDateTimeIst(item.publishAt)}`;
  }
  if (item.unpublishAt && unpublishMs > nowMs) {
    return `Live until ${formatDateTimeIst(item.unpublishAt)}`;
  }
  return null;
}

/** Drop blank lines staff leave while typing; the server refuses blank list items. */
export function cleanPageBlocks(blocks: PageBlock[]): PageBlock[] {
  return blocks.map((block) =>
    block.type === 'list'
      ? { ...block, items: block.items.map((item) => item.trim()).filter(Boolean) }
      : block,
  );
}

/** First thing to fix before saving, naming the block, or null when every block is complete. */
export function pageBlockError(blocks: PageBlock[]): string | null {
  for (const [index, block] of blocks.entries()) {
    const where = `Block ${index + 1}`;
    switch (block.type) {
      case 'heading':
      case 'paragraph':
      case 'quote':
        if (!block.text.trim()) return `${where} is empty. Add text or remove it.`;
        break;
      case 'list':
        if (!block.items.some((item) => item.trim())) return `${where}: add at least one list item.`;
        break;
      case 'image':
        if (!isSafeSiteUrl(block.url)) return `${where}: choose an image.`;
        if (!block.alt.trim()) return `${where}: describe the image (alt text).`;
        break;
      case 'trip_cards':
        if (block.tripSlugs.length === 0) return `${where}: choose at least one trip.`;
        break;
      case 'cta':
        if (!block.label.trim()) return `${where}: add a button label.`;
        if (!isSafeSiteUrl(block.href)) {
          return `${where}: the button link must start with / or https://.`;
        }
        break;
    }
  }
  return null;
}

/** Human-readable byte size for media library cards. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Lowercase URL slug from free text. */
export function slugifyTitle(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

/** Validate a URL/path is https:// or a safe site-relative /path. */
export function isSafeSiteUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('https://')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return true;
  }
  return false;
}
