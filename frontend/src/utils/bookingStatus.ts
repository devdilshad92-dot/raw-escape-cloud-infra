/** The customer is still coming: a partial refund returns some money but keeps the seats. */
export function isTravelling(status: string): boolean {
  return status === 'CONFIRMED' || status === 'PARTIALLY_REFUNDED';
}

/** Travelling or already travelled: counts towards seats, check-in and money owed. */
export function holdsSeats(status: string): boolean {
  return isTravelling(status) || status === 'COMPLETED';
}
