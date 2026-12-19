import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScanCheckIn } from '../src/components/admin/departures/ScanCheckIn';
import { normalizeScannedCode } from '../src/utils/fieldOps';

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const MOCK_BOOKING = {
  id: 'booking-1',
  publicReference: 'RE-SCAN001',
  status: 'CONFIRMED',
  leadName: 'Maya Nair',
  leadPhone: '+919845012345',
  seatCount: 2,
  balanceDueInr: 0,
  pickupPoint: 'Kozhikode',
  forestPermitTaken: false,
  checkedInAt: null,
  gearSummary: '—',
  detailsMissing: 0,
  passAccessToken: null,
  travelers: [],
};

describe('ScanCheckIn', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('extracts ref from BookingPassCard JSON QR payload and leaves plain text untouched', () => {
    expect(normalizeScannedCode('{"ref":"RE-ABC123","batch":"NET-01"}')).toBe('RE-ABC123');
    expect(normalizeScannedCode('RE-PLAIN')).toBe('RE-PLAIN');
    expect(normalizeScannedCode('https://rawescape.in/booking/RE-URL01')).toBe(
      'https://rawescape.in/booking/RE-URL01',
    );
  });

  it('looks up typed reference and invokes onFoundBooking without checking anyone in', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonRes(MOCK_BOOKING));
    const onFoundBooking = vi.fn();

    render(
      <ScanCheckIn
        isOpen
        batchId="batch-1"
        getToken={async () => 'tok'}
        onClose={vi.fn()}
        onFoundBooking={onFoundBooking}
      />,
    );

    const input = screen.getByLabelText(/Booking reference or pass link/i);
    fireEvent.change(input, { target: { value: 'RE-SCAN001' } });
    fireEvent.click(screen.getByRole('button', { name: /Find booking/i }));

    await waitFor(() => expect(onFoundBooking).toHaveBeenCalledWith(MOCK_BOOKING));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/admin/departures/batch-1/checkin-scan');
    expect(JSON.parse(String(init?.body))).toEqual({ code: 'RE-SCAN001' });
  });

  it('shows 404 error when code is unknown or on another batch', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonRes({ error: { message: 'No active booking found for this code on this departure.' } }, 404),
    );
    const onFoundBooking = vi.fn();

    render(
      <ScanCheckIn
        isOpen
        batchId="batch-1"
        getToken={async () => 'tok'}
        onClose={vi.fn()}
        onFoundBooking={onFoundBooking}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Booking reference or pass link/i), {
      target: { value: 'RE-MISSING' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Find booking/i }));

    expect(
      await screen.findByText(/No active booking found for this code on this departure/i),
    ).toBeInTheDocument();
    expect(onFoundBooking).not.toHaveBeenCalled();
  });

  it('shows the camera stream, reads the code once and stops the camera', async () => {
    const stop = vi.fn();
    const stream = { getTracks: () => [{ stop }] };
    const detect = vi.fn().mockResolvedValue([{ rawValue: '{"ref":"RE-SCAN001"}' }]);
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        detect = detect;
      },
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonRes(MOCK_BOOKING));
    const onFoundBooking = vi.fn();
    try {
      render(
        <ScanCheckIn
          isOpen
          batchId="batch-1"
          getToken={async () => 'tok'}
          onClose={vi.fn()}
          onFoundBooking={onFoundBooking}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /Scan QR with camera/i }));
      const video = (await screen.findByLabelText(/QR camera preview/i)) as HTMLVideoElement;
      await waitFor(() => expect(video.srcObject).toBe(stream));
      await waitFor(() => expect(onFoundBooking).toHaveBeenCalledWith(MOCK_BOOKING), {
        timeout: 2000,
      });
      expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({ code: 'RE-SCAN001' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(stop).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  });
});
