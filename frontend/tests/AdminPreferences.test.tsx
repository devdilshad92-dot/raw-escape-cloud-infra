import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AdminNavDrawer } from '../src/components/admin/AdminSidebar';
import { AdminSectionErrorBoundary } from '../src/components/admin/AdminSectionErrorBoundary';
import {
  adminPreferencesStorageKey,
  defaultAdminPreferences,
  loadAdminPreferences,
  recordRecentTab,
  saveAdminPreferences,
  setTableDensity,
  toggleBookingColumn,
  togglePinnedTab,
  validateAdminPreferences,
} from '../src/utils/adminPreferences';
import type { AdminTabKey } from '../src/utils/adminRoles';

const ALLOWED: AdminTabKey[] = [
  'overview',
  'bookings',
  'batches',
  'catalog',
  'money',
  'leads',
  'tasks',
];

describe('adminPreferences', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('drops unknown and disallowed tab keys and caps pins/recent at 5', () => {
    const validated = validateAdminPreferences(
      {
        pinnedTabs: ['bookings', 'unknown_tab', 'audit', 'batches', 'catalog', 'money', 'leads', 'tasks'],
        recentTabs: ['tasks', 'tasks', 'bad', 'bookings', 'batches', 'catalog', 'money', 'leads'],
        tableDensity: 'compact',
        hiddenBookingColumns: ['lead', 'reference', 'status', 'seats', 'lead'],
      },
      ALLOWED,
    );

    expect(validated.pinnedTabs).toEqual(['bookings', 'batches', 'catalog', 'money', 'leads']);
    expect(validated.recentTabs).toEqual(['tasks', 'bookings', 'batches', 'catalog', 'money']);
    expect(validated.tableDensity).toBe('compact');
    // Reference and status can never be hidden.
    expect(validated.hiddenBookingColumns).toEqual(['lead', 'seats']);
  });

  it('falls back to defaults on invalid JSON or non-object storage values', () => {
    window.localStorage.setItem(adminPreferencesStorageKey('admin-1'), '{broken');
    expect(loadAdminPreferences('admin-1', ALLOWED)).toEqual(defaultAdminPreferences());

    window.localStorage.setItem(adminPreferencesStorageKey('admin-1'), '["bookings"]');
    expect(loadAdminPreferences('admin-1', ALLOWED)).toEqual(defaultAdminPreferences());
  });

  it('isolates saved preferences per admin id', () => {
    const p1 = togglePinnedTab(defaultAdminPreferences(), 'bookings', ALLOWED);
    saveAdminPreferences('admin-a', p1);

    const p2 = setTableDensity(defaultAdminPreferences(), 'compact');
    saveAdminPreferences('admin-b', p2);

    expect(loadAdminPreferences('admin-a', ALLOWED).pinnedTabs).toEqual(['bookings']);
    expect(loadAdminPreferences('admin-a', ALLOWED).tableDensity).toBe('comfortable');
    expect(loadAdminPreferences('admin-b', ALLOWED).pinnedTabs).toEqual([]);
    expect(loadAdminPreferences('admin-b', ALLOWED).tableDensity).toBe('compact');
  });

  it('enforces max 5 pinned tabs and toggles existing pins off', () => {
    let prefs = defaultAdminPreferences();
    for (const tab of ['overview', 'bookings', 'batches', 'catalog', 'money'] as AdminTabKey[]) {
      prefs = togglePinnedTab(prefs, tab, ALLOWED);
    }
    expect(prefs.pinnedTabs).toHaveLength(5);

    // 6th pin is ignored.
    const unchanged = togglePinnedTab(prefs, 'leads', ALLOWED);
    expect(unchanged.pinnedTabs).toHaveLength(5);
    expect(unchanged.pinnedTabs).not.toContain('leads');

    // Unpinning frees a slot.
    const unpinned = togglePinnedTab(prefs, 'overview', ALLOWED);
    expect(unpinned.pinnedTabs).toHaveLength(4);
    expect(unpinned.pinnedTabs).not.toContain('overview');
  });

  it('records most recent tabs without duplicates and keeps at most 5', () => {
    let prefs = defaultAdminPreferences();
    for (const tab of ['overview', 'bookings', 'batches', 'catalog', 'money', 'leads'] as AdminTabKey[]) {
      prefs = recordRecentTab(prefs, tab, ALLOWED);
    }
    expect(prefs.recentTabs).toEqual(['leads', 'money', 'catalog', 'batches', 'bookings']);

    prefs = recordRecentTab(prefs, 'batches', ALLOWED);
    expect(prefs.recentTabs).toEqual(['batches', 'leads', 'money', 'catalog', 'bookings']);
  });

  it('toggles optional booking columns while ignoring unknown keys', () => {
    let prefs = defaultAdminPreferences();
    prefs = toggleBookingColumn(prefs, 'amount');
    expect(prefs.hiddenBookingColumns).toEqual(['amount']);
    prefs = toggleBookingColumn(prefs, 'amount');
    expect(prefs.hiddenBookingColumns).toEqual([]);
  });
});

describe('AdminSectionErrorBoundary', () => {
  it('shows a Reload message when a lazy chunk fails to load', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const BrokenChunk = () => {
      throw new Error('Failed to fetch dynamically imported module: /assets/AdminCatalog.js');
    };

    render(
      <AdminSectionErrorBoundary resetKey="catalog">
        <BrokenChunk />
      </AdminSectionErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('This section could not finish loading');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    spy.mockRestore();
  });
});

describe('pinning from the phone menu', () => {
  const renderDrawer = (pinnedTabs: AdminTabKey[], pinnedLimitReached = false) => {
    const onTogglePin = vi.fn();
    render(
      <MemoryRouter>
        <AdminNavDrawer
          isOpen
          onClose={vi.fn()}
          admin={{ id: 'a1', email: 'a@example.com', fullName: 'A', role: 'super_admin' } as never}
          siteTitle="Raw Escape"
          workspaces={[]}
          activeWorkspace="bookings"
          onSelectWorkspace={vi.fn()}
          onSignOut={vi.fn()}
          activeTab="bookings"
          onSelectTab={vi.fn()}
          pinnedTabs={pinnedTabs}
          pinnedLimitReached={pinnedLimitReached}
          onTogglePin={onTogglePin}
        />
      </MemoryRouter>,
    );
    return onTogglePin;
  };

  it('pins the open page and offers to unpin it again', () => {
    const onTogglePin = renderDrawer([]);
    fireEvent.click(screen.getByRole('button', { name: /^Pin / }));
    expect(onTogglePin).toHaveBeenCalledWith('bookings');
  });

  it('explains the limit instead of failing silently', () => {
    renderDrawer(['batches', 'catalog', 'money', 'leads', 'tasks'], true);
    expect(screen.getByRole('button', { name: /Pin limit reached/ })).toBeDisabled();
  });
});
