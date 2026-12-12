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
from sqlalchemy import or_, select
from sqlalchemy.orm import selectinload
from starlette.websockets import WebSocketState

from app.core import database as app_db
from app.core.config import get_settings
from app.core.rate_limit import extract_client_ip, rate_limiter
from app.core.security import decode_access_token_with_version, is_token_version_valid
from app.core.websocket_manager import ws_manager
from app.models.club import Club
from app.models.club_membership import ClubMembership
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.user import User
from app.permissions import Permission, membership_has_permission

logger = logging.getLogger(__name__)

ws_router = APIRouter(tags=["Real-Time WebSockets"])

_MAX_WS_CONNECTIONS = 200
_MAX_WS_MESSAGE_BYTES = 4096
_PROD_VERCEL_ORIGIN_RE = re.compile(
    r"^https://pickleball-club-management(-[a-zA-Z0-9-]+)?\.vercel\.app$"
)


def _is_ws_origin_allowed(origin: str | None) -> bool:
    if not origin:
        return True  # Native / mobile / CLI WebSocket clients may omit Origin
    settings = get_settings()
    if settings.is_development:
        return bool(re.match(r"^https?://.*", origin))
    if origin in settings.CORS_ORIGINS:
        return True
    return bool(_PROD_VERCEL_ORIGIN_RE.match(origin))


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


@ws_router.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    token: str | None = Query(default=None),
):
    """
    Main authenticated WebSocket endpoint.
    Clients connect with `?token=<access_token>` or Authorization Bearer header.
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
        logger.warning("WebSocket connection rejected: Disallowed origin %s", origin)
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Origin not allowed")
        return

    if ws_manager.total_connections >= _MAX_WS_CONNECTIONS:
        logger.warning("WebSocket connection rejected: connection capacity reached (%s)", ws_manager.total_connections)
        await websocket.close(code=status.WS_1013_TRY_AGAIN_LATER, reason="Server busy")
        return

    if not token:
        auth_header = websocket.headers.get("Authorization") or websocket.headers.get("sec-websocket-protocol")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header[7:].strip()

    if not token:
        logger.warning("WebSocket connection rejected: No token provided")
        if websocket.client_state == WebSocketState.CONNECTING:
            await websocket.accept()
        await websocket.send_text(
            json.dumps({"type": "auth.failed", "error": "No token provided", "code": "UNAUTHORIZED"})
        )
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="No token provided")
        return

    try:
        user_id_str, token_ver = decode_access_token_with_version(token)
        user_id = UUID(user_id_str)
    except Exception:
        logger.warning("WebSocket connection rejected: Invalid or expired token")
        if websocket.client_state == WebSocketState.CONNECTING:
            await websocket.accept()
        await websocket.send_text(
            json.dumps({"type": "auth.failed", "error": "Invalid or expired token", "code": "TOKEN_EXPIRED"})
        )
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Invalid or expired token")
        return

    async with app_db.AsyncSessionLocal() as session:
        res = await session.execute(select(User).where(User.id == user_id, User.is_active == True))  # noqa: E712
        user = res.scalar_one_or_none()
        if not user or not is_token_version_valid(user, token_ver):
            logger.warning("WebSocket rejected: User %s not found, inactive, or session revoked", user_id)
            if websocket.client_state == WebSocketState.CONNECTING:
                await websocket.accept()
            await websocket.send_text(
                json.dumps({"type": "auth.failed", "error": "User not found or inactive", "code": "USER_NOT_FOUND"})
            )
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="User not found or inactive")
            return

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
