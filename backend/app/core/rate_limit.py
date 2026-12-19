from collections import defaultdict, deque
from math import ceil
from threading import Lock
from time import monotonic

from app.core.exceptions import RateLimitExceededError

_SWEEP_SECONDS = 60


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter for abuse-sensitive routes."""

    def __init__(self) -> None:
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()
        self._longest_window = 0
        self._next_sweep = 0.0

    def _sweep(self, now: float) -> None:
        """Drop keys with no recent attempt so one-off callers do not use memory for ever."""
        cutoff = now - self._longest_window
        for key in [k for k, hits in self._buckets.items() if not hits or hits[-1] <= cutoff]:
            del self._buckets[key]
        self._next_sweep = now + _SWEEP_SECONDS

    def check(self, key: str, max_attempts: int, window_seconds: int) -> None:
        """Record an attempt for `key` and raise RateLimitExceededError if limit is exceeded."""
        now = monotonic()
        cutoff = now - window_seconds

        with self._lock:
            self._longest_window = max(self._longest_window, window_seconds)
            if now >= self._next_sweep:
                self._sweep(now)
            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= max_attempts:
                retry_after = max(1, ceil(bucket[0] + window_seconds - now))
                raise RateLimitExceededError(retry_after=retry_after)

            bucket.append(now)

    def reset(self) -> None:
        """Clear all recorded rate-limit buckets (used in test isolation)."""
        with self._lock:
            self._buckets.clear()


login_rate_limiter = SlidingWindowRateLimiter()
two_factor_rate_limiter = SlidingWindowRateLimiter()
booking_rate_limiter = SlidingWindowRateLimiter()
brochure_rate_limiter = SlidingWindowRateLimiter()
pricing_quote_rate_limiter = SlidingWindowRateLimiter()
waitlist_rate_limiter = SlidingWindowRateLimiter()
certificate_verify_rate_limiter = SlidingWindowRateLimiter()
document_open_rate_limiter = SlidingWindowRateLimiter()
review_submit_rate_limiter = SlidingWindowRateLimiter()
question_submit_rate_limiter = SlidingWindowRateLimiter()
booking_update_rate_limiter = SlidingWindowRateLimiter()
payment_rate_limiter = SlidingWindowRateLimiter()
lead_submit_rate_limiter = SlidingWindowRateLimiter()
portal_session_rate_limiter = SlidingWindowRateLimiter()
weather_preview_rate_limiter = SlidingWindowRateLimiter()
