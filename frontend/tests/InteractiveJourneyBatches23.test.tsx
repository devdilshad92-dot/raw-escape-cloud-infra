import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig, motionValue } from 'framer-motion';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopElevationStrip } from '../src/components/destinations/DesktopElevationStrip';
import { JourneySummaryStats } from '../src/components/destinations/JourneySummaryStats';
import { MobileDayIndicator } from '../src/components/destinations/MobileDayIndicator';
import { TrekPickupPoints } from '../src/components/destinations/TrekPickupPoints';
import { TripPackingList } from '../src/components/destinations/TripPackingList';
import type { ItineraryDay } from '../src/types/landing';

const SAMPLE_ITINERARY: ItineraryDay[] = [
  { day: 1, title: 'Arrive at base', description: 'Drive in.', altitudeFt: 6400, distanceKm: 0 },
  {
    day: 2,
    title: 'Climb to ridge camp',
    description: 'Forest trail.',
    altitudeFt: 9800,
    distanceKm: 6.5,
  },
  {
    day: 3,
    title: 'Summit push',
    description: 'Early start.',
    altitudeFt: 12250,
    distanceKm: 8,
    highestPoint: { name: 'Brahmatal Top' },
  },
];

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('Batch 2 — MobileDayIndicator', () => {
  it('shows only when visible and lets the user open the day navigator and select a day', async () => {
    const progress = motionValue(0.4);
    const onSelectDay = vi.fn();

    const { rerender } = render(
      <MotionConfig reducedMotion="always">
        <MobileDayIndicator
          itinerary={SAMPLE_ITINERARY}
          activeDay={2}
          progress={progress}
          isVisible={false}
          onSelectDay={onSelectDay}
        />
      </MotionConfig>,
    );
    expect(screen.queryByTestId('mobile-day-indicator')).not.toBeInTheDocument();

    rerender(
      <MotionConfig reducedMotion="always">
        <MobileDayIndicator
          itinerary={SAMPLE_ITINERARY}
          activeDay={2}
          progress={progress}
          isVisible
          onSelectDay={onSelectDay}
        />
      </MotionConfig>,
    );

    const bar = screen.getByTestId('mobile-day-indicator');
    expect(bar).toHaveTextContent('D2');
    expect(bar).toHaveTextContent('Climb to ridge camp');
    expect(bar).toHaveTextContent('9,800 ft');

    fireEvent.click(within(bar).getByRole('button'));
    const dialog = screen.getByRole('dialog', { name: 'Jump to itinerary day' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Summit push/i }));

    expect(onSelectDay).toHaveBeenCalledWith(3);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Jump to itinerary day' })).not.toBeInTheDocument(),
    );
  });

  it('renders nothing for a 1-day trip', () => {
    const progress = motionValue(0);
    render(
      <MotionConfig reducedMotion="always">
        <MobileDayIndicator
          itinerary={[SAMPLE_ITINERARY[0]]}
          activeDay={1}
          progress={progress}
          isVisible
          onSelectDay={vi.fn()}
        />
      </MotionConfig>,
    );
    expect(screen.queryByTestId('mobile-day-indicator')).not.toBeInTheDocument();
  });
});

