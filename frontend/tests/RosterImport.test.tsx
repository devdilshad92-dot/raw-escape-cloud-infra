import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RosterImport } from '../src/components/admin/RosterImport';
import { parseRosterFile } from '../src/services/bulkImportApi';
import { parseRoster } from '../src/utils/rosterCsv';

vi.mock('../src/services/bulkImportApi', () => ({
  parseRosterFile: vi.fn(),
}));

it('preserves quoted names and checks remaining capacity before applying', async () => {
  const apply = vi.fn();
  render(<RosterImport max={2} onApply={apply} />);
  const text = async () => '\uFEFFfullName\r\n"Guest, A"\r\nGuest B\r\n';
  fireEvent.change(screen.getByLabelText(/Import co-travellers/), {
    target: { files: [{ name: 'roster.csv', text, size: 50 }] },
  });
  const confirm = await screen.findByRole('button', { name: /Apply roster · 3 seats/ });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(apply).toHaveBeenCalledWith(['Guest, A', 'Guest B']);
  expect(() => parseRoster('fullName\nGuest A\nGuest B', 1)).toThrow(/up to 1/);
});

it('parses xlsx files via backend endpoint and shows row errors', async () => {
  vi.mocked(parseRosterFile).mockResolvedValueOnce({
    names: ['Anaswara Ráj', 'മലയാളം പേര്'],
    errors: [{ rowNumber: 5, message: 'Row 5: name must be between 2 and 150 characters.' }],
  });
  const apply = vi.fn();
  const getToken = vi.fn(async () => 'tok');
  render(<RosterImport max={3} onApply={apply} getToken={getToken} />);
  const file = new File(['xlsx'], 'roster.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  fireEvent.change(screen.getByLabelText(/Import co-travellers/), {
    target: { files: [file] },
  });
  expect(await screen.findByText(/Row 5: name must be between 2 and 150/)).toBeInTheDocument();
  const confirm = await screen.findByRole('button', { name: /Apply roster · 3 seats/ });
  fireEvent.click(confirm);
  expect(parseRosterFile).toHaveBeenCalledWith('tok', file);
  expect(apply).toHaveBeenCalledWith(['Anaswara Ráj', 'മലയാളം പേര്']);
});

it.each(['name\nGuest', 'fullName\n', 'fullName\nA,B', 'fullName\n"Invalid', 'fullName\nAA\n\nBB'])(
  'rejects malformed or empty CSV %s',
  csv => expect(() => parseRoster(csv, 5)).toThrow(),
);
