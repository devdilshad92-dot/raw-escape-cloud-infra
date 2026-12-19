import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FormOptionsManager } from '../src/components/admin/trek-form/FormOptionsManager';
import {
  OptionMultiSelect,
  OptionSingleCombobox,
} from '../src/components/admin/trek-form/OptionMultiSelect';
import type { FormOptionItem } from '../src/types/trekForm';

const OPTIONS: FormOptionItem[] = [
  { id: '1', label: 'Breakfast', isActive: true },
  { id: '2', label: 'Lunch', isActive: true },
  { id: '3', label: 'No meals', isActive: true },
  { id: '4', label: 'Old meal', isActive: false },
];

describe('OptionMultiSelect', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('supports search, add custom, save globally, chips reorder/remove, and keeps unknown values', async () => {
    const onSaveGlobal = vi.fn(async (label: string) => ({
      id: 'new-1',
      label,
      isActive: true,
    }));

    function Wrapper() {
      const [val, setVal] = useState<string[]>(['Legacy Meal']);
      return (
        <OptionMultiSelect
          label="Day 1 meals"
          group="MEAL"
          value={val}
          onChange={setVal}
          options={OPTIONS}
          onSaveGlobalOption={onSaveGlobal}
          adminId="admin-1"
        />
      );
    }

    render(<Wrapper />);
    // Current value not in list stays visible as a chip.
    expect(screen.getByText('Legacy Meal')).toBeInTheDocument();

    const input = screen.getByRole('combobox', { name: 'Day 1 meals' });
    fireEvent.focus(input);
    // Inactive options are hidden from dropdown suggestions.
    expect(screen.queryByRole('option', { name: /Old meal/ })).not.toBeInTheDocument();

    // Add custom locally
    fireEvent.change(input, { target: { value: 'Trail mix' } });
    fireEvent.click(screen.getByRole('button', { name: /Add “Trail mix”/ }));
    expect(screen.getByText('Trail mix')).toBeInTheDocument();

    // Move left / right
    fireEvent.click(screen.getByRole('button', { name: 'Move Trail mix left' }));
    const chips = screen
      .getByRole('list', { name: 'Day 1 meals selected' })
      .querySelectorAll('li');
    expect(chips[0]).toHaveTextContent('Trail mix');
    expect(chips[1]).toHaveTextContent('Legacy Meal');

    // Save globally (POST callback)
    fireEvent.change(input, { target: { value: 'Packed snack' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to the list for everyone' }));
    await waitFor(() => expect(onSaveGlobal).toHaveBeenCalledWith('Packed snack'));
    expect(await screen.findByText('Packed snack')).toBeInTheDocument();

    // Remove chip
    fireEvent.click(screen.getByRole('button', { name: 'Remove Legacy Meal' }));
    expect(screen.queryByText('Legacy Meal')).not.toBeInTheDocument();
  });

  it('never submits the form on Enter and Escape closes only the list (not parent dialog)', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const onDialogKey = vi.fn();
    function Wrapper() {
      const [val, setVal] = useState<string[]>([]);
      return (
        <div onKeyDown={onDialogKey}>
          <form onSubmit={onSubmit}>
            <OptionMultiSelect
              label="Terrain"
              group="TERRAIN"
              value={val}
              onChange={setVal}
              options={[
                { id: 't1', label: 'Forest', isActive: true },
                { id: 't2', label: 'Rocky', isActive: true },
              ]}
            />
          </form>
        </div>
      );
    }

    render(<Wrapper />);
    const input = screen.getByRole('combobox', { name: 'Terrain' });
    act(() => input.focus());
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Forest')).toBeInTheDocument();

    onDialogKey.mockClear();
    // Escape closes only the dropdown, stopping propagation before parent listener.
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(onDialogKey).not.toHaveBeenCalled();
  });

  it('lists favourites first in localStorage and shows non-blocking No meals conflict advice', () => {
    window.localStorage.setItem(
      'raw_escape_option_shortcuts_admin-fav',
      JSON.stringify({ favourites: { MEAL: ['Lunch'] }, recents: {} }),
    );
    function Wrapper() {
      const [val, setVal] = useState<string[]>(['No meals', 'Breakfast']);
      return (
        <OptionMultiSelect
          label="Meals"
          group="MEAL"
          value={val}
          onChange={setVal}
          options={OPTIONS}
          adminId="admin-fav"
        />
      );
    }

    render(<Wrapper />);
    expect(screen.getByText(/“No meals” is selected alongside other meals/)).toBeInTheDocument();

    const input = screen.getByRole('combobox', { name: 'Meals' });
    fireEvent.focus(input);
    const listItems = screen.getAllByRole('option');
    expect(listItems[0]).toHaveTextContent('Lunch');
  });

  it('still works as free text when options fail to load', () => {
    function Wrapper() {
      const [val, setVal] = useState<string[]>([]);
      return (
        <OptionMultiSelect
          label="Best seasons"
          group="SEASON"
          value={val}
          onChange={setVal}
          options={[]}
          optionsError
        />
      );
    }
    render(<Wrapper />);
    const input = screen.getByRole('combobox', { name: 'Best seasons' });
    fireEvent.focus(input);
    expect(
      screen.getByText('Could not load shared choices. You can still type and add your own.'),
    ).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'Spring' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('Spring')).toBeInTheDocument();
  });

  it('allows free text in OptionSingleCombobox', () => {
    function Wrapper() {
      const [val, setVal] = useState('Custom stay');
      return (
        <OptionSingleCombobox
          label="Stay"
          group="STAY"
          value={val}
          onChange={setVal}
          options={[{ id: 's1', label: 'Tent camp', isActive: true }]}
        />
      );
    }
    render(<Wrapper />);
    const input = screen.getByRole('combobox', { name: 'Stay' });
    expect(input).toHaveValue('Custom stay');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Homestay' } });
    expect(input).toHaveValue('Homestay');
  });

  it('manages choices via PUT in FormOptionsManager dialog with the required note', async () => {
    const savedCalls: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body ?? '{}')) as { items: FormOptionItem[] };
          savedCalls.push(body.items);
          return new Response(JSON.stringify(body.items.map((x, i) => ({ ...x, id: x.id ?? `new-${i}` }))), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('[]', { status: 200 });
      }),
    );

    const onGroupSaved = vi.fn();
    render(
      <FormOptionsManager
        isOpen
        initialGroup="MEAL"
        groups={{ MEAL: [{ id: 'm1', label: 'Breakfast', isActive: true }] }}
        getToken={async () => 'token'}
        onGroupSaved={onGroupSaved}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Edit choices' });
    expect(within(dialog).getByText('Treks keep the words they already use.')).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('New Meals choice'), {
      target: { value: 'Dinner' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save choices' }));

    await waitFor(() => expect(onGroupSaved).toHaveBeenCalled());
    expect(savedCalls).toHaveLength(1);
    expect(savedCalls[0]).toEqual([
      { id: 'm1', label: 'Breakfast', isActive: true },
      { label: 'Dinner', isActive: true },
    ]);
  });
});
