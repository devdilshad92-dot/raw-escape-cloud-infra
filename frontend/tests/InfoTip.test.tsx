import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FieldLabel, InfoTip } from '../src/components/admin/InfoTip';

describe('InfoTip', () => {
  it('toggles its explanation from the info button', () => {
    render(<InfoTip label="Region">Groups treks on the homepage.</InfoTip>);
    const button = screen.getByRole('button', { name: 'About Region' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Groups treks on the homepage.')).not.toBeInTheDocument();

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('note')).toHaveTextContent('Groups treks on the homepage.');

    fireEvent.click(button);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('closes on Escape and returns focus to the button', () => {
    render(<InfoTip label="Status">Batch status help.</InfoTip>);
    const button = screen.getByRole('button', { name: 'About Status' });
    fireEvent.click(button);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('closes on a click outside', () => {
    render(
      <div>
        <InfoTip label="Slug">Slug help.</InfoTip>
        <p>Elsewhere</p>
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'About Slug' }));
    fireEvent.pointerDown(screen.getByText('Elsewhere'));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });
});

describe('FieldLabel', () => {
  it('labels its control without adding the info button to the field name', () => {
    render(
      <div>
        <FieldLabel htmlFor="region" tip="Region help.">
          Region
        </FieldLabel>
        <input id="region" />
      </div>,
    );
    expect(screen.getByLabelText('Region')).toHaveAttribute('id', 'region');
    expect(screen.getByRole('button', { name: 'About Region' })).toBeInTheDocument();
  });
});
