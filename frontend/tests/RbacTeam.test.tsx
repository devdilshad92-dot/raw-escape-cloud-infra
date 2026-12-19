import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import type { AdminTrip } from '../src/types/admin';
import { getAllowedTabs, getDefaultTab, getRoleCapabilities } from '../src/utils/adminRoles';
import { getAllowedWorkspaces } from '../src/utils/adminWorkspaces';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('role-gated navigation', () => {
  it('lands each role on its natural home tab', () => {
    expect(getDefaultTab('super_admin')).toBe('overview');
    expect(getDefaultTab('operations_manager')).toBe('offline');
    expect(getDefaultTab('trek_leader')).toBe('departures');
    expect(getDefaultTab('finance_manager')).toBe('money');
    expect(getDefaultTab('content_manager')).toBe('cms');
    expect(getDefaultTab('unknown_role')).toBeNull();
  });

  it('limits trek leaders to the desk, bookings, departures, batches, tasks and availability', () => {
    expect(getAllowedTabs('trek_leader')).toEqual(['offline', 'bookings', 'departures', 'batches',
      'tasks', 'availability']);
    const workspaces = getAllowedWorkspaces(getAllowedTabs('trek_leader')).map((w) => w.key);
    expect(workspaces).toEqual(['desk', 'bookings', 'trips']);
    const caps = getRoleCapabilities('trek_leader');
    expect(caps.canToggleFieldOps).toBe(true);
    expect(caps.canRecordBalancePayments).toBe(true);
    expect(caps.canCreateOfflineBookings).toBe(true);
    expect(caps.canInitiateRefund).toBe(false);
    expect(caps.canViewIdPhotos).toBe(false);
    expect(caps.canUpdateBookingStatus).toBe(false);
    expect(caps.canViewFinance).toBe(false);
  });

  it('keeps finance out of CMS and trips, and content out of bookings and money', () => {
    const finance = getAllowedTabs('finance_manager');
    expect(finance).toContain('money');
    expect(finance).not.toContain('cms');
    expect(finance).not.toContain('catalog');
    expect(finance).not.toContain('team');
    const content = getAllowedTabs('content_manager');
    expect(content).toContain('cms');
    expect(content).not.toContain('bookings');
    expect(content).not.toContain('money');
    expect(content).not.toContain('team');
  });

  it('shows Team & Roles and trip deletion to super admin only', () => {
    for (const role of ['operations_manager', 'finance_manager', 'content_manager', 'trek_leader']) {
      expect(getAllowedTabs(role)).not.toContain('team');
      expect(getRoleCapabilities(role).canDeleteTrips).toBe(false);
    }
    expect(getAllowedTabs('super_admin')).toContain('team');
    expect(getRoleCapabilities('super_admin').canDeleteTrips).toBe(true);
    expect(getRoleCapabilities('operations_manager').canManageOverheads).toBe(false);
    expect(getRoleCapabilities('finance_manager').canManageOverheads).toBe(true);
  });

  it('keeps operations managers off the Money tab unless can_manage_expenses is granted', () => {
    expect(getAllowedTabs('operations_manager')).not.toContain('money');
    expect(getAllowedTabs('operations_manager', { can_manage_expenses: true })).toContain('money');
  });

  it('grants Locations tab and capabilities only to super admin and operations manager', () => {
    expect(getAllowedTabs('super_admin')).toContain('locations');
    expect(getAllowedTabs('operations_manager')).toContain('locations');
    expect(getAllowedTabs('super_admin').indexOf('locations')).toBe(
      getAllowedTabs('super_admin').indexOf('catalog') + 1,
    );
    expect(getRoleCapabilities('super_admin').canVerifyLocations).toBe(true);
    expect(getRoleCapabilities('operations_manager').canManageLocations).toBe(true);
    expect(getRoleCapabilities('operations_manager').canVerifyLocations).toBe(false);

    for (const role of ['content_manager', 'finance_manager', 'trek_leader']) {
      expect(getAllowedTabs(role)).not.toContain('locations');
      const caps = getRoleCapabilities(role);
      expect(caps.canViewLocations).toBe(false);
      expect(caps.canManageLocations).toBe(false);
      expect(caps.canVerifyLocations).toBe(false);
    }

    const tripsWs = getAllowedWorkspaces(getAllowedTabs('super_admin'), 'super_admin').find(
      (w) => w.key === 'trips',
    )!;
    const tripsTabs = tripsWs.pills.flatMap((p) => p.tabs);
    expect(tripsTabs.indexOf('locations')).toBe(tripsTabs.indexOf('catalog') + 1);
  });
});

describe('<AdminCatalogSection> trip delete', () => {
  it('hides Delete from roles that may edit but not delete trips', () => {
    const trip = {
      id: 'trip-1',
      slug: 'netravathi-peak',
      title: 'Netravathi Peak Trek',
      locationSummary: 'Chikmagalur',
      durationLabel: '2D/1N',
      difficulty: 'Moderate',
      basePriceInr: 2599,
      originalPriceInr: null,
      coverImageUrl: null,
      categoryIds: [],
      isFeatured: false,
      isPublished: true,
    } as unknown as AdminTrip;
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[trip]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );
    expect(screen.getAllByRole('button', { name: 'Edit' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Delete destination/ })).toBeNull();
  });
});
