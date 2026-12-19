import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ItineraryDaysEditor } from '../src/components/admin/trek-form/ItineraryDaysEditor';
import type { ItineraryDay } from '../src/types/landing';
import type { LocationDetail } from '../src/types/locations';
import {
  parseItineraryDrafts,
  toItineraryDrafts,
  type ItineraryDayDraft,
} from '../src/utils/elevationProfile';

const ID_HIGH = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_PRIVATE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const HIGH_PLACE: LocationDetail = {
  id: ID_HIGH,
  name: 'High Ridge',
  altNames: [],
  types: ['PEAK'],
  parentId: null,
  parentName: null,
  country: 'Testland',
  countryCode: 'TL',
  state: 'Teststate',
  districts: [],
  region: null,
  town: null,
  latitude: 11,
  longitude: 76,
  elevationM: 2100,
  timezone: null,
  description: null,
  source: 'Map',
  sourceReference: null,
  status: 'VERIFIED',
  isPublic: true,
  isArchived: false,
  mapUrl: null,
  missing: [],
  tripCount: 0,
  verifiedAt: '2026-12-01T10:00:00Z',
  verifiedByName: 'Admin',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  related: [],
  children: [],
};

const PRIVATE_PLACE: LocationDetail = {
  ...HIGH_PLACE,
  id: ID_PRIVATE,
  name: 'Hidden Camp',
  isPublic: false,
  status: 'REVIEW',
  elevationM: 1200,
};

function Harness({
  initialDays,
  trekMaxAltitudeM = '',
  adminId = 'admin-test-1',
  onMaxChange,
}: {
  initialDays: ItineraryDayDraft[];
  trekMaxAltitudeM?: string;
  adminId?: string;
  onMaxChange?: (m: number) => void;
}) {
  const [days, setDays] = useState<ItineraryDayDraft[]>(initialDays);
  const [permit, setPermit] = useState(false);
  return (
    <div>
      <ItineraryDaysEditor
        days={days}
        onChange={setDays}
        trekMaxAltitudeM={trekMaxAltitudeM}
        onUseAsTrekMax={onMaxChange}
        requiresPermit={permit}
        onRequiresPermitChange={setPermit}
        getToken={async () => 'token'}
        adminId={adminId}
        optionGroups={{}}
      />
      <pre data-testid="parsed-payload">{JSON.stringify(parseItineraryDrafts(days))}</pre>
    </div>
  );
}

