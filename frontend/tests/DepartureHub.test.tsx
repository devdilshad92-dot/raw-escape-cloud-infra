import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { DepartureHub } from '../src/components/booking/DepartureHub';
import { EmergencyContactsForm } from '../src/components/booking/EmergencyContactsForm';
import { BookingConfirmationPage } from '../src/pages/BookingConfirmationPage';
import type { AdminSettingsRecord, AdminTrip } from '../src/types/admin';
import type { BookingReservation } from '../src/types/booking';
import type {
  DepartureHub as DepartureHubConfig,
  SiteSettings,
  TripDetail,
} from '../src/types/landing';
import {
  countdownTo,
  isValidPhone,
  readinessPercent,
  readinessSteps,
} from '../src/utils/departureHub';
import { normalizeDepartureHub } from '../src/utils/departureHubDraft';
import {
  buildCalendarIcsContent,
  buildGoogleCalendarUrl,
  meetingPointMapUrl,
} from '../src/utils/passExports';

const HUB: DepartureHubConfig = {
  enabled: true,
  countdownHeading: 'Countdown to departure',
  departedMessage: 'Your trek has started.',
  readinessHeading: 'Trek readiness',
  paymentStepLabel: 'Payment complete',
  contactsStepLabel: 'Emergency contacts added',
  packingStepLabel: 'Bag packed',
  calendarHeading: 'Add to your calendar',
  googleCalendarLabel: 'Google Calendar',
  icsLabel: 'Download .ics',
  contactsHeading: 'Emergency contacts',
  contactsIntro: 'Who should we call?',
  contactsSaveLabel: 'Save contacts',
  contactsSavedMessage: 'Contacts saved.',
};

