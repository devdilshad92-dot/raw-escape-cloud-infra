import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentVersionDrawer } from '../src/components/admin/ContentVersionDrawer';
import { istInputValueToIso, isoToIstInputValue, scheduleLabel } from '../src/utils/cmsDepthHelpers';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('CMS depth version helpers', () => {
  it('converts IST datetime-local inputs with explicit +05:30 offset', () => {
    expect(istInputValueToIso('2026-12-25T09:30')).toBe('2026-12-25T09:30:00+05:30');
    expect(istInputValueToIso('')).toBeNull();
    expect(isoToIstInputValue('2026-12-25T04:00:00Z')).toBe('2026-12-25T09:30');
  });

  it('says what a publish window means today', () => {
    const now = Date.parse('2026-12-20T00:00:00Z');
    const past = '2026-12-01T00:00:00Z';
    const future = '2026-12-31T00:00:00Z';
    expect(scheduleLabel({ isPublished: true, publishAt: future }, now)).toMatch(/goes live/);
    expect(scheduleLabel({ isPublished: true, unpublishAt: future }, now)).toMatch(/Live until/);
    expect(scheduleLabel({ isPublished: true, unpublishAt: past }, now)).toMatch(/Hidden since/);
    expect(scheduleLabel({ isPublished: true, publishAt: past }, now)).toBeNull();
    expect(scheduleLabel({ isPublished: false, publishAt: future }, now)).toBeNull();
  });
});

describe('ContentVersionDrawer', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists versions with author name, shows changed fields, and restores after confirm', async () => {
    let restoreCalls = 0;
    const onRestored = vi.fn();
    const onClose = vi.fn();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/versions/ver-1/restore') && init?.method === 'POST') {
        restoreCalls += 1;
        return json({ resourceType: 'TRIP', resourceId: 'trip-1', restoredVersionId: 'ver-1' });
      }
      if (url.includes('/api/admin/versions/ver-1')) {
        return json({
          id: 'ver-1',
          resourceType: 'TRIP',
          resourceId: 'trip-1',
          createdBy: 'admin-1',
          createdByName: 'Asha Menon',
          createdAt: '2026-12-01T06:00:00Z',
          label: 'Before edit',
          snapshot: { title: 'Kedarkantha Old', difficulty: 'Moderate' },
          changedFields: ['title'],
        });
      }
      if (url.includes('/api/admin/versions')) {
        return json([
          {
            id: 'ver-1',
            resourceType: 'TRIP',
            resourceId: 'trip-1',
            createdBy: 'admin-1',
            createdByName: 'Asha Menon',
            createdAt: '2026-12-01T06:00:00Z',
            label: 'Before edit',
          },
        ]);
      }
      return json({}, 404);
    });

    render(
      <ContentVersionDrawer
        isOpen
        resourceType="TRIP"
        resourceId="trip-1"
        title="Kedarkantha Trek"
        getToken={async () => 'test-token'}
        onClose={onClose}
        onRestored={onRestored}
      />,
    );

    expect(await screen.findByText(/Asha Menon/)).toBeInTheDocument();
    expect(await screen.findByText('Title')).toBeInTheDocument();
    expect(screen.queryByText('Difficulty')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /restore this version/i }));
    await waitFor(() => expect(restoreCalls).toBe(1));
    expect(window.confirm).toHaveBeenCalledWith(
      expect.stringContaining('never changes prices, packages, gear'),
    );
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
