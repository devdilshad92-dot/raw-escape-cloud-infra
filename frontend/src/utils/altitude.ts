export type AltitudeParseResult = { ok: true; value: number | null } | { ok: false; error: string };

/** Parse the optional trek max-altitude field (whole metres, 1–9000; blank clears it). */
export function parseMaxAltitude(raw: string): AltitudeParseResult {
  const text = raw.trim().replace(/,/g, '');
  if (!text) return { ok: true, value: null };
  if (!/^\d+$/.test(text)) {
    return { ok: false, error: 'Max altitude must be a whole number of metres.' };
  }
  const value = Number(text);
  if (value < 1 || value > 9000) {
    return { ok: false, error: 'Max altitude must be between 1 and 9000 metres.' };
  }
  return { ok: true, value };
}

/** "3,810 m" in Indian digit grouping. */
export function formatAltitude(metres: number): string {
  return `${metres.toLocaleString('en-IN')} m`;
}
