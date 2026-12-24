import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { AppRoutes } from '../src/App';
import type {
  AdminBatch,
  AdminBookingSummary,
  AdminCategory,
  AdminSettingsRecord,
  AdminTelemetry,
  AdminTokenPayload,
  AdminTrip,
} from '../src/types/admin';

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
  announcementMessage: 'Batch #38 open',
  announcementCtaLabel: 'View',
  announcementCtaHref: '#upcoming-treks-heading',
  announcementVisible: true,
  heroHeadline: "Let's escape | Raw world | Real peoples",
  heroSubheadline: 'Small-batch treks across India.',
  heroImageUrl: 'https://cdn.example.com/hero.jpg',
  heroImageAlt: 'Trekkers on mountain trail',
  heroCtaLabel: 'Explore Treks',
  heroCtaHref: '/destinations',
  sectionsConfig: [
    { key: 'hero', visible: true, order: 1 },
    { key: 'upcoming_batches', visible: true, order: 2 },
    { key: 'social_gallery', visible: true, order: 3 },
  ],
  socialGallery: null,
  trustBadges: [],
  updatedAt: '2026-12-08T10:00:00Z',
};

const CATEGORIES_FIXTURE: AdminCategory[] = [
  {
    id: 'cat-1',
    slug: 'weekend',
    label: 'Weekend Treks',
    description: null,
    displayOrder: 1,
    isActive: true,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  },
];

const TRIPS_FIXTURE: AdminTrip[] = [
  {
    id: 'trip-1',
    slug: 'netravathi-peak',
    title: 'Netravathi Peak Trek',
    locationSummary: 'Chikmagalur, Karnataka',
    durationLabel: '2D/1N',
    difficulty: 'Moderate',
    shortDescription: 'Mist-laden shola peak.',
    description: null,
    basePriceInr: 2599,
    originalPriceInr: null,
    coverImageUrl: 'https://cdn.example.com/netravathi.jpg',
    coverImageAlt: 'Netravathi peak',
    categoryIds: ['cat-1'],
    isFeatured: true,
    isPublished: true,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  },
];

const BATCHES_FIXTURE: AdminBatch[] = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'Batch #38',
    startDate: '2099-12-19',
    endDate: '2099-12-20',
    priceInr: 2599,
    originalPriceInr: null,
    totalSeats: 20,
    bookedSeats: 14,
    reservedSeats: 2,
    seatsLeft: 4,
    status: 'OPEN',
    isPublished: true,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  },
];

const BOOKINGS_FIXTURE: AdminBookingSummary[] = [
  {
    id: 'bk-1',
    publicReference: 'RE-BOOK0001',
    batchId: 'batch-1',
    status: 'CONFIRMED',
    seatCount: 2,
    totalAmountInr: 5198,
    leadName: 'Aarav Menon',
    leadEmail: 'aarav@example.com',
    leadPhone: '+919845000001',
    pickupPoint: 'Indiranagar • 09:30 PM',
    reservedUntil: null,
    confirmedAt: '2026-12-08T11:00:00Z',
    createdAt: '2026-12-08T10:55:00Z',
  },
];

const TELEMETRY_FIXTURE: AdminTelemetry = {
  appEnv: 'staging',
  version: '1.0.0',
  uptimeSeconds: 7260,
  databaseStatus: 'connected',
  dbLatencyMs: 3.4,
  s3PublicConfigured: true,
  s3PrivateConfigured: true,
  activeReservationsCount: 2,
  confirmedBookingsCount: 14,
  checkedAt: '2026-12-08T12:00:00Z',
};

function makeRefreshPayload(
  role: string,
  name: string,
  canViewDevops = false,
): AdminTokenPayload {
  return {
    accessToken: `token-for-${role}`,
    tokenType: 'bearer',
    expiresIn: 900,
    admin: {
      id: `admin-${role}`,
      email: `${role}@rawescape.in`,
      fullName: name,
      role,
      permissions: ['*'],
      canViewDevops,
      lastLoginAt: '2026-12-08T10:00:00Z',
    },
  };
}

function renderDashboard() {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    </MotionConfig>,
  );
}

