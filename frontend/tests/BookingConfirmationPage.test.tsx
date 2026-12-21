import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { BookingConfirmationPage } from '../src/pages/BookingConfirmationPage';
import * as passExports from '../src/utils/passExports';
import type { BookingReservation } from '../src/types/booking';
import type { SiteSettings } from '../src/types/landing';
import * as passPdf from '../src/utils/passPdf';

const MOCK_SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape Tours & Expeditions • Bengaluru',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

const CONFIRMED_BOOKING: BookingReservation = {
  id: 'bk-confirm-1',
  publicReference: 'RE-CONFIRM99',
  lookupToken: 'signed-tok',
  status: 'CONFIRMED',
  seatCount: 2,
  unitPriceInr: 2599,
  totalAmountInr: 5198,
  totalFormatted: '₹5,198',
  currency: 'INR',
  leadName: 'Aarav Menon',
  leadEmail: 'aarav@example.com',
  leadPhone: '+919845000001',
  pickupPoint: 'Indiranagar • 09:30 PM',
  whatsappOptIn: true,
  reservedUntil: null,
  confirmedAt: '2026-12-08T12:00:00Z',
  cancelledAt: null,
  batch: {
    id: 'batch-uuid-38',
    tripSlug: 'netravathi-peak',
    tripTitle: 'Netravathi Peak Trek',
    batchCode: 'Batch #38',
    startDate: '2026-12-19',
    endDate: '2026-12-20',
    locationSummary: 'Chikmagalur, Karnataka',
    durationLabel: '2D/1N',
  },
  travelers: [
    {
      id: 't-1',
      fullName: 'Aarav Menon',
      age: null,
      gender: null,
      phone: '+919845000001',
      emergencyContactName: null,
      emergencyContactPhone: null,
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
};

function renderConfirmation(initialEntry: string) {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/booking/:bookingId" element={<BookingConfirmationPage />} />
          <Route path="/booking" element={<BookingConfirmationPage />} />
        </Routes>
      </MemoryRouter>
    </MotionConfig>,
  );
}

describe('BookingConfirmationPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads authorized booking via lookup token, renders QR pass SVG image, and copies booking reference', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99') && new Headers(init?.headers).get('X-Booking-Token') === 'signed-tok') {
        return new Response(JSON.stringify(CONFIRMED_BOOKING), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    expect(
      await screen.findByRole('heading', { name: 'Netravathi Peak Trek' }),
    ).toBeInTheDocument();
    expect(screen.getByText('RE-CONFIRM99')).toBeInTheDocument();
    expect(screen.getByText('Aarav Menon, Meera Nair')).toBeInTheDocument();
    expect(screen.getByText('2 Trekkers')).toBeInTheDocument();
    expect(screen.getByText('₹5,198')).toBeInTheDocument();

    const qrImage = await screen.findByRole('img', {
      name: 'Boarding QR Code for RE-CONFIRM99',
    });
    expect(qrImage).toHaveAttribute('src', expect.stringContaining('data:image/svg+xml;utf8,'));

    fireEvent.click(screen.getByRole('button', { name: 'Copy ID' }));
    expect(await screen.findByText('Copied')).toBeInTheDocument();

    // On phones the floating pill would cover the pass, so it shows from tablet width up.
    // The wrapper around the link carries the position and visibility.
    expect(screen.getByRole('link', { name: 'Chat on WhatsApp' }).parentElement).toHaveClass(
      'hidden',
      'md:inline-flex',
    );
  });

  it('shows a partly refunded booking in plain words with its paid amount', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99') && new Headers(init?.headers).get('X-Booking-Token') === 'signed-tok') {
        return new Response(JSON.stringify({ ...CONFIRMED_BOOKING, status: 'PARTIALLY_REFUNDED' }), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    expect(await screen.findByTestId('pass-status')).toHaveTextContent('PARTLY REFUNDED');
    expect(screen.queryByText('PARTIALLY_REFUNDED')).not.toBeInTheDocument();
    expect(screen.getByText('Amount Paid')).toBeInTheDocument();
  });

  it('requires email verification before fetching when no token is present (IDOR protection)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99') && new Headers(init?.headers).get('X-Booking-Email') === 'aarav@example.com') {
        return new Response(JSON.stringify(CONFIRMED_BOOKING), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99');

    expect(
      await screen.findByRole('heading', { name: 'Verify & View Your Booking Pass' }),
    ).toBeInTheDocument();

    // Never fetched booking endpoint without token or email
    expect(
      fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/public/bookings/')),
    ).toBe(false);

    // Invalid email shows inline validation alert
    fireEvent.click(screen.getByRole('button', { name: 'View Pass' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/enter the email address/i);

    fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
      target: { value: 'aarav@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'View Pass' }));

    expect(
      await screen.findByRole('heading', { name: 'Netravathi Peak Trek' }),
    ).toBeInTheDocument();
  });

  it('refreshes status cleanly when an initially pending booking transitions to CONFIRMED', async () => {
    let callCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99')) {
        callCount += 1;
        const payload =
          callCount === 1
            ? { ...CONFIRMED_BOOKING, status: 'PAYMENT_PENDING' }
            : CONFIRMED_BOOKING;
        return new Response(JSON.stringify(payload), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    expect(await screen.findByText('PAYMENT PENDING')).toBeInTheDocument();
    expect(screen.getByText(/Do not pay\s+again/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh Status' }));
    await waitFor(() => {
      expect(screen.getByText('CONFIRMED')).toBeInTheDocument();
    });
  });

  it('builds valid PDF passes, ICS calendar files, Google Calendar links, and triggers downloads', async () => {
    const ics = passExports.buildCalendarIcsContent(CONFIRMED_BOOKING, 'Raw Escape');
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261219');
    expect(ics).toContain('DTEND;VALUE=DATE:20261221');
    expect(ics).toContain('SUMMARY:Netravathi Peak Trek (Batch #38)');

    const gcalUrl = passExports.buildGoogleCalendarUrl(CONFIRMED_BOOKING, 'Raw Escape');
    expect(gcalUrl).toContain('https://calendar.google.com/calendar/render?');
    expect(gcalUrl).toContain('dates=20261219%2F20261221');

    const pdfDoc = passPdf.buildBookingPdfDocument(CONFIRMED_BOOKING, 'Raw Escape');
    expect(pdfDoc.output().startsWith('%PDF-')).toBe(true);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99')) {
        return new Response(JSON.stringify(CONFIRMED_BOOKING), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    const pdfSpy = vi.spyOn(passExports, 'downloadBookingPassPdf').mockResolvedValue(undefined);
    const icsSpy = vi.spyOn(passExports, 'downloadCalendarIcs').mockImplementation(() => {});

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    const pdfBtn = await screen.findByRole('button', { name: 'Download PDF Pass' });
    const icsBtn = screen.getByRole('button', { name: 'Download Calendar (.ics)' });
    const gcalLink = screen.getByRole('link', { name: 'Google Calendar' });
    expect(gcalLink).toHaveAttribute('href', expect.stringContaining('calendar.google.com'));

    fireEvent.click(pdfBtn);
    expect(pdfSpy).toHaveBeenCalledWith(CONFIRMED_BOOKING, 'Raw Escape');

    fireEvent.click(icsBtn);
    expect(icsSpy).toHaveBeenCalledWith(CONFIRMED_BOOKING, 'Raw Escape');
  });
  it('marks and focuses the invalid booking lookup field', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99');
    await screen.findByRole('heading', { name: 'Verify & View Your Booking Pass' });

    fireEvent.click(screen.getByRole('button', { name: 'View Pass' }));

    await screen.findByRole('alert');
    const emailInput = screen.getByPlaceholderText('you@example.com');
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    expect(emailInput).toHaveAttribute('aria-describedby', 'booking-lookup-error');
    expect(emailInput).toHaveFocus();
    expect(screen.getByPlaceholderText('e.g. RE-8K2P9Q4W7Z')).toHaveAttribute(
      'aria-invalid',
      'false',
    );
  });

  it('summarises the group and promo discounts included in the total', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99')) {
        return new Response(
          JSON.stringify({
            ...CONFIRMED_BOOKING,
            subtotalInr: 5198,
            groupDiscountPercent: 10,
            groupDiscountInr: 519,
            promoCode: 'SAVE200',
            promoDiscountInr: 200,
            totalAmountInr: 4479,
            totalFormatted: '₹4,479',
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    expect(await screen.findByTestId('booking-discount-summary')).toHaveTextContent(
      'Includes ₹519 group discount (10%) and ₹200 off with SAVE200.',
    );
  });

  it('shows the outstanding balance for a confirmed deposit booking', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99')) {
        return new Response(
          JSON.stringify({
            ...CONFIRMED_BOOKING,
            paymentOption: 'ADVANCE',
            upfrontAmountInr: 2000,
            upfrontFormatted: '₹2,000',
            balanceDueInr: 3198,
            balancePaidAt: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    expect(await screen.findByTestId('booking-balance-due')).toHaveTextContent(
      'Balance due before departure: ₹3,198 (of ₹5,198 total).',
    );
    expect(screen.getByText('₹2,000')).toBeInTheDocument();
  });

  it('offers WhatsApp instead of online balance payment while payments are paused', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify({
            ...MOCK_SETTINGS,
            whatsappUrl: 'https://wa.me/910000000000',
            onlinePaymentsEnabled: false,
          }), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99')) {
        return new Response(
          JSON.stringify({
            ...CONFIRMED_BOOKING,
            paymentOption: 'ADVANCE',
            upfrontAmountInr: 2000,
            upfrontFormatted: '₹2,000',
            balanceDueInr: 3198,
            balancePaidAt: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    const section = await screen.findByRole('region', { name: 'Remaining balance payment' });
    await waitFor(() => expect(section).toHaveTextContent('Online payment is paused for now.'));
    expect(
      screen.queryByRole('button', { name: /pay remaining balance/i }),
    ).not.toBeInTheDocument();
    expect(section.querySelector('a')).toHaveAttribute('href', 'https://wa.me/910000000000');
  });

  it('shows the packing checklist when the trip has one', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99')) {
        return new Response(
          JSON.stringify({
            ...CONFIRMED_BOOKING,
            packingList: [{ category: 'Footwear', items: ['Trekking shoes'] }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    expect(await screen.findByRole('heading', { name: 'Packing Checklist' })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Trekking shoes'));
    expect(screen.getByTestId('packing-progress')).toHaveTextContent('1 of 1 packed');
    window.localStorage.clear();
  });

  it('offers the completion certificate once the trek is completed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-CONFIRM99')) {
        return new Response(JSON.stringify({ ...CONFIRMED_BOOKING, status: 'COMPLETED' }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    expect(
      await screen.findByRole('button', { name: 'Download Completion Certificate (PDF)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'You completed Netravathi Peak Trek!' })).toBeInTheDocument();
    expect(screen.getByText('Amount Paid')).toBeInTheDocument();
  });

  it('hides the certificate download for bookings that are not completed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/bookings/RE-CONFIRM99')) {
        return new Response(JSON.stringify(CONFIRMED_BOOKING), { status: 200 });
      }
      return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
    });

    renderConfirmation('/booking/RE-CONFIRM99?token=signed-tok');

    expect(await screen.findByText('RE-CONFIRM99')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Download Completion Certificate (PDF)' }),
    ).not.toBeInTheDocument();
  });
});
