import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ElevationProfileChart } from '../src/components/destinations/ElevationProfileChart';
import { TrekItinerary } from '../src/components/destinations/TrekItinerary';
import { useJourneySync } from '../src/hooks/useJourneySync';
import {
  CHART_MARKER_MAX_TOTAL_STAGGER_S,
  chartMarkerDelay,
} from '../src/styles/journeyMotion';
import type { ItineraryDay } from '../src/types/landing';

function makeItinerary(count: number, opts?: { withElevation?: boolean; partial?: boolean }): ItineraryDay[] {
  const withElevation = opts?.withElevation ?? true;
  const partial = opts?.partial ?? false;
  return Array.from({ length: count }, (_, idx) => {
    const day = idx + 1;
    const includeAlt = withElevation && (!partial || day % 2 === 1);
    return {
      day,
      title: `Day ${day} route to ridge camp`,
      description: `Detailed notes for day ${day}.`,
      altitudeFt: includeAlt ? 5000 + day * 450 : null,
      distanceKm: includeAlt ? 4 + (day % 5) : null,
    };
  });
}

function JourneyInner({ itinerary }: { itinerary: ItineraryDay[] }) {
  const sync = useJourneySync(itinerary, `trip-${itinerary.length}`);
  return (
    <>
      <ElevationProfileChart
        id="elevation"
        itinerary={itinerary}
        highlightedDay={sync.highlightedDay}
        onHighlightDay={(day, source) =>
          source === 'focus' ? sync.setFocusedDay(day) : sync.setHoveredDay(day)
        }
        onSelectDay={sync.navigateToDay}
      />
      <TrekItinerary
        itinerary={itinerary}
        expandedDays={sync.expandedDays}
        onToggleDay={sync.toggleDay}
        onExpandAll={sync.expandAll}
        onCollapseAll={sync.collapseAll}
        highlightedDay={sync.highlightedDay}
        onActiveDayChange={sync.setActiveDay}
        onHighlightDay={(day, source) =>
          source === 'focus' ? sync.setFocusedDay(day) : sync.setHoveredDay(day)
        }
        isNavigationLockedRef={sync.isNavigationLockedRef}
      />
    </>
  );
}

