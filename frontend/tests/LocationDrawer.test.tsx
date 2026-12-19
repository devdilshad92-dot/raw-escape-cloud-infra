import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocationDrawer } from '../src/components/admin/locations/LocationDrawer';
import type { LocationDetail } from '../src/types/locations';

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';
const getToken = async () => 'token';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function detail(overrides: Partial<LocationDetail> = {}): LocationDetail {
  return {
    id: ID_A,
    name: 'Place A',
    altNames: [],
    types: ['PEAK'],
    parentId: null,
    parentName: null,
    country: null,
    countryCode: null,
    state: null,
    districts: [],
    region: null,
    town: null,
    latitude: null,
    longitude: null,
    elevationM: 0,
    timezone: null,
    status: 'REVIEW',
    isPublic: false,
    isArchived: false,
    mapUrl: null,
    missing: [],
    tripCount: 0,
    updatedAt: '2026-12-01T10:00:00Z',
    description: null,
    source: null,
    sourceReference: null,
    verifiedAt: null,
    verifiedByName: null,
    createdAt: '2026-12-01T10:00:00Z',
    related: [],
    children: [],
    ...overrides,
  };
}

function open(
  routes: (url: string, method: string) => Response | null,
  props: Partial<Parameters<typeof LocationDrawer>[0]> = {},
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const found = routes(url, init?.method ?? 'GET');
      if (found) return found;
      if (url.includes('/facets')) return json({ countries: [], states: [], districts: [] });
      if (url.endsWith('/usage')) return json({ trips: [] });
      return json({ items: [detail({ id: ID_B, name: 'Place B' })], total: 1, page: 1, pageSize: 20 });
    }),
  );
  const onClose = vi.fn();
  render(
    <LocationDrawer
      isOpen
      initialMode="view"
      locationId={ID_A}
      getToken={getToken}
      canManage
      canVerify={false}
      onClose={onClose}
      {...props}
    />,
  );
  return { onClose, dialog: screen.getByRole('dialog') };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('LocationDrawer', () => {
  it('closes only the picker list on the first Escape, then the drawer', async () => {
    const { onClose, dialog } = open(() => null, { initialMode: 'create', locationId: null });
    const picker = within(dialog).getByRole('combobox', { name: 'Parent place' });
    act(() => picker.focus());
    expect(picker).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(picker, { key: 'Escape' });
    expect(picker).toHaveAttribute('aria-expanded', 'false');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(picker, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not show the previous place when the next one fails to load', async () => {
    const { dialog } = open((url) => {
      if (url.endsWith(ID_A)) {
        return json(
          detail({
            children: [{ id: ID_B, name: 'Place B', types: ['LAKE'], isArchived: false }],
          }),
        );
      }
      if (url.endsWith(ID_B)) return json({ error: { code: 'x', message: 'Broken.' } }, 500);
      return null;
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: /Place B/ }));
    expect(await within(dialog).findByText('Broken.')).toBeInTheDocument();
    expect(within(dialog).queryByText('Place A')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(await within(dialog).findByRole('heading', { name: 'Place A' })).toBeInTheDocument();
  });

  it('keeps the saved message and leaves no extra Back step after an edit', async () => {
    const { dialog } = open((url) => (url.endsWith(ID_A) ? json(detail()) : null));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Edit' }));
    const town = await within(dialog).findByLabelText('Town');
    fireEvent.change(town, { target: { value: 'New Town' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await within(dialog).findByRole('button', { name: 'Archive' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('Changes saved.');
    expect(within(dialog).queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('refuses to save while a chosen related place is not added yet', async () => {
    const posts = vi.fn();
    const { dialog } = open(
      (_url, method) => {
        if (method === 'POST') posts();
        return null;
      },
      { initialMode: 'create', locationId: null },
    );
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Place C' } });
    fireEvent.click(within(dialog).getByLabelText('Peak'));
    // The dialog moves focus to its first button just after opening.
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
    const picker = within(dialog).getByRole('combobox', { name: 'Place to link' });
    act(() => picker.focus());
    fireEvent.change(picker, { target: { value: 'place' } });
    fireEvent.mouseDown(await within(dialog).findByRole('option', { name: /Place B/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save place' }));
    expect(within(dialog).getByText(/Press Add link to keep Place B/)).toBeInTheDocument();
    expect(posts).not.toHaveBeenCalled();
  });

  it('offers an existing match to the form that opened it', async () => {
    const onUse = vi.fn();
    const { dialog } = open((url) => (url.endsWith(ID_A) ? json(detail()) : null), { onUse });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Use this place' }));
    await waitFor(() => expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ id: ID_A })));
  });
});
