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
