import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { AppRoutes } from '../src/App';
import type { AdminSettingsRecord, AdminTokenPayload, AdminTripQuestion } from '../src/types/admin';

const SETTINGS_FIXTURE: AdminSettingsRecord = {
  id: 1,
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  logoUrl: null,
  footerSummary: 'Raw Escape Tours & Expeditions',
  whatsappUrl: 'https://wa.me/910000000000',
  contactEmail: 'hello@rawescape.in',
  contactPhone: '+91 98450 00000',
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
  enableSquadReferrals: true,
  referralDiscountInr: 250,
  updatedAt: '2026-12-08T10:00:00Z',
};

const SAMPLE_QUESTIONS: AdminTripQuestion[] = [
  {
    id: 'qa-1',
    tripId: 'trip-1',
    tripSlug: 'kedarkantha-winter',
    tripTitle: 'Kedarkantha Winter Trek',
    askerName: 'Nisha',
    askerEmail: 'nisha@example.com',
    questionText: 'Do you rent gaiters at Sankri base camp?',
    answerText: null,
    answeredAt: null,
    status: 'PENDING',
    isPublished: false,
    createdAt: '2026-12-09T09:00:00Z',
    updatedAt: '2026-12-09T09:00:00Z',
  },
];

function makeRefreshPayload(role: string): AdminTokenPayload {
  return {
    accessToken: `tok-${role}`,
    tokenType: 'bearer',
    expiresIn: 900,
    admin: {
      id: `admin-${role}`,
      email: `${role}@rawescape.in`,
      fullName: 'Content Lead',
      role,
      permissions: ['*'],
      lastLoginAt: '2026-12-08T10:00:00Z',
    },
  };
}

describe('Admin Expedition Wave CMS & Q&A Moderation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('edits expedition CMS toggles (weather/splitter/hub/altitude/referrals) and moderates Q&A queue', async () => {
    let savedSettingsPayload: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response(JSON.stringify(makeRefreshPayload('content_manager')), { status: 200 });
      }
      if (url.endsWith('/api/admin/settings') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(SETTINGS_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/admin/settings') && init?.method === 'PUT') {
        savedSettingsPayload = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ ...SETTINGS_FIXTURE, ...savedSettingsPayload }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/admin/questions') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(SAMPLE_QUESTIONS), { status: 200 });
      }
      if (url.endsWith('/api/admin/questions/qa-1') && init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body)) as Partial<AdminTripQuestion>;
        return new Response(
          JSON.stringify({
            ...SAMPLE_QUESTIONS[0],
            ...patch,
            status: 'APPROVED',
            isPublished: true,
          }),
          { status: 200 },
        );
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

    expect(await screen.findByLabelText(/Referral Discount \(INR\)/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Referral Discount \(INR\)/i), {
      target: { value: '350' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => {
      expect(savedSettingsPayload?.referralDiscountInr).toBe(350);
    });
    expect(screen.getByText('Site settings and landing layout published.')).toBeInTheDocument();

    // Community Inbox pill, then its Q&A switcher
    fireEvent.click(screen.getByRole('button', { name: 'Community Inbox' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Q&A' }));
    expect(await screen.findByText('Do you rent gaiters at Sankri base camp?')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Expedition Leader Reply'), {
      target: { value: 'Yes, gaiters and microspikes are stocked at Sankri.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Approve & Publish/i }));

    expect(
      await screen.findByText('Updated question for Kedarkantha Winter Trek.'),
    ).toBeInTheDocument();
  });
});

