import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrochureCustomerPreview } from '../src/components/admin/brochureStudio/BrochureCustomerPreview';
import {
  downloadAdminBrochure,
  fetchAdminBrochurePreview,
  fetchPublicBrochure,
} from '../src/services/brochureApi';
import type { AdminSettingsPayload, AdminTrip } from '../src/types/admin';
import { saveBlob } from '../src/utils/download';

vi.mock('../src/components/admin/LivePreviewFrame', () => ({
  LivePreviewFrame: ({
    title,
    width,
    height,
    children,
  }: {
    title: string;
    width: number | '100%';
    height: number;
    children: ReactNode;
  }) => (
    <div
      data-testid="mock-live-preview-frame"
      aria-label={title}
      data-width={String(width)}
      data-height={String(height)}
      style={{ width, height }}
    >
      {children}
    </div>
  ),
}));

vi.mock('../src/services/brochureApi', () => ({
  fetchAdminBrochurePreview: vi.fn(),
  downloadAdminBrochure: vi.fn(),
  fetchPublicBrochure: vi.fn(),
}));

vi.mock('../src/utils/download', () => ({
  saveBlob: vi.fn(),
}));

const mockedFetchPreview = vi.mocked(fetchAdminBrochurePreview);
const mockedDownloadAdmin = vi.mocked(downloadAdminBrochure);
const mockedFetchPublic = vi.mocked(fetchPublicBrochure);
const mockedSaveBlob = vi.mocked(saveBlob);

const getToken = () => Promise.resolve('tok');

const PUBLISHED_TRIP: AdminTrip = {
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
};

const DRAFT_TRIP: AdminTrip = {
  ...PUBLISHED_TRIP,
  id: 'trip-draft',
  slug: 'draft-trek',
  title: 'Draft Trek',
  isPublished: false,
};

const BASE_DRAFT = {
  brochureSectionEnabled: true,
  featuredBrochureTemplate: 'EMERALD_EXPEDITION',
  featuredBrochureBadgeLabel: 'Top Pick',
  brochurePickerTemplates: ['EMERALD_EXPEDITION', 'DESERT_ROYAL'],
  brochureSectionCopy: {
    heading: 'Plan your trek',
    description: 'Full guide for {trip}.',
    downloadLabel: 'Grab PDF',
    tripDesignLabel: 'Trip default',
    eyebrow: 'Editions',
    alternativesLabel: null,
    viewAllLabel: null,
    notice: null,
  },
  brochurePresentation: {
    displayMode: 'RECOMMENDED_PLUS_ALTERNATIVES',
    alternativesCount: 3,
    showEditionDescriptions: false,
  },
} as AdminSettingsPayload;

describe('BrochureCustomerPreview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFetchPreview.mockResolvedValue('<html><body>HTML Preview</body></html>');
    mockedDownloadAdmin.mockResolvedValue({
      blob: new Blob(['pdf'], { type: 'application/pdf' }),
      filename: 'netravathi-peak.pdf',
    });
  });

  it('renders the brochure section with draft wording and only published trips', () => {
    render(
      <BrochureCustomerPreview
        draft={BASE_DRAFT}
        trips={[DRAFT_TRIP, PUBLISHED_TRIP]}
        getToken={getToken}
      />,
    );

    const select = screen.getByLabelText('Preview trip');
    expect(within(select).getByRole('option', { name: 'Netravathi Peak Trek' })).toBeInTheDocument();
    expect(within(select).queryByRole('option', { name: 'Draft Trek' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Plan your trek' })).toBeInTheDocument();
    expect(screen.getByText('Full guide for Netravathi Peak Trek.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Grab PDF' })).toBeInTheDocument();
  });

  it('updates the preview immediately when the draft changes', () => {
    const { rerender } = render(
      <BrochureCustomerPreview draft={BASE_DRAFT} trips={[PUBLISHED_TRIP]} getToken={getToken} />,
    );
    expect(screen.getByRole('heading', { name: 'Plan your trek' })).toBeInTheDocument();

    rerender(
      <BrochureCustomerPreview
        draft={{
          ...BASE_DRAFT,
          brochureSectionCopy: {
            ...BASE_DRAFT.brochureSectionCopy!,
            heading: 'Download the field guide',
          },
        }}
        trips={[PUBLISHED_TRIP]}
        getToken={getToken}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Download the field guide' })).toBeInTheDocument();
  });

  it('changes the live preview frame width when width toggle buttons are clicked', () => {
    render(
      <BrochureCustomerPreview draft={BASE_DRAFT} trips={[PUBLISHED_TRIP]} getToken={getToken} />,
    );

    const frame = screen.getByTestId('mock-live-preview-frame');
    expect(frame).toHaveAttribute('data-width', '390');

    for (const [label, expected] of [
      ['Small phone 360', '360'],
      ['Large phone 430', '430'],
      ['Tablet 768', '768'],
      ['Desktop 1280', '1280'],
    ] as const) {
      const btn = screen.getByRole('radio', { name: label });
      fireEvent.click(btn);
      expect(btn).toHaveAttribute('aria-checked', 'true');
      expect(frame).toHaveAttribute('data-width', expected);
    }
  });

  it('shows the hidden placeholder when brochureSectionEnabled is false', () => {
    render(
      <BrochureCustomerPreview
        draft={{ ...BASE_DRAFT, brochureSectionEnabled: false }}
        trips={[PUBLISHED_TRIP]}
        getToken={getToken}
      />,
    );

    expect(
      screen.getByText('The brochure section is hidden on trip pages.'),
    ).toBeInTheDocument();
  });

  it('opens the HTML preview dialog with the right template and never calls fetchPublicBrochure', async () => {
    render(
      <BrochureCustomerPreview draft={BASE_DRAFT} trips={[PUBLISHED_TRIP]} getToken={getToken} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Desert Royal' }));
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: 'Preview Desert Royal' })).toBeInTheDocument(),
    );
    expect(mockedFetchPreview).toHaveBeenCalledWith(
      'tok',
      'trip-1',
      { template: 'desert_royal' },
      expect.any(AbortSignal),
    );
    expect(mockedFetchPublic).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trip default' }));
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: 'Preview Trip default' })).toBeInTheDocument(),
    );
    expect(mockedFetchPreview).toHaveBeenLastCalledWith(
      'tok',
      'trip-1',
      {},
      expect.any(AbortSignal),
    );
    expect(mockedFetchPublic).not.toHaveBeenCalled();
  });

  it('downloads the real Top Pick PDF through downloadAdminBrochure and shows errors', async () => {
    render(
      <BrochureCustomerPreview draft={BASE_DRAFT} trips={[PUBLISHED_TRIP]} getToken={getToken} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Preview PDF' }));
    await waitFor(() => expect(mockedSaveBlob).toHaveBeenCalledTimes(1));
    expect(mockedDownloadAdmin).toHaveBeenCalledWith('tok', 'trip-1', {
      template: 'emerald_expedition',
    });

    mockedDownloadAdmin.mockRejectedValueOnce(new Error('PDF service offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Preview PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('PDF service offline');
  });

  it('shows the empty state when there are no published trips', () => {
    render(
      <BrochureCustomerPreview draft={BASE_DRAFT} trips={[DRAFT_TRIP]} getToken={getToken} />,
    );

    expect(
      screen.getByText('Publish a trip to preview the brochure section.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Preview PDF' })).not.toBeInTheDocument();
  });
});
