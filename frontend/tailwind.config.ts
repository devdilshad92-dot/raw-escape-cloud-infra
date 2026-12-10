import type { Config } from 'tailwindcss';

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
      colors: {
        // Admin Studio palette from the Google Stitch admin screens: forest #1E3F24 primary,
        // olive #4A6B22 accent, off-white #F8F9F6 canvas, #F0F1EE panels, #C2C8BF outlines.
        // Shade scales mirror Tailwind's so admin classes read like slate/emerald.
        'admin-gray': {
          50: '#F8F9F6',
          100: '#F0F1EE',
          200: '#DCE0D8',
          300: '#C2C8BF',
          400: '#8F968D',
          500: '#5C635B',
          600: '#424841',
          700: '#2F3430',
          800: '#232724',
          900: '#191C1B',
          950: '#0F1210',
        },
        'admin-green': {
          50: '#EEF6EA',
          100: '#D3FBD4',
          200: '#C5EDC6',
          300: '#9CCB98',
          400: '#6E9E66',
          500: '#4A6B22',
          600: '#2E6F38',
          700: '#1E3F24',
          800: '#16301B',
          900: '#0F2413',
          950: '#002109',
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
        'admin-sans': ['"Instrument Sans"', 'system-ui', 'sans-serif'],
        'admin-display': ['"Mulish"', '"Instrument Sans"', 'system-ui', 'sans-serif'],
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
  plugins: [],
};

export default config;

