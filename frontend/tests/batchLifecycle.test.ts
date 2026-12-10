import { describe, expect, it } from 'vitest';
import { isBatchCompleted, todayIst } from '../src/utils/batchLifecycle';

describe('batchLifecycle', () => {
  it('uses the IST calendar date', () => {
    // 20:00 UTC on 9 Dec is already 10 Dec in IST.
    expect(todayIst(new Date('2026-12-09T20:00:00Z'))).toBe('2026-12-10');
  });

  it('marks a batch completed only after its end date', () => {
    expect(isBatchCompleted({ endDate: '2026-12-09' }, '2026-12-10')).toBe(true);
    expect(isBatchCompleted({ endDate: '2026-12-10' }, '2026-12-10')).toBe(false);
  });
});
