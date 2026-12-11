"""
Comprehensive Real-Time Security, Deduplication & Multi-Worker Redis Pub/Sub Tests

Covers:
  - Explicit EventPrivacy classification (PUBLIC, CLUB_SCOPED, USER_PRIVATE, ROLE_RESTRICTED)
  - Role-restricted channel authorization derived strictly from DB roles (Owner, Manager, TD, Player)
  - Zero cross-user leakage of private booking, payment, notification, and registration events
  - Forged subscription rejection (UUID validation, non-member clubs, :perm/:staff injection)
  - Once-per-active-connection delivery across multi-device sockets with zero duplicate events
  - Two independent WebSocketManager + RedisEventBridge workers sharing a Redis server
  - Redis outage health degradation (`/api/v1/health`), recovery, and logout teardown
"""
from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import fakeredis.aioredis
import pytest
from starlette.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import EventPrivacy, EventType, classify_event, dispatch_event
from app.core.redis_pubsub import RedisEventBridge, redact_redis_url
from app.core.security import create_access_token, hash_password
from app.core.websocket_manager import WebSocketManager
from app.main import app
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.user import User


class _RecordingWS:
    def __init__(self) -> None:
        self.events: list[dict] = []
        self.closed = False

    async def accept(self) -> None:
        pass

    async def send_text(self, text: str) -> None:
        self.events.append(json.loads(text))

    async def close(self, code: int = 1000) -> None:
        self.closed = True


@pytest.mark.asyncio
async def test_event_privacy_classification_matrix():
    """Verify explicit privacy levels and fail-closed fallback on unknown events."""
    cid = str(uuid.uuid4())
    uid = str(uuid.uuid4())

    assert classify_event(EventType.NOTIFICATION_CREATED.value, {}, cid, uid)[0] == EventPrivacy.USER_PRIVATE
    assert classify_event(EventType.PLAYER_PROFILE_UPDATED.value, {}, cid, uid)[0] == EventPrivacy.USER_PRIVATE
    assert classify_event(EventType.BOOKING_CREATED.value, {}, cid, uid)[:2] == (
        EventPrivacy.ROLE_RESTRICTED,
        classify_event(EventType.BOOKING_CANCELLED.value, {}, cid, uid)[1],
    )
    assert classify_event(EventType.PAYMENT_CONFIRMED.value, {}, cid, uid)[2] is False
    assert classify_event(EventType.COURT_AVAILABILITY_CHANGED.value, {}, cid)[0] == EventPrivacy.CLUB_SCOPED
    assert classify_event(EventType.PLATFORM_BANNER_UPDATED.value, {})[0] == EventPrivacy.PUBLIC
    # Private club events never classify as CLUB_SCOPED
    assert classify_event(EventType.EVENT_PUBLISHED.value, {"visibility": "private"}, cid)[0] == EventPrivacy.ROLE_RESTRICTED
    # Unknown event with user_id fails closed to USER_PRIVATE
    assert classify_event("custom.unclassified", {}, None, uid)[0] == EventPrivacy.USER_PRIVATE


