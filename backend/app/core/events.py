"""
Aught2 Pickleball — Real-Time Event Dispatcher, Privacy Classification & Protocol

Every real-time event passes through `classify_event` + `dispatch_event` so
authorization, privacy scoping, platform sanitization, unique `event_id` tagging,
and Redis cross-worker Pub/Sub distribution are enforced in ONE central place.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from enum import Enum
from typing import Any
from uuid import UUID, uuid4

from app.core.websocket_manager import WebSocketManager, ws_manager
from app.permissions import Permission

logger = logging.getLogger(__name__)


class EventPrivacy(str, Enum):
    """Explicit event privacy classification enforced server-side before delivery."""
    PUBLIC = "public"
    CLUB_SCOPED = "club_scoped"
    USER_PRIVATE = "user_private"
    ROLE_RESTRICTED = "role_restricted"


class EventType(str, Enum):
    # Accounts & Users
    USER_REGISTERED = "user.registered"

    # Player / Profile
    PLAYER_PROFILE_UPDATED = "player.profile.updated"
    PLAYER_MEMBERSHIP_UPDATED = "player.membership.updated"

    # Clubs & Applications
    CLUB_UPDATED = "club.updated"
    CLUB_STAFF_UPDATED = "club.staff.updated"
    CLUB_APPLICATION_SUBMITTED = "club_application.submitted"
    CLUB_APPLICATION_REVIEWED = "club_application.reviewed"
    CLUB_POLICY_PUBLISHED = "club.policy.published"
    CLUB_POLICY_UPDATED = "club.policy.updated"
    CLUB_POLICY_ARCHIVED = "club.policy.archived"

    # Court Bookings & Availability
    BOOKING_CREATED = "booking.created"
    BOOKING_UPDATED = "booking.updated"
    BOOKING_CANCELLED = "booking.cancelled"
    COURT_AVAILABILITY_CHANGED = "court.availability.changed"

    # Tournaments
    TOURNAMENT_PUBLISHED = "tournament.published"
    TOURNAMENT_UPDATED = "tournament.updated"
    TOURNAMENT_REGISTRATION_CLOSED = "tournament.registration_closed"
    TOURNAMENT_STARTED = "tournament.started"
    TOURNAMENT_COMPLETED = "tournament.completed"
    TOURNAMENT_POSTPONED = "tournament.postponed"
    TOURNAMENT_CANCELLED = "tournament.cancelled"
    TOURNAMENT_REGISTRATION_CREATED = "tournament.registration.created"
    TOURNAMENT_REGISTRATION_CANCELLED = "tournament.registration.cancelled"
    MATCH_UPDATED = "match.updated"

    # Leagues
    LEAGUE_PUBLISHED = "league.published"
    LEAGUE_UPDATED = "league.updated"
    LEAGUE_REGISTRATION_CLOSED = "league.registration_closed"
    LEAGUE_STARTED = "league.started"
    LEAGUE_COMPLETED = "league.completed"
    LEAGUE_POSTPONED = "league.postponed"
    LEAGUE_CANCELLED = "league.cancelled"
    LEAGUE_REGISTRATION_CREATED = "league.registration.created"
    LEAGUE_REGISTRATION_CANCELLED = "league.registration.cancelled"
    LEAGUE_STANDINGS_UPDATED = "league.standings.updated"

    # Memberships
    MEMBERSHIP_APPROVED = "membership.approved"
    MEMBERSHIP_REVOKED = "membership.revoked"
    MEMBERSHIP_PLAN_UPDATED = "membership.plan.updated"

    # Events
    EVENT_PUBLISHED = "event.published"
    EVENT_UPDATED = "event.updated"
    EVENT_CANCELLED = "event.cancelled"
    EVENT_REGISTRATION_CREATED = "event.registration.created"
    EVENT_REGISTRATION_CANCELLED = "event.registration.cancelled"

    # Lessons
    LESSON_PUBLISHED = "lesson.published"
    LESSON_UPDATED = "lesson.updated"
    LESSON_CANCELLED = "lesson.cancelled"
    LESSON_REGISTRATION_CREATED = "lesson.registration.created"
    LESSON_REGISTRATION_CANCELLED = "lesson.registration.cancelled"

    # Payments
    PAYMENT_CONFIRMED = "payment.confirmed"
    PAYMENT_FAILED = "payment.failed"
    PAYMENT_CANCELLED = "payment.cancelled"
    PAYMENT_EXPIRED = "payment.expired"
    PAYMENT_REFUNDED = "payment.refunded"
    PAYMENT_UPDATED = "payment.updated"
    PAYMENT_CREATED = "payment.created"

    # Notifications
    NOTIFICATION_CREATED = "notification.created"

    # Legal & Compliance
    LEGAL_DOCUMENT_PUBLISHED = "legal.document.published"
    LEGAL_DOCUMENT_UPDATED = "legal.document.updated"
    LEGAL_ACCEPTANCE_UPDATED = "legal.acceptance.updated"

    # Platform Banners & Promotional Ads
    PLATFORM_BANNER_UPDATED = "platform.banner_updated"
    PLATFORM_SETTINGS_UPDATED = "platform_settings.updated"
    PROMOTIONAL_AD_UPDATED = "promotional_ad.updated"


# Explicit classification table:
#   event_name -> (EventPrivacy, required_staff_permission | None, is_platform_relevant)
_EXACT_PRIVACY_RULES: dict[str, tuple[EventPrivacy, Permission | None, bool]] = {
    EventType.USER_REGISTERED.value: (EventPrivacy.USER_PRIVATE, None, True),
    EventType.PLAYER_PROFILE_UPDATED.value: (EventPrivacy.USER_PRIVATE, Permission.MANAGE_MEMBERS, False),
    EventType.LEGAL_ACCEPTANCE_UPDATED.value: (EventPrivacy.USER_PRIVATE, None, False),
    EventType.NOTIFICATION_CREATED.value: (EventPrivacy.USER_PRIVATE, None, False),

    EventType.BOOKING_CREATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_BOOKINGS, False),
    EventType.BOOKING_UPDATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_BOOKINGS, False),
    EventType.BOOKING_CANCELLED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_BOOKINGS, False),

    EventType.PAYMENT_CONFIRMED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_PAYMENTS, False),
    EventType.PAYMENT_FAILED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_PAYMENTS, False),
    EventType.PAYMENT_CANCELLED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_PAYMENTS, False),
    EventType.PAYMENT_EXPIRED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_PAYMENTS, False),
    EventType.PAYMENT_REFUNDED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_PAYMENTS, False),
    EventType.PAYMENT_UPDATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_PAYMENTS, False),
    EventType.PAYMENT_CREATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_PAYMENTS, False),

    EventType.PLAYER_MEMBERSHIP_UPDATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_MEMBERS, True),
    EventType.MEMBERSHIP_APPROVED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_MEMBERS, True),
    EventType.MEMBERSHIP_REVOKED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_MEMBERS, True),
    EventType.CLUB_STAFF_UPDATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_ROLES, True),
    EventType.CLUB_APPLICATION_SUBMITTED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_CLUB, True),
    EventType.CLUB_APPLICATION_REVIEWED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_CLUB, True),

    EventType.EVENT_REGISTRATION_CREATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_EVENTS, False),
    EventType.EVENT_REGISTRATION_CANCELLED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_EVENTS, False),
    EventType.LESSON_REGISTRATION_CREATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_LESSONS, False),
    EventType.LESSON_REGISTRATION_CANCELLED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_LESSONS, False),
    EventType.TOURNAMENT_REGISTRATION_CREATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_TOURNAMENTS, False),
    EventType.TOURNAMENT_REGISTRATION_CANCELLED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_TOURNAMENTS, False),
    EventType.LEAGUE_REGISTRATION_CREATED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_LEAGUES, False),
    EventType.LEAGUE_REGISTRATION_CANCELLED.value: (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_LEAGUES, False),

    EventType.COURT_AVAILABILITY_CHANGED.value: (EventPrivacy.CLUB_SCOPED, None, False),
    EventType.CLUB_UPDATED.value: (EventPrivacy.PUBLIC, None, True),
    EventType.CLUB_POLICY_PUBLISHED.value: (EventPrivacy.PUBLIC, None, False),
    EventType.CLUB_POLICY_UPDATED.value: (EventPrivacy.CLUB_SCOPED, None, False),
    EventType.CLUB_POLICY_ARCHIVED.value: (EventPrivacy.PUBLIC, None, False),

    EventType.TOURNAMENT_PUBLISHED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_TOURNAMENTS, True),
    EventType.TOURNAMENT_UPDATED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_TOURNAMENTS, True),
    EventType.TOURNAMENT_REGISTRATION_CLOSED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_TOURNAMENTS, True),
    EventType.TOURNAMENT_STARTED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_TOURNAMENTS, True),
    EventType.TOURNAMENT_COMPLETED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_TOURNAMENTS, True),
    EventType.TOURNAMENT_POSTPONED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_TOURNAMENTS, True),
    EventType.TOURNAMENT_CANCELLED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_TOURNAMENTS, True),
    EventType.MATCH_UPDATED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_MATCHES, False),

    EventType.LEAGUE_PUBLISHED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LEAGUES, True),
    EventType.LEAGUE_UPDATED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LEAGUES, True),
    EventType.LEAGUE_REGISTRATION_CLOSED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LEAGUES, True),
    EventType.LEAGUE_STARTED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LEAGUES, True),
    EventType.LEAGUE_COMPLETED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LEAGUES, True),
    EventType.LEAGUE_POSTPONED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LEAGUES, True),
    EventType.LEAGUE_CANCELLED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LEAGUES, True),
    EventType.LEAGUE_STANDINGS_UPDATED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LEAGUES, False),

    EventType.EVENT_PUBLISHED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_EVENTS, False),
    EventType.EVENT_UPDATED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_EVENTS, False),
    EventType.EVENT_CANCELLED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_EVENTS, False),

    EventType.LESSON_PUBLISHED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LESSONS, False),
    EventType.LESSON_UPDATED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LESSONS, False),
    EventType.LESSON_CANCELLED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_LESSONS, False),
    EventType.MEMBERSHIP_PLAN_UPDATED.value: (EventPrivacy.CLUB_SCOPED, Permission.MANAGE_MEMBERSHIPS, False),

    EventType.LEGAL_DOCUMENT_PUBLISHED.value: (EventPrivacy.PUBLIC, None, True),
    EventType.LEGAL_DOCUMENT_UPDATED.value: (EventPrivacy.PUBLIC, None, True),
    EventType.PLATFORM_BANNER_UPDATED.value: (EventPrivacy.PUBLIC, None, True),
}


def classify_event(
    event_name: str,
    data: dict[str, Any] | None = None,
    club_id: UUID | str | None = None,
    user_id: UUID | str | None = None,
) -> tuple[EventPrivacy, Permission | None, bool]:
    """
    Determine the authoritative (EventPrivacy, required_permission, is_platform_relevant)
    tuple for an outgoing event. Fails closed on private or unknown events.
    """
    cleaned = data or {}

    if event_name == EventType.PROMOTIONAL_AD_UPDATED.value:
        if cleaned.get("is_global") or club_id is None:
            return (EventPrivacy.PUBLIC, None, True)
        return (EventPrivacy.CLUB_SCOPED, None, True)

    if event_name.startswith(("support_ticket.", "support.ticket.")):
        return (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_CLUB, True)

    if event_name in _EXACT_PRIVACY_RULES:
        privacy, perm, platform_rel = _EXACT_PRIVACY_RULES[event_name]
        # Never expose private events/tournaments to non-staff club channels
        if str(cleaned.get("visibility") or "").lower() == "private" and perm is not None:
            return (EventPrivacy.ROLE_RESTRICTED, perm, platform_rel)
        return (privacy, perm, platform_rel)

    # Prefix fallbacks for dynamically named sensitive namespaces
    if event_name.startswith(("payment.", "booking.")):
        perm = Permission.MANAGE_PAYMENTS if event_name.startswith("payment.") else Permission.MANAGE_BOOKINGS
        return (EventPrivacy.ROLE_RESTRICTED, perm, False)
    if event_name.startswith(("player.membership.", "membership.", "club.membership_request.")):
        return (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_MEMBERS, True)
    if event_name.startswith("club.staff.") or event_name.startswith("custom_role."):
        return (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_ROLES, True)
    if event_name.startswith("platform_settings."):
        return (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_CLUB, True)
    if event_name.startswith("club_application."):
        return (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_CLUB, True)
    if event_name.startswith("user."):
        return (EventPrivacy.USER_PRIVATE, None, True)
    if event_name.startswith(("notification.", "player.profile.")):
        return (EventPrivacy.USER_PRIVATE, None, False)

    # Fail closed for unrecognized events
    if user_id and not club_id:
        return (EventPrivacy.USER_PRIVATE, None, False)
    if club_id:
        return (EventPrivacy.ROLE_RESTRICTED, Permission.MANAGE_CLUB, False)
    return (EventPrivacy.USER_PRIVATE, None, False)


def serialize_for_event(obj: Any) -> Any:
    """Helper to ensure all UUIDs and datetimes are JSON-serializable."""
    if isinstance(obj, UUID):
        return str(obj)
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, dict):
        return {k: serialize_for_event(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple, set)):
        return [serialize_for_event(x) for x in obj]
    return obj


_SENSITIVE_PLATFORM_KEYS = ("payment_id", "payment_reference", "payment_status", "amount", "reference")


def _coerce_uuid(val: UUID | str | None) -> UUID | None:
    if val is None or isinstance(val, UUID):
        return val
    try:
        return UUID(str(val))
    except Exception:
        return None


def prepare_event_envelope(
    event_type: EventType | str,
    data: dict[str, Any] | None = None,
    club_id: UUID | str | None = None,
    user_id: UUID | str | None = None,
    exclude_user_id: UUID | str | None = None,
    event_id: str | None = None,
) -> dict[str, Any]:
    """
    Build the single authoritative, server-classified delivery descriptor
    shared by direct dispatch and the transactional outbox relay.
    """
    event_name = event_type.value if isinstance(event_type, EventType) else str(event_type)
    cleaned_data = serialize_for_event(data or {})
    resolved_event_id = event_id or str(uuid4())
    club_str = str(club_id) if club_id else None
    user_str = str(user_id) if user_id else None
    exclude_str = str(exclude_user_id) if exclude_user_id else None

    privacy, required_perm, is_platform_relevant = classify_event(
        event_name, cleaned_data, club_id=club_str, user_id=user_str
    )

    payload = {
        "event_id": resolved_event_id,
        "type": event_name,
        "privacy": privacy.value,
        "data": cleaned_data,
        "club_id": club_str,
        "user_id": user_str,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }

    control: dict[str, Any] | None = None
    if user_str and (
        event_name in ("user.suspended", "user.sessions_revoked")
        or (event_name == "user.status_updated" and cleaned_data.get("is_active") is False)
    ):
        control = {"action": "evict_user", "user_id": user_str}
    elif club_str and event_name == EventType.CLUB_UPDATED.value and cleaned_data.get("is_active") is False:
        control = {"action": "evict_club", "club_id": club_str}
    elif club_str and user_str:
        if event_name == EventType.MEMBERSHIP_APPROVED.value or (
            event_name == EventType.PLAYER_MEMBERSHIP_UPDATED.value
            and str(cleaned_data.get("status") or "").lower() == "active"
        ):
            control = {"action": "subscribe_user", "user_id": user_str, "club_id": club_str}
        elif event_name == EventType.CLUB_STAFF_UPDATED.value and cleaned_data.get("is_active") is True:
            control = {
                "action": "subscribe_user",
                "user_id": user_str,
                "club_id": club_str,
                "channels": [club_str],
            }
        elif (
            event_name == EventType.MEMBERSHIP_REVOKED.value
            or (
                event_name == EventType.PLAYER_MEMBERSHIP_UPDATED.value
                and str(cleaned_data.get("status") or "").lower() in ("suspended", "expired", "inactive")
            )
            or (event_name == EventType.CLUB_STAFF_UPDATED.value and cleaned_data.get("is_active") is False)
        ):
            control = {"action": "unsubscribe_user", "user_id": user_str, "club_id": club_str}

    target_users: list[str] = [user_str] if (user_str and user_str != exclude_str) else []
    target_channels: list[str] = []
    broadcast_all = False

    if privacy == EventPrivacy.USER_PRIVATE:
        if (
            event_name == EventType.PLAYER_PROFILE_UPDATED.value
            and club_str
            and required_perm is not None
        ):
            target_channels.append(f"{club_str}:perm:{required_perm.value}")
            target_channels.append(f"{club_str}:staff")
    elif privacy == EventPrivacy.ROLE_RESTRICTED:
        if club_str:
            if required_perm is not None:
                target_channels.append(f"{club_str}:perm:{required_perm.value}")
            target_channels.append(f"{club_str}:staff")
    elif privacy == EventPrivacy.CLUB_SCOPED:
        if club_str:
            target_channels.append(club_str)
    elif privacy == EventPrivacy.PUBLIC:
        broadcast_all = True

    platform_payload: dict[str, Any] | None = None
    if is_platform_relevant and not broadcast_all:
        sanitized_data = {
            k: v for k, v in cleaned_data.items() if k not in _SENSITIVE_PLATFORM_KEYS
        }
        platform_payload = {**payload, "data": sanitized_data}

    return {
        "event_id": resolved_event_id,
        "event_type": event_name,
        "privacy": privacy.value,
        "club_id": club_str,
        "user_id": user_str,
        "exclude_user_id": exclude_str,
        "payload": payload if (target_users or target_channels or broadcast_all) else None,
        "target_users": target_users,
        "target_channels": target_channels,
        "broadcast_all": broadcast_all,
        "control": control,
        "platform_payload": platform_payload,
    }


async def deliver_prepared_envelope(
    envelope: dict[str, Any],
    *,
    manager: WebSocketManager | None = None,
) -> bool:
    """
    Deliver a prepared authorization envelope locally and across Redis Pub/Sub.
    Returns True only when every required stream completed durably (locally if Redis
    is not configured, or accepted by Redis Pub/Sub when Redis is configured).
    """
    target_manager = manager if manager is not None else ws_manager
    ok_primary = True
    ok_platform = True

    has_primary = bool(
        envelope.get("target_users")
        or envelope.get("target_channels")
        or envelope.get("broadcast_all")
        or envelope.get("control")
    )
    if has_primary:
        _, ok_primary = await target_manager.deliver_event_reliable(
            payload=envelope.get("payload"),
            target_users=envelope.get("target_users"),
            target_channels=envelope.get("target_channels"),
            exclude_user_id=envelope.get("exclude_user_id"),
            broadcast_all=bool(envelope.get("broadcast_all", False)),
            control=envelope.get("control"),
        )

    platform_payload = envelope.get("platform_payload")
    if platform_payload is not None:
        _, ok_platform = await target_manager.deliver_event_reliable(
            payload=platform_payload,
            target_channels=["platform"],
            exclude_user_id=envelope.get("exclude_user_id"),
        )

    return bool(ok_primary and ok_platform)


async def enqueue_outbox_event(
    db: Any,
    event_type: EventType | str,
    data: dict[str, Any] | None = None,
    club_id: UUID | str | None = None,
    user_id: UUID | str | None = None,
    exclude_user_id: UUID | str | None = None,
    aggregate_type: str | None = None,
    aggregate_id: UUID | str | None = None,
    max_attempts: int | None = None,
) -> str:
    """
    Persist a classified event into `outbox_events` within the caller's active
    database transaction so commit/rollback is strictly atomic with business state.
    Returns the deterministic `event_id`.
    """
    from app.core.config import get_settings
    from app.models.outbox_event import OutboxEvent, OutboxStatus

    envelope = prepare_event_envelope(
        event_type=event_type,
        data=data,
        club_id=club_id,
        user_id=user_id,
        exclude_user_id=exclude_user_id,
    )
    now = datetime.now(timezone.utc)
    resolved_max = max_attempts or max(1, int(getattr(get_settings(), "OUTBOX_MAX_ATTEMPTS", 12) or 12))
    row = OutboxEvent(
        event_id=envelope["event_id"],
        event_type=envelope["event_type"],
        privacy=envelope["privacy"],
        aggregate_type=aggregate_type,
        aggregate_id=str(aggregate_id) if aggregate_id else None,
        club_id=_coerce_uuid(club_id),
        user_id=_coerce_uuid(user_id),
        envelope=envelope,
        status=OutboxStatus.PENDING,
        attempts=0,
        max_attempts=resolved_max,
        next_attempt_at=now,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    return envelope["event_id"]


async def _persist_failed_dispatch_to_outbox(envelope: dict[str, Any], error_msg: str) -> None:
    """Persist an undelivered direct event to `outbox_events` so the relay recovers it."""
    from app.core.config import get_settings
    from app.core.database import AsyncSessionLocal
    from app.models.outbox_event import OutboxEvent, OutboxStatus

    try:
        settings = get_settings()
        if settings.APP_ENV == "test":
            return
        now = datetime.now(timezone.utc)
        max_attempts = max(1, int(getattr(settings, "OUTBOX_MAX_ATTEMPTS", 12) or 12))
        async with AsyncSessionLocal() as session:
            row = OutboxEvent(
                event_id=envelope["event_id"],
                event_type=envelope["event_type"],
                privacy=envelope["privacy"],
                club_id=_coerce_uuid(envelope.get("club_id")),
                user_id=_coerce_uuid(envelope.get("user_id")),
                envelope=envelope,
                status=OutboxStatus.PENDING,
                attempts=1,
                max_attempts=max_attempts,
                next_attempt_at=now + timedelta(seconds=2),
                last_error=error_msg[:300] if error_msg else "direct_dispatch_failed",
                created_at=now,
                updated_at=now,
            )
            session.add(row)
            await session.commit()
        from app.services.outbox_relay import poke_outbox_relay
        poke_outbox_relay()
    except Exception as outbox_exc:
        logger.warning("Outbox fallback persistence skipped for %s: %s", envelope.get("event_type"), type(outbox_exc).__name__)


async def dispatch_event(
    event_type: EventType | str,
    data: dict[str, Any] | None = None,
    club_id: UUID | str | None = None,
    user_id: UUID | str | None = None,
    exclude_user_id: UUID | str | None = None,
    manager: WebSocketManager | None = None,
) -> None:
    """
    Classify, wrap, deduplicate-tag, and deliver an event strictly to authorized
    recipients locally and across peer workers via Redis Pub/Sub.
    Falls back to the Transactional Outbox if Redis/WS dispatch fails in non-test environments.
    """
    envelope = prepare_event_envelope(
        event_type=event_type,
        data=data,
        club_id=club_id,
        user_id=user_id,
        exclude_user_id=exclude_user_id,
    )
    try:
        ok = await deliver_prepared_envelope(envelope, manager=manager)
        if not ok and manager is None:
            await _persist_failed_dispatch_to_outbox(envelope, "redis_publish_failed")
        else:
            logger.debug(
                "Dispatched event: id=%s type=%s privacy=%s club=%s user=%s",
                envelope["event_id"][:8],
                envelope["event_type"],
                envelope["privacy"],
                envelope["club_id"],
                envelope["user_id"],
            )
    except Exception as exc:
        logger.error("Failed to dispatch event %s: %s", envelope["event_type"], type(exc).__name__)
        if manager is None:
            await _persist_failed_dispatch_to_outbox(envelope, type(exc).__name__)


def dispatch_event_background(
    event_type: EventType | str,
    data: dict[str, Any] | None = None,
    club_id: UUID | str | None = None,
    user_id: UUID | str | None = None,
    exclude_user_id: UUID | str | None = None,
) -> None:
    """Non-blocking background helper for synchronous or fire-and-forget contexts."""
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(
            dispatch_event(
                event_type=event_type,
                data=data,
                club_id=club_id,
                user_id=user_id,
                exclude_user_id=exclude_user_id,
            )
        )
    except RuntimeError:
        asyncio.run(
            dispatch_event(
                event_type=event_type,
                data=data,
                club_id=club_id,
                user_id=user_id,
                exclude_user_id=exclude_user_id,
            )
        )