describe('Batch 2 — DesktopElevationStrip', () => {
  it('displays active day elevation and triggers onSelectDay when a point is clicked', () => {
    const onSelectDay = vi.fn();
    render(
      <MotionConfig reducedMotion="always">
        <DesktopElevationStrip
          itinerary={SAMPLE_ITINERARY}
          highlightedDay={2}
          isVisible
          onSelectDay={onSelectDay}
        />
      </MotionConfig>,
    );
    const strip = screen.getByTestId('desktop-elevation-strip');
    expect(strip).toHaveTextContent('Day 2');
    expect(strip).toHaveTextContent('9,800 ft');

    fireEvent.click(within(strip).getByRole('button', { name: /Jump to Day 3/i }));
    expect(onSelectDay).toHaveBeenCalledWith(3);
  });

  it('renders nothing when fewer than two days have elevation data', () => {
    const { container } = render(
      <MotionConfig reducedMotion="always">
        <DesktopElevationStrip
          itinerary={[{ day: 1, title: 'Walk', description: 'Easy.', altitudeFt: null }]}
          highlightedDay={null}
          isVisible
          onSelectDay={vi.fn()}
        />
      </MotionConfig>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Batch 2 — JourneySummaryStats', () => {
  it('shows verified days, distance, peak altitude and landmark immediately under reduced motion', () => {
    render(
      <MotionConfig reducedMotion="always">
        <JourneySummaryStats itinerary={SAMPLE_ITINERARY} />
      </MotionConfig>,
    );
    const stats = screen.getByTestId('journey-summary-stats');
    expect(stats).toHaveTextContent('3 Days');
    expect(stats).toHaveTextContent('14.5 km');
    expect(stats).toHaveTextContent('12,250 ft');
    expect(stats).toHaveTextContent('High point · Brahmatal Top');
  });

  it('omits altitude and distance when not recorded', () => {
    render(
      <MotionConfig reducedMotion="always">
        <JourneySummaryStats
          itinerary={[
            { day: 1, title: 'City tour', description: 'Local sightseeing.' },
            { day: 2, title: 'Departure', description: 'Check out.' },
          ]}
        />
      </MotionConfig>,
    );
    const stats = screen.getByTestId('journey-summary-stats');
    expect(stats).toHaveTextContent('2 Days');
    expect(stats).not.toHaveTextContent('ft');
    expect(stats).not.toHaveTextContent('km');
  });
});

describe('Batch 3 — Interactive TripPackingList', () => {
  const GROUPS = [
    { category: 'Clothing', items: ['Fleece jacket', 'Rain poncho'] },
    { category: 'Documents', items: ['Government ID'] },
  ];

  it('toggles items, persists in localStorage, and resets cleanly', () => {
    const { unmount } = render(
      <MotionConfig reducedMotion="always">
        <TripPackingList groups={GROUPS} storageKey="brahmatal" />
      </MotionConfig>,
    );

    expect(screen.getByTestId('packing-checklist-progress')).toHaveTextContent('0 of 3 packed');
    expect(screen.queryByTestId('packing-checklist-reset')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Fleece jacket'));
    fireEvent.click(screen.getByLabelText('Government ID'));
    expect(screen.getByTestId('packing-checklist-progress')).toHaveTextContent('2 of 3 packed');
    unmount();

    // Remount restores persisted selection.
    render(
      <MotionConfig reducedMotion="always">
        <TripPackingList groups={GROUPS} storageKey="brahmatal" />
      </MotionConfig>,
    );
    expect(screen.getByTestId('packing-checklist-progress')).toHaveTextContent('2 of 3 packed');
    expect(screen.getByLabelText('Fleece jacket')).toBeChecked();

    fireEvent.click(screen.getByTestId('packing-checklist-reset'));
    expect(screen.getByTestId('packing-checklist-progress')).toHaveTextContent('0 of 3 packed');
    expect(screen.getByLabelText('Fleece jacket')).not.toBeChecked();
  });
});

describe('Batch 3 — TrekPickupPoints transport tabs', () => {
  it('renders accessible tabs for multiple travel modes and switches with keyboard arrows', async () => {
    render(
      <MotionConfig reducedMotion="always">
        <TrekPickupPoints
          pickupPoints={[]}
          travelNotes={[
            { key: 'bus', label: 'By Bus', note: 'Overnight bus from Delhi.' },
            { key: 'train', label: 'By Train', note: 'Take Shatabdi to Kathgodam.' },
          ]}
        />
      </MotionConfig>,
    );

    const busTab = screen.getByRole('tab', { name: 'By Bus' });
    const trainTab = screen.getByRole('tab', { name: 'By Train' });
    expect(busTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('how-to-reach-bus')).toHaveTextContent('Overnight bus from Delhi.');

    fireEvent.keyDown(busTab, { key: 'ArrowRight' });
    expect(trainTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByTestId('how-to-reach-train')).toHaveTextContent(
      'Take Shatabdi to Kathgodam.',
    );
  });

  it('renders a simple card without tabs when only one travel mode exists', () => {
    render(
      <MotionConfig reducedMotion="always">
        <TrekPickupPoints
          pickupPoints={[]}
          travelNotes={[{ key: 'road', label: 'By Road', note: 'Drive via NH 766.' }]}
        />
      </MotionConfig>,
    );
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByTestId('how-to-reach-road')).toHaveTextContent('Drive via NH 766.');
  });
});
