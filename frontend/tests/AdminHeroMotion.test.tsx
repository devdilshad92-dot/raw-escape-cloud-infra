import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import type { AdminSettingsRecord, AdminTokenPayload } from '../src/types/admin';
import type { HeroSlide } from '../src/types/landing';
import { normalizeHeroSlides, validateHeroAutoplay } from '../src/utils/heroSlidesDraft';

function slide(id: string, headline: string): HeroSlide {
  return {
    id,
    imageUrl: `https://cdn.example.com/${id}.jpg`,
    imageAlt: `${headline} photo`,
    badgeText: '',
    headline,
    subheadline: '',
    primaryCtaLabel: '',
    primaryCtaHref: '',
    secondaryCtaLabel: '',
    secondaryCtaHref: '',
  };
}

const SETTINGS_FIXTURE: AdminSettingsRecord = {
  id: 1,
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  logoUrl: null,
  footerSummary: 'Raw Escape Tours & Expeditions',
  whatsappUrl: null,
  contactEmail: null,
  contactPhone: null,
  socialLinks: [],
  announcementMessage: null,
  announcementCtaLabel: 'View',
  announcementCtaHref: '#upcoming-treks-heading',
  announcementVisible: false,
  heroHeadline: "Let's escape",
  heroSubheadline: 'Small-batch treks',
  heroImageUrl: 'https://cdn.example.com/hero.jpg',
  heroImageAlt: 'Hero trail',
  heroCtaLabel: 'Explore Treks',
  heroCtaHref: '/destinations',
  sectionsConfig: [{ key: 'hero', visible: true, order: 1 }],
  socialGallery: null,
  trustBadges: [],
  animationPreset: 'CINEMATIC',
  heroSlides: [slide('alpha', 'Alpha'), slide('bravo', 'Bravo')],
  heroAutoplayMs: 5000,
  storiesLayout: 'CAROUSEL',
  galleryLayout: 'CAROUSEL',
  updatedAt: '2026-12-08T10:00:00Z',
};

const REFRESH: AdminTokenPayload = {
  accessToken: 'tok-content',
  tokenType: 'bearer',
  expiresIn: 900,
  admin: {
    id: 'admin-content',
    email: 'content@rawescape.in',
    fullName: 'Content Lead',
    role: 'content_manager',
    permissions: ['*'],
    lastLoginAt: '2026-12-08T10:00:00Z',
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('hero slide draft validation', () => {
  it('trims slides and rejects what the API would reject', () => {
    const padded = { ...slide('a', 'Alpha'), headline: '  Alpha  ' };
    expect(normalizeHeroSlides([padded]).value[0].headline).toBe('Alpha');
    expect(normalizeHeroSlides([slide('a', 'A'), slide('a', 'B')]).error).toMatch(/repeats/);
    expect(normalizeHeroSlides([{ ...slide('a', 'A'), imageAlt: ' ' }]).error).toMatch(/alt/);
    expect(normalizeHeroSlides([{ ...slide('a', 'A'), primaryCtaLabel: 'Book' }]).error).toMatch(
      /both a label and a link/,
    );
    expect(
      normalizeHeroSlides(Array.from({ length: 9 }, (_, i) => slide(`s${i}`, 'X'))).error,
    ).toMatch(/at most 8/);
    expect(validateHeroAutoplay(0)).toBeNull();
    expect(validateHeroAutoplay(1500)).toMatch(/between 2 and 20 seconds/);
    expect(validateHeroAutoplay(6000)).toBeNull();
  });
});

describe('Admin hero carousel & motion editor', () => {
  // The dashboard is a lazy chunk. Compile it here, or a busy machine spends the first
  // findBy's whole wait on compiling and the test fails while the page is still loading.
  beforeAll(async () => {
    await import('../src/pages/AdminDashboardPage');
  }, 60_000);

  it('reorders, removes and adds slides and publishes the preset and layouts', async () => {
    let saved: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response(JSON.stringify(REFRESH), { status: 200 });
      }
      if (url.endsWith('/api/admin/settings') && init?.method === 'PUT') {
        saved = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ ...SETTINGS_FIXTURE, ...saved }), { status: 200 });
      }
      if (url.endsWith('/api/admin/settings')) {
        return new Response(JSON.stringify(SETTINGS_FIXTURE), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={['/admin/dashboard']}>
          <AppRoutes />
        </MemoryRouter>
      </MotionConfig>,
    );

    const fieldset = await screen.findByTestId('hero-motion-fieldset');
    const editor = within(fieldset);

    fireEvent.change(editor.getByLabelText('Animation style'), { target: { value: 'SUBTLE' } });
    fireEvent.change(editor.getByLabelText(/Seconds per hero slide/), { target: { value: '7' } });
    fireEvent.change(editor.getByLabelText('Traveller stories layout'), {
      target: { value: 'GRID' },
    });

    // Move Bravo above Alpha, then drop Alpha.
    fireEvent.click(editor.getByRole('button', { name: 'Move slide 2 up' }));
    expect(editor.getByTestId('admin-hero-slide-0')).toHaveTextContent('Slide 1: Bravo');
    fireEvent.click(editor.getByRole('button', { name: 'Remove slide 2' }));

    // Add a third slide; publishing is blocked until it is complete.
    fireEvent.click(editor.getByRole('button', { name: /Add hero slide/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(await screen.findByText('Hero slide 2 needs an image URL.')).toBeInTheDocument();
    expect(saved).toBeNull();

    fireEvent.change(editor.getByLabelText('Slide 2 image URL'), {
      target: { value: 'https://cdn.example.com/charlie.jpg' },
    });
    fireEvent.change(editor.getByLabelText('Slide 2 image alt text'), {
      target: { value: 'Charlie ridge' },
    });
    fireEvent.change(editor.getByLabelText('Slide 2 headline'), {
      target: { value: '  Charlie  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(saved).not.toBeNull());
    const payload = saved as unknown as Record<string, unknown>;
    expect(payload.animationPreset).toBe('SUBTLE');
    expect(payload.heroAutoplayMs).toBe(7000);
    expect(payload.storiesLayout).toBe('GRID');
    expect(payload.galleryLayout).toBe('CAROUSEL');
    const slides = payload.heroSlides as HeroSlide[];
    expect(slides.map((s) => s.headline)).toEqual(['Bravo', 'Charlie']);
    expect(slides[1].id).toMatch(/^slide-\d+$/);
  });
});
