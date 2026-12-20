import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminHandbookFieldset } from '../src/components/admin/AdminHandbookFieldset';
import { QuotationAnalyticsPanel } from '../src/components/admin/quotations/QuotationAnalyticsPanel';
import { HandbookDownload } from '../src/components/booking/HandbookDownload';
import { fetchAdminHandbook, fetchBookingHandbook } from '../src/services/handbookApi';
import type { AdminSettingsPayload } from '../src/types/admin';
import type { HandbookCopy } from '../src/types/brochure';
import { brochureBrandingPayload } from '../src/utils/brochureBranding';
import * as download from '../src/utils/download';

const COPY: HandbookCopy = {
  title: 'Travel handbook',
  intro: '',
  overviewHeading: 'Your trip at a glance',
  travellersHeading: 'Travellers',
  reachHeading: 'Getting there',
  safetyHeading: 'Safety and help',
  safetyNotes: [],
  emergencyContacts: [],
};

const NUMBERS = {
  days: 90,
  sent: 8,
  opened: 6,
  downloaded: 4,
  changesRequested: 2,
  accepted: 3,
  acceptedOnline: 2,
  declined: 1,
  acceptedTotalInr: 125000,
  medianHoursToOpen: 0.4,
  medianHoursToAccept: 72,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const draftWith = (handbookCopy: HandbookCopy) =>
  ({ handbookCopy, brochurePhones: [] }) as unknown as AdminSettingsPayload;

afterEach(() => vi.restoreAllMocks());

describe('travel handbook download', () => {
  it('proves the booking with a header, never in the address', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Blob(['%PDF-1.7']), {
        headers: { 'Content-Disposition': 'attachment; filename="RE-1-travel-handbook.pdf"' },
      }),
    );
    const saveSpy = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
    render(<HandbookDownload load={() => fetchBookingHandbook('RE-1', { token: 'look-up' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Travel handbook (PDF)' }));
    expect(await screen.findByRole('button', { name: 'Travel handbook (PDF)' })).toBeEnabled();
    expect(saveSpy).toHaveBeenCalledWith(expect.anything(), 'RE-1-travel-handbook.pdf');
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/public\/bookings\/RE-1\/handbook\.pdf$/);
    expect(new Headers(init?.headers).get('X-Booking-Token')).toBe('look-up');
  });

  it.each([
    [409, /once your booking is confirmed/],
    [429, /try again in a minute/],
    [500, /could not prepare your travel handbook/],
  ])('explains a %i answer', async (status, message) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({}, status));
    render(<HandbookDownload load={() => fetchBookingHandbook('RE-1', { token: 't' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Travel handbook (PDF)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('downloads the staff copy with the admin token', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Blob(['%PDF-1.7'])));
    const file = await fetchAdminHandbook('adm', 'bk-1', 'RE-1');
    expect(file.filename).toBe('RE-1-travel-handbook.pdf');
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/\/api\/admin\/bookings\/bk-1\/handbook\.pdf$/);
  });
});

describe('handbook settings', () => {
  it('warns while safety details are missing and saves what staff add', () => {
    const saved = vi.fn();
    function Host() {
      const [draft, setDraft] = useState(draftWith(COPY));
      saved(draft);
      return (
        <AdminHandbookFieldset
          draft={draft}
          onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
        />
      );
    }
    render(<Host />);
    expect(screen.getByText(/No safety notes or emergency contacts yet/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Safety notes/), {
      target: { value: 'Stay with the group.\n\n' },
    });
    fireEvent.click(screen.getByText('Add emergency contact'));
    fireEvent.change(screen.getByLabelText('Emergency contact 1 name'), {
      target: { value: 'Base camp' },
    });

    const halfFilled = brochureBrandingPayload(saved.mock.lastCall![0]);
    expect(halfFilled).toEqual({
      ok: false,
      error: 'Each handbook emergency contact needs a name and a phone number.',
    });

    fireEvent.change(screen.getByLabelText('Emergency contact 1 phone'), {
      target: { value: '+91 00000 00000' },
    });
    fireEvent.click(screen.getByText('Add emergency contact'));
    const payload = brochureBrandingPayload(saved.mock.lastCall![0]);
    expect(payload.ok && payload.value.handbookCopy).toEqual({
      ...COPY,
      safetyNotes: ['Stay with the group.'],
      emergencyContacts: [{ label: 'Base camp', phone: '+91 00000 00000' }],
    });
  });
});

describe('<QuotationAnalyticsPanel>', () => {
  const getToken = async () => 'adm';

  it('loads only when opened and follows the period', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(NUMBERS));
    render(<QuotationAnalyticsPanel getToken={getToken} />);
    expect(fetchSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'How proposals are doing' }));
    expect(await screen.findByText('75% of sent')).toBeInTheDocument();
    expect(screen.getByText('₹1,25,000')).toBeInTheDocument();
    expect(screen.getByText('Under an hour')).toBeInTheDocument();
    expect(screen.getByText('3 days')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('First sent in'), { target: { value: '30' } });
    await screen.findByText('75% of sent');
    expect(String(fetchSpy.mock.lastCall![0])).toMatch(/analytics\?days=30$/);
  });

  it('says when nothing was sent, and lets staff retry an error', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({}, 500))
      .mockResolvedValue(json({ ...NUMBERS, sent: 0 }));
    render(<QuotationAnalyticsPanel getToken={getToken} />);
    fireEvent.click(screen.getByRole('button', { name: 'How proposals are doing' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No quotations were first sent/)).toBeInTheDocument();
  });
});
