import resolveConfig from 'tailwindcss/resolveConfig';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ADMIN_BACKGROUNDS,
  ADMIN_DARK_SCOPE,
  ADMIN_LIGHT_ISLAND,
  ADMIN_LINES,
  ADMIN_TEXTS,
  adminDarkBaseStyles,
} from '../src/styles/adminPalette';
import {
  ADMIN_THEME_STORAGE_KEY,
  readAdminThemePreference,
  resolveAdminTheme,
  syncAdminThemeRoot,
} from '../src/utils/adminTheme';
import tailwindConfig from '../tailwind.config';

type Tree = Record<string, unknown>;

function dark(group: Tree, name: string, shade?: number): string {
  const entry = shade === undefined ? group[name] : (group[name] as Tree)[shade];
  return (entry as [string, string])[1];
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function flatten(group: Tree, prefix = ''): Array<[string, [string, string]]> {
  return Object.entries(group).flatMap(([key, value]) =>
    Array.isArray(value)
      ? [[prefix + key, value as [string, string]] as [string, [string, string]]]
      : flatten(value as Tree, `${prefix}${key}-`),
  );
}

const SURFACES = {
  canvas: dark(ADMIN_BACKGROUNDS, 'admin-gray', 50),
  card: dark(ADMIN_BACKGROUNDS, 'white'),
  raised: dark(ADMIN_BACKGROUNDS, 'admin-gray', 100),
};

describe('admin dark palette', () => {
  it('keeps every text colour at 4.5:1 or better on the canvas, cards and raised rows', () => {
    const failures = flatten(ADMIN_TEXTS).flatMap(([name, [, fg]]) =>
      Object.entries(SURFACES)
        .filter(([, bg]) => ratio(fg, bg) < 4.5)
        .map(([surface, bg]) => `${name} on ${surface}: ${ratio(fg, bg).toFixed(2)}`),
    );
    expect(failures).toEqual([]);
  });

  it('keeps coloured text at 4.5:1 on its own soft chip', () => {
    const pairs: Array<[string, string, number[]]> = [
      ['admin-green', 'admin-green', [50, 100, 200]],
      ['emerald', 'emerald', [50, 100]],
      ['amber', 'amber', [50, 100, 200]],
      ['rose', 'rose', [50, 100]],
      ['red', 'red', [50, 100]],
      ['sky', 'sky', [50, 100]],
      ['violet', 'violet', [50]],
      ['admin-gold', 'admin-gold', [50]],
    ];
    for (const [text, bg, shades] of pairs) {
      for (const shade of shades) {
        expect(
          ratio(dark(ADMIN_TEXTS, text, 800), dark(ADMIN_BACKGROUNDS, bg, shade)),
          `${text} on ${bg}-${shade}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps white labels readable on solid green buttons and their hover shades', () => {
    for (const shade of [600, 700, 800, 900]) {
      expect(
        ratio('#FFFFFF', dark(ADMIN_BACKGROUNDS, 'admin-green', shade)),
        `white on admin-green-${shade}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps field borders and focus rings at 3:1', () => {
    for (const line of [
      dark(ADMIN_LINES, 'admin-gray', 300),
      dark(ADMIN_LINES, 'admin-gray', 400),
      dark(ADMIN_LINES, 'admin-green', 600),
      dark(ADMIN_LINES, 'admin-green', 700),
    ]) {
      for (const bg of Object.values(SURFACES)) expect(ratio(line, bg)).toBeGreaterThanOrEqual(3);
    }
  });
});

/** Text greys darkened on purpose, so small labels pass AA in the light theme too. */
const READABLE_GREYS = ['admin-gray-400', 'admin-gray-500'];

describe('light colours stay as they were', () => {
  it('keeps the grey labels at 4.5:1 on every light admin surface', () => {
    const texts = Object.fromEntries(flatten(ADMIN_TEXTS));
    const surfaces = Object.fromEntries(flatten(ADMIN_BACKGROUNDS));
    for (const name of READABLE_GREYS) {
      for (const bg of ['white', 'admin-gray-50', 'admin-gray-100', 'admin-green-50']) {
        expect(ratio(texts[name][0], surfaces[bg][0]), `${name} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  const theme = resolveConfig(tailwindConfig).theme as unknown as Record<string, Tree>;
  const stock = (name: string): string => {
    const [, family, shade] = /^(.*?)(?:-(\d+))?$/.exec(name) ?? [];
    const value = theme.colors[family];
    return String(shade ? (value as Tree)[shade] : value).toUpperCase();
  };
  const expand = (hex: string) =>
    /^#[0-9A-F]{3}$/.test(hex) ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex;

  it.each([
    ['backgrounds', ADMIN_BACKGROUNDS],
    ['text', ADMIN_TEXTS],
    ['lines', ADMIN_LINES],
  ])('%s use the exact light token as their fallback', (_label, group) => {
    for (const [name, [light]] of flatten(group)) {
      if (group === ADMIN_TEXTS && READABLE_GREYS.includes(name)) continue;
      expect(light.toUpperCase(), name).toBe(expand(stock(name)));
    }
  });

  it('only sets dark values for the admin on screen, and clears them in light previews', () => {
    expect(Object.keys(adminDarkBaseStyles)).toEqual(['@media screen']);
    const rules = adminDarkBaseStyles['@media screen'];
    expect(Object.keys(rules)).toEqual([ADMIN_DARK_SCOPE, ADMIN_LIGHT_ISLAND]);
    const names = Object.keys(rules[ADMIN_DARK_SCOPE]).filter((key) => key.startsWith('--'));
    expect(names.length).toBeGreaterThan(100);
    for (const name of names) expect(rules[ADMIN_LIGHT_ISLAND][name]).toBe('initial');
  });
});

describe('theme preference', () => {
  beforeEach(() => window.localStorage.clear());

  it('resolves Light, Dark and System', () => {
    expect(resolveAdminTheme('light', true)).toBe('light');
    expect(resolveAdminTheme('dark', false)).toBe('dark');
    expect(resolveAdminTheme('system', true)).toBe('dark');
    expect(resolveAdminTheme('system', false)).toBe('light');
  });

  it('ignores an unknown stored value and marks only the document root', () => {
    window.localStorage.setItem(ADMIN_THEME_STORAGE_KEY, 'neon');
    expect(readAdminThemePreference()).toBe('light');
    syncAdminThemeRoot('dark');
    expect(document.documentElement.dataset.adminTheme).toBe('dark');
    syncAdminThemeRoot(null);
    expect(document.documentElement.dataset.adminTheme).toBeUndefined();
  });
});
