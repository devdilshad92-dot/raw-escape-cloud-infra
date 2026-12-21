interface SeatState {
  seatsLeft: number;
  bookingClosed?: boolean;
}

/** True when a visitor can still book this departure online. */
export function canBookOnline(batch: SeatState): boolean {
  return !batch.bookingClosed && batch.seatsLeft > 0;
}

export function seatsLeftLabel(count: number): string {
  return `${count} ${count === 1 ? 'seat' : 'seats'} left`;
}
