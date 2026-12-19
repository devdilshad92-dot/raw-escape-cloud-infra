/**
 * One palette for the admin dark theme, read by tailwind.config.ts and the contrast tests.
 *
 * Each entry is `[light, dark]`. Tailwind utilities compile to `rgb(var(--x, <light>) / alpha)`, and
 * the variables are only set under ADMIN_DARK_SCOPE, so the public site and the light admin keep
 * their exact colours while hover, focus, opacity and breakpoint variants all follow the theme.
 * Surfaces, text and lines are separate because the same shade needs opposite dark values:
 * `bg-admin-green-700` is a dark button, `text-admin-green-700` is a light label.
 */

type Pair = readonly [light: string, dark: string];
type PairGroup = Record<string, Pair>;

export const ADMIN_DARK_SCOPE = "html[data-admin-theme='dark']";
/** Parts of the admin that show what customers see; they always stay light. */
export const ADMIN_LIGHT_ISLAND = `${ADMIN_DARK_SCOPE} .admin-light-preserve`;

const SOFT = {
  green: '#193328',
  amber: '#3A2810',
  danger: '#3D1A1F',
  info: '#16293D',
  violet: '#2A2145',
} as const;
const INK = {
  primary: '#F2F5F3',
  secondary: '#C2CEC8',
  muted: '#9FB0A7',
  green: '#8AD4AC',
  gold: '#C5DE92',
  amber: '#F6C177',
  danger: '#F7A8B0',
  info: '#93C5FD',
  violet: '#C4B5FD',
} as const;
const LINE_GREEN = '#5FB98B';

export const ADMIN_BACKGROUNDS: Record<string, Pair | PairGroup> = {
  white: ['#FFFFFF', '#151F1B'],
  'error-container': ['#FFDAD6', SOFT.danger],
  'warning-container': ['#FFEDD5', SOFT.amber],
  'admin-gray': {
    50: ['#FAF8F5', '#0E1512'],
    100: ['#F5F2EC', '#1C2924'],
    200: ['#E7E5E4', '#26352F'],
    300: ['#D6D3D1', '#34463E'],
    400: ['#A8A29E', '#60786D'],
    900: ['#111815', '#050A08'],
  },
  'admin-green': {
    50: ['#EBF3EC', SOFT.green],
    100: ['#DCEBDD', '#1F3F31'],
    200: ['#C3DCC6', '#28503E'],
    500: ['#3F5B12', '#3E8E62'],
    600: ['#1E4D3B', '#2F6B51'],
    700: ['#0F2922', '#24523E'],
    800: ['#0B211B', '#1E4635'],
    900: ['#071812', '#183A2C'],
  },
  'admin-gold': { 50: ['#EEF4E3', '#28311A'] },
  stone: { 50: ['#FAFAF9', '#0E1512'], 100: ['#F5F5F4', '#1C2924'] },
  slate: { 50: ['#F8FAFC', '#0E1512'], 100: ['#F1F5F9', '#1C2924'] },
  emerald: { 50: ['#ECFDF5', SOFT.green], 100: ['#D1FAE5', '#1F3F31'] },
  amber: {
    50: ['#FFFBEB', SOFT.amber],
    100: ['#FEF3C7', '#452F12'],
    200: ['#FDE68A', '#573C18'],
  },
  rose: { 50: ['#FFF1F2', SOFT.danger], 100: ['#FFE4E6', '#4A2026'] },
  red: { 50: ['#FEF2F2', SOFT.danger], 100: ['#FEE2E2', '#4A2026'] },
  sky: { 50: ['#F0F9FF', SOFT.info], 100: ['#E0F2FE', '#1B344D'] },
  blue: { 50: ['#EFF6FF', SOFT.info], 100: ['#DBEAFE', '#1B344D'] },
  indigo: { 50: ['#EEF2FF', SOFT.info] },
  violet: { 50: ['#F5F3FF', SOFT.violet] },
};

export const ADMIN_TEXTS: Record<string, Pair | PairGroup> = {
  primary: ['#0B1F17', INK.primary],
  'on-surface': ['#1C1917', INK.primary],
  'on-surface-variant': ['#57534E', INK.secondary],
  'champagne-ink': ['#8A5E26', '#E0B77E'],
  success: ['#2E6F38', INK.green],
  warning: ['#9A5800', INK.amber],
  error: ['#BA1A1A', INK.danger],
  'on-error-container': ['#410002', INK.danger],
  'danger-ink': ['#93000A', INK.danger],
  'admin-gray': {
    // Darker than the palette greys, which miss 4.5:1 as small text on the stone canvas.
    400: ['#6E6762', '#8FA198'],
    500: ['#6B645F', INK.muted],
    600: ['#57534E', INK.secondary],
    700: ['#44403C', INK.secondary],
    800: ['#292524', INK.primary],
    900: ['#111815', INK.primary],
  },
  'admin-green': {
    500: ['#3F5B12', INK.green],
    600: ['#1E4D3B', INK.green],
    700: ['#0F2922', INK.green],
    800: ['#0B211B', INK.green],
    900: ['#071812', INK.green],
    950: ['#04100A', INK.green],
  },
  'admin-gold': { 800: ['#3F5B12', INK.gold], 900: ['#2E430D', INK.gold] },
  stone: { 500: ['#78716C', INK.muted], 700: ['#44403C', INK.secondary], 900: ['#1C1917', INK.primary] },
  slate: { 500: ['#64748B', INK.muted], 700: ['#334155', INK.secondary], 900: ['#0F172A', INK.primary] },
  emerald: {
    700: ['#047857', INK.green],
    800: ['#065F46', INK.green],
    900: ['#064E3B', INK.green],
  },
  amber: {
    700: ['#B45309', INK.amber],
    800: ['#92400E', INK.amber],
    900: ['#78350F', INK.amber],
    950: ['#451A03', INK.amber],
  },
  rose: {
    700: ['#BE123C', INK.danger],
    800: ['#9F1239', INK.danger],
    900: ['#881337', INK.danger],
    950: ['#4C0519', INK.danger],
  },
  red: {
    600: ['#DC2626', INK.danger],
    700: ['#B91C1C', INK.danger],
    800: ['#991B1B', INK.danger],
    900: ['#7F1D1D', INK.danger],
  },
  sky: { 700: ['#0369A1', INK.info], 800: ['#075985', INK.info], 900: ['#0C4A6E', INK.info] },
  blue: { 700: ['#1D4ED8', INK.info], 800: ['#1E40AF', INK.info], 900: ['#1E3A8A', INK.info] },
  indigo: { 800: ['#3730A3', INK.info] },
  violet: { 800: ['#5B21B6', INK.violet] },
};

