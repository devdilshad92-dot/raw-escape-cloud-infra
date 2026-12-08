import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminBatchesSection } from '../src/components/admin/AdminBatchesSection';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';

const getToken = vi.fn(async () => 'token');

describe('admin empty states', () => {
  it('explains that batches need a destination first when the catalog is empty', () => {
    render(
      <AdminBatchesSection
        batches={[]}
        trips={[]}
        canManageBatches
        getToken={getToken}
        onBatchesChange={vi.fn()}
      />,
    );

    expect(screen.getByText(/No departure batches yet. Add a destination first/)).toBeInTheDocument();
  });

  it('shows empty categories and destinations with management hints', () => {
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[]}
        canManageCategories
        canManageTrips
        getToken={getToken}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );

    expect(screen.getByText(/No categories yet. Add one below/)).toBeInTheDocument();
    expect(screen.getByText(/No destinations yet. Use Add Destination/)).toBeInTheDocument();
  });

  it('omits management hints for read-only roles', () => {
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[]}
        canManageCategories={false}
        canManageTrips={false}
        getToken={getToken}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );

    expect(screen.getByText('No categories yet.')).toBeInTheDocument();
    expect(screen.getByText('No destinations yet.')).toBeInTheDocument();
  });
});
