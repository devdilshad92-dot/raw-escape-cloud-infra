import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminOfflineBookingDesk } from '../src/components/admin/AdminOfflineBookingDesk';
import { EnquirePage } from '../src/pages/EnquirePage';
import {
  fetchPublicSettings,
  fetchPublicTrips,
  submitLead,
} from '../src/services/landingApi';
import type {
  AdminBatch,
  AdminLead,
  AdminTrip,
  AdminWaitlistEntry,
} from '../src/types/admin';
import type { SiteSettings, TripSummary } from '../src/types/landing';
import { leadToPrefill, waitlistToPrefill } from '../src/utils/deskPrefill';

vi.mock('../src/services/landingApi', () => ({
  fetchPublicSettings: vi.fn(),
  fetchPublicTrips: vi.fn(),
  fetchPublicTripDetail: vi.fn(),
  submitLead: vi.fn(),
}));

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak', packages: [], gearItems: [] },
] as unknown as AdminTrip[];

const BATCHES = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NV-JAN',
    startDate: '2099-01-10',
    endDate: '2099-01-11',
    priceInr: 3000,
    totalSeats: 250,
    bookedSeats: 0,
    reservedSeats: 0,
    status: 'OPEN',
  },
] as unknown as AdminBatch[];

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Explore wild places',
  footerSummary: '',
  whatsappUrl: null,
  socialLinks: [],
  enquiryPage: {
    heading: 'Plan your trip',
    subtitle: 'Tell us about your group.',
    submitLabel: 'Unlock details',
    successHeading: 'Received',
    successMessage: 'We will reach out.',
    brochureCtaLabel: 'Download brochure',
    whatsappCtaLabel: 'Chat on WhatsApp',
    whatsappMessage: 'Hi, I am {name}',
  },
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('Institutional desk prefill helpers', () => {
  it('uses headcount capped to 500, falls back to group size, and allows large waitlist requests', () => {
    const baseLead = {
      id: 'lead-1',
      fullName: 'Coordinator',
      phone: '+919845012345',
      interestedTripSlug: 'netravathi',
      groupSize: '7+',
      sourceChannel: 'ENQUIRE_LINK',
      status: 'NEW',
    } as unknown as AdminLead;

    expect(leadToPrefill({ ...baseLead, headcount: 220 }, TRIPS, BATCHES, 1).seatCount).toBe(220);
    expect(leadToPrefill({ ...baseLead, headcount: 600 }, TRIPS, BATCHES, 1).seatCount).toBe(500);
    expect(leadToPrefill({ ...baseLead, headcount: null }, TRIPS, BATCHES, 1).seatCount).toBe(7);

    const waitlist = {
      id: 'wl-1',
      batchId: 'batch-1',
      batchCode: 'NV-JAN',
      tripTitle: 'Netravathi Peak',
      name: 'Faculty Lead',
      email: 'lead@college.edu',
      phone: '+919845012346',
      seatsRequested: 30,
    } as unknown as AdminWaitlistEntry;

    expect(waitlistToPrefill(waitlist, 1).seatCount).toBe(30);
  });
});

describe('AdminOfflineBookingDesk large groups', () => {
  afterEach(() => vi.restoreAllMocks());

  it('edits seats directly to 220 and paginates co-travellers', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json([]));

    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={vi.fn()}
        canRecordBalance={false}
      />,
    );

    const seatsInput = (await screen.findByRole('spinbutton', { name: 'Seats' })) as HTMLInputElement;
    fireEvent.change(seatsInput, { target: { value: '220' } });
    expect(seatsInput.value).toBe('220');
    expect(
      screen.getByText('Large group: save now and collect names later from the roster link or a CSV import.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Import CSV or add traveler IDs/i));
    expect(screen.getByText('Travellers 2–21 of 220')).toBeInTheDocument();
    expect(screen.getByLabelText('Traveller 2 full name')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Travellers 22–41 of 220')).toBeInTheDocument();
    expect(screen.getByLabelText('Traveller 22 full name')).toBeInTheDocument();
  });

  it('sends an Idempotency-Key header, reuses it on retry, and resets after success', async () => {
    const keys: Array<string | null> = [];
    let attempt = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/bookings/offline') && init?.method === 'POST') {
        attempt += 1;
        const headers = new Headers(init.headers);
        keys.push(headers.get('Idempotency-Key'));
        if (attempt === 1) {
          throw new TypeError('Failed to fetch');
        }
        return json(
          {
            id: `bk-${attempt}`,
            publicReference: `RE-${attempt}`,
            batchId: 'batch-1',
            status: 'CONFIRMED',
            seatCount: 1,
            balanceDueInr: 0,
            bookingSource: 'WHATSAPP',
            leadName: 'Asha',
            leadPhone: '+919845012345',
            passAccessToken: 'tok',
            travelers: [],
            createdAt: new Date().toISOString(),
          },
          201,
        );
      }
      return json([]);
    });

    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={vi.fn()}
        canRecordBalance={false}
      />,
    );

    const fillAndSubmit = (name: string, phone: string) => {
      fireEvent.change(screen.getByLabelText('Lead Name'), { target: { value: name } });
      fireEvent.change(screen.getByLabelText('Lead Phone'), { target: { value: phone } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));
    };

    await screen.findByLabelText('Lead Name');
    // Attempt 1 fails with a network error.
    fillAndSubmit('Asha', '9845012345');
    await waitFor(() => expect(keys).toHaveLength(1));
    expect(keys[0]).toBeTruthy();

    // Retry reuses the exact same key and succeeds.
    fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).toBe(keys[0]);

    // After success, the next booking attempt generates a new key.
    await screen.findByTestId('offline-booking-success');
    fillAndSubmit('Ravi', '9845012346');
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[2]).toBeTruthy();
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('loads active seat holds and sends seatHoldId only when chosen', async () => {
    let submittedBody = null as Record<string, unknown> | null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/seat-holds')) {
        return json([
          {
            id: 'hold-99',
            batchId: 'batch-1',
            batchCode: 'NV-JAN',
            tripTitle: 'Netravathi Peak',
            startDate: '2099-01-10',
            label: "St. Joseph's College",
            seats: 220,
            status: 'ACTIVE',
            expiresAt: '2099-01-05T10:30:00.000Z',
            minutesLeft: 3120,
            leadId: null,
            quotationId: null,
            note: null,
            createdByAdminId: 'admin-1',
            closedAt: null,
            convertedBookingId: null,
            createdAt: '2099-01-01T10:00:00.000Z',
            updatedAt: '2099-01-01T10:00:00.000Z',
          },
        ]);
      }
      if (url.endsWith('/api/admin/bookings/offline') && init?.method === 'POST') {
        submittedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return json(
          {
            id: 'bk-hold',
            publicReference: 'RE-HOLD',
            batchId: 'batch-1',
            status: 'CONFIRMED',
            seatCount: 1,
            balanceDueInr: 0,
            bookingSource: 'WHATSAPP',
            leadName: 'Meera',
            leadPhone: '+919845012345',
            passAccessToken: 'tok',
            travelers: [],
            createdAt: new Date().toISOString(),
          },
          201,
        );
      }
      return json([]);
    });

    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={vi.fn()}
        canRecordBalance={false}
        canOverbook
      />,
    );

    const holdSelect = await screen.findByLabelText('Use a seat hold');
    fireEvent.change(holdSelect, { target: { value: 'hold-99' } });
    fireEvent.change(screen.getByLabelText('Lead Name'), { target: { value: 'Meera' } });
    fireEvent.change(screen.getByLabelText('Lead Phone'), { target: { value: '9845012345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));

    await waitFor(() => expect(submittedBody).not.toBeNull());
    expect(submittedBody?.seatHoldId).toBe('hold-99');
  });
});

