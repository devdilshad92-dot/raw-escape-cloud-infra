import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BulkBookingImport } from '../src/components/admin/bookings/BulkBookingImport';
import {
  commitImport,
  previewImport,
  type BulkImportPreview,
} from '../src/services/bulkImportApi';
import type { AdminBatch, AdminTrip } from '../src/types/admin';

vi.mock('../src/services/bulkImportApi', () => ({
  previewImport: vi.fn(),
  commitImport: vi.fn(),
  parseRosterFile: vi.fn(),
}));

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak', packages: [], gearItems: [] },
] as unknown as AdminTrip[];

const BATCHES = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NV-101',
    startDate: '2099-01-10',
    endDate: '2099-01-11',
    priceInr: 3000,
    totalSeats: 20,
    bookedSeats: 0,
    reservedSeats: 0,
    blockedSeats: 0,
    status: 'OPEN',
  },
] as unknown as AdminBatch[];

const BASE_PREVIEW: BulkImportPreview = {
  batchId: 'batch-1',
  batchCode: 'NV-101',
  batchStatus: 'OPEN',
  batchOpen: true,
  totalRows: 2,
  validRows: 2,
  errorRows: 0,
  totalSeats: 3,
  seatsLeft: 20,
  fitsCapacity: true,
  hasWarnings: false,
  contentHash: 'a'.repeat(64),
  rows: [
    {
      rowNumber: 2,
      leadName: 'Anaswara',
      phone: '+919845011234',
      email: '',
      seats: 2,
      pickupPoint: 'Kozhikode',
      amountPaidInr: 1000,
      paymentMethod: 'UPI_DIRECT',
      notes: '',
      travellerNames: ['Meera'],
      errors: [],
      warnings: [],
    },
    {
      rowNumber: 3,
      leadName: 'Arjun',
      phone: '+919845055678',
      email: '',
      seats: 1,
      pickupPoint: '',
      amountPaidInr: 0,
      paymentMethod: 'CASH',
      notes: '',
      travellerNames: [],
      errors: [],
      warnings: [],
    },
  ],
};

function openDetails() {
  fireEvent.click(screen.getByText(/Import many bookings/i));
}

function uploadFile(name = 'students.csv') {
  const file = new File(['Name,Phone\nA,9845011234\n'], name, { type: 'text/csv' });
  fireEvent.change(screen.getByLabelText('Upload bookings file'), {
    target: { files: [file] },
  });
}

describe('BulkBookingImport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('masks phones and disables submit when errors exist or capacity fails', async () => {
    vi.mocked(previewImport).mockResolvedValueOnce({
      ...BASE_PREVIEW,
      validRows: 1,
      errorRows: 1,
      fitsCapacity: false,
      rows: [
        BASE_PREVIEW.rows[0],
        {
          ...BASE_PREVIEW.rows[1],
          errors: [{ field: 'phone', message: 'Enter a valid phone number.' }],
        },
      ],
    });

    render(
      <BulkBookingImport batches={BATCHES} trips={TRIPS} getToken={async () => 'tok'} />,
    );
    openDetails();
    uploadFile();

    expect((await screen.findAllByText('••••••1234')).length).toBeGreaterThan(0);
    expect(screen.queryByText('+919845011234')).not.toBeInTheDocument();
    expect(screen.getAllByText('Enter a valid phone number.').length).toBeGreaterThan(0);
    expect(screen.getByText('✗ No')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: /Create 1 booking/i });
    expect(button).toBeDisabled();
  });

  it('requires duplicate confirmation checkbox before creating bookings and shows links', async () => {
    vi.mocked(previewImport).mockResolvedValueOnce({
      ...BASE_PREVIEW,
      hasWarnings: true,
      rows: [
        { ...BASE_PREVIEW.rows[0], warnings: ['Same phone appears on rows 2, 3'] },
        { ...BASE_PREVIEW.rows[1], warnings: ['Same phone appears on rows 2, 3'] },
      ],
    });
    vi.mocked(commitImport).mockResolvedValueOnce({
      replayed: false,
      totalSeats: 3,
      created: [
        { rowNumber: 2, bookingId: 'bk-1', publicReference: 'RE-1001', seatCount: 2 },
        { rowNumber: 3, bookingId: 'bk-2', publicReference: 'RE-1002', seatCount: 1 },
      ],
    });

    render(
      <BulkBookingImport batches={BATCHES} trips={TRIPS} getToken={async () => 'tok'} />,
    );
    openDetails();
    uploadFile();

    const checkbox = await screen.findByLabelText(/I reviewed the possible duplicates/i);
    const submit = screen.getByRole('button', { name: /Create 2 bookings/i });
    expect(submit).toBeDisabled();

    fireEvent.click(checkbox);
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    await waitFor(() => expect(commitImport).toHaveBeenCalledTimes(1));
    expect(vi.mocked(commitImport).mock.calls[0][1].confirmDuplicates).toBe(true);

    const link = await screen.findByRole('link', { name: 'RE-1001' });
    expect(link).toHaveAttribute('href', '?tab=bookings&booking=bk-1');
    expect(screen.getByRole('link', { name: 'RE-1002' })).toHaveAttribute(
      'href',
      '?tab=bookings&booking=bk-2',
    );
  });

  it('shows Already imported earlier when replayed and reuses payload on retry', async () => {
    vi.mocked(previewImport).mockResolvedValueOnce(BASE_PREVIEW);
    vi.mocked(commitImport)
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({
        replayed: true,
        totalSeats: 3,
        created: [
          { rowNumber: 2, bookingId: 'bk-1', publicReference: 'RE-1001', seatCount: 2 },
        ],
      });

    render(
      <BulkBookingImport batches={BATCHES} trips={TRIPS} getToken={async () => 'tok'} />,
    );
    openDetails();
    uploadFile();

    const submit = await screen.findByRole('button', { name: /Create 2 bookings/i });
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent('Network error');

    fireEvent.click(submit);
    expect(await screen.findByText('Already imported earlier')).toBeInTheDocument();
    expect(vi.mocked(commitImport).mock.calls[0][1]).toBe(
      vi.mocked(commitImport).mock.calls[1][1],
    );
  });
});
