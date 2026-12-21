import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { RouteMap } from '../src/components/destinations/RouteMap';
import { parseItineraryDrafts, toItineraryDrafts } from '../src/utils/elevationProfile';

const days = [
  { day: 1, title: 'Base', description: 'Meet', routePin: {latitude: 0, longitude: 0} },
  { day: 2, title: 'Summit', description: 'Walk', routePin: {latitude: 1, longitude: 2} },
];

it('keeps unpinned trips clear and opens only the selected landmark', () => {
  const { rerender } = render(<RouteMap days={[]} />);
  expect(screen.queryByRole('region')).toBeNull();
  rerender(<RouteMap days={days} />);
  fireEvent.click(screen.getByRole('button', { name: 'Day 2' }));
  expect(screen.getByText('Summit')).toBeVisible();
  expect(screen.getByRole('link')).toHaveAttribute('href', expect.stringContaining('query=1,2'));
});

it('preserves zero coordinates, clears removed pins and rejects incomplete points', () => {
  const drafts = toItineraryDrafts(days);
  drafts[1].routeCoordinates = '';
  const result = parseItineraryDrafts(drafts);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value[0].routePin).toEqual(days[0].routePin);
    expect(result.value[1].routePin).toBeUndefined();
  }
  drafts[0].routeCoordinates = '0,';
  expect(parseItineraryDrafts(drafts).ok).toBe(false);
});
