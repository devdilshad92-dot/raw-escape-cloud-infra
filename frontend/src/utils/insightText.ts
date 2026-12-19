import type { DepartureProjection } from '../types/insights';

const MONTHS = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' });

export function monthName(month: number): string {
  return MONTHS.format(new Date(Date.UTC(2026, month - 1, 1)));
}

export function describeBreakEven(p: DepartureProjection): string {
  switch (p.breakEvenStatus) {
    case 'COSTS_MISSING':
      return 'Plan the costs first';
    case 'REACHED':
      return 'Reached';
    case 'SEATS_NEEDED':
      return `${p.seatsNeeded} more ${p.seatsNeeded === 1 ? 'seat' : 'seats'}`;
    case 'LOSS_PER_SEAT':
      return 'Each seat costs more than it earns';
    case 'NOT_REACHABLE':
      return 'Not reachable with these seats';
  }
}
