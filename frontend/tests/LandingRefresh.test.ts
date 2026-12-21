import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useLandingData } from '../src/hooks/useLandingData';
import { fetchLandingPageData } from '../src/services/landingApi';

vi.mock('../src/services/landingApi', () => ({
  fetchPublicServiceStatus: async () => ({ state: 'operational' }),
  fetchLandingPageData: vi.fn(),
}));

it('retains the last good snapshot and refreshes when the tab returns', async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const fetch = vi.mocked(fetchLandingPageData);
  type Snapshot = Awaited<ReturnType<typeof fetch>>;
  fetch.mockResolvedValueOnce({ batchesUpdatedAt: 'first' } as Snapshot)
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ batchesUpdatedAt: 'next' } as Snapshot);
  const { result, unmount } = renderHook(useLandingData);
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(result.current.data?.batchesUpdatedAt).toBe('first');
    hidden.mockReturnValue(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(result.current.data?.batchesUpdatedAt).toBe('next');
    expect(result.current.isLoading).toBe(false);
  } finally {
    unmount();
    hidden.mockRestore();
    vi.useRealTimers();
  }
});