describe('AdminDashboardPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('supports super_admin workflows across telemetry, settings CMS, catalog CRUD, batches, bookings, refunds, and S3 uploads', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/refresh')) {
        // Platform admin: a Super Admin with the DevOps telemetry flag.
        return new Response(JSON.stringify(makeRefreshPayload('super_admin', 'Super Root', true)), {
          status: 200,
        });
      }
      if (url.endsWith('/api/admin/settings') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(SETTINGS_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/admin/settings') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({ ...SETTINGS_FIXTURE, ...body, updatedAt: '2026-12-08T12:05:00Z' }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/admin/categories') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(CATEGORIES_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/admin/trips') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(TRIPS_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/admin/batches') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            id: 'batch-new',
            tripId: body.tripId,
            batchCode: body.batchCode,
            startDate: body.startDate,
            endDate: body.endDate,
            priceInr: body.priceInr,
            totalSeats: body.totalSeats,
            bookedSeats: 0,
            reservedSeats: 0,
            seatsLeft: body.totalSeats,
            status: 'OPEN',
            isPublished: true,
            createdAt: '2026-12-08T12:10:00Z',
            updatedAt: '2026-12-08T12:10:00Z',
          }),
          { status: 201 },
        );
      }
      if (url.includes('/api/admin/batches')) {
        return new Response(JSON.stringify(BATCHES_FIXTURE), { status: 200 });
      }
      if (url.includes('/api/admin/bookings') && url.endsWith('/refund') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'ref-1',
            bookingId: 'bk-1',
            paymentId: 'pay-1',
            providerRefundId: 'rfnd_123',
            amountPaise: 519800,
            status: 'PROCESSED',
            reason: 'Weather reschedule',
            processedAt: '2026-12-08T12:15:00Z',
          }),
          { status: 202 },
        );
      }
      if (url.includes('/api/admin/bookings')) {
        return new Response(JSON.stringify(BOOKINGS_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/admin/upload-url') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            uploadUrl: 'https://s3.mock.local/presigned-put',
            objectKey: 'public/hero/banner.webp',
            expiresInSeconds: 300,
            visibility: 'public',
            publicUrl: 'https://cdn.example.com/hero/banner.webp',
          }),
          { status: 200 },
        );
      }
      if (url === 'https://s3.mock.local/presigned-put') {
        return new Response(null, { status: 200 });
      }
      if (url.includes('/api/admin/media') || url.includes('/api/admin/change-requests')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/admin/attention') || url.includes('/api/admin/departures')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/admin/insights/today')) {
        return new Response(
          JSON.stringify({
            date: '2026-12-08',
            confirmedBookings: 0,
            confirmedSeats: 0,
            occupancyDays: 30,
            departures: 0,
            bookedSeats: 0,
            capacity: 0,
            balanceDueInr: 0,
            bookingsOwing: 0,
            groups: { openEnquiries: 0, people: 0, quotesWaiting: 0, quotesValueInr: 0 },
            money: null,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/system/telemetry')) {
        return new Response(JSON.stringify(TELEMETRY_FIXTURE), { status: 200 });
      }
      if (url.includes('/api/admin/audit-logs')) {
        return new Response(
          JSON.stringify([
            {
              id: 'al-1',
              actorAdminId: 'admin-1',
              actorName: 'Shibil',
              actorRole: 'super_admin',
              action: 'booking.created_offline',
              resourceType: 'booking',
              resourceId: 'RE-NTV-3804',
              details: {},
              createdAt: '2026-12-11T01:32:00Z',
            },
          ]),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    });

    renderDashboard();

    // Super admins land on the WhatsApp Desk; Overview & Health is its second pill.
    fireEvent.click(await screen.findByRole('button', { name: 'Overview & Health' }));
    expect(
      await screen.findByRole('heading', { name: 'Today at Raw Escape' }),
    ).toBeInTheDocument();

    // Open restricted DevOps Telemetry drawer
    fireEvent.click(screen.getByRole('button', { name: 'Open DevOps Telemetry' }));
    expect(await screen.findByRole('dialog', { name: 'Admin System Telemetry' })).toBeInTheDocument();
    expect(screen.getByText('3.4 ms')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close telemetry drawer' }));
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Admin System Telemetry' }),
      ).not.toBeInTheDocument();
    });

    // Switch to Website & System (opens Site CMS) and save settings
    fireEvent.click(screen.getAllByRole('button', { name: 'Website & System' })[0]);
    expect(
      await screen.findByRole('heading', { name: /global site settings & landing builder/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));
    expect(
      await screen.findByText('Site settings and landing layout published.'),
    ).toBeInTheDocument();

    // Switch to the Media Library pill and upload a file via presigned URL
    fireEvent.click(screen.getByRole('button', { name: 'Media Library' }));
    const fileInput = await screen.findByLabelText(/select file for direct s3 upload/i);
    const mockFile = new File(['image-bytes'], 'banner.webp', { type: 'image/webp' });
    fireEvent.change(fileInput, { target: { files: [mockFile] } });
    expect(await screen.findByText('[public] public/hero/banner.webp')).toBeInTheDocument();

    // Switch to Trips & Batches (opens Departures), then Batches & Capacity, and create a batch
    fireEvent.click(screen.getAllByRole('button', { name: 'Trips & Batches' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Batches & Capacity' }));
    fireEvent.change(screen.getByPlaceholderText('Batch #40'), { target: { value: 'Batch #39' } });
    fireEvent.change(screen.getByLabelText('Start Date'), { target: { value: '2026-12-26' } });
    fireEvent.change(screen.getByLabelText('End Date'), { target: { value: '2026-12-27' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Batch' }));
    expect(await screen.findByText('Created Batch #39.')).toBeInTheDocument();

    // Switch to Bookings & Refunds and initiate refund
    fireEvent.click(screen.getAllByRole('button', { name: 'Bookings & Refunds' })[0]);
    expect(await screen.findByText('RE-BOOK0001')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'More actions for RE-BOOK0001' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Refund' }));
    fireEvent.change(screen.getByPlaceholderText('Reason for refund'), {
      target: { value: 'Weather reschedule' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Refund' }));
    expect(await screen.findByText(/Refund PROCESSED initiated/i)).toBeInTheDocument();

    // Audit Logs name who did what
    fireEvent.click(screen.getAllByRole('button', { name: 'Website & System' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Audit Logs' }));
    expect(await screen.findByText('Shibil')).toBeInTheDocument();
    expect(screen.getByText('(super_admin)')).toBeInTheDocument();
  });

  it('enforces role-based navigation and skips restricted endpoints for content_manager', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response(
          JSON.stringify(makeRefreshPayload('content_manager', 'Content Editor')),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/admin/settings')) {
        return new Response(JSON.stringify(SETTINGS_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/admin/categories')) {
        return new Response(JSON.stringify(CATEGORIES_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/admin/trips')) {
        return new Response(JSON.stringify(TRIPS_FIXTURE), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    renderDashboard();

    expect(
      await screen.findByRole('heading', { name: /global site settings & landing builder/i }),
    ).toBeInTheDocument();

    // Content manager sees CMS, Catalog, Media, but NOT Overview, Batches, Bookings, or Audit
    expect(screen.getAllByRole('button', { name: 'Trips & Batches' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Bookings & Refunds' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'WhatsApp Desk' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Profit & Loss' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Admin Telemetry' })).not.toBeInTheDocument();

    // Ensure restricted admin endpoints were never called
    expect(
      fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/system/telemetry')),
    ).toBe(false);
    expect(
      fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/admin/bookings')),
    ).toBe(false);
  });
  it('lets content managers create settings on a fresh database without a workspace error', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response(
          JSON.stringify(makeRefreshPayload('content_manager', 'Content Editor')),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/admin/settings')) {
        return new Response(
          JSON.stringify({
            error: { code: 'not_found', message: 'Site settings have not been initialized yet.' },
          }),
          { status: 404 },
        );
      }
      if (url.endsWith('/api/admin/categories') || url.endsWith('/api/admin/trips')) {
        return new Response('[]', { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    renderDashboard();

    expect(
      await screen.findByRole('heading', { name: /global site settings & landing builder/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/haven't been set up yet/);
    expect(screen.queryByText(/have not been initialized/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('still reports other settings failures with a retry banner', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/auth/refresh')) {
        return new Response(
          JSON.stringify(makeRefreshPayload('content_manager', 'Content Editor')),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/admin/settings')) {
        return new Response(
          JSON.stringify({ error: { code: 'internal_error', message: 'Unexpected error.' } }),
          { status: 500 },
        );
      }
      return new Response('[]', { status: 200 });
    });

    renderDashboard();

    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByText('Unexpected error.')).toBeInTheDocument();
  });
});