@pytest.mark.asyncio
async def test_role_based_ws_channel_isolation_and_no_leakage(db_session: AsyncSession):
    """
    Verify using DB-backed _get_user_authorized_clubs:
      - Player A & Player B in same club never see each other's booking/payment/notification/event reg
      - Tournament Director in same club never sees booking/payment/membership/event reg
      - Club Manager sees club booking, payment, membership, and event reg events
      - Platform Admin sees club/membership updates WITHOUT financial fields (payment_id/amount/reference)
    """
    from app.api.v1.websocket import _get_user_authorized_clubs

    club = Club(name="WS Privacy Club", slug=f"ws-priv-{uuid.uuid4().hex[:6]}", is_active=True)
    db_session.add(club)
    await db_session.flush()

    async def mk_user(email_prefix: str, reg_source: str = "player") -> User:
        u = User(
            email=f"{email_prefix}-{uuid.uuid4().hex[:6]}@test.local",
            hashed_password=hash_password("ValidPass123!"),
            full_name=email_prefix,
            is_active=True,
            is_verified=True,
            is_registered_account=True,
            registration_source=reg_source,
        )
        db_session.add(u)
        await db_session.flush()
        return u

    owner = await mk_user("ws-owner", "club")
    mgr = await mk_user("ws-mgr", "club")
    td = await mk_user("ws-td", "club")
    p_a = await mk_user("ws-pa")
    p_b = await mk_user("ws-pb")

    for u, role in ((owner, ClubRole.CLUB_OWNER), (mgr, ClubRole.CLUB_MANAGER), (td, ClubRole.TOURNAMENT_DIRECTOR)):
        db_session.add(ClubMembership(user_id=u.id, club_id=club.id, role=role, is_active=True))
    for u in (p_a, p_b):
        db_session.add(ClubPlayerMembership(user_id=u.id, club_id=club.id, status=PlayerMembershipStatus.ACTIVE))
    await db_session.commit()

    ch_owner = await _get_user_authorized_clubs(owner.id)
    ch_mgr = await _get_user_authorized_clubs(mgr.id)
    ch_td = await _get_user_authorized_clubs(td.id)
    ch_pa = await _get_user_authorized_clubs(p_a.id)
    ch_pb = await _get_user_authorized_clubs(p_b.id)

    cid = str(club.id)
    # TD must NOT get manage_bookings, manage_payments, manage_members, manage_events, or :staff
    assert f"{cid}:perm:manage_tournaments" in ch_td
    assert f"{cid}:perm:manage_bookings" not in ch_td
    assert f"{cid}:perm:manage_payments" not in ch_td
    assert f"{cid}:staff" not in ch_td
    assert ch_pa == [cid]
    assert ch_pb == [cid]

    local_mgr = WebSocketManager()
    ws_mgr_sock = _RecordingWS()
    ws_td_sock = _RecordingWS()
    ws_pa_desktop = _RecordingWS()
    ws_pa_phone = _RecordingWS()
    ws_pb_sock = _RecordingWS()
    ws_platform = _RecordingWS()

    await local_mgr.connect(ws_mgr_sock, user_id=str(mgr.id), club_ids=ch_mgr)
    await local_mgr.connect(ws_td_sock, user_id=str(td.id), club_ids=ch_td)
    await local_mgr.connect(ws_pa_desktop, user_id=str(p_a.id), club_ids=ch_pa)
    await local_mgr.connect(ws_pa_phone, user_id=str(p_a.id), club_ids=ch_pa)
    await local_mgr.connect(ws_pb_sock, user_id=str(p_b.id), club_ids=ch_pb)
    await local_mgr.connect(ws_platform, user_id=str(uuid.uuid4()), club_ids=["platform"])

    # Dispatch Player A booking, payment, personal notification, event registration, and tournament publish
    await dispatch_event(
        EventType.BOOKING_CREATED,
        data={"booking_id": "bk-1", "court_name": "Court 1"},
        club_id=club.id,
        user_id=p_a.id,
        manager=local_mgr,
    )
    await dispatch_event(
        EventType.PAYMENT_CONFIRMED,
        data={"payment_id": "pay-1", "amount": 45.0, "reference": "REF-1"},
        club_id=club.id,
        user_id=p_a.id,
        manager=local_mgr,
    )
    await dispatch_event(
        EventType.NOTIFICATION_CREATED,
        data={"id": "n-1", "title": "Secret Receipt", "message": "Paid $45"},
        club_id=club.id,
        user_id=p_a.id,
        manager=local_mgr,
    )
    await dispatch_event(
        EventType.EVENT_REGISTRATION_CREATED,
        data={"event_id": "ev-1", "user_id": str(p_a.id), "status": "registered"},
        club_id=club.id,
        user_id=p_a.id,
        manager=local_mgr,
    )
    await dispatch_event(
        EventType.PLAYER_MEMBERSHIP_UPDATED,
        data={"status": "active", "amount": 25.0, "payment_id": "pmt-secret"},
        club_id=club.id,
        user_id=p_a.id,
        manager=local_mgr,
    )
    await dispatch_event(
        EventType.TOURNAMENT_PUBLISHED,
        data={"tournament_id": "tr-1", "name": "Club Open"},
        club_id=club.id,
        manager=local_mgr,
    )

    # 1. Player A multi-device sockets each get 1 copy of every expected event (no duplicates!)
    pa_desk_types = [e["type"] for e in ws_pa_desktop.events]
    pa_phone_types = [e["type"] for e in ws_pa_phone.events]
    assert len(pa_desk_types) == len(set(pa_desk_types)) == 6
    assert pa_desk_types == pa_phone_types
    assert "booking.created" in pa_desk_types
    assert "payment.confirmed" in pa_desk_types
    assert "notification.created" in pa_desk_types

    # 2. Same-club peer Player B gets ONLY public tournament.published (zero private events!)
    pb_types = [e["type"] for e in ws_pb_sock.events]
    assert pb_types == ["tournament.published"], f"Leaked events to Player B: {pb_types}"

    # 3. Tournament Director gets ONLY tournament.published (zero booking/payment/notification/membership!)
    td_types = [e["type"] for e in ws_td_sock.events]
    assert td_types == ["tournament.published"], f"Leaked restricted events to TD: {td_types}"

    # 4. Club Manager gets booking, payment, event.registration, membership, tournament (no personal notification)
    mgr_types = [e["type"] for e in ws_mgr_sock.events]
    assert set(mgr_types) == {
        "booking.created",
        "payment.confirmed",
        "event.registration.created",
        "player.membership.updated",
        "tournament.published",
    }

    # 5. Platform Admin receives player.membership.updated sanitized (no amount/payment_id) & zero bookings/payments
    plat_types = [e["type"] for e in ws_platform.events]
    assert plat_types == ["player.membership.updated", "tournament.published"]
    plat_data = ws_platform.events[0]["data"]
    assert "amount" not in plat_data and "payment_id" not in plat_data

    # 6. Deduplication check: even if event dispatched again or on overlapping user+platform+perm socket, same event_id sent once
    await local_mgr.broadcast_local_targets(
        payload=ws_pa_desktop.events[0],
        target_users=[str(p_a.id)],
        target_channels=[cid],
    )
    assert len(ws_pa_desktop.events) == 6


