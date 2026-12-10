"""
Aught2 Pickleball — WebSocket Real-Time Endpoint
Provides authenticated WebSocket connectivity for Player and Club management interfaces.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
from uuid import UUID

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status
from sqlalchemy import or_, select
from starlette.websockets import WebSocketState

from app.core.database import AsyncSessionLocal
from app.core.security import decode_access_token
from app.core.websocket_manager import ws_manager
from app.models.club import Club
from app.models.club_membership import ClubMembership
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.user import User

logger = logging.getLogger(__name__)

ws_router = APIRouter(tags=["Real-Time WebSockets"])


async def _get_user_authorized_clubs(user_id: UUID) -> list[str]:
    """Retrieve all authorized channels (active clubs, :staff sub-channels, and platform)."""
    club_ids: set[str] = set()
    async with AsyncSessionLocal() as session:
        # 1. Staff memberships (strictly on active clubs; join both club channel and :staff channel)
        staff_res = await session.execute(
            select(ClubMembership.club_id)
            .join(Club, Club.id == ClubMembership.club_id)
            .where(
                ClubMembership.user_id == user_id,
                ClubMembership.is_active == True,
                Club.is_active.is_(True),
            )
        )
        for row in staff_res.scalars().all():
            cid_str = str(row)
            club_ids.add(cid_str)
            club_ids.add(f"{cid_str}:staff")

        # 2. Player memberships (strictly active, non-expired, on active clubs — never :staff)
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
            club_ids.add(str(row))

        # 3. Platform admin stream
        from app.core.config import get_settings
        u_res = await session.execute(select(User).where(User.id == user_id))
        u_obj = u_res.scalar_one_or_none()
        if u_obj:
            owner_emails = {
                e.strip().lower()
                for e in (get_settings().PLATFORM_OWNER_EMAILS or [])
                if e and e.strip()
            }
            if (
                getattr(u_obj, "registration_source", None) == "platform_admin"
                or (u_obj.email or "").strip().lower() in owner_emails
            ):
                club_ids.add("platform")

    return list(club_ids)


@ws_router.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    token: str | None = Query(default=None),
):
    """
    Main authenticated WebSocket endpoint.
    Clients connect with ?token=<access_token> or authenticate in first message.
    """
    if not token:
        # Check if auth token passed in headers / cookies or query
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

    # Authenticate token
    try:
        user_id_str = decode_access_token(token)
        user_id = UUID(user_id_str)
    except Exception as exc:
        logger.warning("WebSocket connection rejected: Invalid token: %s", exc)
        if websocket.client_state == WebSocketState.CONNECTING:
            await websocket.accept()
        await websocket.send_text(
            json.dumps({"type": "auth.failed", "error": "Invalid or expired token", "code": "TOKEN_EXPIRED"})
        )
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Invalid or expired token")
        return

    # Verify user exists in database
    async with AsyncSessionLocal() as session:
        res = await session.execute(select(User).where(User.id == user_id, User.is_active == True))
        user = res.scalar_one_or_none()
        if not user:
            logger.warning("WebSocket rejected: User %s not found or inactive", user_id)
            if websocket.client_state == WebSocketState.CONNECTING:
                await websocket.accept()
            await websocket.send_text(
                json.dumps({"type": "auth.failed", "error": "User not found or inactive", "code": "USER_NOT_FOUND"})
            )
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="User not found or inactive")
            return

    # Resolve authorized clubs
    club_ids = await _get_user_authorized_clubs(user_id)

    # Register and accept connection
    await ws_manager.connect(websocket, user_id=str(user_id), club_ids=club_ids)

    # Send welcome handshake
    await websocket.send_text(
        json.dumps(
            {
                "type": "connection.established",
                "user_id": str(user_id),
                "clubs": club_ids,
                "message": "Connected to real-time event stream",
            }
        )
    )

    try:
        while True:
            raw_data = await websocket.receive_text()
            try:
                msg = json.loads(raw_data)
            except Exception:
                continue

            action = msg.get("action") or msg.get("type")

            if action == "ping":
                await websocket.send_text(
                    json.dumps(
                        {
                            "type": "pong",
                            "timestamp": msg.get("timestamp"),
                        }
                    )
                )

            elif action == "subscribe_club":
                req_club_id = msg.get("club_id")
                if req_club_id:
                    # Verify user belongs to requested club
                    cid_str = str(req_club_id)
                    current_clubs = await _get_user_authorized_clubs(user_id)
                    if cid_str in current_clubs:
                        await ws_manager.subscribe_club(websocket, cid_str)
                        staff_ch = f"{cid_str}:staff"
                        if staff_ch in current_clubs:
                            await ws_manager.subscribe_club(websocket, staff_ch)
                        await websocket.send_text(
                            json.dumps(
                                {
                                    "type": "club.subscribed",
                                    "club_id": cid_str,
                                    "status": "ok",
                                }
                            )
                        )
                    else:
                        await websocket.send_text(
                            json.dumps(
                                {
                                    "type": "error",
                                    "message": f"Unauthorized club subscription: {cid_str}",
                                }
                            )
                        )

            elif action == "unsubscribe_club":
                req_club_id = msg.get("club_id")
                if req_club_id:
                    cid_str = str(req_club_id)
                    await ws_manager.unsubscribe_club(websocket, cid_str)
                    await ws_manager.unsubscribe_club(websocket, f"{cid_str}:staff")
                    await websocket.send_text(
                        json.dumps(
                            {
                                "type": "club.unsubscribed",
                                "club_id": cid_str,
                                "status": "ok",
                            }
                        )
                    )

    except WebSocketDisconnect:
        await ws_manager.disconnect(websocket)
    except Exception as exc:
        logger.error("Error in websocket loop for user %s: %s", user_id, exc)
        await ws_manager.disconnect(websocket)
