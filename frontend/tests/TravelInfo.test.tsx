import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import type { AdminTrip } from '../src/types/admin';
import {
  toHowToReachPayload,
  toTravelNotesDraft,
  travelNotesToShow,
} from '../src/utils/travelInfo';

const TRIP: AdminTrip = {
  id: 'trip-1',
  slug: 'draft-trek',
  title: 'Draft Trek',
  locationSummary: 'Wayanad',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  howToReach: { bus: 'KSRTC to Kalpetta', train: null, air: null, road: null },
  cancellationPolicy: 'Full refund up to 7 days before.',
  shortDescription: null,
  description: null,
  basePriceInr: 2599,
  originalPriceInr: null,
  coverImageUrl: 'https://cdn.example.com/cover.jpg',
  coverImageAlt: 'Cover',
  categoryIds: [],
  isFeatured: false,
  // Unpublished: the form must prefill from the admin trip, not the public page.
  isPublished: false,
  createdAt: '2026-12-08T10:00:00Z',
  updatedAt: '2026-12-08T10:00:00Z',
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('travel info helpers', () => {
  it('builds a trimmed payload and clears it when every note is blank', () => {
    const draft = toTravelNotesDraft({ bus: ' KSRTC ', air: null });
    expect(draft).toEqual({ bus: ' KSRTC ', train: '', air: '', road: '' });
    expect(toHowToReachPayload(draft)).toEqual({ bus: 'KSRTC', train: null, air: null, road: null });
    expect(toHowToReachPayload(toTravelNotesDraft(null))).toBeNull();
  });

  it('lists only modes with notes, in a fixed order', () => {
    expect(
      travelNotesToShow({ road: 'Drive via NH 766', bus: 'KSRTC', train: '  ' }).map((n) => n.label),
    ).toEqual(['By Bus', 'By Road']);
    expect(travelNotesToShow(null)).toEqual([]);
  });
});

describe('AdminCatalogSection travel info', () => {
  it('prefills and saves how-to-reach notes and the cancellation policy', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...TRIP, ...body }), { status: 200 });
    });
    const onTripsChange = vi.fn();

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

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByLabelText('By Bus')).toHaveValue('KSRTC to Kalpetta');
    expect(screen.getByLabelText('Cancellation Policy (optional)')).toHaveValue(
      'Full refund up to 7 days before.',
    );

    fireEvent.change(screen.getByLabelText('By Bus'), { target: { value: '  ' } });
    fireEvent.change(screen.getByLabelText('By Train'), {
      target: { value: ' Kozhikode station, then a bus ' },
    });
    fireEvent.change(screen.getByLabelText('Cancellation Policy (optional)'), {
      target: { value: '   ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    const body = JSON.parse(String(patch?.[1]?.body)) as Record<string, unknown>;
    expect(body.howToReach).toEqual({
      bus: null,
      train: 'Kozhikode station, then a bus',
      air: null,
      road: null,
    });
    expect(body.cancellationPolicy).toBeNull();
  });
});
