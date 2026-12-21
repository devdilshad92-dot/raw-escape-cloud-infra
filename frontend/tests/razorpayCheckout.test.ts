import { afterEach, expect, it, vi } from 'vitest';
import { loadRazorpayScript } from '../src/services/razorpayCheckout';

const scripts = () => document.querySelectorAll<HTMLScriptElement>('script[src*="checkout.razorpay.com"]');

afterEach(() => {
  vi.useRealTimers();
  delete window.Razorpay;
  scripts().forEach((script) => script.remove());
});

it.each(['error', 'timeout', 'missing SDK'])('retries after %s without duplicating concurrent loads', async (failure) => {
  vi.useFakeTimers();
  const first = loadRazorpayScript();
  const concurrent = loadRazorpayScript();
  expect(scripts()).toHaveLength(1);
  if (failure === 'timeout') vi.advanceTimersByTime(15000);
  else scripts()[0].dispatchEvent(new Event(failure === 'error' ? 'error' : 'load'));
  expect(await Promise.all([first, concurrent])).toEqual([false, false]);
  expect(scripts()).toHaveLength(0);

  const retry = loadRazorpayScript();
  window.Razorpay = class { open() {} on() {} };
  scripts()[0].dispatchEvent(new Event('load'));
  expect(await retry).toBe(true);
  expect(await loadRazorpayScript()).toBe(true);
  expect(scripts()).toHaveLength(1);
});
