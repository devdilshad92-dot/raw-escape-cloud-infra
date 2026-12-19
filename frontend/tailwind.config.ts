import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';
import {
  adminBackgroundColors,
  adminDarkBaseStyles,
  adminLineColors,
  adminTextColors,
} from './src/styles/adminPalette';

/**
 * Raw Escape — Design System tokens synced from Google Stitch
 * ("Raw Escape Trail & Telemetry System" / assets/canvas_node_node_490352589057791881)
 * plus AGENTS.md Section 7 brand palette aliases.
 */
const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // Themed for the admin dark mode; every light value equals the token in `colors`.
      backgroundColor: adminBackgroundColors.colors,
      textColor: adminTextColors.colors,
      placeholderColor: adminTextColors.colors,
      borderColor: adminLineColors.colors,
      ringColor: adminLineColors.colors,
      outlineColor: adminLineColors.colors,
      colors: {
        // Admin Command Center palette (Google Stitch "Command Center" screens, 2026-12-11):
        // canvas #FAF8F5, surface-muted #F5F2EC, stone border #E7E5E4, ink #111815,
        // pine #0F2922 primary, emerald-deep #1E4D3B, emerald-soft #EBF3EC.
        // Shade scales mirror Tailwind's so admin classes read like stone/emerald.
        'admin-gray': {
          50: '#FAF8F5',
          100: '#F5F2EC',
          200: '#E7E5E4',
          300: '#D6D3D1',
          400: '#A8A29E',
          500: '#78716C',
          600: '#57534E',
          700: '#44403C',
          800: '#292524',
          900: '#111815',
          950: '#0A0F0D',
        },
        'admin-green': {
          50: '#EBF3EC',
          100: '#DCEBDD',
          200: '#C3DCC6',
          300: '#9CC3A3',
          400: '#5E8F6F',
          500: '#3F5B12',
          600: '#1E4D3B',
          700: '#0F2922',
          800: '#0B211B',
          900: '#071812',
          950: '#04100A',
        },
        // Command Center chips: gold-soft eyebrow pills (#EEF4E3 / #3F5B12). Amber pills use
        // Tailwind amber-100 / amber-800, which match the Stitch amber-soft tokens exactly.
        'admin-gold': {
          50: '#EEF4E3',
          200: '#D5E2BE',
          300: '#B9CD94',
          800: '#3F5B12',
          900: '#2E430D',
        },
        // Brand aliases (AGENTS.md Section 7), retuned for the editorial luxury palette.
        'deep-forest-green': '#0B1F17',
        'warm-off-white': '#F6F3EC',
        'bold-olive-accent': '#4A6B22',
        'forest-900': '#0B1F17',
        'forest-800': '#1E4635',
        'cream-50': '#F6F3EC',
        // Obsidian pine primary with a lighter pine for hovers and gradients.
        primary: '#0B1F17',
        'on-primary': '#FFFFFF',
        'primary-container': '#D5E6DA',
        'on-primary-container': '#0B2118',
        secondary: '#1E4635',
        'on-secondary': '#FFFFFF',
        'secondary-container': '#E1EBE3',
        'on-secondary-container': '#0F2A1E',
        // Warm amber accent. Fill only (with on-accent ink); use accent-ink for amber text,
        // since #C67D3B is 3:1 on the canvas and fails AA as text.
        accent: '#C67D3B',
        'on-accent': '#1A120B',
        'accent-ink': '#9A5A22',
        'accent-container': '#F6E7D7',
        'on-accent-container': '#5A3210',
        // Brushed champagne gold: 1px hairlines, rules and card borders only (2.9:1 on the
        // canvas, decorative). Eyebrow text uses champagne-ink, which passes AA (5:1).
        champagne: '#B8894A',
        'champagne-ink': '#8A5E26',
        // Linen alabaster canvas, porcelain cards, stone neutrals.
        surface: '#F6F3EC',
        'on-surface': '#1C1917',
        'surface-container-lowest': '#FFFFFF',
        'surface-container-low': '#F2EFE8',
        'surface-container': '#E9E5DC',
        'surface-container-high': '#E2DDD2',
        'surface-variant': '#E2DDD2',
        'on-surface-variant': '#57534E',
        outline: '#78716C',
        'outline-variant': '#DDD8CE',
        // Image and modal overlays.
        scrim: '#08170F',
        success: '#2E6F38',
        'on-success': '#FFFFFF',
        'success-container': '#D3FBD4',
        'on-success-container': '#002109',
        warning: '#9A5800',
        'on-warning': '#FFFFFF',
        'warning-container': '#FFEDD5',
        'on-warning-container': '#4A2800',
        error: '#BA1A1A',
        'on-error': '#FFFFFF',
        'error-container': '#FFDAD6',
        'on-error-container': '#410002',
        // Admin error text and lines (Stitch #93000A).
        'danger-ink': '#93000A',
      },
      borderRadius: {
        sm: '4px',
        DEFAULT: '8px',
        md: '12px',
        lg: '16px',
        xl: '24px',
        full: '9999px',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '12px',
        'gutter-lg': '16px',
        'gutter-xl': '24px',
        'gutter-2xl': '32px',
        section: '32px',
        'page-margin': '16px',
      },
      fontFamily: {
        // Editorial serif for display and headings, clean sans for UI copy.
        serif: ['"Fraunces"', 'Georgia', 'serif'],
        display: ['"Fraunces"', 'Georgia', 'serif'],
        headline: ['"Fraunces"', 'Georgia', 'serif'],
        title: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        body: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        label: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        mono: ['"Spline Sans Mono"', 'monospace'],
        'admin-sans': ['"Inter"', 'system-ui', 'sans-serif'],
        'admin-display': ['"Plus Jakarta Sans"', '"Inter"', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        'display-xl': ['60px', { lineHeight: '62px', letterSpacing: '-1.5px', fontWeight: '600' }],
        'display-lg': ['44px', { lineHeight: '48px', letterSpacing: '-1px', fontWeight: '600' }],
        'display-md': ['36px', { lineHeight: '40px', letterSpacing: '-0.75px', fontWeight: '600' }],
        'display-lg-mobile': [
          '34px',
          { lineHeight: '38px', letterSpacing: '-0.75px', fontWeight: '600' },
        ],
        'headline-lg': ['30px', { lineHeight: '36px', letterSpacing: '-0.5px', fontWeight: '600' }],
        'headline-md': ['24px', { lineHeight: '30px', letterSpacing: '-0.3px', fontWeight: '600' }],
        'headline-sm': ['20px', { lineHeight: '26px', letterSpacing: '-0.2px', fontWeight: '600' }],
        'title-lg': ['18px', { lineHeight: '24px', letterSpacing: '0px', fontWeight: '700' }],
        'title-md': ['16px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '600' }],
        'title-sm': ['14px', { lineHeight: '20px', letterSpacing: '0px', fontWeight: '600' }],
        'body-lg': ['16px', { lineHeight: '24px', letterSpacing: '0px', fontWeight: '400' }],
        'body-md': ['14px', { lineHeight: '20px', letterSpacing: '0px', fontWeight: '400' }],
        'body-sm': ['13px', { lineHeight: '18px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['14px', { lineHeight: '20px', letterSpacing: '0.1px', fontWeight: '600' }],
        // Mid label size used by admin buttons and form chips (previously undefined).
        'label-md': ['13px', { lineHeight: '18px', letterSpacing: '0.1px', fontWeight: '600' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.25px', fontWeight: '600' }],
        'mono-md': ['13px', { lineHeight: '18px', letterSpacing: '0px', fontWeight: '500' }],
        'mono-sm': ['11px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '500' }],
      },
      keyframes: {
        'hero-progress': {
          from: { transform: 'scaleX(0)' },
          to: { transform: 'scaleX(1)' },
        },
      },
      animation: {
        // Duration is set inline from the CMS autoplay interval.
        'hero-progress': 'hero-progress 5000ms linear forwards',
      },
      boxShadow: {
        // Soft ambient pine-tinted shadows for porcelain cards.
        card: '0 10px 30px -12px rgba(11, 31, 23, 0.10)',
        'card-hover': '0 22px 44px -18px rgba(11, 31, 23, 0.20)',
        glass: '0 8px 24px -12px rgba(8, 23, 15, 0.18)',
      },
      backgroundImage: {
        'pine-gradient': 'linear-gradient(135deg, #0B1F17 0%, #1E4635 100%)',
      },
      transitionDuration: {
        reveal: '850ms',
        'state-change': '100ms',
        'surface-enter': '250ms',
        'surface-exit': '150ms',
      },
      transitionDelay: {
        'state-change': '0ms',
        'surface-enter': '0ms',
        'surface-exit': '0ms',
      },
      transitionTimingFunction: {
        'state-change': 'ease-out',
        // Silky luxury ease for reveals and image zooms (no overshoot).
        luxe: 'cubic-bezier(0.22, 1, 0.36, 1)',
        'surface-enter': 'cubic-bezier(0.2, 0, 0, 1)',
        'surface-exit': 'cubic-bezier(0.3, 0, 1, 1)',
      },
    },
  },
  plugins: [plugin(({ addBase }) => addBase(adminDarkBaseStyles))],
};

export default config;

