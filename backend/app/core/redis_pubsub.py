"""
Aught2 Pickleball — Redis Pub/Sub Real-Time Distribution Bridge

Distributes server-authorized WebSocket events and channel control actions across
all backend worker processes via Redis Pub/Sub without storing or broadcasting
plaintext credentials.

Design guarantees:
- Non-blocking async I/O built on `redis.asyncio` with shared connection pooling.
- Automatic TLS support when configured with `rediss://`.
- Redacts passwords/userinfo from any logged or diagnostic Redis URLs.
- Automatic reconnect with exponential backoff if Redis temporarily disconnects.
- Graceful degradation with explicit health reporting (`status`: `ok`,
  `unavailable`, or `not_configured`) — never silently claims cross-worker
  real-time delivery is healthy when Redis is down.
"""
from __future__ import annotations

import asyncio
import json
import logging
import uuid
from typing import Any, Awaitable, Callable
from urllib.parse import urlsplit, urlunsplit

logger = logging.getLogger(__name__)


def redact_redis_url(url: str | None) -> str:
    """Return a sanitized Redis URL safe for logs and health diagnostics (no password)."""
    if not url:
        return "<unconfigured>"
    try:
        parts = urlsplit(url)
        host = parts.hostname or "unknown"
        port = f":{parts.port}" if parts.port else ""
        netloc = f"***@{host}{port}" if (parts.password or parts.username) else f"{host}{port}"
        return urlunsplit((parts.scheme, netloc, parts.path or "", "", ""))
    except Exception:
        return "<invalid-redis-url>"


MessageHandler = Callable[[dict[str, Any]], Awaitable[None]]


