"""
Aught2 Pickleball — WebSocket Real-Time Endpoint
Provides authenticated WebSocket connectivity for Player, Club Staff, and Platform Admin portals.
Never trusts client-supplied user IDs, roles, or subscription claims — derives all
channels and permissions exclusively from the authenticated database user.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
import re
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from sqlalchemy import or_, select, update
from sqlalchemy.orm import selectinload
from starlette.websockets import WebSocketState

from app.core import database as app_db
from app.core.config import get_settings
from app.core.rate_limit import extract_client_ip, rate_limiter
from app.core.security import (
    decode_access_token_claims,
    hash_opaque_token,
    is_token_version_valid,
)
from app.core.websocket_manager import ws_manager
from app.models.auth_session import UserSession, WebSocketTicket
from app.models.club import Club
from app.models.club_membership import ClubMembership
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.user import User
from app.permissions import Permission, membership_has_permission

logger = logging.getLogger(__name__)

ws_router = APIRouter(tags=["Real-Time WebSockets"])

_MAX_WS_CONNECTIONS = 200
_MAX_WS_MESSAGE_BYTES = 4096
_LOCALHOST_ORIGIN_RE = re.compile(
    r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    re.IGNORECASE,
)
_PROD_VERCEL_ORIGIN_RE = re.compile(
    r"^https://pickleball-club-management(-[a-zA-Z0-9-]+)?\.vercel\.app$"
)


def _as_aware_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _is_ws_origin_allowed(origin: str | None) -> bool:
    if not origin:
        return True  # Native / mobile / CLI WebSocket clients may omit Origin
    clean_origin = origin.strip().rstrip("/")
    settings = get_settings()
    if settings.is_development:
        return bool(_LOCALHOST_ORIGIN_RE.match(clean_origin)) or (
            clean_origin in settings.CORS_ORIGINS
        )
    if settings.is_production and _LOCALHOST_ORIGIN_RE.match(clean_origin):
        return False
    if clean_origin in settings.CORS_ORIGINS:
        return True
    return bool(_PROD_VERCEL_ORIGIN_RE.match(clean_origin))


async def _get_user_authorized_clubs(user_id: UUID) -> list[str]:
    """
    Retrieve all server-authorized channels for user_id:
      - Active clubs with active staff or active non-expired player membership (`<club_id>`)
      - Granular staff permission sub-channels (`<club_id>:perm:<permission>`) based on
        authoritative role & custom role evaluation (`membership_has_permission`)
      - `"platform"` strictly for active platform owner emails
    """
    channels: set[str] = set()
    async with app_db.AsyncSessionLocal() as session:
        # 1. Staff memberships on active clubs (eager-load custom_role for permission lookup)
        staff_res = await session.execute(
            select(ClubMembership)
            .options(selectinload(ClubMembership.custom_role))
            .join(Club, Club.id == ClubMembership.club_id)
            .where(
                ClubMembership.user_id == user_id,
                ClubMembership.is_active == True,  # noqa: E712
                Club.is_active.is_(True),
            )
        )
        for membership in staff_res.scalars().all():
            cid_str = str(membership.club_id)
            channels.add(cid_str)
            # Grant ONLY the permission sub-channels authorized by role / custom role
            for perm in Permission:
                if membership_has_permission(membership, perm):
                    channels.add(f"{cid_str}:perm:{perm.value}")

        # 2. Player memberships (strictly active, non-expired, on active clubs — never staff/perm)
        now = datetime.now(timezone.utc)
        player_res = await session.execute(
            select(ClubPlayerMembership.club_id)
            .join(Club, Club.id == ClubPlayerMembership.club_id)
            .where(
                ClubPlayerMembership.user_id == user_id,
                ClubPlayerMembership.status == PlayerMembershipStatus.ACTIVE,
                Club.is_active.is_(True),
                or_(
                    ClubPlayerMembership.expires_at.is_(None),
                    ClubPlayerMembership.expires_at >= now,
                ),
            )
        )
        for row in player_res.scalars().all():
            channels.add(str(row))

        # 3. Platform admin stream (verified strictly against PLATFORM_OWNER_EMAILS)
        from app.core.config import get_settings
        u_res = await session.execute(select(User).where(User.id == user_id))
        u_obj = u_res.scalar_one_or_none()
        if u_obj and u_obj.is_active:
            owner_emails = {
                e.strip().lower()
                for e in (get_settings().PLATFORM_OWNER_EMAILS or [])
                if e and e.strip()
            }
            if (u_obj.email or "").strip().lower() in owner_emails:
                channels.add("platform")

    return sorted(channels)


async def _reject_ws(websocket: WebSocket, code: str, error: str) -> None:
    if websocket.client_state == WebSocketState.CONNECTING:
        await websocket.accept()
    await websocket.send_text(
        json.dumps({"type": "auth.failed", "error": error, "code": code})
    )
    await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason=error)


@ws_router.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    ticket: str | None = Query(default=None),
    token: str | None = Query(default=None),
):
    """
    Main authenticated WebSocket endpoint.
    Browser and mobile clients authenticate using a short-lived single-use `?ticket=`
    obtained from `POST /api/v1/auth/ws-ticket` (or an Authorization Bearer header).
    Query-string JWT `?token=` is explicitly rejected so tokens never appear in URLs.
    """
    client_ip = extract_client_ip(websocket)
    try:
        rate_limiter.check_and_record(
            scope="ws_connect",
            key=client_ip,
            limit=60,
            window_seconds=60,
        )
    except HTTPException:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Too many connection attempts")
        return

    origin = websocket.headers.get("origin")
    if not _is_ws_origin_allowed(origin):
        logger.warning("WebSocket connection rejected: Disallowed origin")
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Origin not allowed")
        return

    if ws_manager.total_connections >= _MAX_WS_CONNECTIONS:
        logger.warning("WebSocket connection rejected: connection capacity reached (%s)", ws_manager.total_connections)
        await websocket.close(code=status.WS_1013_TRY_AGAIN_LATER, reason="Server busy")
        return

    if token is not None:
        logger.warning("WebSocket connection rejected: query-string JWT not permitted")
        await _reject_ws(
            websocket,
            "QUERY_TOKEN_NOT_ALLOWED",
            "JWT query parameters are not permitted. Use a single-use WebSocket ticket.",
        )
        return

    bearer_token: str | None = None
    if not ticket:
        auth_header = websocket.headers.get("Authorization") or websocket.headers.get("sec-websocket-protocol")
        if auth_header and auth_header.startswith("Bearer "):
            bearer_token = auth_header[7:].strip()

    if not ticket and not bearer_token:
        logger.warning("WebSocket connection rejected: No ticket or authorization provided")
        await _reject_ws(websocket, "UNAUTHORIZED", "Authentication ticket required")
        return

    user_id: UUID | None = None
    if ticket:
        clean_ticket = ticket.strip()
        if not clean_ticket:
            await _reject_ws(websocket, "INVALID_TICKET", "Invalid WebSocket ticket")
            return
        ticket_hash = hash_opaque_token(clean_ticket)
        now = datetime.now(timezone.utc)
        async with app_db.AsyncSessionLocal() as session:
            t_row = (
                await session.execute(
                    select(WebSocketTicket).where(WebSocketTicket.ticket_hash == ticket_hash)
                )
            ).scalar_one_or_none()
            if not t_row or t_row.consumed_at is not None:
                logger.warning("WebSocket rejected: invalid or already used ticket")
                await _reject_ws(websocket, "INVALID_TICKET", "Invalid or already used WebSocket ticket")
                return
            t_exp = _as_aware_utc(t_row.expires_at)
            if t_exp is None or t_exp <= now:
                logger.warning("WebSocket rejected: expired ticket")
                await _reject_ws(websocket, "TICKET_EXPIRED", "WebSocket ticket has expired")
                return

            consume_res = await session.execute(
                update(WebSocketTicket)
                .where(
                    WebSocketTicket.id == t_row.id,
                    WebSocketTicket.consumed_at.is_(None),
                )
                .values(consumed_at=now)
            )
            if int(consume_res.rowcount or 0) != 1:
                await session.rollback()
                logger.warning("WebSocket rejected: concurrent ticket reuse blocked")
                await _reject_ws(websocket, "INVALID_TICKET", "WebSocket ticket has already been used")
                return

            u_res = await session.execute(
                select(User).where(User.id == t_row.user_id, User.is_active == True)  # noqa: E712
            )
            user = u_res.scalar_one_or_none()
            if not user or not is_token_version_valid(user, t_row.token_version):
                await session.commit()
                logger.warning("WebSocket rejected: user inactive or session version revoked")
                await _reject_ws(websocket, "USER_NOT_FOUND", "User not found or session revoked")
                return

            if t_row.session_id is not None:
                sess_row = (
                    await session.execute(
                        select(UserSession).where(
                            UserSession.id == t_row.session_id,
                            UserSession.user_id == user.id,
                            UserSession.revoked_at.is_(None),
                        )
                    )
                ).scalar_one_or_none()
                sess_exp = _as_aware_utc(sess_row.expires_at) if sess_row else None
                if not sess_row or sess_exp is None or sess_exp <= now:
                    await session.commit()
                    logger.warning("WebSocket rejected: ticket bound to revoked or expired session")
                    await _reject_ws(websocket, "SESSION_REVOKED", "Session has been revoked or expired")
                    return

            await session.commit()
            user_id = user.id
    else:
        assert bearer_token is not None
        try:
            user_id_str, token_ver, session_id = decode_access_token_claims(bearer_token)
            parsed_uid = UUID(user_id_str)
        except Exception:
            logger.warning("WebSocket connection rejected: Invalid or expired bearer token")
            await _reject_ws(websocket, "TOKEN_EXPIRED", "Invalid or expired token")
            return

        now = datetime.now(timezone.utc)
        async with app_db.AsyncSessionLocal() as session:
            res = await session.execute(select(User).where(User.id == parsed_uid, User.is_active == True))  # noqa: E712
            user = res.scalar_one_or_none()
            if not user or not is_token_version_valid(user, token_ver):
                logger.warning("WebSocket rejected: User %s not found, inactive, or session revoked", parsed_uid)
                await _reject_ws(websocket, "USER_NOT_FOUND", "User not found or inactive")
                return
            if session_id:
                try:
                    sid_uuid = UUID(session_id)
                    sess_row = (
                        await session.execute(
                            select(UserSession).where(
                                UserSession.id == sid_uuid,
                                UserSession.user_id == user.id,
                                UserSession.revoked_at.is_(None),
                            )
                        )
                    ).scalar_one_or_none()
                except Exception:
                    sess_row = None
                sess_exp = _as_aware_utc(sess_row.expires_at) if sess_row else None
                if not sess_row or sess_exp is None or sess_exp <= now:
                    logger.warning("WebSocket rejected: Bearer session revoked or expired")
                    await _reject_ws(websocket, "SESSION_REVOKED", "Session revoked or expired")
                    return
            user_id = user.id

    assert user_id is not None

    channels = await _get_user_authorized_clubs(user_id)
    await ws_manager.connect(websocket, user_id=str(user_id), club_ids=channels)

    await websocket.send_text(
        json.dumps(
            {
                "type": "connection.established",
                "user_id": str(user_id),
                "clubs": channels,
                "message": "Connected to real-time event stream",
            }
        )
    )

    try:
        while True:
            raw_data = await websocket.receive_text()
            if len(raw_data.encode("utf-8")) > _MAX_WS_MESSAGE_BYTES:
                await websocket.send_text(
                    json.dumps({"type": "error", "code": "PAYLOAD_TOO_LARGE", "message": "Message exceeds maximum size"})
                )
                continue
            try:
                msg = json.loads(raw_data)
            except Exception:
                continue

            if not isinstance(msg, dict):
                continue

            action = msg.get("action") or msg.get("type")

            if action == "ping":
                await websocket.send_text(
                    json.dumps({"type": "pong", "timestamp": msg.get("timestamp")})
                )

            elif action == "subscribe_club":
                req_club_id = msg.get("club_id")
                if not req_club_id:
                    continue
                # Validate strictly as UUID to prevent forged staff/platform/user channel strings
                try:
                    cid_str = str(UUID(str(req_club_id)))
                except Exception:
                    await websocket.send_text(
                        json.dumps({
                            "type": "error",
                            "code": "FORBIDDEN",
                            "message": f"Unauthorized club subscription: {req_club_id}",
                        })
                    )
                    continue

                current_channels = await _get_user_authorized_clubs(user_id)
                if cid_str in current_channels:
                    await ws_manager.subscribe_club(websocket, cid_str)
                    perm_prefix = f"{cid_str}:perm:"
                    for ch in current_channels:
                        if ch.startswith(perm_prefix):
                            await ws_manager.subscribe_club(websocket, ch)
                    await websocket.send_text(
                        json.dumps({"type": "club.subscribed", "club_id": cid_str, "status": "ok"})
                    )
                else:
                    await websocket.send_text(
                        json.dumps({
                            "type": "error",
                            "code": "FORBIDDEN",
                            "message": f"Unauthorized club subscription: {cid_str}",
                        })
                    )

            elif action == "unsubscribe_club":
                req_club_id = msg.get("club_id")
                if not req_club_id:
                    continue
                try:
                    cid_str = str(UUID(str(req_club_id)))
                except Exception:
                    continue
                await ws_manager.unsubscribe_club(websocket, cid_str)
                perm_prefix = f"{cid_str}:perm:"
                current_channels = list(ws_manager._socket_clubs.get(websocket, set()))
                for ch in current_channels:
                    if ch == f"{cid_str}:staff" or ch.startswith(perm_prefix):
                        await ws_manager.unsubscribe_club(websocket, ch)
                await websocket.send_text(
                    json.dumps({"type": "club.unsubscribed", "club_id": cid_str, "status": "ok"})
                )

    except WebSocketDisconnect:
        await ws_manager.disconnect(websocket)
    except Exception as exc:
        logger.error("Error in websocket loop for user %s: %s", user_id, type(exc).__name__)
        await ws_manager.disconnect(websocket)
