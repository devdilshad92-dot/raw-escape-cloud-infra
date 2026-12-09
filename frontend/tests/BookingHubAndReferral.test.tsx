import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { BookingConfirmationPage } from '../src/pages/BookingConfirmationPage';
import { CheckoutPage } from '../src/pages/CheckoutPage';
import { buildCalendarIcsContent } from '../src/utils/passExports';
import type { BookingReservation } from '../src/types/booking';
import type { SiteSettings, TripBatchCardData, TripDetail } from '../src/types/landing';

const SETTINGS_WITH_HUB_AND_REFERRALS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape Tours & Expeditions • Bengaluru',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
  enableSquadReferrals: true,
  referralDiscountInr: 250,
  departureHub: {
    enabled: true,
    countdownHeading: 'Countdown to departure',
    departedMessage: 'Your trek has begun!',
    readinessHeading: 'Your trek readiness',
    paymentStepLabel: 'Payment complete',
    contactsStepLabel: 'Emergency contacts added',
    packingStepLabel: 'Packing list ticked off',
    calendarHeading: 'Add to your calendar',
    googleCalendarLabel: 'Google Calendar',
    icsLabel: 'Download calendar invite',
    contactsHeading: 'Emergency contacts',
    contactsIntro: 'Add someone we can call for each traveller.',
    contactsSaveLabel: 'Save contacts',
    contactsSavedMessage: 'Emergency contacts saved.',
  },
};

function futureIsoDate(daysAhead: number): string {
  const date = new Date(Date.now() + daysAhead * 86400000);
  return date.toISOString().slice(0, 10);
}

const HUB_BOOKING: BookingReservation = {
  id: 'bk-hub-1',
  publicReference: 'RE-HUB999',
  lookupToken: 'tok-hub',
  status: 'CONFIRMED',
  seatCount: 1,
  unitPriceInr: 2999,
  subtotalInr: 2999,
  groupDiscountInr: 0,
  promoDiscountInr: 0,
  squadReferralCode: 'SQUAD-K7M2P9',
  totalAmountInr: 2999,
  totalFormatted: '₹2,999',
  currency: 'INR',
  leadName: 'Rohan Nair',
  leadEmail: 'rohan@example.com',
  leadPhone: '+919845000002',
  pickupPoint: 'Indiranagar • 09:30 PM',
  meetingPoint: {
    name: 'Indiranagar',
    time: '09:30 PM',
    location: '100ft Road Metro',
    latitude: 12.9784,
    longitude: 77.6408,
  },
  whatsappOptIn: true,
  reservedUntil: null,
  confirmedAt: '2026-12-08T10:00:00Z',
  cancelledAt: null,
  batch: {
    id: 'batch-hub-1',
    tripSlug: 'netravathi-peak',
    tripTitle: 'Netravathi Peak Trek',
    batchCode: 'NP-NEXT',
    startDate: futureIsoDate(10),
    endDate: futureIsoDate(11),
    locationSummary: 'Chikmagalur',
    durationLabel: '2D/1N',
  },
  packingList: [{ category: 'Essentials', items: ['Headlamp'] }],
  travelers: [
    {
      id: 'trav-1',
      fullName: 'Rohan Nair',
      age: 28,
      gender: 'M',
      phone: '+919845000002',
      emergencyContactName: null,
      emergencyContactPhone: null,
    },
  ],
  statusHistory: [],
};