/** Borders, dividers, focus rings and outlines. */
export const ADMIN_LINES: Record<string, Pair | PairGroup> = {
  error: ['#BA1A1A', '#D0646E'],
  success: ['#2E6F38', LINE_GREEN],
  'error-container': ['#FFDAD6', '#8A3A44'],
  'warning-container': ['#FFEDD5', '#7D5825'],
  'danger-ink': ['#93000A', '#D0646E'],
  'admin-gray': {
    100: ['#F5F2EC', '#22312B'],
    200: ['#E7E5E4', '#2C3D36'],
    300: ['#D6D3D1', '#6A8277'],
    400: ['#A8A29E', '#7F978C'],
    500: ['#78716C', INK.muted],
    900: ['#111815', INK.primary],
  },
  'admin-green': {
    200: ['#C3DCC6', '#366651'],
    300: ['#9CC3A3', '#3F7A60'],
    500: ['#3F5B12', LINE_GREEN],
    600: ['#1E4D3B', LINE_GREEN],
    700: ['#0F2922', LINE_GREEN],
    800: ['#0B211B', LINE_GREEN],
  },
  'admin-gold': { 200: ['#D5E2BE', '#4B5A2E'], 300: ['#B9CD94', '#5F7139'] },
  stone: { 200: ['#E7E5E4', '#2C3D36'] },
  slate: { 200: ['#E2E8F0', '#2C3D36'] },
  emerald: { 200: ['#A7F3D0', '#366651'], 300: ['#6EE7B7', '#3F7A60'] },
  amber: {
    200: ['#FDE68A', '#7D5825'],
    300: ['#FCD34D', '#916729'],
    400: ['#FBBF24', '#A87A35'],
  },
  rose: {
    200: ['#FECDD3', '#8A3A44'],
    300: ['#FDA4AF', '#A04752'],
    400: ['#FB7185', '#D0646E'],
  },
  red: { 200: ['#FECACA', '#8A3A44'], 300: ['#FCA5A5', '#A04752'] },
  sky: { 200: ['#BAE6FD', '#2F5273'] },
  violet: { 200: ['#DDD6FE', '#51437F'] },
};

function channels(hex: string): string {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');
}

function isPair(value: Pair | PairGroup): value is Pair {
  return Array.isArray(value);
}

type TailwindColors = Record<string, string | Record<string, string>>;

interface ThemedColors {
  colors: TailwindColors;
  /** CSS variable name to dark channels. */
  darkVars: Record<string, string>;
}

function themed(prefix: string, source: Record<string, Pair | PairGroup>): ThemedColors {
  const colors: TailwindColors = {};
  const darkVars: Record<string, string> = {};
  const add = (name: string, [light, dark]: Pair) => {
    darkVars[`--${prefix}-${name}`] = channels(dark);
    return `rgb(var(--${prefix}-${name}, ${channels(light)}) / <alpha-value>)`;
  };
  for (const [name, value] of Object.entries(source)) {
    colors[name] = isPair(value)
      ? add(name, value)
      : Object.fromEntries(
          Object.entries(value).map(([shade, pair]) => [shade, add(`${name}-${shade}`, pair)]),
        );
  }
  return { colors, darkVars };
}

export const adminBackgroundColors = themed('abg', ADMIN_BACKGROUNDS);
export const adminTextColors = themed('atx', ADMIN_TEXTS);
export const adminLineColors = themed('aln', ADMIN_LINES);

const darkVars: Record<string, string> = {
  ...adminBackgroundColors.darkVars,
  ...adminTextColors.darkVars,
  ...adminLineColors.darkVars,
};

/** Dark values on admin screens only, reset inside light islands and never used for print. */
export const adminDarkBaseStyles: Record<string, Record<string, Record<string, string>>> = {
  '@media screen': {
    [ADMIN_DARK_SCOPE]: { 'color-scheme': 'dark', ...darkVars },
    // `initial` makes each variable unset, so the light fallback in the utility applies again.
    [ADMIN_LIGHT_ISLAND]: {
      'color-scheme': 'light',
      ...Object.fromEntries(Object.keys(darkVars).map((name) => [name, 'initial'])),
    },
  },
};
