import type { SeatChoice } from '../types/bookingChanges';

export function seatsChosen(value: SeatChoice): number {
  return value.travelerIds.length + value.unnamedSeats;
}
