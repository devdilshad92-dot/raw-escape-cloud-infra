import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';

function openNewTrek() {
  render(
    <AdminCatalogSection
      categories={[]}
      trips={[]}
      canManageCategories
      canManageTrips
      getToken={async () => 'token'}
      onCategoriesChange={vi.fn()}
      onTripsChange={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Add Destination/ }));
  const form = screen.getByRole('form', { name: 'Destination editor' });
  const type = (label: string | RegExp, value: string) =>
    fireEvent.change(within(form).getByLabelText(label), { target: { value } });
  return { form, type };
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));
const bar = () => within(screen.getByTestId('sticky-save-bar'));

afterEach(() => vi.restoreAllMocks());

describe('Trek form: Save always says what is missing', () => {
  it('names a required field in a hidden tab, opens that tab and focuses the field', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { form, type } = openNewTrek();
    type(/^Slug/, 'test-trek');
    type('Title', 'Test trek');
    type('Location', 'Somewhere');
    type('Duration', '2D/1N');
    type('Difficulty', 'Moderate');
    save();

    expect(bar().getByRole('alert')).toHaveTextContent('Check Cover Image URL. It is required.');
    await waitFor(() => expect(within(form).getByLabelText('Cover Image URL')).toHaveFocus());
    expect(screen.getByRole('tab', { name: 'Gallery & Pricing' })).toHaveAttribute('aria-selected', 'true');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('moves to the missing coordinate, then to the first day without an altitude', async () => {
    const { form, type } = openNewTrek();
    type(/^Slug/, 'test-trek');
    type('Title', 'Test trek');
    type('Location', 'Somewhere');
    type('Duration', '2D/1N');
    type('Difficulty', 'Moderate');
    type('Cover Image URL', 'https://example.com/a.jpg');
    const priced = form.querySelectorAll<HTMLInputElement>('input[required][type="number"]');
    priced.forEach((input) => fireEvent.change(input, { target: { value: '1000' } }));
    save();
    expect(bar().getByRole('alert')).toHaveTextContent(/weather location/);
    await waitFor(() => expect(form.querySelector('#trip-latitude')).toHaveFocus());

    fireEvent.change(form.querySelector('#trip-latitude')!, { target: { value: '0' } });
    fireEvent.change(form.querySelector('#trip-longitude')!, { target: { value: '0' } });
    while (within(form).queryAllByPlaceholderText(/^Day \d+ title$/).length < 3) {
      fireEvent.click(within(form).getByRole('button', { name: '+ Add Day', hidden: true }));
    }
    // Day 1 is left blank (not saved), day 2 is complete at sea level, day 3 has no altitude.
    const titles = within(form).getAllByPlaceholderText(/^Day \d+ title$/);
    fireEvent.change(titles[1], { target: { value: 'Beach' } });
    fireEvent.change(titles[2], { target: { value: 'Climb' } });
    type(/^Day 2 highest altitude/, '0');
    save();
    expect(bar().getByRole('alert')).toHaveTextContent(/altitude for day 2/);
    await waitFor(() =>
      expect(within(form).getByLabelText(/^Day 3 highest altitude/)).toHaveFocus(),
    );
  });
});