describe('AdminOfflineBookingDesk seat hold capacity', () => {
  afterEach(() => vi.restoreAllMocks());

  it('counts the chosen hold seats as free for this booking', async () => {
    const heldBatches = [
      { ...BATCHES[0], totalSeats: 230, blockedSeats: 220 },
    ] as unknown as AdminBatch[];
    let submittedBody = null as Record<string, unknown> | null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/seat-holds')) {
        return json([
          {
            id: 'hold-7',
            batchId: 'batch-1',
            label: 'Hold College',
            seats: 220,
            status: 'ACTIVE',
            expiresAt: '2099-01-05T10:30:00.000Z',
          },
        ]);
      }
      if (url.endsWith('/api/admin/bookings/offline') && init?.method === 'POST') {
        submittedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return json(
          {
            id: 'bk-7',
            publicReference: 'RE-7',
            batchId: 'batch-1',
            status: 'CONFIRMED',
            seatCount: 25,
            balanceDueInr: 0,
            bookingSource: 'WHATSAPP',
            leadName: 'Meera',
            leadPhone: '+919845012345',
            passAccessToken: 'tok',
            travelers: [],
            createdAt: new Date().toISOString(),
          },
          201,
        );
      }
      return json([]);
    });

    render(
      <AdminOfflineBookingDesk
        batches={heldBatches}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={vi.fn()}
        canRecordBalance={false}
        canOverbook
      />,
    );

    const holdSelect = await screen.findByLabelText('Use a seat hold');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Seats' }), { target: { value: '25' } });
    const submit = screen.getByRole('button', { name: 'Create Offline Booking' });
    fireEvent.change(screen.getByLabelText('Lead Name'), { target: { value: 'Meera' } });
    fireEvent.change(screen.getByLabelText('Lead Phone'), { target: { value: '9845012345' } });
    expect(submit).toBeDisabled();

    fireEvent.change(holdSelect, { target: { value: 'hold-7' } });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(submittedBody).not.toBeNull());
    expect(submittedBody?.seatHoldId).toBe('hold-7');
    expect(submittedBody?.seatCount).toBe(25);
  });
});

describe('EnquirePage institutional mode', () => {
  afterEach(() => vi.clearAllMocks());

  it('shows organization and exact people fields for College and submits them', async () => {
    vi.mocked(fetchPublicSettings).mockResolvedValue(SETTINGS);
    vi.mocked(fetchPublicTrips).mockResolvedValue([
      {
        id: 't1',
        slug: 'netravathi',
        title: 'Netravathi Peak',
      } as TripSummary,
    ]);
    vi.mocked(submitLead).mockResolvedValue(undefined);

    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/enquire?source=instagram']}>
          <EnquirePage />
        </MemoryRouter>
      </HelmetProvider>,
    );

    await screen.findByRole('heading', { name: 'Plan your trip' });
    fireEvent.click(screen.getByRole('radio', { name: 'College' }));

    expect(screen.queryByRole('group', { name: 'Group size' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Ananya Rao' } });
    fireEvent.change(screen.getByLabelText('WhatsApp number'), { target: { value: '9845012345' } });
    fireEvent.change(screen.getByLabelText('Organization name'), {
      target: { value: "St. Joseph's College" },
    });
    fireEvent.change(screen.getByLabelText('Exact number of people'), { target: { value: '220' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock details' }));

    await waitFor(() =>
      expect(submitLead).toHaveBeenCalledWith(
        expect.objectContaining({
          fullName: 'Ananya Rao',
          organization: "St. Joseph's College",
          organizationType: 'COLLEGE',
          headcount: 220,
          groupSize: null,
        }),
      ),
    );
  });
});
