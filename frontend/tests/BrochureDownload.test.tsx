import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BrochureDownload } from '../src/components/destinations/BrochureDownload';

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
});