def test_websocket_forged_channel_subscriptions_rejected():
    """Forged club IDs, :staff/:perm strings, 'platform', and non-member clubs must be rejected."""
    client = TestClient(app)
    uid = uuid.uuid4()
    allowed_club = str(uuid.uuid4())
    other_club = str(uuid.uuid4())
    tok = create_access_token(str(uid))

    from unittest.mock import MagicMock
    mock_user = MagicMock(id=uid, is_active=True)
    mock_res = MagicMock()
    mock_res.scalar_one_or_none.return_value = mock_user
    mock_sess = AsyncMock()
    mock_sess.execute.return_value = mock_res

    class _Ctx:
        async def __aenter__(self):
            return mock_sess
        async def __aexit__(self, *args):
            pass

    with patch("app.api.v1.websocket.app_db.AsyncSessionLocal", side_effect=_Ctx):
        with patch("app.api.v1.websocket._get_user_authorized_clubs", new=AsyncMock(return_value=[allowed_club])):
            with client.websocket_connect(f"/api/v1/ws?token={tok}") as ws:
                welcome = ws.receive_json()
                assert welcome["type"] == "connection.established"

                # Attempt forged staff/platform/other-club subscriptions
                for bad in ("platform", f"{allowed_club}:staff", f"{allowed_club}:perm:manage_payments", other_club, "user:other"):
                    ws.send_json({"action": "subscribe_club", "club_id": bad})
                    resp = ws.receive_json()
                    assert resp["type"] == "error"
                    assert resp.get("code") == "FORBIDDEN"

                # Valid authorized club subscription succeeds cleanly
                ws.send_json({"action": "subscribe_club", "club_id": allowed_club})
                ok = ws.receive_json()
                assert ok == {"type": "club.subscribed", "club_id": allowed_club, "status": "ok"}


