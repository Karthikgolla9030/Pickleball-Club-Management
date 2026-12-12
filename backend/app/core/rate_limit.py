"""
Aught2 Pickleball — Lightweight Sliding-Window Rate Limiter
Protects authentication, registration, and OTP endpoints from brute-force and abuse.
"""
from __future__ import annotations

import ipaddress
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, status
from starlette.requests import HTTPConnection

_MAX_RATE_LIMIT_KEYS = 10_000
_PRUNE_INTERVAL = 128
_PROXY_NETWORKS = (
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),  # RFC 6598 CGNAT / Render internal proxy
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
)


def _parse_ip(raw: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        return ipaddress.ip_address(raw.strip())
    except ValueError:
        return None


def _is_internal_or_proxy_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address | None) -> bool:
    if ip_obj is None:
        return True
    return any(ip_obj in net for net in _PROXY_NETWORKS)


class SlidingWindowRateLimiter:
    """Thread-safe, bounded-memory sliding-window rate limiter keyed by scope + identifier."""

    def __init__(self, max_keys: int = _MAX_RATE_LIMIT_KEYS) -> None:
        self._lock = threading.Lock()
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._bucket_windows: dict[str, int] = {}
        self._max_keys = max_keys
        self._op_count = 0

    def _prune_locked(self, now: float) -> None:
        stale_keys = []
        for k, q in self._events.items():
            win = self._bucket_windows.get(k, 300)
            if not q or (now - q[-1]) >= win:
                stale_keys.append(k)
        for k in stale_keys:
            self._events.pop(k, None)
            self._bucket_windows.pop(k, None)

        # Hard cap to avoid unbounded RAM growth under spoofed floods
        if len(self._events) >= self._max_keys:
            oldest_sorted = sorted(
                self._events.items(),
                key=lambda item: item[1][-1] if item[1] else 0.0,
            )
            to_evict = max(1, len(self._events) - self._max_keys + 1)
            for k, _ in oldest_sorted[:to_evict]:
                self._events.pop(k, None)
                self._bucket_windows.pop(k, None)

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
            self._op_count += 1
            if self._op_count >= _PRUNE_INTERVAL or (
                bucket_key not in self._events and len(self._events) >= self._max_keys
            ):
                self._op_count = 0
                self._prune_locked(now)

            self._bucket_windows[bucket_key] = max(
                self._bucket_windows.get(bucket_key, 0), window_seconds
            )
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
            self._bucket_windows.clear()
            self._op_count = 0


rate_limiter = SlidingWindowRateLimiter()


def extract_client_ip(request: HTTPConnection | None) -> str:
    """
    Resolve client IP safely from proxy headers or peer address.

    Only trusts X-Forwarded-For when the direct TCP peer is an internal/loopback/CGNAT
    reverse proxy (e.g. Render ingress or local test proxy), and walks from the
    rightmost proxy-appended entry so client-supplied leftmost headers cannot spoof identity.
    """
    if request is None:
        return "unknown"

    peer_host = request.client.host if (request.client and request.client.host) else None
    peer_ip = _parse_ip(peer_host) if peer_host else None
    peer_is_trusted_proxy = (
        peer_host is None
        or peer_host == "testclient"
        or _is_internal_or_proxy_ip(peer_ip)
    )

    if peer_is_trusted_proxy:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            candidates = [part.strip() for part in forwarded.split(",") if part.strip()]
            # Walk from rightmost (added by trusted edge proxy) to leftmost
            for raw_ip in reversed(candidates):
                parsed = _parse_ip(raw_ip)
                if parsed is not None and not _is_internal_or_proxy_ip(parsed):
                    return str(parsed)
            # Fall back to rightmost valid IP if all hops are internal
            for raw_ip in reversed(candidates):
                parsed = _parse_ip(raw_ip)
                if parsed is not None:
                    return str(parsed)

    if peer_host:
        return peer_host
    return "unknown"
