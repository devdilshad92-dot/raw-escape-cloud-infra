import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminBookingsSection } from '../src/components/admin/AdminBookingsSection';
import { CertificateDownload } from '../src/components/certificates/CertificateDownload';
import { VerifyCertificatePage } from '../src/pages/VerifyCertificatePage';
import type { AdminBookingSummary } from '../src/types/admin';
import type { CertificateVerification } from '../src/types/certificate';
import { formatAltitude, parseMaxAltitude } from '../src/utils/altitude';
import * as download from '../src/utils/download';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const CERTIFICATE: CertificateVerification = {
  code: 'ABCD-EFGH-JKMN',
  travelerName: 'Asha Menon',
  tripTitle: 'Kedarkantha Trek',
  batchCode: 'KEDAR-DEC-01',
  startDate: '2026-12-04',
  endDate: '2026-12-09',
  durationLabel: '6D/5N',
  maxAltitudeM: 3810,
  issuedAt: '2026-12-10T08:00:00Z',
};

const CONFIRMED_BOOKING: AdminBookingSummary = {
  id: 'bk-1',
  publicReference: 'RE-DONE01',
  batchId: 'batch-1',
  status: 'CONFIRMED',
  seatCount: 2,
  totalAmountInr: 12000,
  leadName: 'Asha Menon',
  leadEmail: 'asha@example.com',
  leadPhone: '+919800000000',
  pickupPoint: null,
  reservedUntil: null,
  confirmedAt: '2026-12-01T10:00:00Z',
  createdAt: '2026-12-01T09:50:00Z',
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('max altitude helpers', () => {
  it('parses optional whole metres within range', () => {
    expect(parseMaxAltitude(' ')).toEqual({ ok: true, value: null });
    expect(parseMaxAltitude('3,810')).toEqual({ ok: true, value: 3810 });
    expect(parseMaxAltitude('0').ok).toBe(false);
    expect(parseMaxAltitude('9001').ok).toBe(false);
    expect(parseMaxAltitude('12.5').ok).toBe(false);
    expect(formatAltitude(3810)).toBe('3,810 m');
  });
});

describe('<CertificateDownload>', () => {
  it('downloads the PDF with the booking lookup token', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Blob(['%PDF-1.7']), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="RE-DONE01-completion-certificate.pdf"',
        },
      }),
    );
    const saveSpy = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});

    render(
      <CertificateDownload
        publicReference="RE-DONE01"
        tripTitle="Kedarkantha Trek"
        auth={{ token: 'signed-tok' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download Completion Certificate (PDF)' }));

    await vi.waitFor(() => expect(saveSpy).toHaveBeenCalled());
    expect(String(fetchSpy.mock.calls[0][0])).toContain(
      '/api/public/bookings/RE-DONE01/certificate.pdf',
    );
    expect(new Headers(fetchSpy.mock.calls[0][1]?.headers).get('X-Booking-Token')).toBe('signed-tok');
    expect(saveSpy.mock.calls[0][1]).toBe('RE-DONE01-completion-certificate.pdf');
  });

  it('explains when the trek is not completed yet', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ error: { code: 'conflict', message: 'x' } }, 409),
    );
    render(
      <CertificateDownload publicReference="RE-DONE01" tripTitle="Kedarkantha" auth={{}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download Completion Certificate (PDF)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/once your trek is marked completed/);
  });
});

function renderVerify(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/verify-certificate" element={<VerifyCertificatePage />} />
        <Route path="/verify-certificate/:code" element={<VerifyCertificatePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('<VerifyCertificatePage>', () => {
  it('shows the verified certificate details', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/certificates/ABCD-EFGH-JKMN')) {
        return jsonResponse(CERTIFICATE);
      }
      return jsonResponse({}, 503);
    });

    renderVerify('/verify-certificate/ABCD-EFGH-JKMN');

    const details = await screen.findByTestId('certificate-valid');
    expect(details).toHaveTextContent('Genuine certificate');
    expect(details).toHaveTextContent('Asha Menon');
    expect(details).toHaveTextContent('completed Kedarkantha Trek');
    expect(details).toHaveTextContent('3,810 m');
    expect(details).toHaveTextContent('KEDAR-DEC-01');
  });

  it('reports unknown codes and looks up a typed code', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/certificates/WXYZ-WXYZ-WXYZ')) {
        return jsonResponse(CERTIFICATE);
      }
      if (url.includes('/api/public/certificates/')) {
        return jsonResponse({ error: { code: 'not_found', message: 'No certificate' } }, 404);
      }
      return jsonResponse({}, 503);
    });

    renderVerify('/verify-certificate/ZZZZ-ZZZZ-ZZZZ');
    expect(await screen.findByText('No certificate found')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Certificate code'), {
      target: { value: ' wxyz-wxyz-wxyz ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByTestId('certificate-valid')).toBeInTheDocument();
    expect(
      fetchSpy.mock.calls.some(([url]) =>
        String(url).includes('/api/public/certificates/WXYZ-WXYZ-WXYZ'),
      ),
    ).toBe(true);
  });

  it('starts with an empty form when no code is given', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({}, 503));
    renderVerify('/verify-certificate');
    expect(screen.getByLabelText('Certificate code')).toHaveValue('');
    expect(screen.queryByTestId('certificate-valid')).not.toBeInTheDocument();
  });
});

describe('<AdminBookingsSection> completion', () => {
  it('marks a confirmed booking completed with an audit reason', async () => {
    const onBookingsChange = vi.fn();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse({ ...CONFIRMED_BOOKING, status: 'COMPLETED' }));

    const { rerender } = render(
      <AdminBookingsSection
        bookings={[CONFIRMED_BOOKING]}
        canUpdateStatus
        canInitiateRefund={false}
        getToken={async () => 'token'}
        onBookingsChange={onBookingsChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions for RE-DONE01' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark Completed' }));
    fireEvent.change(screen.getByPlaceholderText(/Audit reason/), {
      target: { value: 'Trek finished' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm COMPLETED' }));

    expect(await screen.findByText('Updated booking RE-DONE01 to COMPLETED.')).toBeInTheDocument();
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/admin/bookings/bk-1/status');
    expect(JSON.parse(String(init?.body))).toEqual({
      status: 'COMPLETED',
      reason: 'Trek finished',
    });

    // Completed bookings are terminal: no further status actions.
    rerender(
      <AdminBookingsSection
        bookings={[{ ...CONFIRMED_BOOKING, status: 'COMPLETED' }]}
        canUpdateStatus
        canInitiateRefund={false}
        getToken={async () => 'token'}
        onBookingsChange={onBookingsChange}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Mark Completed' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
  });

  it('offers a COMPLETED status filter', () => {
    render(
      <AdminBookingsSection
        bookings={[]}
        canUpdateStatus={false}
        canInitiateRefund={false}
        getToken={async () => 'token'}
        onBookingsChange={vi.fn()}
      />,
    );
    expect(screen.getByRole('option', { name: 'COMPLETED' })).toBeInTheDocument();
  });
});
