"""
Aught2 Pickleball — Lightweight Sliding-Window Rate Limiter
Protects authentication, registration, and OTP endpoints from brute-force and abuse.
"""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, status


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by scope + identifier."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._events: dict[str, deque[float]] = defaultdict(deque)

    def check_and_record(
        self,
        *,
        scope: str,
        key: str,
        limit: int,
        window_seconds: int,
        detail: str = "Too many requests. Please wait a moment and try again.",
    ) -> None:
        now = time.monotonic()
        bucket_key = f"{scope}:{key}"
        cutoff = now - window_seconds

        with self._lock:
            q = self._events[bucket_key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(q[0] + window_seconds - now))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=detail,
                    headers={"Retry-After": str(retry_after)},
                )
            q.append(now)

    def clear(self) -> None:
        with self._lock:
            self._events.clear()


rate_limiter = SlidingWindowRateLimiter()


def extract_client_ip(request: Request | None) -> str:
    """Resolve client IP safely from Proxy headers or peer address."""
    if request is None:
        return "unknown"
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first_ip = forwarded.split(",")[0].strip()
        if first_ip:
            return first_ip
    if request.client and request.client.host:
        return request.client.host
    return "unknown"
