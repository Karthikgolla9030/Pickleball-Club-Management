"""
Aught2 Pickleball — Transactional Outbox Relay & Retention Service

Relays committed `outbox_events` records to WebSockets / Redis Pub/Sub safely
across concurrent workers (`FOR UPDATE SKIP LOCKED` on PostgreSQL), handles transient
Redis outages with exponential backoff without reverting committed DB transactions,
and enforces retention cleanup for delivered/expired dead-letter records.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import logging
from typing import Sequence

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.events import deliver_prepared_envelope
from app.core.websocket_manager import WebSocketManager
from app.models.outbox_event import OutboxEvent, OutboxStatus

logger = logging.getLogger(__name__)

_SQLITE_OUTBOX_LOCK = asyncio.Lock()
_OUTBOX_WAKE_EVENT: asyncio.Event | None = None


def _is_postgres_session(db: AsyncSession) -> bool:
    try:
        bind = db.get_bind()
        return getattr(bind.dialect, "name", "") == "postgresql"
    except Exception:
        return False


def poke_outbox_relay() -> None:
    """Signal the running background outbox relay loop to wake immediately."""
    if _OUTBOX_WAKE_EVENT is not None:
        try:
            _OUTBOX_WAKE_EVENT.set()
        except Exception:
            pass


def _compute_backoff_seconds(attempts: int) -> int:
    # 2s, 4s, 8s, 16s, 32s, 64s, 128s, capped at 300s
    exponent = max(1, min(int(attempts), 8))
    return min(300, 2 ** exponent)


async def _relay_locked_rows(
    db: AsyncSession,
    rows: Sequence[OutboxEvent],
    *,
    now: datetime,
    manager: WebSocketManager | None = None,
) -> dict[str, int]:
    delivered = 0
    retried = 0
    failed = 0

    for row in rows:
        try:
            ok = await deliver_prepared_envelope(row.envelope, manager=manager)
        except Exception as exc:
            ok = False
            row.last_error = f"{type(exc).__name__}: {str(exc)[:300]}"
        else:
            if not ok:
                row.last_error = "redis_publish_failed"

        row.updated_at = now
        if ok:
            row.status = OutboxStatus.DELIVERED
            row.delivered_at = now
            row.last_error = None
            delivered += 1
        else:
            row.attempts = int(row.attempts or 0) + 1
            if row.attempts >= int(row.max_attempts or 12):
                row.status = OutboxStatus.FAILED
                failed += 1
            else:
                delay = _compute_backoff_seconds(row.attempts)
                row.next_attempt_at = now + timedelta(seconds=delay)
                retried += 1

    await db.commit()
    return {"claimed": len(rows), "delivered": delivered, "retried": retried, "failed": failed}


async def dispatch_outbox_events_for_ids(
    db: AsyncSession,
    event_ids: Sequence[str],
    *,
    manager: WebSocketManager | None = None,
) -> dict[str, int]:
    """
    Immediately attempt delivery for specific newly-committed `event_id`s.
    Safe to call post-commit; transient Redis failures leave rows `pending`
    with backoff so the background relay recovers automatically.
    """
    ids = [str(eid) for eid in event_ids if eid]
    if not ids:
        return {"claimed": 0, "delivered": 0, "retried": 0, "failed": 0}

    now = datetime.now(timezone.utc)
    is_pg = _is_postgres_session(db)

    async def _run() -> dict[str, int]:
        stmt = (
            select(OutboxEvent)
            .where(
                OutboxEvent.status == OutboxStatus.PENDING,
                OutboxEvent.event_id.in_(ids),
            )
            .order_by(OutboxEvent.created_at.asc(), OutboxEvent.id.asc())
        )
        if is_pg:
            stmt = stmt.with_for_update(skip_locked=True)
        rows = (await db.execute(stmt)).scalars().all()
        if not rows:
            return {"claimed": 0, "delivered": 0, "retried": 0, "failed": 0}
        return await _relay_locked_rows(db, rows, now=now, manager=manager)

    if is_pg:
        res = await _run()
    else:
        async with _SQLITE_OUTBOX_LOCK:
            res = await _run()
    if res.get("retried", 0) > 0:
        poke_outbox_relay()
    return res


async def relay_pending_outbox_events(
    db: AsyncSession,
    *,
    batch_size: int | None = None,
    manager: WebSocketManager | None = None,
) -> dict[str, int]:
    """
    Claim due `pending` outbox records (`next_attempt_at <= now`) and publish them.
    Concurrent workers coordinate safely via PostgreSQL `FOR UPDATE SKIP LOCKED`.
    """
    settings = get_settings()
    limit = max(1, int(batch_size or getattr(settings, "OUTBOX_BATCH_SIZE", 50) or 50))
    now = datetime.now(timezone.utc)
    is_pg = _is_postgres_session(db)

    async def _run() -> dict[str, int]:
        stmt = (
            select(OutboxEvent)
            .where(
                OutboxEvent.status == OutboxStatus.PENDING,
                OutboxEvent.next_attempt_at <= now,
            )
            .order_by(OutboxEvent.created_at.asc(), OutboxEvent.id.asc())
            .limit(limit)
        )
        if is_pg:
            stmt = stmt.with_for_update(skip_locked=True)
        rows = (await db.execute(stmt)).scalars().all()
        if not rows:
            return {"claimed": 0, "delivered": 0, "retried": 0, "failed": 0}
        return await _relay_locked_rows(db, rows, now=now, manager=manager)

    if is_pg:
        res = await _run()
    else:
        async with _SQLITE_OUTBOX_LOCK:
            res = await _run()
    if res.get("retried", 0) > 0:
        poke_outbox_relay()
    return res


async def cleanup_outbox_events(
    db: AsyncSession,
    *,
    delivered_retention_hours: int | None = None,
    failed_retention_days: int | None = None,
) -> dict[str, int]:
    """Prune aged delivered and dead-lettered outbox records beyond retention windows."""
    settings = get_settings()
    del_hours = max(
        1,
        int(
            delivered_retention_hours
            if delivered_retention_hours is not None
            else getattr(settings, "OUTBOX_DELIVERED_RETENTION_HOURS", 72)
        ),
    )
    fail_days = max(
        1,
        int(
            failed_retention_days
            if failed_retention_days is not None
            else getattr(settings, "OUTBOX_FAILED_RETENTION_DAYS", 30)
        ),
    )
    now = datetime.now(timezone.utc)
    del_cutoff = now - timedelta(hours=del_hours)
    fail_cutoff = now - timedelta(days=fail_days)

    res_del = await db.execute(
        delete(OutboxEvent).where(
            OutboxEvent.status == OutboxStatus.DELIVERED,
            OutboxEvent.delivered_at.is_not(None),
            OutboxEvent.delivered_at < del_cutoff,
        )
    )
    res_fail = await db.execute(
        delete(OutboxEvent).where(
            OutboxEvent.status == OutboxStatus.FAILED,
            OutboxEvent.updated_at < fail_cutoff,
        )
    )
    await db.commit()
    return {
        "deleted_delivered": int(res_del.rowcount or 0),
        "deleted_failed": int(res_fail.rowcount or 0),
    }


async def process_outbox_cycle() -> dict[str, int]:
    """Run one relay + periodic retention pass using a fresh database session."""
    from app.core.database import AsyncSessionLocal

    totals = {"claimed": 0, "delivered": 0, "retried": 0, "failed": 0, "cleaned": 0}
    async with AsyncSessionLocal() as db:
        res = await relay_pending_outbox_events(db)
        totals.update(res)
        # Drain backlog if a full batch was claimed
        while res["claimed"] >= int(getattr(get_settings(), "OUTBOX_BATCH_SIZE", 50) or 50) and res["delivered"] > 0:
            res = await relay_pending_outbox_events(db)
            totals["claimed"] += res["claimed"]
            totals["delivered"] += res["delivered"]
            totals["retried"] += res["retried"]
            totals["failed"] += res["failed"]
    return totals


async def outbox_relay_loop(interval_seconds: int = 30) -> None:
    """
    Background outbox relay loop optimized for single-worker free infrastructure:
    idles at `interval_seconds` when empty (preserving 0.1 CPU & Neon compute),
    and wakes immediately on post-commit pokes or uses short 5s retry polls while
    pending/retried events remain.
    """
    global _OUTBOX_WAKE_EVENT
    _OUTBOX_WAKE_EVENT = asyncio.Event()
    cleanup_tick = 0
    settings = get_settings()
    retry_wait = max(2, int(getattr(settings, "OUTBOX_RETRY_POLL_SECONDS", 5) or 5))
    idle_wait = max(5, int(interval_seconds or 30))

    try:
        while True:
            had_backlog = False
            try:
                cycle_stats = await process_outbox_cycle()
                had_backlog = bool(cycle_stats.get("retried", 0) > 0 or cycle_stats.get("claimed", 0) > 0)
                cleanup_tick += 1
                # Run retention pruning roughly once per hour
                if cleanup_tick >= max(1, 3600 // idle_wait):
                    cleanup_tick = 0
                    from app.core.database import AsyncSessionLocal
                    async with AsyncSessionLocal() as db:
                        await cleanup_outbox_events(db)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Outbox relay loop error: %s", type(exc).__name__)

            _OUTBOX_WAKE_EVENT.clear()
            wait_seconds = retry_wait if had_backlog else idle_wait
            try:
                await asyncio.wait_for(_OUTBOX_WAKE_EVENT.wait(), timeout=wait_seconds)
                # Brief coalesce delay so callers' DB commits settle before claiming rows
                await asyncio.sleep(0.05)
            except asyncio.TimeoutError:
                pass
    finally:
        _OUTBOX_WAKE_EVENT = None
