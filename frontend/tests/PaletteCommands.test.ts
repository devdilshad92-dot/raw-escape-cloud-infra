import type { AdminBatch, AdminTrip } from '../src/types/admin';
import { readCommands, readDateWords } from '../src/utils/paletteCommands';
import { describeTiers } from '../src/utils/refundRules';

const trips = [
  { id: 't1', title: 'Misty Ridge Trek' },
  { id: 't2', title: 'Misty Lake Camp' },
] as unknown as AdminTrip[];
const batch = (id: string, tripId: string, startDate: string, status = 'OPEN') =>
  ({ id, tripId, startDate, status, batchCode: id.toUpperCase() }) as unknown as AdminBatch;
const batches = [
  batch('b1', 't1', '2026-12-25'),
  batch('b2', 't2', '2026-12-25'),
  batch('b3', 't1', '2027-01-08'),
  batch('b4', 't1', '2026-11-06', 'COMPLETED'),
];
// 2026-12-19 is a Saturday.
const ctx = { trips, batches, allowedTabs: ['departures', 'offline', 'receivables'] as never, today: '2026-12-19' };
const ids = (q: string) => readCommands(q, ctx).map((c) => c.id);

describe('typed commands', () => {
  it.each([
    ['today', '2026-12-19', '2026-12-19'],
    ['tomorrow', '2026-12-20', '2026-12-20'],
    ['this weekend', '2026-12-19', '2026-12-20'],
    ['next weekend', '2026-12-26', '2026-12-27'],
    ['next week', '2026-12-21', '2026-12-27'],
    ['next friday', '2026-12-25', '2026-12-25'],
    ['saturday', '2026-12-26', '2026-12-26'],
    ['last month', '2026-11-01', '2026-11-30'],
    ['next month', '2027-01-01', '2027-01-31'],
  ])('reads "%s"', (text, from, to) => {
    expect(readDateWords(text, '2026-12-19').range).toEqual([from, to]);
  });

  it('keeps a Sunday inside the current weekend', () => {
    expect(readDateWords('this weekend', '2026-12-20').range).toEqual(['2026-12-19', '2026-12-20']);
  });

  it('lists every matching trek instead of guessing one', () => {
    expect(ids('book misty next friday')).toEqual(['offline:b1', 'offline:b2']);
    expect(ids('book ridge')).toEqual(['offline:b1', 'offline:b3']);
    expect(ids('departures last month')).toEqual(['departures:b4']);
  });

  it('never offers a past departure for booking', () => {
    expect(ids('book ridge last month')).toEqual([]);
  });

  it('only offers screens the person may open, and leaves other text to search', () => {
    expect(ids('who owes money')).toEqual(['go:receivables']);
    expect(ids('travel credit')).toEqual([]);
    expect(ids('Asha Menon')).toEqual([]);
  });
});

it('describes refund tiers without gaps', () => {
  expect(
    describeTiers({
      tiers: [
        { minDaysBefore: 0, refundPercent: 0 },
        { minDaysBefore: 15, refundPercent: 80 },
        { minDaysBefore: 7, refundPercent: 40 },
      ],
      operatorRefundPercent: 100,
      weatherRefundPercent: 100,
      noShowRefundPercent: 0,
    }).slice(0, 3),
  ).toEqual([
    '15 days or more before: 80% refund',
    '7 to 14 days before: 40% refund',
    '0 to 6 days before: no refund',
  ]);
});
