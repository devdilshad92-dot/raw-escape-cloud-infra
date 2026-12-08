/** Mirrors the backend limits in `AdminSettingsUpdateRequest.validate_trust_badges`. */
export const MAX_TRUST_BADGES = 8;
export const MAX_TRUST_BADGE_LENGTH = 80;

/**
 * Normalize admin-entered trust badges for saving: collapse whitespace and drop empty rows.
 * Returns an error for over-long labels, case-insensitive duplicates, or too many badges.
 */
export function normalizeTrustBadges(badges: string[]): {
  value: string[];
  error: string | null;
} {
  const value: string[] = [];
  const seen = new Set<string>();
  for (const raw of badges) {
    const label = raw.split(/\s+/).filter(Boolean).join(' ');
    if (!label) continue;
    if (label.length > MAX_TRUST_BADGE_LENGTH) {
      return {
        value,
        error: `Trust badges must be at most ${MAX_TRUST_BADGE_LENGTH} characters.`,
      };
    }
    const key = label.toLowerCase();
    if (seen.has(key)) {
      return { value, error: `Duplicate trust badge: ${label}.` };
    }
    seen.add(key);
    value.push(label);
  }
  if (value.length > MAX_TRUST_BADGES) {
    return { value, error: `At most ${MAX_TRUST_BADGES} trust badges are allowed.` };
  }
  return { value, error: null };
}
