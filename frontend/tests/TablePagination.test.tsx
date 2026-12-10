import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminBookingsSection } from '../src/components/admin/AdminBookingsSection';
import { AdminLeadsSection } from '../src/components/admin/AdminLeadsSection';
import { TablePagination } from '../src/components/admin/TablePagination';
import * as adminCmsApi from '../src/services/adminCmsApi';
import type { AdminBookingSummary, AdminLead } from '../src/types/admin';

vi.mock('../src/services/adminCmsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/adminCmsApi')>();
  return {
    ...actual,
    fetchAdminLeads: vi.fn(),
  };
});

function makeBookings(count: number): AdminBookingSummary[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `booking-${idx + 1}`,
    publicReference: `RE-BOOK-${String(idx + 1).padStart(3, '0')}`,
    batchId: 'batch-1',
    leadName: `Traveler ${idx + 1}`,
    leadEmail: `traveler${idx + 1}@example.com`,
    leadPhone: `9800000${String(idx + 1).padStart(3, '0')}`,
    seatCount: 1,
    totalAmountInr: 4999,
    paidAmountInr: 4999,
    balanceDueInr: 0,
    pickupPoint: 'Bengaluru',
    reservedUntil: null,
    confirmedAt: '2026-12-01T10:05:00Z',
    status: idx % 2 === 0 ? 'CONFIRMED' : 'CANCELLED',
    createdAt: '2026-12-01T10:00:00Z',
    bookingSource: 'WEBSITE',
  }));
}

function makeLeads(count: number): AdminLead[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `lead-${idx + 1}`,
    fullName: `Lead Person ${idx + 1}`,
    phone: `9810000${String(idx + 1).padStart(3, '0')}`,
    email: null,
    interestedTripSlug: 'netravathi-peak',
    preferredMonth: 12,
    groupSize: '2',
    sourceChannel: 'POPUP',
    sourcePage: '/',
    leadScore: 'HOT',
    status: 'NEW',
    agentNotes: null,
    googleSheetSyncedAt: null,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  }));
}

describe('TablePagination', () => {
  it('renders Showing X–Y of Z, rows-per-page options, and resets to page 1 on page size change', () => {
    const onPageChange = vi.fn();
    const onPageSizeChange = vi.fn();

    render(
      <TablePagination
        totalItems={45}
        currentPage={2}
        pageSize={20}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />,
    );

    expect(screen.getByText('Showing 21–40 of 45')).toBeInTheDocument();
    const select = screen.getByLabelText('Rows per page') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['10', '20', '25', '50', '100']);

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onPageChange).toHaveBeenCalledWith(3);

    fireEvent.change(select, { target: { value: '10' } });
    expect(onPageSizeChange).toHaveBeenCalledWith(10);
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it('paginates AdminBookingsSection and resets to page 1 when filters change', () => {
    render(
      <AdminBookingsSection
        bookings={makeBookings(25)}
        canUpdateStatus={false}
        canInitiateRefund={false}
        getToken={async () => 'token'}
        onBookingsChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Showing 1–15 of 25')).toBeInTheDocument();
    expect(screen.getByText('RE-BOOK-001')).toBeInTheDocument();
    expect(screen.queryByText('RE-BOOK-016')).not.toBeInTheDocument();

    const rowsSelect = screen.getByLabelText('Rows per page') as HTMLSelectElement;
    expect(Array.from(rowsSelect.options).map((o) => o.value)).toEqual(['15', '30', '50', '100']);

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Showing 16–25 of 25')).toBeInTheDocument();
    expect(screen.getByText('RE-BOOK-016')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter bookings by status'), {
      target: { value: 'CONFIRMED' },
    });
    expect(screen.getByText('Showing 1–13 of 13')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter bookings by status'), {
      target: { value: 'ALL' },
    });
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(screen.getByText('Showing 16–25 of 25')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search bookings'), {
      target: { value: 'RE-BOOK-001' },
    });
    expect(screen.getByText('Showing 1–1 of 1')).toBeInTheDocument();
  });

  it('paginates AdminLeadsSection and resets to page 1 on filter change', async () => {
    vi.mocked(adminCmsApi.fetchAdminLeads).mockResolvedValue(makeLeads(24));

    render(<AdminLeadsSection getToken={async () => 'token'} />);

    await waitFor(() => expect(screen.getByText('Showing 1–20 of 24')).toBeInTheDocument());
    expect(screen.getByText('Lead Person 1')).toBeInTheDocument();
    expect(screen.queryByText('Lead Person 21')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Showing 21–24 of 24')).toBeInTheDocument();
    expect(screen.getByText('Lead Person 21')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Warm' }));
    await waitFor(() => expect(screen.getByText('Showing 1–20 of 24')).toBeInTheDocument());
  });
});
