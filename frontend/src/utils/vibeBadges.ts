/** Same limits the backend enforces on trip and batch vibe badges. */
export const MAX_VIBE_BADGES = 4;
export const MAX_VIBE_BADGE_LENGTH = 24;

type ParseResult = { ok: true; value: string[] } | { ok: false; error: string };

/**
 * Read the admin's comma-separated badge text. Spaces are collapsed and blank or repeated
 * (case-insensitive) tags are dropped, matching the backend clean-up.
 */
export function parseVibeBadgesText(text: string, owner = 'Vibe badges'): ParseResult {
  const value: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[,\n]/)) {
    const badge = raw.split(/\s+/).filter(Boolean).join(' ');
    if (!badge || seen.has(badge.toLowerCase())) continue;
    if (badge.length > MAX_VIBE_BADGE_LENGTH) {
      return {
        ok: false,
        error: `${owner}: "${badge}" is longer than ${MAX_VIBE_BADGE_LENGTH} characters.`,
      };
    }
    seen.add(badge.toLowerCase());
    value.push(badge);
  }
  if (value.length > MAX_VIBE_BADGES) {
    return { ok: false, error: `${owner}: use at most ${MAX_VIBE_BADGES} badges.` };
  }
  return { ok: true, value };
}

export function vibeBadgesToText(badges: string[] | null | undefined): string {
  return (badges ?? []).join(', ');
}
