import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrochureDownload } from '../src/components/destinations/BrochureDownload';
import { fetchPublicBrochure } from '../src/services/brochureApi';
import { saveBlob } from '../src/utils/download';

vi.mock('../src/services/brochureApi', () => ({
  fetchPublicBrochure: vi.fn(),
}));
vi.mock('../src/utils/download', () => ({
  saveBlob: vi.fn(),
}));

const mockedFetchPublicBrochure = vi.mocked(fetchPublicBrochure);
const mockedSaveBlob = vi.mocked(saveBlob);

beforeEach(() => {
  mockedFetchPublicBrochure.mockReset();
  mockedSaveBlob.mockReset();
});

describe('BrochureDownload section settings', () => {
  it('renders default wording and hides Raw Escape Signature until featured', () => {
    render(<BrochureDownload slug="kedarkantha" tripTitle="Kedarkantha Trek" />);

    expect(screen.getByRole('heading', { name: 'Trip Brochure' })).toBeInTheDocument();
    expect(
      screen.getByText(/A print-ready PDF of Kedarkantha Trek with the itinerary/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download Luxury Brochure (PDF)' })).toBeEnabled();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(11);
    expect(radios[0].closest('label')).toHaveTextContent('Signature edition');
    expect(screen.queryByLabelText(/Raw Escape Signature/)).not.toBeInTheDocument();
  });

  it('hides the entire section when enabled is false', () => {
    const { container } = render(
      <BrochureDownload slug="kedarkantha" tripTitle="Kedarkantha Trek" enabled={false} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('uses custom picker order, skips unknown themes, and moves featured first if present', () => {
    render(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        featuredTemplate="NOMAD_JOURNAL"
        pickerTemplates={['DESERT_ROYAL', 'UNKNOWN_THEME', 'NOMAD_JOURNAL', 'ALPINE_SNOW']}
      />,
    );
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => (r as HTMLInputElement).value)).toEqual([
      'signature',
      'nomad_journal',
      'desert_royal',
      'alpine_snow',
    ]);
  });

  it('does not add featured edition when omitted from a custom picker list', () => {
    render(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        featuredTemplate="NOMAD_JOURNAL"
        pickerTemplates={['DESERT_ROYAL']}
      />,
    );
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => (r as HTMLInputElement).value)).toEqual(['signature', 'desert_royal']);
  });

  it('applies custom copy with {trip} replacement and keeps Made for this trip when signature is featured', () => {
    const { rerender } = render(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        copy={{
          heading: 'Grab the PDF',
          description: 'Full plan for {trip}.',
          downloadLabel: 'Save PDF',
          tripDesignLabel: 'Our default look',
        }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Grab the PDF' })).toBeInTheDocument();
    expect(screen.getByText('Full plan for Kedarkantha Trek.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save PDF' })).toBeEnabled();
    expect(screen.getAllByRole('radio')[0].closest('label')).toHaveTextContent('Our default look');

    rerender(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        featuredTemplate="SIGNATURE_EDITORIAL"
        copy={{ tripDesignLabel: 'Our default look' }}
      />,
    );
    expect(screen.getAllByRole('radio')[0].closest('label')).toHaveTextContent('Made for this trip');
  });

  it('uses the darker swatch colour for Midnight Expedition and keeps dark ink for light editions', () => {
    render(<BrochureDownload slug="kedarkantha" tripTitle="Kedarkantha Trek" />);

    const midnightLabel = screen.getByLabelText('Midnight Expedition').closest('label')!;
    const midnightSwatch = within(midnightLabel).getByText('', { selector: 'span[aria-hidden="true"]' });
    expect(midnightSwatch).toHaveStyle({ background: '#111517' });

    const emeraldLabel = screen.getByLabelText('Emerald Expedition').closest('label')!;
    const emeraldSwatch = within(emeraldLabel).getByText('', { selector: 'span[aria-hidden="true"]' });
    expect(emeraldSwatch).toHaveStyle({ background: '#143326' });
  });

  it('renders optional eyebrow and notice only when non-empty', () => {
    const { rerender } = render(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        copy={{ eyebrow: '   ', notice: '' }}
      />,
    );
    expect(screen.queryByText('Curated editions')).not.toBeInTheDocument();
    expect(screen.queryByText('Prices match live departures.')).not.toBeInTheDocument();

    rerender(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        copy={{ eyebrow: 'Curated editions', notice: 'Prices match live departures.' }}
      />,
    );
    expect(screen.getByText('Curated editions')).toBeInTheDocument();
    expect(screen.getByText('Prices match live departures.')).toBeInTheDocument();
  });

  it('renders recommended + alternatives with trip design first, disclosure, and direct download', async () => {
    let resolveDownload!: (value: { blob: Blob; filename: string }) => void;
    mockedFetchPublicBrochure.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDownload = resolve;
        }),
    );

    render(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        featuredTemplate="NOMAD_JOURNAL"
        pickerTemplates={['DESERT_ROYAL', 'NOMAD_JOURNAL', 'ALPINE_SNOW', 'COASTAL_MONSOON']}
        copy={{
          alternativesLabel: 'Try another edition',
          viewAllLabel: 'Show more styles',
          tripDesignLabel: 'Trip default',
        }}
        presentation={{
          displayMode: 'RECOMMENDED_PLUS_ALTERNATIVES',
          alternativesCount: 2,
          showEditionDescriptions: false,
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Nomad Journal' })).toBeInTheDocument();
    expect(screen.getByTestId('top-pick-badge')).toHaveTextContent('Top Pick');
    expect(screen.getByRole('heading', { name: 'Try another edition' })).toBeInTheDocument();

    // First 2 alternatives are trip design followed by Desert Royal; remaining are hidden until disclosed.
    expect(screen.getByRole('button', { name: 'Trip default' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Desert Royal' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Alpine Snow' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Coastal Monsoon' })).not.toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: 'Show more styles' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('Show fewer editions');
    expect(screen.getByRole('button', { name: 'Alpine Snow' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Coastal Monsoon' })).toBeVisible();

    // One-tap alternative downloads its edition and shows per-button busy state.
    const desertBtn = screen.getByRole('button', { name: 'Desert Royal' });
    fireEvent.click(desertBtn);
    expect(mockedFetchPublicBrochure).toHaveBeenCalledWith(
      'kedarkantha',
      'desert_royal',
      'alternative',
    );
    expect(desertBtn).toHaveTextContent('Preparing brochure…');
    expect(screen.getByRole('button', { name: 'Download Luxury Brochure (PDF)' })).toBeDisabled();

    resolveDownload({ blob: new Blob(['pdf']), filename: 'kedarkantha.pdf' });
    await waitFor(() => {
      expect(mockedSaveBlob).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('button', { name: 'Desert Royal' })).toBeEnabled();

    // Expanded edition sends "expanded", and featured button sends "featured".
    mockedFetchPublicBrochure.mockResolvedValue({
      blob: new Blob(['pdf']),
      filename: 'kedarkantha.pdf',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Alpine Snow' }));
    expect(mockedFetchPublicBrochure).toHaveBeenLastCalledWith(
      'kedarkantha',
      'alpine_snow',
      'expanded',
    );
    await waitFor(() => expect(mockedSaveBlob).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Download Luxury Brochure (PDF)' }));
    expect(mockedFetchPublicBrochure).toHaveBeenLastCalledWith(
      'kedarkantha',
      'nomad_journal',
      'featured',
    );
    await waitFor(() => expect(mockedSaveBlob).toHaveBeenCalledTimes(3));
  });

  it('passes selector source when downloading from ALL mode', async () => {
    mockedFetchPublicBrochure.mockResolvedValueOnce({
      blob: new Blob(['pdf']),
      filename: 'kedarkantha.pdf',
    });

    render(<BrochureDownload slug="kedarkantha" tripTitle="Kedarkantha Trek" />);
    fireEvent.click(screen.getByRole('button', { name: 'Download Luxury Brochure (PDF)' }));
    expect(mockedFetchPublicBrochure).toHaveBeenCalledWith('kedarkantha', null, 'selector');
    await waitFor(() => expect(mockedSaveBlob).toHaveBeenCalledTimes(1));
  });

  it('falls back to trip design without badge when Top Pick is not offered, and hides empty disclosure', () => {
    render(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        featuredTemplate="NOMAD_JOURNAL"
        pickerTemplates={['DESERT_ROYAL']}
        copy={{ tripDesignLabel: 'Our default look' }}
        presentation={{
          displayMode: 'RECOMMENDED_PLUS_ALTERNATIVES',
          alternativesCount: 3,
          showEditionDescriptions: false,
        }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Our default look' })).toBeInTheDocument();
    expect(screen.queryByTestId('top-pick-badge')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Desert Royal' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'View all editions' })).not.toBeInTheDocument();
  });

  it('supports SINGLE mode with only the featured card and toggles edition descriptions', () => {
    const { rerender } = render(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        featuredTemplate="DESERT_ROYAL"
        pickerTemplates={['DESERT_ROYAL', 'ALPINE_SNOW']}
        presentation={{
          displayMode: 'SINGLE',
          alternativesCount: 3,
          showEditionDescriptions: false,
        }}
      />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByText(/Palace maroon/)).not.toBeInTheDocument();

    rerender(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        featuredTemplate="DESERT_ROYAL"
        pickerTemplates={['DESERT_ROYAL', 'ALPINE_SNOW']}
        presentation={{
          displayMode: 'RECOMMENDED_PLUS_ALTERNATIVES',
          alternativesCount: 3,
          showEditionDescriptions: true,
        }}
      />,
    );
    expect(screen.getByText(/Palace maroon/)).toBeInTheDocument();
    expect(screen.getByText(/Glacier navy/)).toBeInTheDocument();
  });

  it('calls onPreviewDownload instead of fetchPublicBrochure and shows a hidden placeholder when enabled is false', () => {
    const onPreviewDownload = vi.fn();
    const { rerender } = render(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        featuredTemplate="NOMAD_JOURNAL"
        pickerTemplates={['DESERT_ROYAL', 'NOMAD_JOURNAL']}
        presentation={{
          displayMode: 'RECOMMENDED_PLUS_ALTERNATIVES',
          alternativesCount: 3,
          showEditionDescriptions: false,
        }}
        onPreviewDownload={onPreviewDownload}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Download Luxury Brochure (PDF)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Signature edition' }));
    fireEvent.click(screen.getByRole('button', { name: 'Desert Royal' }));

    expect(onPreviewDownload).toHaveBeenNthCalledWith(1, 'nomad_journal');
    expect(onPreviewDownload).toHaveBeenNthCalledWith(2, null);
    expect(onPreviewDownload).toHaveBeenNthCalledWith(3, 'desert_royal');
    expect(mockedFetchPublicBrochure).not.toHaveBeenCalled();
    expect(screen.queryByText('Preparing brochure…')).not.toBeInTheDocument();

    rerender(
      <BrochureDownload
        slug="kedarkantha"
        tripTitle="Kedarkantha Trek"
        enabled={false}
        onPreviewDownload={onPreviewDownload}
      />,
    );
    expect(
      screen.getByText('The brochure section is hidden on trip pages.'),
    ).toBeInTheDocument();
  });
});