describe('ItineraryDaysEditor', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reorders days keeping data with the right day, announces politely, and moves focus', async () => {
    const initial = toItineraryDrafts([
      { day: 1, title: 'Base', description: 'Start day', altitudeFt: 3000, stay: 'Lodge' },
      { day: 2, title: 'Ridge', description: 'Climb day', altitudeFt: 7000, stay: 'Camp' },
    ]);
    render(<Harness initialDays={initial} />);

    fireEvent.click(screen.getByRole('button', { name: 'Move Day 2 up' }));

    expect(screen.getByRole('heading', { name: 'Day 1: Ridge' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Day 2: Base' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Moved to Day 1: Ridge.');
    expect(screen.getByLabelText('Day 1 overnight stay')).toHaveValue('Camp');
    expect(screen.getByLabelText('Day 2 overnight stay')).toHaveValue('Lodge');
    await waitFor(() =>
      expect(screen.getByRole('article', { name: 'Day 1: Ridge' })).toHaveFocus(),
    );
  });

  it('duplicates a day and requires inline confirmation before removing a non-empty day', () => {
    const initial = toItineraryDrafts([
      { day: 1, title: 'Camp', description: 'Walk', altitudeFt: 5000 },
    ]);
    render(<Harness initialDays={initial} />);

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Day 1' }));
    expect(screen.getByRole('heading', { name: 'Day 2: Camp' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Day 2' }));
    expect(screen.getByText('Remove Day 2: Camp?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove' }));
    expect(screen.queryByRole('heading', { name: 'Day 2: Camp' })).not.toBeInTheDocument();
  });

  it('preserves exact saved altitude when switching ft/m back and forth, including 0 and 1 m', () => {
    const oneMetreDraft: ItineraryDayDraft[] = [
      {
        draftId: 'd-0',
        title: 'Sea',
        description: '',
        altitudeText: '0',
        altitudeUnit: 'ft',
        distanceText: '',
        stay: '',
        meals: [],
      },
      {
        draftId: 'd-1',
        title: 'Step',
        description: '',
        altitudeText: '1',
        altitudeUnit: 'm',
        distanceText: '',
        stay: '',
        meals: [],
      },
      {
        draftId: 'd-2',
        title: 'Thousand',
        description: '',
        altitudeText: '1000',
        altitudeUnit: 'ft',
        distanceText: '',
        stay: '',
        meals: [],
      },
    ];
    render(<Harness initialDays={oneMetreDraft} />);

    const readParsed = () =>
      JSON.parse(screen.getByTestId('parsed-payload').textContent || '{}') as {
        ok: boolean;
        value: ItineraryDay[];
      };

    expect(readParsed().value.map((d) => d.altitudeFt)).toEqual([0, 3, 1000]);

    // Switch ft -> m -> ft: saved values must never drift.
    fireEvent.click(screen.getByRole('button', { name: 'm' }));
    expect(window.localStorage.getItem('raw_escape_altitude_unit_admin-test-1')).toBe('m');
    expect(readParsed().value.map((d) => d.altitudeFt)).toEqual([0, 3, 1000]);

    fireEvent.click(screen.getByRole('button', { name: 'ft' }));
    expect(window.localStorage.getItem('raw_escape_altitude_unit_admin-test-1')).toBe('ft');
    expect(readParsed().value.map((d) => d.altitudeFt)).toEqual([0, 3, 1000]);
  });

  it('keeps old day payloads unchanged and preserves unknown keys', () => {
    const oldDay = {
      day: 1,
      title: 'Legacy',
      description: 'Old format',
      altitudeFt: 4200,
      distanceKm: 5,
      stay: null,
      meals: ['Breakfast'],
      futureServerKey: 'keep-me',
    } as unknown as ItineraryDay;

    const drafts = toItineraryDrafts([oldDay]);
    const parsed = parseItineraryDrafts(drafts);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value[0]).toEqual({
        day: 1,
        title: 'Legacy',
        description: 'Old format',
        altitudeFt: 4200,
        distanceKm: 5,
        stay: null,
        meals: ['Breakfast'],
        futureServerKey: 'keep-me',
      });
      expect('start' in parsed.value[0]).toBe(false);
      expect('notes' in parsed.value[0]).toBe(false);
      expect('waypoints' in parsed.value[0]).toBe(false);
    }
  });

  it('offers Use as trek maximum without changing it automatically', () => {
    const onMaxChange = vi.fn();
    const initial = toItineraryDrafts([
      { day: 1, title: 'Summit', description: '', altitudeFt: 6890 },
    ]);
    render(
      <Harness
        initialDays={initial}
        trekMaxAltitudeM="1500"
        onMaxChange={onMaxChange}
      />,
    );

    expect(onMaxChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use as trek maximum' }));
    expect(onMaxChange).toHaveBeenCalledWith(2100);
  });

  it('fills empty altitude from highest point, offers Use 2,100 m when filled, warns on higher waypoint, and flags private place', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(ID_HIGH)) return json(HIGH_PLACE);
        if (url.includes(ID_PRIVATE)) return json(PRIVATE_PLACE);
        return json({ items: [HIGH_PLACE, PRIVATE_PLACE], total: 2, page: 1, pageSize: 20 });
      }),
    );

    const initial = toItineraryDrafts([
      { day: 1, title: 'Climb', description: '', altitudeFt: null },
    ]);
    render(<Harness initialDays={initial} />);

    fireEvent.click(screen.getByRole('button', { name: /Places & waypoints/ }));

    // Pick highest point when day altitude is empty -> fills automatically (2100 m -> 6890 ft)
    const highInput = screen.getByLabelText('Highest point saved place (optional)');
    fireEvent.focus(highInput);
    fireEvent.change(highInput, { target: { value: 'High' } });
    const highOpt = await screen.findByText('High Ridge');
    fireEvent.mouseDown(highOpt);
    expect(screen.getByLabelText('Day 1 highest altitude in feet (required)')).toHaveValue(6890);

    // Change altitude to something else and re-pick -> offers "Use 2,100 m"
    fireEvent.change(screen.getByLabelText('Day 1 highest altitude in feet (required)'), {
      target: { value: '5000' },
    });
    fireEvent.click(within(screen.getByRole('group', { name: 'Highest point saved place (optional)' })).getByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByLabelText('Highest point saved place (optional)'), {
      target: { value: 'High' },
    });
    fireEvent.mouseDown(await screen.findByText('High Ridge'));
    const useBtn = await screen.findByRole('button', { name: 'Use 2,100 m' });
    fireEvent.click(useBtn);
    expect(screen.getByLabelText('Day 1 highest altitude in feet (required)')).toHaveValue(6890);

    // Add waypoint higher than day altitude -> warning appears
    fireEvent.click(screen.getByRole('button', { name: 'Add waypoint' }));
    const wpStartInput = screen.getByLabelText('Waypoint 1 name');
    fireEvent.change(wpStartInput, { target: { value: 'Upper Pass' } });
    const elevInputs = screen.getAllByLabelText('Elevation (m)');
    fireEvent.change(elevInputs[elevInputs.length - 1], { target: { value: '2500' } });
    expect(screen.getByText(/is higher than this day's altitude/)).toBeInTheDocument();

    // Private/unverified place shows warning text
    const startInput = screen.getByLabelText('Start saved place (optional)');
    fireEvent.focus(startInput);
    fireEvent.change(startInput, { target: { value: 'Hidden' } });
    fireEvent.mouseDown(await screen.findByText('Hidden Camp'));
    expect(await screen.findByText('This name will appear on the trek page.')).toBeInTheDocument();
  });
});