class RedisEventBridge:
    """
    Manages a shared Redis async connection pool for publishing events and a
    dedicated Pub/Sub listener task for fanout across worker processes.
    """

    def __init__(self) -> None:
        self.worker_id: str = uuid.uuid4().hex
        self._url: str | None = None
        self._channel: str = "aught2:ws:events"
        self._connect_timeout: float = 3.0
        self._socket_timeout: float = 5.0

        self._pool: Any = None
        self._client: Any = None
        self._handler: MessageHandler | None = None
        self._listener_task: asyncio.Task[None] | None = None
        self._stopping: bool = False
        self._pubsub_active: bool = False
        self._connected: bool = False
        self._last_error: str | None = None

    @property
    def is_configured(self) -> bool:
        return bool(self._url and self._url.strip())

    @property
    def is_running(self) -> bool:
        return bool(self.is_configured and self._client is not None and not self._stopping)

    @property
    def is_healthy(self) -> bool:
        return bool(self.is_configured and self._connected and self._pubsub_active)

    async def start(
        self,
        *,
        redis_url: str | None,
        channel_prefix: str = "aught2:ws",
        connect_timeout: float = 3.0,
        socket_timeout: float = 5.0,
        on_message: MessageHandler,
    ) -> None:
        """Initialize the Redis connection pool and start the subscriber task."""
        await self.shutdown()

        self._stopping = False
        self._url = (redis_url or "").strip() or None
        self._channel = f"{(channel_prefix or 'aught2:ws').rstrip(':')}:events"
        self._connect_timeout = max(0.5, float(connect_timeout))
        self._socket_timeout = max(0.5, float(socket_timeout))
        self._handler = on_message
        self._connected = False
        self._pubsub_active = False
        self._last_error = None

        if not self._url:
            logger.info("REDIS_URL not configured; cross-worker Redis Pub/Sub disabled (single-worker mode)")
            return

        try:
            import redis.asyncio as aioredis

            self._pool = aioredis.ConnectionPool.from_url(
                self._url,
                decode_responses=True,
                socket_connect_timeout=self._connect_timeout,
                socket_timeout=self._socket_timeout,
                health_check_interval=30,
                retry_on_timeout=True,
            )
            self._client = aioredis.Redis(connection_pool=self._pool)
            try:
                await asyncio.wait_for(self._client.ping(), timeout=self._connect_timeout + 1.0)
                self._connected = True
                logger.info(
                    "Redis Pub/Sub connected (worker=%s, target=%s, channel=%s)",
                    self.worker_id[:8],
                    redact_redis_url(self._url),
                    self._channel,
                )
            except Exception as exc:
                self._connected = False
                self._last_error = f"{type(exc).__name__}"
                logger.warning(
                    "Initial Redis ping failed (worker=%s, target=%s, err=%s); background reconnect will retry",
                    self.worker_id[:8],
                    redact_redis_url(self._url),
                    type(exc).__name__,
                )

            self._listener_task = asyncio.create_task(
                self._subscriber_loop(),
                name=f"redis-pubsub-listener-{self.worker_id[:8]}",
            )
        except Exception as exc:
            self._connected = False
            self._pubsub_active = False
            self._last_error = type(exc).__name__
            logger.error(
                "Failed to initialize Redis Pub/Sub (%s): %s",
                redact_redis_url(self._url),
                type(exc).__name__,
            )

    async def start_with_client(
        self,
        *,
        client: Any,
        channel_prefix: str = "aught2:ws",
        on_message: MessageHandler,
    ) -> None:
        """
        Test/DI helper: attach an existing async Redis client (e.g., FakeRedis or shared client)
        so multi-worker Pub/Sub suites can run deterministically.
        """
        await self.shutdown()
        self._stopping = False
        self._url = "redis://injected-client/0"
        self._channel = f"{(channel_prefix or 'aught2:ws').rstrip(':')}:events"
        self._client = client
        self._handler = on_message
        self._connected = True
        self._pubsub_active = False
        self._last_error = None
        self._listener_task = asyncio.create_task(
            self._subscriber_loop(),
            name=f"redis-pubsub-listener-{self.worker_id[:8]}",
        )
        # Wait briefly for subscriber registration to become active
        for _ in range(50):
            if self._pubsub_active:
                break
            await asyncio.sleep(0.01)

    async def _subscriber_loop(self) -> None:
        """Listen to Redis Pub/Sub channel and recover automatically after transient outages."""
        backoff = 1.0
        while not self._stopping and self._client is not None:
            pubsub = None
            try:
                pubsub = self._client.pubsub()
                await pubsub.subscribe(self._channel)
                self._connected = True
                self._pubsub_active = True
                self._last_error = None
                backoff = 1.0
                logger.info(
                    "Redis Pub/Sub subscribed (worker=%s, channel=%s)",
                    self.worker_id[:8],
                    self._channel,
                )

                while not self._stopping:
                    raw_msg = await pubsub.get_message(
                        ignore_subscribe_messages=True,
                        timeout=1.0,
                    )
                    if raw_msg is None:
                        await asyncio.sleep(0.02)
                        continue
                    if raw_msg.get("type") != "message":
                        continue
                    raw_data = raw_msg.get("data")
                    if not raw_data:
                        continue
                    try:
                        if isinstance(raw_data, (bytes, bytearray)):
                            raw_data = raw_data.decode("utf-8")
                        envelope = json.loads(raw_data)
                    except Exception:
                        logger.warning("Ignoring malformed Redis Pub/Sub frame on %s", self._channel)
                        continue

                    if self._handler is not None and isinstance(envelope, dict):
                        try:
                            await self._handler(envelope)
                        except Exception as exc:
                            logger.error(
                                "Error processing Redis Pub/Sub frame (worker=%s): %s",
                                self.worker_id[:8],
                                type(exc).__name__,
                            )

            except asyncio.CancelledError:
                break
            except Exception as exc:
                self._pubsub_active = False
                self._connected = False
                self._last_error = type(exc).__name__
                logger.warning(
                    "Redis Pub/Sub listener interrupted (worker=%s, err=%s); retrying in %.1fs",
                    self.worker_id[:8],
                    type(exc).__name__,
                    backoff,
                )
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2.0, 15.0)
            finally:
                self._pubsub_active = False
                if pubsub is not None:
                    try:
                        await pubsub.unsubscribe(self._channel)
                    except Exception:
                        pass
                    try:
                        await pubsub.aclose()
                    except Exception:
                        try:
                            await pubsub.close()
                        except Exception:
                            pass

    async def publish(self, envelope: dict[str, Any]) -> bool:
        """
        Publish an authorized event envelope to Redis Pub/Sub for cross-worker fanout.
        Returns True if Redis accepted the publish, False otherwise.
        """
        if not self.is_running or self._client is None:
            return False

        try:
            serialized = json.dumps(envelope)
            await self._client.publish(self._channel, serialized)
            self._connected = True
            self._last_error = None
            return True
        except Exception as exc:
            self._connected = False
            self._last_error = type(exc).__name__
            logger.warning(
                "Redis Pub/Sub publish failed (worker=%s, target=%s, err=%s)",
                self.worker_id[:8],
                redact_redis_url(self._url),
                type(exc).__name__,
            )
            return False

    async def health_check(self) -> dict[str, Any]:
        """Return non-secret Redis connectivity and subscriber health metadata."""
        if not self.is_configured:
            return {
                "status": "not_configured",
                "connected": False,
                "pubsub_active": False,
            }

        ping_ok = False
        mem_info: dict[str, Any] = {}
        if self._client is not None:
            try:
                await asyncio.wait_for(self._client.ping(), timeout=self._connect_timeout)
                ping_ok = True
                self._connected = True
                self._last_error = None
                try:
                    raw_mem = await asyncio.wait_for(self._client.info("memory"), timeout=self._connect_timeout)
                    if isinstance(raw_mem, dict):
                        used_b = raw_mem.get("used_memory")
                        max_b = raw_mem.get("maxmemory")
                        used_h = raw_mem.get("used_memory_human")
                        if used_b is not None:
                            mem_info["used_memory_bytes"] = int(used_b)
                        if used_h is not None:
                            mem_info["used_memory_human"] = str(used_h)
                        if max_b is not None and int(max_b) > 0:
                            mem_info["maxmemory_bytes"] = int(max_b)
                            pct = round((int(used_b or 0) / int(max_b)) * 100.0, 2)
                            mem_info["memory_usage_pct"] = pct
                            if pct >= 80.0:
                                logger.warning(
                                    "Redis memory usage high: %.1f%% (%s / %s bytes)",
                                    pct,
                                    used_b,
                                    max_b,
                                )
                except Exception:
                    pass
            except Exception as exc:
                self._connected = False
                self._last_error = type(exc).__name__

        status_val = "ok" if (ping_ok and self._pubsub_active) else "unavailable"
        info: dict[str, Any] = {
            "status": status_val,
            "connected": ping_ok,
            "pubsub_active": self._pubsub_active,
            "tls": bool(self._url and self._url.lower().startswith("rediss://")),
        }
        if mem_info:
            info["memory"] = mem_info
        if self._last_error and status_val != "ok":
            info["error"] = self._last_error
        return info

    async def shutdown(self) -> None:
        """Stop subscriber loop and close Redis clients and pool gracefully."""
        self._stopping = True
        self._pubsub_active = False
        self._connected = False

        if self._listener_task is not None:
            self._listener_task.cancel()
            try:
                await self._listener_task
            except asyncio.CancelledError:
                pass
            except Exception:
                pass
            self._listener_task = None

        if self._client is not None:
            try:
                await self._client.aclose()
            except Exception:
                try:
                    await self._client.close()
                except Exception:
                    pass
            self._client = None

        if self._pool is not None:
            try:
                await self._pool.disconnect(inuse_connections=True)
            except Exception:
                pass
            self._pool = None


# Global singleton instance used by FastAPI lifespan, WebSocketManager, and health endpoints
redis_bridge = RedisEventBridge()
