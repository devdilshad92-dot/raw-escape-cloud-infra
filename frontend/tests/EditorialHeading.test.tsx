import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EditorialHeading } from '../src/components/common/EditorialHeading';

describe('EditorialHeading', () => {
  it('keeps the full accessible name and italicises the last word', () => {
    render(<EditorialHeading id="h" eyebrow="Departures" text="Upcoming Batches" />);
    const heading = screen.getByRole('heading', { name: 'Upcoming Batches' });
    expect(heading.querySelector('em')).toHaveTextContent('Batches');
    expect(screen.getByText('Departures')).toBeInTheDocument();
  });

  it('emphasises a single-word heading and omits a missing eyebrow', () => {
    const { container } = render(<EditorialHeading id="h" text="Moments" />);
    expect(screen.getByRole('heading', { name: 'Moments' }).querySelector('em')).toHaveTextContent(
      'Moments',
    );
    expect(container.querySelectorAll('p')).toHaveLength(0);
  });
});