describe('Departure Hub & Squad Referrals (Items 3 & 6)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows departure countdown, readiness progress, calendar GEO coords, emergency contact save, and squad code', async () => {
    const updatedBooking: BookingReservation = {
      ...HUB_BOOKING,
      travelers: [
        {
          ...HUB_BOOKING.travelers[0],
          emergencyContactName: 'Sita Nair',
          emergencyContactPhone: '+919800001122',
        },
      ],
    };

    const ics = buildCalendarIcsContent(HUB_BOOKING, 'Raw Escape');
    expect(ics).toContain('GEO:12.9784;77.6408');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(SETTINGS_WITH_HUB_AND_REFERRALS), { status: 200 });
      }
      if (url.includes('/emergency-contacts') && init?.method === 'PUT') {
        return new Response(JSON.stringify(updatedBooking), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-HUB999')) {
        return new Response(JSON.stringify(HUB_BOOKING), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={['/booking/RE-HUB999?token=tok-hub']}>
          <Routes>
            <Route path="/booking/:bookingId" element={<BookingConfirmationPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );

    expect(await screen.findByTestId('departure-countdown-hub')).toBeInTheDocument();
    expect(screen.getByTestId('countdown-timer')).toBeInTheDocument();
    expect(screen.getByTestId('hub-readiness-percent')).toHaveTextContent('33% ready');

    // Packing checkbox moves readiness to 67%
    fireEvent.click(screen.getByRole('checkbox', { name: 'Headlamp' }));
    expect(screen.getByTestId('hub-readiness-percent')).toHaveTextContent('67% ready');

    // Saving emergency contact moves readiness to 100%
    fireEvent.change(screen.getByLabelText('Rohan Nair emergency contact name'), {
      target: { value: 'Sita Nair' },
    });
    fireEvent.change(screen.getByLabelText('Rohan Nair emergency contact phone'), {
      target: { value: '+919800001122' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save contacts' }));

    expect(await screen.findByText('Emergency contacts saved.')).toBeInTheDocument();
    expect(screen.getByTestId('hub-readiness-percent')).toHaveTextContent('100% ready');

    // Squad referral card displays code
    expect(screen.getByTestId('squad-referral-card')).toBeInTheDocument();
    expect(screen.getByTestId('squad-referral-code')).toHaveTextContent('SQUAD-K7M2P9');
  });

  it('prefills ?ref= squad referral code on CheckoutPage and renders discount breakdown', async () => {
    const batchCard: TripBatchCardData = {
      id: 'batch-hub-1',
      tripSlug: 'netravathi-peak',
      batchCode: 'NP-NEXT',
      title: 'Netravathi Peak Trek',
      locationSummary: 'Chikmagalur',
      durationLabel: '2D/1N',
      priceFormatted: '₹2,999',
      seatsLeft: 5,
      seatsFilled: 15,
      totalSeats: 20,
      imageUrl: 'https://example.com/np.jpg',
      imageAlt: 'Netravathi Peak',
      categorySlugs: ['weekend'],
    };

    const tripDetail: TripDetail = {
      id: 'trip-1',
      slug: 'netravathi-peak',
      title: 'Netravathi Peak Trek',
      locationSummary: 'Chikmagalur',
      durationLabel: '2D/1N',
      difficulty: 'Moderate',
      shortDescription: 'Mist climb',
      description: null,
      basePriceInr: 2999,
      priceFormatted: '₹2,999',
      coverImageUrl: 'https://example.com/np.jpg',
      coverImageAlt: 'Netravathi',
      isFeatured: true,
      categories: [],
      upcomingBatchesCount: 1,
      nextBatchDate: futureIsoDate(10),
      galleryImages: [],
      itinerary: [],
      inclusions: [],
      exclusions: [],
      pickupPoints: [{ name: 'Indiranagar', time: '09:30 PM', location: 'Metro' }],
      batches: [
        {
          id: 'batch-hub-1',
          tripId: 'trip-1',
          batchCode: 'NP-NEXT',
          startDate: futureIsoDate(10),
          endDate: futureIsoDate(11),
          priceInr: 2999,
          priceFormatted: '₹2,999',
          totalSeats: 20,
          bookedSeats: 15,
          reservedSeats: 0,
          seatsFilled: 15,
          seatsLeft: 5,
          status: 'OPEN',
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(SETTINGS_WITH_HUB_AND_REFERRALS), { status: 200 });
      }
      if (url.endsWith('/api/public/batches')) {
        return new Response(JSON.stringify([batchCard]), { status: 200 });
      }
      if (url.endsWith('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(tripDetail), { status: 200 });
      }
      if (url.endsWith('/api/public/pricing/quote')) {
        return new Response(
          JSON.stringify({
            batchId: 'batch-hub-1',
            seatCount: 1,
            unitPriceInr: 2999,
            subtotalInr: 2999,
            groupDiscountPercent: null,
            groupDiscountInr: 0,
            groupDiscountMinSeats: null,
            promoCode: null,
            promoDiscountInr: 0,
            promoError: null,
            referralCode: 'SQUAD-K7M2P9',
            referralDiscountInr: 250,
            referralError: null,
            gearAddons: [],
            addonsTotalInr: 0,
            fareTotalInr: 2749,
            totalInr: 2749,
            totalFormatted: '₹2,749',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={['/book/batch-hub-1?ref=SQUAD-K7M2P9']}>
          <Routes>
            <Route path="/book/:batchId" element={<CheckoutPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('checkout-referral-discount')).toBeInTheDocument();
    });
    expect(screen.getByTestId('checkout-referral-discount')).toHaveTextContent('−₹250');
    expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹2,749');
  });
});

