import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrochureAnalyticsPanel } from '../src/components/admin/brochureStudio/BrochureAnalyticsPanel';
import { fetchBrochureAnalytics } from '../src/services/brochureAnalyticsApi';
import type { AdminTrip } from '../src/types/admin';
import type { BrochureAnalyticsResponse } from '../src/types/brochureAnalytics';

vi.mock('../src/services/brochureAnalyticsApi', () => ({
  fetchBrochureAnalytics: vi.fn(),
}));

const mockedFetch = vi.mocked(fetchBrochureAnalytics);
const getToken = () => Promise.resolve('tok');

const TRIPS: AdminTrip[] = [
  {
    id: 'trip-1',
    slug: 'netravathi-peak',
    title: 'Netravathi Peak Trek',
    locationSummary: 'Chikmagalur',
    durationLabel: '2D/1N',
    difficulty: 'Moderate',
    shortDescription: null,
    description: null,
    basePriceInr: 2599,
    originalPriceInr: null,
    coverImageUrl: 'https://cdn.example.com/cover.jpg',
    coverImageAlt: 'Cover',
    categoryIds: [],
    isFeatured: false,
    isPublished: true,
    brochureTheme: 'COASTAL_MONSOON',
    brochureCoverLayout: 'FULL_BLEED',
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  },
];

const SAMPLE_DATA: BrochureAnalyticsResponse = {
  dateFrom: '2026-11-22',
  dateTo: '2026-12-21',
  total: 118,
  previousTotal: 100,
  byEdition: [
    { edition: 'DESERT_ROYAL', label: 'Desert Royal', downloads: 70, share: 59.3 },
    { edition: 'TRIP_DESIGN', label: 'Trip design (default)', downloads: 48, share: 40.7 },
  ],
  byTrip: [
    { tripId: 'trip-1', title: 'Netravathi Peak Trek', slug: 'netravathi-peak', downloads: 118 },
  ],
  bySource: [
    { source: 'featured', downloads: 65 },
    { source: 'alternative', downloads: 30 },
    { source: 'expanded', downloads: 10 },
    { source: 'selector', downloads: 8 },
    { source: 'direct', downloads: 5 },
  ],
  daily: [
    { day: '2026-12-20', downloads: 50 },
    { day: '2026-12-21', downloads: 68 },
  ],
  measurement: 'Counts successful PDF downloads.',
};

describe('BrochureAnalyticsPanel', () => {
  beforeEach(() => {
    mockedFetch.mockReset();
  });

  it('renders KPIs, word change, measurement notes, edition bars, and table toggle', async () => {
    mockedFetch.mockResolvedValueOnce(SAMPLE_DATA);

    render(<BrochureAnalyticsPanel trips={TRIPS} getToken={getToken} />);

    expect(
      screen.getByText(/Repeat downloads from the same browser within 5 minutes/),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('18% more than the previous 30 days')).toBeInTheDocument();
    });
    expect(screen.getAllByText('118').length).toBeGreaterThan(0);
    expect(
      screen.getByText('Placement affects choice: the featured edition gets the most prominent button.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Desert Royal').length).toBeGreaterThan(0);
    expect(screen.getAllByText('70 (59.3%)').length).toBeGreaterThan(0);

    // Toggle daily trend chart to accessible table
    fireEvent.click(screen.getByRole('button', { name: 'Show table' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show chart' })).toBeInTheDocument();
  });

  it('shows "no earlier data" when previous total is 0', async () => {
    mockedFetch.mockResolvedValueOnce({ ...SAMPLE_DATA, previousTotal: 0 });
    render(<BrochureAnalyticsPanel trips={TRIPS} getToken={getToken} />);

    await waitFor(() => {
      expect(screen.getByText('no earlier data')).toBeInTheDocument();
    });
  });

  it('renders empty state when total is zero', async () => {
    mockedFetch.mockResolvedValueOnce({
      ...SAMPLE_DATA,
      total: 0,
      previousTotal: 0,
      byEdition: [],
      byTrip: [],
      bySource: [],
      daily: [{ day: '2026-12-21', downloads: 0 }],
    });

    render(<BrochureAnalyticsPanel trips={TRIPS} getToken={getToken} />);

    await waitFor(() => {
      expect(screen.getByText('No brochure downloads in this period yet.')).toBeInTheDocument();
    });
  });

  it('shows error state and retries', async () => {
    mockedFetch.mockRejectedValueOnce(new Error('network down'));
    mockedFetch.mockResolvedValueOnce(SAMPLE_DATA);

    render(<BrochureAnalyticsPanel trips={TRIPS} getToken={getToken} />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Unable to load brochure analytics.');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByText('18% more than the previous 30 days')).toBeInTheDocument();
    });
    expect(mockedFetch).toHaveBeenCalledTimes(2);
  });

  it('refetches with selected trip, edition, and date preset', async () => {
    mockedFetch.mockResolvedValue(SAMPLE_DATA);

    render(<BrochureAnalyticsPanel trips={TRIPS} getToken={getToken} />);
    await waitFor(() => expect(mockedFetch).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText('Trip'), { target: { value: 'trip-1' } });
    await waitFor(() => {
      expect(mockedFetch).toHaveBeenLastCalledWith(
        'tok',
        expect.objectContaining({ tripId: 'trip-1' }),
        expect.any(AbortSignal),
      );
    });

    fireEvent.change(screen.getByLabelText('Edition'), { target: { value: 'DESERT_ROYAL' } });
    await waitFor(() => {
      expect(mockedFetch).toHaveBeenLastCalledWith(
        'tok',
        expect.objectContaining({ tripId: 'trip-1', edition: 'DESERT_ROYAL' }),
        expect.any(AbortSignal),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    await waitFor(() => {
      expect(mockedFetch).toHaveBeenCalledTimes(4);
    });
  });
});