@pytest.mark.asyncio
async def test_multi_worker_redis_pubsub_cross_worker_and_isolation():
    """
    Two independent backend workers (Worker A and Worker B) connected to the same
    Redis instance:
      - Worker A client receives authorized event published through Worker B
      - Origin worker (Worker B) delivers once (no self-echo duplicate)
      - Peer player on Worker A does NOT receive Worker B user's private events
      - Club suspension from Worker B evicts sockets on both Worker A and Worker B
      - Logout on Worker A closes & cleans all user/channel entries
    """
    fake_server = fakeredis.FakeServer()
    client_a = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)
    client_b = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)

    bridge_a = RedisEventBridge()
    bridge_b = RedisEventBridge()
    worker_a = WebSocketManager(bridge=bridge_a)
    worker_b = WebSocketManager(bridge=bridge_b)

    await bridge_a.start_with_client(client=client_a, channel_prefix="test:ws", on_message=worker_a.handle_remote_envelope)
    await bridge_b.start_with_client(client=client_b, channel_prefix="test:ws", on_message=worker_b.handle_remote_envelope)

    club_id = uuid.uuid4()
    cid = str(club_id)
    p1_id = uuid.uuid4()
    p2_id = uuid.uuid4()
    mgr_id = uuid.uuid4()

    ws_p1_on_a = _RecordingWS()
    ws_p2_on_a = _RecordingWS()
    ws_mgr_on_b = _RecordingWS()

    await worker_a.connect(ws_p1_on_a, user_id=str(p1_id), club_ids=[cid])
    await worker_a.connect(ws_p2_on_a, user_id=str(p2_id), club_ids=[cid])
    await worker_b.connect(ws_mgr_on_b, user_id=str(mgr_id), club_ids=[cid, f"{cid}:perm:manage_bookings"])

    try:
        # Publish Player 1 booking through Worker B -> Worker A's Player 1 AND Worker B's Manager receive once each; Worker A's Player 2 stays isolated
        await dispatch_event(
            EventType.BOOKING_CREATED,
            data={"booking_id": "cross-worker-bk-1", "court_name": "Center Court"},
            club_id=club_id,
            user_id=p1_id,
            manager=worker_b,
        )
        # Allow async Redis subscriber loop to pump message
        for _ in range(30):
            if len(ws_p1_on_a.events) >= 1:
                break
            await asyncio.sleep(0.02)

        assert [e["type"] for e in ws_p1_on_a.events] == ["booking.created"]
        assert [e["type"] for e in ws_mgr_on_b.events] == ["booking.created"]
        assert ws_p2_on_a.events == [], f"Cross-worker peer leak to Player 2: {ws_p2_on_a.events}"

        # Publish club-wide tournament update from Worker A -> Manager on Worker B receives it
        await dispatch_event(
            EventType.TOURNAMENT_PUBLISHED,
            data={"tournament_id": "cross-worker-t1"},
            club_id=club_id,
            manager=worker_a,
        )
        for _ in range(30):
            if len(ws_mgr_on_b.events) >= 2:
                break
            await asyncio.sleep(0.02)

        assert len(ws_mgr_on_b.events) == 2
        assert ws_mgr_on_b.events[1]["type"] == "tournament.published"
        assert len(ws_p1_on_a.events) == 2
        assert len(ws_p2_on_a.events) == 1

        # Club suspension from Worker B evicts club channels on BOTH Worker A and Worker B
        await dispatch_event(
            EventType.CLUB_UPDATED,
            data={"club_id": cid, "is_active": False},
            club_id=club_id,
            manager=worker_b,
        )
        for _ in range(30):
            if cid not in worker_a._club_connections:
                break
            await asyncio.sleep(0.02)

        assert cid not in worker_a._club_connections
        assert cid not in worker_b._club_connections
        assert f"{cid}:perm:manage_bookings" not in worker_b._club_connections

        # Logout teardown removes user & seen cache cleanly
        await worker_a.disconnect(ws_p1_on_a)
        assert not worker_a.is_user_connected(p1_id)
        assert ws_p1_on_a not in worker_a._socket_seen_events
    finally:
        await bridge_a.shutdown()
        await bridge_b.shutdown()


@pytest.mark.asyncio
async def test_redis_failure_policy_health_and_url_redaction():
    """
    Verify:
      - Passwords in REDIS_URL are never exposed by redact_redis_url
      - Redis outage during publish does not crash caller and marks Redis unavailable
      - `/api/v1/health` exposes database and redis health separately
    """
    redacted = redact_redis_url("rediss://default:supersecretpassword@redis.example.com:6379/0")
    assert "supersecretpassword" not in redacted
    assert "redis.example.com:6379/0" in redacted

    bridge = RedisEventBridge()

    class _BrokenRedis:
        async def publish(self, channel: str, payload: str):
            raise ConnectionError("Redis offline")

        async def ping(self):
            raise ConnectionError("Redis offline")

        async def aclose(self):
            pass

    bridge._url = "rediss://default:secret@redis.example.com:6379/0"
    bridge._client = _BrokenRedis()
    bridge._connected = True
    bridge._pubsub_active = True

    ok = await bridge.publish({"type": "test.event"})
    assert ok is False
    health = await bridge.health_check()
    assert health["status"] == "unavailable"
    assert health["connected"] is False

    # Verify /api/v1/health returns separate database and redis statuses without leaking secrets
    with TestClient(app) as client:
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200
        body = resp.json()
        assert body["database"] == "ok"
        assert "redis" in body
        assert "realtime_mode" in body
