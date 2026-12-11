import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import type { AdminCategory, AdminTrip } from '../src/types/admin';

const CATEGORY: AdminCategory = {
  id: 'cat-1',
  slug: 'weekend',
  label: 'Weekend Treks',
  description: null,
  displayOrder: 1,
  isActive: true,
  createdAt: '2026-12-08T10:00:00Z',
  updatedAt: '2026-12-08T10:00:00Z',
};

const TRIP: AdminTrip = {
  id: 'trip-1',
  slug: 'netravathi-peak',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: null,
  description: null,
  basePriceInr: 2599,
  originalPriceInr: null,
  coverImageUrl: 'https://cdn.example.com/cover.jpg',
  coverImageAlt: 'Cover',
  categoryIds: ['cat-1'],
  isFeatured: false,
  isPublished: true,
  createdAt: '2026-12-08T10:00:00Z',
  updatedAt: '2026-12-08T10:00:00Z',
};

function renderCatalog(handlers: {
  onCategoriesChange?: (next: AdminCategory[]) => void;
  onTripsChange?: (next: AdminTrip[]) => void;
}) {
  return render(
    <AdminCatalogSection
      categories={[CATEGORY]}
      trips={[TRIP]}
      canManageCategories
      canManageTrips
      canDeleteTrips
      getToken={async () => 'token'}
      onCategoriesChange={handlers.onCategoriesChange ?? vi.fn()}
      onTripsChange={handlers.onTripsChange ?? vi.fn()}
    />,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AdminCatalogSection delete confirmation', () => {
  it('does not delete a trip until the admin confirms', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    const onTripsChange = vi.fn();
    renderCatalog({ onTripsChange });

    fireEvent.click(screen.getByRole('button', { name: 'Delete destination "Netravathi Peak Trek"' }));
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(
      screen.getByRole('button', { name: 'Delete destination "Netravathi Peak Trek"' }),
    ).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete destination "Netravathi Peak Trek"' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm delete destination "Netravathi Peak Trek"' }),
    );

    await waitFor(() => expect(onTripsChange).toHaveBeenCalledWith([]));
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/admin/trips/trip-1'),
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('requires confirmation before deleting a category and shows backend errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: 'conflict', message: 'Category is used by trips.' } }),
        { status: 409 },
      ),
    );
    const onCategoriesChange = vi.fn();
    renderCatalog({ onCategoriesChange });

    fireEvent.click(screen.getByRole('button', { name: 'Delete category "Weekend Treks"' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete category "Weekend Treks"' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Category is used by trips.');
    expect(onCategoriesChange).not.toHaveBeenCalled();
  });
});