function JourneyHarness({
  itinerary,
  reducedMotion = 'never',
}: {
  itinerary: ItineraryDay[];
  reducedMotion?: 'always' | 'never';
}) {
  return (
    <MotionConfig reducedMotion={reducedMotion}>
      <JourneyInner itinerary={itinerary} />
    </MotionConfig>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('journeyMotion stagger cap', () => {
  it('caps total marker stagger across 14-day and 21-day itineraries', () => {
    expect(chartMarkerDelay(0, 1)).toBe(0);
    expect(chartMarkerDelay(0, 7)).toBe(0);
    expect(chartMarkerDelay(13, 14)).toBeLessThanOrEqual(CHART_MARKER_MAX_TOTAL_STAGGER_S);
    expect(chartMarkerDelay(20, 21)).toBeLessThanOrEqual(CHART_MARKER_MAX_TOTAL_STAGGER_S);
  });
});

describe('Interactive Trek Journey edge cases', () => {
  it('handles a 1-day trip cleanly without Expand/Collapse all or chart SVG', () => {
    render(<JourneyHarness itinerary={makeItinerary(1)} reducedMotion="always" />);
    expect(screen.queryByRole('button', { name: /Expand all|Collapse all/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('elevation-summary')).toHaveTextContent('Highest point');
    expect(screen.getByRole('button', { name: /Day 1/i })).toHaveAttribute('aria-expanded', 'true');
  });

  it('handles 2-day, 7-day, 14-day and 21-day itineraries', () => {
    for (const count of [2, 7, 14, 21]) {
      const { unmount } = render(
        <JourneyHarness itinerary={makeItinerary(count)} reducedMotion="always" />,
      );
      expect(screen.getByRole('button', { name: 'Expand all' })).toBeInTheDocument();
      expect(screen.getAllByTestId(/^elevation-point-/)).toHaveLength(count);
      expect(screen.getAllByTestId(/^itinerary-day-/)).toHaveLength(count);
      unmount();
    }
  });

  it('renders cleanly with missing elevation data (non-trekking destination)', () => {
    const itinerary = makeItinerary(3, { withElevation: false });
    render(<JourneyHarness itinerary={itinerary} reducedMotion="always" />);
    expect(screen.queryByRole('region', { name: 'Elevation & Distance Profile' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Day-by-Day Itinerary' })).toBeInTheDocument();
    expect(screen.getByTestId('itinerary-day-1')).toBeInTheDocument();
  });

  it('plots only verified days when elevation data is partially missing', () => {
    const itinerary = makeItinerary(5, { partial: true });
    render(<JourneyHarness itinerary={itinerary} reducedMotion="always" />);
    expect(screen.getAllByTestId(/^elevation-point-/)).toHaveLength(3);
    expect(screen.getByTestId('elevation-point-1')).toBeInTheDocument();
    expect(screen.queryByTestId('elevation-point-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('elevation-point-3')).toBeInTheDocument();
    expect(screen.queryByTestId('elevation-point-4')).not.toBeInTheDocument();
    expect(screen.getByTestId('elevation-point-5')).toBeInTheDocument();
  });

  it('handles long day titles and very long descriptions', () => {
    const longTitle = 'A very long mountain ridge traverse '.repeat(6).trim();
    const longDesc = 'Extended expedition narrative for testing wrapping and scroll stability. '.repeat(25).trim();
    const itinerary: ItineraryDay[] = [
      { day: 1, title: longTitle, description: longDesc, altitudeFt: 7200, distanceKm: 11.2 },
      { day: 2, title: 'Descent', description: 'Return to base.', altitudeFt: 4800, distanceKm: 7.5 },
    ];
    render(<JourneyHarness itinerary={itinerary} reducedMotion="always" />);
    expect(screen.getByRole('heading', { name: longTitle })).toBeInTheDocument();
    expect(screen.getByText(longDesc)).toBeInTheDocument();
  });
});

describe('Accordion and accessibility', () => {
  it('supports Expand all / Collapse all and keeps collapsed content unmounted', async () => {
    const itinerary = makeItinerary(4);
    render(<JourneyHarness itinerary={itinerary} reducedMotion="always" />);

    const itineraryRegion = screen.getByRole('region', { name: 'Day-by-Day Itinerary' });
    const day1Trigger = within(itineraryRegion).getByRole('button', { name: /Day 1.*Day 1 route/i });
    const day2Trigger = within(itineraryRegion).getByRole('button', { name: /Day 2.*Day 2 route/i });
    expect(day1Trigger).toHaveAttribute('aria-expanded', 'true');
    expect(day1Trigger).toHaveAttribute('aria-controls', 'itinerary-day-panel-1');
    expect(day2Trigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('itinerary-day-panel-2')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(screen.getByRole('button', { name: 'Collapse all' })).toBeInTheDocument();
    for (const day of [1, 2, 3, 4]) {
      expect(document.getElementById(`itinerary-day-panel-${day}`)).toHaveAttribute('role', 'region');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(screen.getByRole('button', { name: 'Expand all' })).toBeInTheDocument();
    await waitFor(() => {
      for (const day of [1, 2, 3, 4]) {
        expect(document.getElementById(`itinerary-day-panel-${day}`)).toBeNull();
      }
    });
  });

  it('handles rapid repeated toggles safely', () => {
    const itinerary = makeItinerary(3);
    render(<JourneyHarness itinerary={itinerary} reducedMotion="always" />);
    const itineraryRegion = screen.getByRole('region', { name: 'Day-by-Day Itinerary' });
    const trigger = within(itineraryRegion).getByRole('button', { name: /Day 2.*Day 2 route/i });
    for (let i = 0; i < 6; i += 1) {
      fireEvent.click(trigger);
    }
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('Bidirectional chart and itinerary synchronization', () => {
  it('highlights the chart point when hovering/focusing an itinerary day card without scrolling', () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const itinerary = makeItinerary(4);
    render(<JourneyHarness itinerary={itinerary} reducedMotion="always" />);

    const day3Card = screen.getByTestId('itinerary-day-3');
    fireEvent.mouseEnter(day3Card);
    expect(screen.getByTestId('elevation-point-3')).toHaveAttribute('aria-current', 'true');
    expect(screen.getByTestId('elevation-active-marker')).toBeInTheDocument();
    expect(scrollToSpy).not.toHaveBeenCalled();

    fireEvent.mouseLeave(day3Card);
    expect(screen.getByTestId('elevation-point-3')).not.toHaveAttribute('aria-current');
  });

  it('expands and navigates to the itinerary day when a chart point is clicked', () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });
    const itinerary = makeItinerary(5);
    render(<JourneyHarness itinerary={itinerary} reducedMotion="always" />);

    const day4Point = screen.getByTestId('elevation-point-4');
    fireEvent.click(day4Point);

    const itineraryRegion = screen.getByRole('region', { name: 'Day-by-Day Itinerary' });
    expect(within(itineraryRegion).getByRole('button', { name: /Day 4.*Day 4 route/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy.mock.calls[0]?.[0]).toMatchObject({ behavior: 'auto' });

    // Manual wheel gesture interrupts navigation safely without throwing.
    fireEvent.wheel(window);
    rafSpy.mockRestore();
  });

  it('marks elevation chart entered immediately under reduced motion', () => {
    const itinerary = makeItinerary(4);
    render(<JourneyHarness itinerary={itinerary} reducedMotion="always" />);
    const region = screen.getByRole('region', { name: 'Elevation & Distance Profile' });
    expect(region).toHaveAttribute('data-entered', 'true');
    expect(within(region).getByTestId('elevation-point-1')).toBeInTheDocument();
  });
});
