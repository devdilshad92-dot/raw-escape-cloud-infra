from collections import defaultdict, deque
from math import ceil
from threading import Lock
from time import monotonic

from app.core.exceptions import RateLimitExceededError


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter for abuse-sensitive routes."""

    def __init__(self) -> None:
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, key: str, max_attempts: int, window_seconds: int) -> None:
        """Record an attempt for `key` and raise RateLimitExceededError if limit is exceeded."""
        now = monotonic()
        cutoff = now - window_seconds

        with self._lock:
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
booking_rate_limiter = SlidingWindowRateLimiter()
brochure_rate_limiter = SlidingWindowRateLimiter()
pricing_quote_rate_limiter = SlidingWindowRateLimiter()
waitlist_rate_limiter = SlidingWindowRateLimiter()
certificate_verify_rate_limiter = SlidingWindowRateLimiter()
review_submit_rate_limiter = SlidingWindowRateLimiter()
question_submit_rate_limiter = SlidingWindowRateLimiter()
booking_update_rate_limiter = SlidingWindowRateLimiter()
payment_rate_limiter = SlidingWindowRateLimiter()
lead_submit_rate_limiter = SlidingWindowRateLimiter()
portal_session_rate_limiter = SlidingWindowRateLimiter()
