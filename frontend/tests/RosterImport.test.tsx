import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RosterImport } from '../src/components/admin/RosterImport';
import { parseRoster } from '../src/utils/rosterCsv';

it('preserves quoted names and checks remaining capacity before applying', async () => {
  const apply = vi.fn();
  render(<RosterImport max={2} onApply={apply} />);
  const text = async () => '\uFEFFfullName\r\n"Guest, A"\r\nGuest B\r\n';
  fireEvent.change(screen.getByLabelText(/Import co-travellers/), {
    target: { files: [{ text, size: 50 }] },
  });
  const confirm = await screen.findByRole('button', { name: /Apply roster · 3 seats/ });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(apply).toHaveBeenCalledWith(['Guest, A', 'Guest B']);
  expect(() => parseRoster('fullName\nGuest A\nGuest B', 1)).toThrow(/up to 1/);
});

it.each(['name\nGuest', 'fullName\n', 'fullName\nA,B', 'fullName\n"Invalid', 'fullName\nAA\n\nBB'])(
  'rejects malformed or empty CSV %s',
  csv => expect(() => parseRoster(csv, 5)).toThrow(),
);
