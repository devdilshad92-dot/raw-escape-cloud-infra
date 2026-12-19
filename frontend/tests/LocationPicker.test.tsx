import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocationPicker } from '../src/components/admin/locations/LocationPicker';
import type { LocationSummary } from '../src/types/locations';

const ID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ID_DEST = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makePlace(id: string, name: string, overrides: Partial<LocationSummary> = {}): LocationSummary {
  return {
    id,
    name,
    altNames: [],
    types: ['PEAK'],
    parentId: null,
    parentName: null,
    country: 'Test Country',
    countryCode: 'TC',
    state: 'Test State',
    districts: ['Test District'],
    region: null,
    town: null,
    latitude: null,
    longitude: null,
    elevationM: 500,
    timezone: null,
    status: 'VERIFIED',
    isPublic: true,
    isArchived: false,
    mapUrl: null,
    missing: [],
    tripCount: 0,
    updatedAt: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LocationPicker', () => {
  it('supports keyboard pick, prevents outer form submit on Enter, and closes only list on Escape', async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const onChange = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({
          items: [makePlace(ID_1, 'Test Summit'), makePlace(ID_2, 'Test Ridge')],
          total: 2,
          page: 1,
          pageSize: 20,
        }),
      ),
    );

    function Harness() {
      const [val, setVal] = useState<string | null>(null);
      return (
        <form onSubmit={onSubmit}>
          <LocationPicker
            label="Library place (optional)"
            value={val}
            onChange={(place) => {
              onChange(place);
              setVal(place?.id ?? null);
            }}
            getToken={async () => 'token'}
          />
        </form>
      );
    }

    render(<Harness />);

    const input = screen.getByRole('combobox', { name: 'Library place (optional)' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Test' } });

    await screen.findByRole('option', { name: /Test Summit/ });

    // Enter with no active option must not submit outer form
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();

    // ArrowDown twice selects second item, Enter picks it without submitting
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: ID_2, name: 'Test Ridge' }));
    expect(onSubmit).not.toHaveBeenCalled();

    // Reopen and Escape closes the list only
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const nextInput = await screen.findByRole('combobox');
    expect(nextInput).toHaveAttribute('aria-expanded', 'true');
    const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    nextInput.dispatchEvent(escapeEvent);
    await waitFor(() => expect(nextInput).toHaveAttribute('aria-expanded', 'false'));
  });

  it('ignores stale search responses', async () => {
    const resolvers: Array<(res: Response) => void> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolvers.push(resolve);
          }),
      ),
    );

    render(
      <LocationPicker
        label="Place"
        value={null}
        onChange={vi.fn()}
        getToken={async () => 'token'}
      />,
    );

    const input = screen.getByRole('combobox', { name: 'Place' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'First' } });
    await waitFor(() => expect(resolvers.length).toBe(1), { timeout: 1000 });

    fireEvent.change(input, { target: { value: 'Second' } });
    await waitFor(() => expect(resolvers.length).toBe(2), { timeout: 1000 });

    // Resolve the second response first, then the stale first response
    resolvers[1](json({ items: [makePlace(ID_2, 'Fresh Match')], total: 1, page: 1, pageSize: 20 }));
    await screen.findByRole('option', { name: /Fresh Match/ });

    resolvers[0](json({ items: [makePlace(ID_1, 'Stale Match')], total: 1, page: 1, pageSize: 20 }));
    await new Promise((r) => setTimeout(r, 30));

    expect(screen.getByRole('option', { name: /Fresh Match/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Stale Match/ })).toBeNull();
  });

  it('shows private place message on 404 and allows clearing', async () => {
    const onChange = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: { code: 'not_found', message: 'Place was not found.' } }, 404)),
    );

    render(
      <LocationPicker
        label="Place"
        value={ID_1}
        onChange={onChange}
        getToken={async () => 'token'}
      />,
    );

    expect(await screen.findByText('A private place is linked.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('cascades area browser selections and clears lower levels', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/facets')) {
          return json({
            countries: ['Country A', 'Country B'],
            states: ['State A'],
            districts: ['District A'],
          });
        }
        if (url.includes('relatedTo=')) {
          return json({ items: [], total: 0, page: 1, pageSize: 100 });
        }
        return json({
          items: [makePlace(ID_DEST, 'Test Destination', { types: ['DESTINATION'] })],
          total: 1,
          page: 1,
          pageSize: 100,
        });
      }),
    );

    render(
      <LocationPicker
        label="Place"
        value={null}
        onChange={vi.fn()}
        getToken={async () => 'token'}
        cascade
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Browse by area' }));
    const country = await screen.findByLabelText('Browse country');
    const state = screen.getByLabelText('Browse state');
    const district = screen.getByLabelText('Browse district');
    const destination = screen.getByLabelText('Browse destination');

    expect(state).toBeDisabled();
    expect(district).toBeDisabled();
    expect(destination).toBeDisabled();

    await waitFor(() => expect(country.querySelectorAll('option').length).toBeGreaterThan(1));
    fireEvent.change(country, { target: { value: 'Country A' } });
    await waitFor(() => expect(state).not.toBeDisabled());
    fireEvent.change(state, { target: { value: 'State A' } });
    await waitFor(() => expect(district).not.toBeDisabled());
    fireEvent.change(district, { target: { value: 'District A' } });
    await waitFor(() =>
      expect(destination.querySelectorAll('option').length).toBeGreaterThan(1),
    );
    fireEvent.change(destination, { target: { value: ID_DEST } });
    expect(destination).toHaveValue(ID_DEST);

    // Changing country clears everything below
    fireEvent.change(country, { target: { value: 'Country B' } });
    expect(state).toHaveValue('');
    expect(district).toHaveValue('');
    expect(destination).toHaveValue('');
    expect(destination).toBeDisabled();
  });
});
