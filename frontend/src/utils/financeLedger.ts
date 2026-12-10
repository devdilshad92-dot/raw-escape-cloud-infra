import type { FinanceEntryKind } from '../types/admin';

/** Interface labels for the server's fixed ledger categories (not business content). */
export const FINANCE_CATEGORY_LABELS: Record<FinanceEntryKind, Record<string, string>> = {
  EXPENSE: {
    RESORT_FOOD: 'Resort & Food',
    LOCAL_GUIDE: 'Local Guide',
    TAXI_JEEP: 'Taxi / Jeep',
    TRAIN_TICKETS: 'Train / Tickets',
    COORDINATOR: 'Coordinator',
    OTHER: 'Other',
  },
  MARGIN: {
    TRAIN_TICKET_MARGIN: 'Train Ticket Margin',
    FLIGHT_TICKET_MARGIN: 'Flight Ticket Margin',
    OTHER_MARGIN: 'Other Margin',
  },
  OVERHEAD: {
    MARKETING: 'Marketing',
    SALARY: 'Salary',
    OTHER: 'Other',
  },
};

export function categoryLabel(kind: FinanceEntryKind, category: string): string {
  return FINANCE_CATEGORY_LABELS[kind]?.[category] ?? category;
}

/** Format integer paise as ₹ with Indian grouping; paise shown only when non-zero. */
export function formatPaise(paise: number, signed = false): string {
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const body = `₹${rupees.toLocaleString('en-IN')}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
  if (paise < 0) return `−${body}`;
  return signed && paise > 0 ? `+${body}` : body;
}

export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
