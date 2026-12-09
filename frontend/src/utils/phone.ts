const SEQUENCES = ['0123456789', '1234567890', '9876543210', '0987654321'];

/**
 * Browser mirror of the API's phone rules (`app/core/phone.py`): E.164, Indian mobiles may
 * omit +91, other countries need a leading +. Returns null when it cannot be a real number.
 */
export function normalizePhone(raw: string): string | null {
  const text = raw.trim();
  let digits = text.replace(/\D+/g, '');
  if (text.startsWith('+') && !digits.startsWith('91')) {
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10 && '6789'.includes(digits[0])) return `+91${digits}`;
  return null;
}

/** Obvious junk: one repeated digit, a counting run, or only two distinct digits. */
export function isSpamPhone(e164: string): boolean {
  const national = e164.startsWith('+91') ? e164.slice(3) : e164.replace(/^\+/, '');
  if (new Set(national).size <= 2) return true;
  return SEQUENCES.some((seq) => seq.includes(national) || national.includes(seq));
}

/** Validation message for a phone field, or null when it is acceptable. */
export function phoneError(raw: string): string | null {
  const e164 = normalizePhone(raw);
  if (!e164) return 'Enter a valid mobile number, e.g. 98450 12345 or +44 7911 123456.';
  if (isSpamPhone(e164)) return 'Enter your real WhatsApp number so our team can reach you.';
  return null;
}
