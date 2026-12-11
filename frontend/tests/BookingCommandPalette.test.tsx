import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { BookingCommandPalette } from '../src/components/admin/BookingCommandPalette';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';

const booking = (id: string, leadName: string, ref: string, phone: string, createdAt: string) =>
  ({ id, leadName, publicReference: ref, leadPhone: phone, batchId: 'b1', status: 'CONFIRMED', createdAt }) as AdminBookingSummary;

const BOOKINGS = [
  booking('1', 'Dilshad', 'RE-NTV-3804', '+918086611606', '2026-12-10T10:00:00Z'),
  booking('2', 'Kiran Deshmukh', 'RE-KED-1412', '+919800001111', '2026-12-11T10:00:00Z'),
];
const batches = new Map([['b1', { id: 'b1', tripId: 't1', batchCode: '#38' } as AdminBatch]]);
const trips = new Map([['t1', { id: 't1', title: 'Netravathi' } as AdminTrip]]);

function renderPalette() {
  const onSelect = vi.fn();
  render(<BookingCommandPalette bookings={BOOKINGS} batchesById={batches} tripsById={trips} onSelect={onSelect} />);
  return onSelect;
}

describe('BookingCommandPalette', () => {
  it('opens with Ctrl+K and picks a booking by phone digits with Enter', () => {
    const onSelect = renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = screen.getByRole('combobox', { name: /search bookings/i });
    fireEvent.change(input, { target: { value: '80866' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('Dilshad • RE-NTV-3804 (Netravathi #38)');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }));
    expect(screen.queryByRole('dialog', { name: 'Find a booking' })).toBeNull();
  });

  it('lists newest first, moves with arrows and shows an empty state', () => {
    const onSelect = renderPalette();
    fireEvent.click(screen.getByRole('button', { name: '⌘K Search' }));
    const input = screen.getByRole('combobox', { name: /search bookings/i });
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('Kiran Deshmukh');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }));

    fireEvent.click(screen.getByRole('button', { name: '⌘K Search' }));
    fireEvent.change(screen.getByRole('combobox', { name: /search bookings/i }), { target: { value: 'zzz' } });
    expect(screen.getByText('No matching bookings.')).toBeInTheDocument();
  });
});
