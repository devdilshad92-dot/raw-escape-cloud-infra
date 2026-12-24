import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EnquiryToRevenuePanel } from '../src/components/admin/analytics/EnquiryToRevenuePanel';
import type { AnalyticsAttribution } from '../src/types/analyticsAutomation';

const DATA: AnalyticsAttribution = {
  windowDays: 90,
  rows: [
    {
      source: 'INSTAGRAM',
      enquiries: 12,
      people: 11,
      brochureOpened: 9,
      quoted: 8,
      quoteOpened: 6,
      quoteAccepted: 3,
      booked: 2,
      seats: 224,
      netCollectionsPaise: 65000000,
    },
  ],
  unknownBookings: 1,
  unknownSeats: 2,
  unknownNetCollectionsPaise: 300000,
  brochureDownloads: 40,
};

describe('EnquiryToRevenuePanel', () => {
  it('shows each step, unknown origins and downloads kept apart from customers', () => {
    render(<EnquiryToRevenuePanel data={DATA} />);
    const row = within(screen.getByRole('listitem', { name: 'Instagram' }));
    expect(row.getByText('11 phone numbers')).toBeInTheDocument();
    expect(row.getByText('224')).toBeInTheDocument();
    expect(row.getByText('₹6,50,000 received')).toBeInTheDocument();
    expect(screen.getByText(/had no enquiry recorded/)).toHaveTextContent(
      'Unknown origin: 1 booking (2 seats, ₹3,000 received) had no enquiry recorded.',
    );
    expect(screen.getByText(/40 brochure downloads from the website/)).toHaveTextContent(
      'within 90 days',
    );
  });

  it('hides money from roles that cannot see it and explains an empty range', () => {
    const { rerender } = render(
      <EnquiryToRevenuePanel
        data={{
          ...DATA,
          rows: [{ ...DATA.rows[0], netCollectionsPaise: null }],
          unknownNetCollectionsPaise: null,
        }}
      />,
    );
    expect(screen.queryByText(/₹/)).not.toBeInTheDocument();
    rerender(<EnquiryToRevenuePanel data={{ ...DATA, rows: [], unknownBookings: 0 }} />);
    expect(screen.getByText('No enquiries in this range.')).toBeInTheDocument();
  });
});