function booking(overrides: Partial<BookingReservation> = {}): BookingReservation {
  return {
    id: 'bk-1',
    publicReference: 'RE-HUB12345',
    lookupToken: 'tok',
    status: 'CONFIRMED',
    seatCount: 2,
    unitPriceInr: 2599,
    totalAmountInr: 5198,
    totalFormatted: '₹5,198',
    currency: 'INR',
    leadName: 'Aarav Menon',
    leadEmail: 'aarav@example.com',
    leadPhone: '+919845000001',
    pickupPoint: 'Majestic • 09:30 PM',
    whatsappOptIn: true,
    reservedUntil: null,
    confirmedAt: '2026-12-08T12:00:00Z',
    cancelledAt: null,
    balanceDueInr: 0,
    meetingPoint: {
      name: 'Majestic',
      location: 'Bengaluru bus stand',
      time: '09:30 PM',
      latitude: 12.977,
      longitude: 77.572,
    },
    batch: {
      id: 'batch-1',
      tripSlug: 'netravathi-peak',
      tripTitle: 'Netravathi Peak Trek',
      batchCode: 'Batch #38',
      startDate: '2099-12-19',
      endDate: '2099-12-20',
      locationSummary: 'Chikmagalur, Karnataka',
      durationLabel: '2D/1N',
    },
    travelers: [
      {
        id: 't-1',
        fullName: 'Aarav Menon',
        age: null,
        gender: null,
        phone: null,
        emergencyContactName: 'Ravi Menon',
        emergencyContactPhone: '+91 98450 00002',
        emergencyContactRelationship: 'Brother',
      },
      {
        id: 't-2',
        fullName: 'Meera Nair',
        age: 26,
        gender: null,
        phone: null,
        emergencyContactName: null,
        emergencyContactPhone: null,
      },
    ],
    statusHistory: [],
    ...overrides,
  } as BookingReservation;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('departure hub helpers', () => {
  it('counts down to local midnight of the start date and stops once it begins', () => {
    const now = new Date(2026, 11, 17, 21, 15);
    expect(countdownTo('2026-12-19', now)).toEqual({ days: 1, hours: 2, minutes: 45 });
    expect(countdownTo('2026-12-17', now)).toBeNull();
    expect(countdownTo('not-a-date', now)).toBeNull();
  });

  it('averages payment, contacts and packing into one percentage', () => {
    const steps = readinessSteps(booking({ balanceDueInr: 1000 }), { packed: 5, total: 10 });
    expect(steps.map((s) => [s.key, s.progress, s.detail])).toEqual([
      ['payment', 0, null],
      ['contacts', 0.5, '1 of 2 travellers'],
      ['packing', 0.5, '5 of 10 items'],
    ]);
    expect(readinessPercent(steps)).toBe(33);
  });

  it('leaves out steps that cannot apply', () => {
    const steps = readinessSteps(booking({ travelers: [] }), { packed: 0, total: 0 });
    expect(steps.map((s) => s.key)).toEqual(['payment']);
    expect(readinessPercent(steps)).toBe(100);
    expect(readinessPercent([])).toBe(0);
  });

  it('accepts phone numbers the API accepts', () => {
    expect(isValidPhone('+91 98450-00002')).toBe(true);
    expect(isValidPhone('12345')).toBe(false);
    expect(isValidPhone('call me')).toBe(false);
  });
});

describe('calendar exports with the meeting point', () => {
  it('puts the meeting point and coordinates in the ICS file and folds long lines', () => {
    const ics = buildCalendarIcsContent(booking());
    expect(ics).toContain('LOCATION:Majestic\\, Bengaluru bus stand · 09:30 PM');
    expect(ics).toContain('GEO:12.977;77.572');
    for (const line of ics.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('maps/search/?api=1&query=12.977\\,77.572');
  });

  it('falls back to the trip location when there is no meeting point', () => {
    const plain = booking({ meetingPoint: null });
    const ics = buildCalendarIcsContent(plain);
    expect(ics).toContain('LOCATION:Chikmagalur\\, Karnataka');
    expect(ics).not.toContain('GEO:');
    expect(meetingPointMapUrl(plain)).toBeNull();
    const url = new URL(buildGoogleCalendarUrl(plain));
    expect(url.searchParams.get('location')).toBe('Chikmagalur, Karnataka');
  });

  it('uses the meeting point in the Google Calendar link', () => {
    const url = new URL(buildGoogleCalendarUrl(booking()));
    expect(url.searchParams.get('location')).toBe('Majestic, Bengaluru bus stand · 09:30 PM');
    expect(url.searchParams.get('details')).toContain('query=12.977,77.572');
  });
});

describe('DepartureHub', () => {
  it('shows the countdown, readiness progress and a map link', () => {
    render(<DepartureHub booking={booking()} config={HUB} packing={{ packed: 10, total: 10 }} />);
    const hub = screen.getByTestId('departure-hub');
    expect(within(hub).getByRole('heading', { name: 'Countdown to departure' })).toBeInTheDocument();
    expect(within(screen.getByTestId('countdown')).getByText('days')).toBeInTheDocument();
    const bar = screen.getByRole('progressbar', { name: 'Trek readiness' });
    expect(bar).toHaveAttribute('aria-valuenow', '83');
    expect(screen.getByTestId('readiness-step-payment')).toHaveAttribute('data-done', 'true');
    expect(screen.getByTestId('readiness-step-contacts')).toHaveAttribute('data-done', 'false');
    expect(screen.getByRole('link', { name: 'Open in Maps' })).toHaveAttribute(
      'href',
      'https://www.google.com/maps/search/?api=1&query=12.977,77.572',
    );
    expect(screen.getByRole('link', { name: 'Google Calendar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download .ics' })).toBeInTheDocument();
  });

  it('shows the departed message once the trek has started', () => {
    const started = booking({ batch: { ...booking().batch, startDate: '2020-01-01' } });
    render(<DepartureHub booking={started} config={HUB} packing={{ packed: 0, total: 0 }} />);
    expect(screen.getByText('Your trek has started.')).toBeInTheDocument();
    expect(screen.queryByTestId('countdown')).not.toBeInTheDocument();
  });
});

describe('EmergencyContactsForm', () => {
  it('validates the rows before calling the API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(
      <EmergencyContactsForm booking={booking()} config={HUB} auth={{ token: 'tok' }} onUpdated={vi.fn()} />,
    );
    const meera = screen.getByRole('group', { name: 'Meera Nair' });
    fireEvent.change(within(meera).getByLabelText('Contact name'), { target: { value: 'Sita' } });
    fireEvent.change(within(meera).getByLabelText('Contact phone'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save contacts' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Enter a valid phone number for Meera Nair's contact.",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('saves trimmed contacts with the pass token and reports success', async () => {
    const updated = booking({
      travelers: booking().travelers.map((t) =>
        t.id === 't-2'
          ? {
              ...t,
              emergencyContactName: 'Sita Nair',
              emergencyContactPhone: '+91 90000 00000',
              emergencyContactRelationship: 'Mother',
            }
          : t,
      ),
    });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(updated), { status: 200 }));
    const onUpdated = vi.fn();
    render(
      <EmergencyContactsForm booking={booking()} config={HUB} auth={{ token: 'tok' }} onUpdated={onUpdated} />,
    );
    const meera = screen.getByRole('group', { name: 'Meera Nair' });
    fireEvent.change(within(meera).getByLabelText('Contact name'), {
      target: { value: '  Sita   Nair ' },
    });
    fireEvent.change(within(meera).getByLabelText('Contact phone'), {
      target: { value: ' +91 90000 00000 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save contacts' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Add how the contact is related to Meera Nair.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    fireEvent.change(within(meera).getByLabelText('Relationship'), {
      target: { value: ' Mother ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save contacts' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Contacts saved.');
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/public/bookings/RE-HUB12345/emergency-contacts');
    expect(new Headers(init?.headers).get('X-Booking-Token')).toBe('tok');
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({
      contacts: [
        {
          travelerId: 't-1',
          name: 'Ravi Menon',
          phone: '+91 98450 00002',
          relationship: 'Brother',
        },
        {
          travelerId: 't-2',
          name: 'Sita Nair',
          phone: '+91 90000 00000',
          relationship: 'Mother',
        },
      ],
    });
    expect(onUpdated).toHaveBeenCalledWith(updated);
  });

  it('shows the API error when saving fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ detail: 'Emergency contacts can no longer be changed.' }), {
        status: 409,
      }),
    );
    render(
      <EmergencyContactsForm booking={booking()} config={HUB} auth={{ token: 'tok' }} onUpdated={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save contacts' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Emergency contacts can no longer be changed.',
    );
  });
});

describe('booking pass with the hub', () => {
  const SETTINGS = {
    siteTitle: 'Raw Escape',
    tagline: '',
    footerSummary: '',
    whatsappUrl: null,
    socialLinks: [],
    departureHub: HUB,
  } as unknown as SiteSettings;

  function renderPass(record: BookingReservation, settings: SiteSettings) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(settings), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-HUB12345')) {
        return new Response(JSON.stringify(record), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={['/booking/RE-HUB12345?token=tok']}>
          <Routes>
            <Route path="/booking/:bookingId" element={<BookingConfirmationPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );
  }

  it('shows the hub and contacts form on a confirmed pass before departure', async () => {
    renderPass(booking(), SETTINGS);
    expect(await screen.findByTestId('departure-hub')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Emergency contacts' })).toBeInTheDocument();
  });

  it('still asks for emergency contacts when the hub is switched off', async () => {
    renderPass(booking(), { ...SETTINGS, departureHub: null } as SiteSettings);
    expect(await screen.findByRole('heading', { name: 'Emergency contacts' })).toBeInTheDocument();
    expect(screen.queryByTestId('departure-hub')).not.toBeInTheDocument();
  });

  it('hides the hub when it is switched off or the booking is not confirmed', async () => {
    renderPass(booking({ status: 'PAYMENT_PENDING' }), SETTINGS);
    expect(await screen.findByRole('heading', { name: 'Netravathi Peak Trek' })).toBeInTheDocument();
    expect(screen.queryByTestId('departure-hub')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Emergency contacts' })).not.toBeInTheDocument();
  });
});

describe('admin departure hub settings', () => {
  it('rejects blank required text', () => {
    expect(normalizeDepartureHub({ ...HUB, icsLabel: '   ' }).error).toBe(
      'Calendar file button cannot be blank.',
    );
    expect(normalizeDepartureHub({ ...HUB, contactsIntro: '  ' }).value?.contactsIntro).toBe('');
    expect(normalizeDepartureHub(null)).toEqual({ value: null, error: null });
  });

  it('saves the switch and trimmed labels', async () => {
    const settings = {
      id: 1,
      siteTitle: 'Raw Escape',
      tagline: '',
      logoUrl: null,
      footerSummary: '',
      whatsappUrl: null,
      contactEmail: null,
      contactPhone: null,
      socialLinks: [],
      announcementMessage: null,
      announcementCtaLabel: null,
      announcementCtaHref: null,
      announcementVisible: false,
      heroHeadline: null,
      heroSubheadline: null,
      heroImageUrl: null,
      heroImageAlt: null,
      heroCtaLabel: null,
      heroCtaHref: null,
      sectionsConfig: [],
      socialGallery: null,
      trustBadges: [],
      departureHub: HUB,
      updatedAt: '2026-12-10T10:00:00Z',
    } as AdminSettingsRecord;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...settings, ...body }), { status: 200 });
    });
    const onSaved = vi.fn();
    render(<AdminSiteSettingsSection settings={settings} getToken={async () => 't'} onSaved={onSaved} />);

    fireEvent.click(
      screen.getByLabelText(
        'Show the countdown, readiness progress and emergency contacts on confirmed passes',
      ),
    );
    fireEvent.change(screen.getByLabelText('Packing step'), { target: { value: '  Bag   ready ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as {
      departureHub: DepartureHubConfig;
    };
    expect(body.departureHub).toEqual({ ...HUB, enabled: false, packingStepLabel: 'Bag ready' });
  });
});

describe('admin pickup point coordinates', () => {
  const ADMIN_TRIP = {
    id: 'trip-1',
    slug: 'netravathi-peak',
    title: 'Netravathi Peak Trek',
    locationSummary: 'Chikmagalur, Karnataka',
    durationLabel: '2D/1N',
    difficulty: 'Moderate',
    shortDescription: null,
    description: null,
    basePriceInr: 2599,
    originalPriceInr: null,
    latitude: 13.19,
    longitude: 75.43,
    trailCondition: null,
    trailStatusNote: null,
    coverImageUrl: 'https://cdn.example.com/cover.jpg',
    coverImageAlt: 'Cover',
    categoryIds: [],
    isFeatured: false,
    isPublished: true,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  } as AdminTrip;
  const DETAIL = {
    slug: 'netravathi-peak',
    itinerary: [{ day: 1, title: 'Summit', description: 'Trek day.', altitudeFt: 4980 }],
    packingList: [],
    inclusions: [],
    exclusions: [],
    pickupPoints: [{ name: 'Majestic', time: '09:30 PM', location: null }],
    galleryImages: [],
    batches: [],
  } as unknown as TripDetail;

  async function renderCatalog() {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(DETAIL), { status: 200 });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...ADMIN_TRIP, ...body }), { status: 200 });
    });
    const onTripsChange = vi.fn();
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[ADMIN_TRIP]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={onTripsChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByDisplayValue('Majestic');
    return { fetchSpy, onTripsChange };
  }

  it('saves the meeting-point coordinates with the pickup', async () => {
    const { fetchSpy, onTripsChange } = await renderCatalog();
    fireEvent.change(screen.getByLabelText('Pickup 1 latitude (optional)'), {
      target: { value: ' 12.977 ' },
    });
    fireEvent.change(screen.getByLabelText('Pickup 1 longitude (optional)'), {
      target: { value: '77.572' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body)).pickupPoints).toEqual([
      { name: 'Majestic', time: '09:30 PM', location: null, latitude: 12.977, longitude: 77.572 },
    ]);
  });

  it('blocks a pickup with only one coordinate', async () => {
    const { fetchSpy } = await renderCatalog();
    fireEvent.change(screen.getByLabelText('Pickup 1 latitude (optional)'), {
      target: { value: '12.977' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));
    expect(
      await screen.findByText(
        'Pickup point "Majestic": Enter both latitude and longitude, or clear both.',
      ),
    ).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });
});
