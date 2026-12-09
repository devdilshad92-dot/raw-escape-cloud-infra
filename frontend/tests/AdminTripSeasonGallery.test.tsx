import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import type { AdminTrip } from '../src/types/admin';

const TRIP: AdminTrip = {
  id: 'trip-1',
  slug: 'kedarkantha',
  title: 'Kedarkantha',
  locationSummary: 'Uttarakhand',
  durationLabel: '6D/5N',
  difficulty: 'Moderate',
  shortDescription: null,
  description: null,
  basePriceInr: 9999,
  originalPriceInr: null,
  coverImageUrl: 'https://cdn.example.com/cover.jpg',
  coverImageAlt: 'Cover',
  galleryImages: [
    { url: 'https://cdn.example.com/a.jpg', alt: 'Ridge', caption: null },
    { url: 'https://cdn.example.com/b.jpg', alt: 'Camp', caption: 'Day 2' },
  ],
  categoryIds: [],
  isFeatured: false,
  isPublished: false,
  availabilityStatus: 'ACTIVE',
  createdAt: '2026-12-08T10:00:00Z',
  updatedAt: '2026-12-08T10:00:00Z',
};

function mockPatch() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/uploads/carousel-image')) {
      return new Response(
        JSON.stringify({ url: '/media/carousel/new.webp', width: 1920, height: 1280, sizeBytes: 900 }),
        { status: 201 },
      );
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(JSON.stringify({ ...TRIP, ...body }), { status: 200 });
  });
}

function patchBody(spy: ReturnType<typeof mockPatch>): Record<string, unknown> {
  const call = spy.mock.calls.find(([, init]) => init?.method === 'PATCH');
  return JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
}

function renderCatalog(onTripsChange = vi.fn()) {
  render(
    <AdminCatalogSection
      categories={[]}
      trips={[TRIP]}
      canManageCategories
      canManageTrips
      getToken={async () => 'token'}
      onCategoriesChange={vi.fn()}
      onTripsChange={onTripsChange}
    />,
  );
  return onTripsChange;
}

afterEach(() => vi.restoreAllMocks());

describe('Trips editor: off-season, gallery and live card preview', () => {
  it('switches availability straight from the trip row', async () => {
    const spy = mockPatch();
    const onTripsChange = renderCatalog();
    fireEvent.change(screen.getByLabelText('Availability for "Kedarkantha"'), {
      target: { value: 'SEASONALLY_CLOSED' },
    });
    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    expect(patchBody(spy)).toEqual({ availabilityStatus: 'SEASONALLY_CLOSED' });
    expect(screen.getByText(/now seasonally closed/)).toBeInTheDocument();
  });

  it('previews unsaved off-season edits on the storefront card and saves them', async () => {
    const spy = mockPatch();
    const onTripsChange = renderCatalog();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    fireEvent.change(screen.getByLabelText('Availability'), { target: { value: 'SEASONALLY_CLOSED' } });
    fireEvent.change(screen.getByLabelText(/Reopening label/), {
      target: { value: '  Reopens October 2027 ' },
    });
    const preview = screen.getByTestId('trip-card-preview');
    expect(within(preview).getByTestId('season-closed-badge')).toHaveTextContent('Reopens October 2027');

    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));
    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    expect(patchBody(spy)).toMatchObject({
      availabilityStatus: 'SEASONALLY_CLOSED',
      reopensLabel: 'Reopens October 2027',
      seasonalNotice: null,
    });
  });

  it('reorders, removes and uploads gallery photos, then saves the list in order', async () => {
    const spy = mockPatch();
    const onTripsChange = renderCatalog();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const gallery = screen.getByTestId('trip-gallery-editor');

    fireEvent.click(within(gallery).getByRole('button', { name: 'Move photo 2 up' }));
    expect(within(gallery).getByLabelText('Photo 1 alt text')).toHaveValue('Camp');

    const file = new File(['x'], 'summit.jpg', { type: 'image/jpeg' });
    await act(async () => {
      fireEvent.drop(within(gallery).getByTestId('carousel-dropzone'), { dataTransfer: { files: [file] } });
    });
    expect(await within(gallery).findByLabelText('Photo 3 alt text')).toHaveValue('Kedarkantha');

    fireEvent.click(within(gallery).getByRole('button', { name: 'Remove photo 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    expect(patchBody(spy).galleryImages).toEqual([
      { url: 'https://cdn.example.com/b.jpg', alt: 'Camp', caption: 'Day 2' },
      { url: '/media/carousel/new.webp', alt: 'Kedarkantha', caption: null },
    ]);
  });
});
