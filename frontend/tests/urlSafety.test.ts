import { describe, expect, it } from 'vitest';
import { isAnchor, isHttpsUrl, isRelativePath, isSafeCtaLink } from '../src/utils/urlSafety';

// Mirrors backend/tests/test_url_safety.py so client feedback matches server rules.
const UNSAFE = [
  'javascript:alert(1)',
  'JavaScript:alert(1)',
  ' javascript:alert(1)',
  'java\tscript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  '//evil.com',
  '/\\evil.com',
  '\\\\evil.com',
  'http://insecure.example.com',
  'https:/missing-slash.com',
  'https://',
  'https://user:pass@evil.com',
  'https://exa mple.com',
  'ftp://files.example.com',
  'mailto:hello@rawescape.in',
  'destinations',
  '#',
  '#bad anchor',
];

describe('isSafeCtaLink', () => {
  it.each(UNSAFE)('rejects %s', (value) => {
    expect(isSafeCtaLink(value)).toBe(false);
  });

  it.each([
    'https://rawescape.in',
    'https://wa.me/919800000000?text=Hi',
    '/destinations',
    '/destinations/netravathi-peak?batch=38',
    '#upcoming-treks-heading',
  ])('accepts %s', (value) => {
    expect(isSafeCtaLink(value)).toBe(true);
  });

  it('exposes the individual rules', () => {
    expect(isHttpsUrl('/destinations')).toBe(false);
    expect(isRelativePath('#top')).toBe(false);
    expect(isAnchor('/destinations')).toBe(false);
  });
});
