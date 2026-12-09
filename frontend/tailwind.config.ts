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
        // Stitch "Raw Escape — Design System" core palette
        'deep-forest-green': '#1E3F24',
        'warm-off-white': '#F8F9F6',
        'bold-olive-accent': '#4A6B22',
        // AGENTS.md Section 7 brand palette aliases
        'forest-900': '#1B3B2B',
        'forest-800': '#234B36',
        'cream-50': '#F8F7F4',
        // Semantic Material-style surface & role tokens
        primary: '#1E3F24',
        'on-primary': '#FFFFFF',
        'primary-container': '#C5EDC6',
        'on-primary-container': '#002109',
        secondary: '#4A6B22',
        'on-secondary': '#FFFFFF',
        'secondary-container': '#C7EF96',
        'on-secondary-container': '#102000',
        surface: '#F8F9F6',
        'on-surface': '#191C1B',
        'surface-container-low': '#F0F1EE',
        'surface-container': '#E2E3E0',
        'surface-container-high': '#DEE4DA',
        'surface-variant': '#DEE4DA',
        'on-surface-variant': '#424841',
        outline: '#727971',
        'outline-variant': '#C2C8BF',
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
        display: ['"Mulish"', 'sans-serif'],
        headline: ['"Mulish"', 'sans-serif'],
        title: ['"Instrument Sans"', 'sans-serif'],
        body: ['"Instrument Sans"', 'sans-serif'],
        label: ['"Instrument Sans"', 'sans-serif'],
        mono: ['"Spline Sans Mono"', 'monospace'],
      },
      fontSize: {
        'display-lg': ['40px', { lineHeight: '46px', letterSpacing: '-0.5px', fontWeight: '800' }],
        'display-lg-mobile': [
          '30px',
          { lineHeight: '36px', letterSpacing: '-0.4px', fontWeight: '800' },
        ],
        'headline-lg': ['28px', { lineHeight: '34px', letterSpacing: '-0.25px', fontWeight: '800' }],
        'headline-md': ['22px', { lineHeight: '28px', letterSpacing: '-0.15px', fontWeight: '700' }],
        'title-lg': ['18px', { lineHeight: '24px', letterSpacing: '0px', fontWeight: '700' }],
        'title-md': ['16px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '600' }],
        'body-lg': ['16px', { lineHeight: '24px', letterSpacing: '0px', fontWeight: '400' }],
        'body-md': ['14px', { lineHeight: '20px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['14px', { lineHeight: '20px', letterSpacing: '0.1px', fontWeight: '600' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.25px', fontWeight: '600' }],
        'mono-md': ['13px', { lineHeight: '18px', letterSpacing: '0px', fontWeight: '500' }],
        'mono-sm': ['11px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '500' }],
      },
      transitionDuration: {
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
        'surface-enter': 'cubic-bezier(0.2, 0, 0, 1)',
        'surface-exit': 'cubic-bezier(0.3, 0, 1, 1)',
      },
    },
  },
  plugins: [],
};

export default config;

