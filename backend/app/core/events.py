"""
Aught2 Pickleball — Real-Time Event Dispatcher & Protocol
Defines event types, payloads, and post-commit dispatch mechanisms.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from enum import Enum
from typing import Any
from uuid import UUID

from app.core.websocket_manager import ws_manager

logger = logging.getLogger(__name__)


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
    TOURNAMENT_CANCELLED = "tournament.cancelled"
    TOURNAMENT_REGISTRATION_CREATED = "tournament.registration.created"
    TOURNAMENT_REGISTRATION_CANCELLED = "tournament.registration.cancelled"
    MATCH_UPDATED = "match.updated"

    # Leagues
    LEAGUE_PUBLISHED = "league.published"
    LEAGUE_UPDATED = "league.updated"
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
    EVENT_REGISTRATION_CREATED = "event.registration.created"
    EVENT_REGISTRATION_CANCELLED = "event.registration.cancelled"

    # Lessons
    LESSON_PUBLISHED = "lesson.published"
    LESSON_UPDATED = "lesson.updated"
    LESSON_REGISTRATION_CREATED = "lesson.registration.created"
    LESSON_REGISTRATION_CANCELLED = "lesson.registration.cancelled"

    # Payments
    PAYMENT_CONFIRMED = "payment.confirmed"
    PAYMENT_FAILED = "payment.failed"
    PAYMENT_CANCELLED = "payment.cancelled"
    PAYMENT_EXPIRED = "payment.expired"
    PAYMENT_REFUNDED = "payment.refunded"

    # Notifications
    NOTIFICATION_CREATED = "notification.created"

    # Legal & Compliance
    LEGAL_DOCUMENT_PUBLISHED = "legal.document.published"
    LEGAL_DOCUMENT_UPDATED = "legal.document.updated"
    LEGAL_ACCEPTANCE_UPDATED = "legal.acceptance.updated"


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


async def dispatch_event(
    event_type: EventType | str,
    data: dict[str, Any] | None = None,
    club_id: UUID | str | None = None,
    user_id: UUID | str | None = None,
    exclude_user_id: UUID | str | None = None,
) -> None:
    """
    Dispatch an event to connected clients.
    - If user_id is provided, delivers directly to that user's private channel.
    - If club_id is provided, broadcasts to all clients subscribed to that club.
    - If neither is provided, broadcasts globally.
    """
    event_name = event_type.value if isinstance(event_type, EventType) else str(event_type)
    cleaned_data = serialize_for_event(data or {})

    payload = {
        "type": event_name,
        "data": cleaned_data,
        "club_id": str(club_id) if club_id else None,
        "user_id": str(user_id) if user_id else None,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }

    # Never forward payment.* transaction streams or payment references to Platform Admin sockets
    is_platform_relevant = (
        event_name.startswith(
            (
                "player.membership.",
                "membership.",
                "club.staff.",
                "club_application.",
                "user.",
            )
        )
        or event_name == EventType.CLUB_UPDATED.value
    )

    def _build_platform_payload() -> dict[str, Any]:
        sanitized_data = {
            k: v
            for k, v in cleaned_data.items()
            if k not in ("payment_id", "payment_reference", "payment_status", "amount", "reference")
        }
        return {
            **payload,
            "data": sanitized_data,
        }

    try:
        if user_id and not club_id:
            # Deliver solely to target user
            await ws_manager.broadcast_to_user(user_id, payload)
            if is_platform_relevant:
                await ws_manager.broadcast_to_club(
                    "platform", _build_platform_payload(), exclude_user_id=exclude_user_id
                )
        elif club_id:
            if event_name in (
                EventType.CLUB_POLICY_PUBLISHED.value,
                EventType.CLUB_POLICY_ARCHIVED.value,
                EventType.CLUB_UPDATED.value,
            ):
                # Public club policy lifecycle & club status/profile updates affect browsing players too
                await ws_manager.broadcast_all(payload)
                if is_platform_relevant:
                    await ws_manager.broadcast_to_club(
                        "platform", _build_platform_payload(), exclude_user_id=exclude_user_id
                    )
                if event_name == EventType.CLUB_UPDATED.value and cleaned_data.get("is_active") is False:
                    await ws_manager.evict_club(club_id)
            else:
                # Privacy-sensitive club events (bookings, payments, individual memberships, staff)
                # route ONLY to the club's :staff channel + the specific target user_id (not peer players).
                is_staff_scoped = (
                    event_name.startswith(
                        (
                            "payment.",
                            "booking.",
                            "club.staff.",
                            "player.membership.",
                            "club.membership_request.",
                        )
                    )
                    or event_name in (EventType.MEMBERSHIP_APPROVED.value, EventType.MEMBERSHIP_REVOKED.value)
                )
                target_channel = f"{club_id}:staff" if is_staff_scoped else club_id
                # Avoid duplicate delivery when target user also belongs to target_channel
                effective_exclude = exclude_user_id or user_id
                await ws_manager.broadcast_to_club(target_channel, payload, exclude_user_id=effective_exclude)
                # Also deliver directly to the target user
                if user_id and (not exclude_user_id or str(user_id) != str(exclude_user_id)):
                    await ws_manager.broadcast_to_user(user_id, payload)
                # Deliver non-financial club, staff, application & membership lifecycle updates to Platform Admin sockets
                if is_platform_relevant:
                    await ws_manager.broadcast_to_club(
                        "platform", _build_platform_payload(), exclude_user_id=exclude_user_id
                    )
                # Keep server-side WebSocket club channel subscriptions synchronized in real time
                if user_id:
                    if event_name == EventType.MEMBERSHIP_APPROVED.value or (
                        event_name == EventType.PLAYER_MEMBERSHIP_UPDATED.value
                        and str(cleaned_data.get("status") or "").lower() == "active"
                    ):
                        await ws_manager.subscribe_user_to_club(user_id, club_id)
                    elif event_name == EventType.CLUB_STAFF_UPDATED.value and cleaned_data.get("is_active") is True:
                        await ws_manager.subscribe_user_to_club(user_id, club_id)
                        await ws_manager.subscribe_user_to_club(user_id, f"{club_id}:staff")
                    elif event_name == EventType.MEMBERSHIP_REVOKED.value or (
                        event_name == EventType.PLAYER_MEMBERSHIP_UPDATED.value
                        and str(cleaned_data.get("status") or "").lower() in ("suspended", "expired", "inactive")
                    ) or (
                        event_name == EventType.CLUB_STAFF_UPDATED.value
                        and cleaned_data.get("is_active") is False
                    ):
                        await ws_manager.unsubscribe_user_from_club(user_id, club_id)
        elif is_platform_relevant:
            await ws_manager.broadcast_to_club(
                "platform", _build_platform_payload(), exclude_user_id=exclude_user_id
            )
        else:
            # Broadcast to all
            await ws_manager.broadcast_all(payload)

        logger.debug(
            "Dispatched event: type=%s club=%s user=%s",
            event_name,
            club_id,
            user_id,
        )
    except Exception as exc:
        logger.error("Failed to dispatch event %s: %s", event_name, exc, exc_info=True)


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
        # If no loop is running, run synchronously with asyncio.run
        asyncio.run(
            dispatch_event(
                event_type=event_type,
                data=data,
                club_id=club_id,
                user_id=user_id,
                exclude_user_id=exclude_user_id,
            )
        )
