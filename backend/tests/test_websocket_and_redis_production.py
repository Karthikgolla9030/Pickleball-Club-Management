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
            with client.websocket_connect(
                "/api/v1/ws",
                headers={"Authorization": f"Bearer {tok}"},
            ) as ws:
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


@pytest.mark.asyncio
async def test_multi_worker_tournament_league_and_platform_admin_sync():
    """
    Sections 3A, 3B, 3C:
      - Player on Worker 1 + Platform Admin on Worker 1 + Club Owner/Manager on Worker 2
      - Tournament published/cancelled/postponed from Worker 2 propagates to Player & Platform Admin
      - League registration/update propagates across workers
      - Reverse direction (Worker 1 -> Worker 2) works identically
      - Non-member Player C stays isolated from Club A club-scoped streams
    """
    fake_server = fakeredis.FakeServer()
    client_1 = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)
    client_2 = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)

    bridge_1 = RedisEventBridge()
    bridge_2 = RedisEventBridge()
    worker_1 = WebSocketManager(bridge=bridge_1)
    worker_2 = WebSocketManager(bridge=bridge_2)

    await bridge_1.start_with_client(client=client_1, channel_prefix="sync:ws", on_message=worker_1.handle_remote_envelope)
    await bridge_2.start_with_client(client=client_2, channel_prefix="sync:ws", on_message=worker_2.handle_remote_envelope)

    club_id = uuid.uuid4()
    other_club_id = uuid.uuid4()
    cid = str(club_id)
    player_id = uuid.uuid4()
    outsider_id = uuid.uuid4()
    owner_id = uuid.uuid4()
    admin_id = uuid.uuid4()

    ws_player_w1 = _RecordingWS()
    ws_outsider_w1 = _RecordingWS()
    ws_admin_w1 = _RecordingWS()
    ws_owner_w2 = _RecordingWS()

    await worker_1.connect(ws_player_w1, user_id=str(player_id), club_ids=[cid])
    await worker_1.connect(ws_outsider_w1, user_id=str(outsider_id), club_ids=[str(other_club_id)])
    await worker_1.connect(ws_admin_w1, user_id=str(admin_id), club_ids=["platform"])
    await worker_2.connect(ws_owner_w2, user_id=str(owner_id), club_ids=[cid, f"{cid}:staff"])

    try:
        # 1. Club Owner on Worker 2 updates & cancels tournament -> Player + Platform Admin on Worker 1 receive once
        await dispatch_event(
            EventType.TOURNAMENT_CANCELLED,
            data={"tournament_id": "t-live-1", "competition_status": "cancelled", "registration_status": "closed"},
            club_id=club_id,
            manager=worker_2,
        )
        for _ in range(30):
            if ws_player_w1.events and ws_admin_w1.events:
                break
            await asyncio.sleep(0.02)

        assert [e["type"] for e in ws_player_w1.events] == ["tournament.cancelled"]
        assert [e["type"] for e in ws_admin_w1.events] == ["tournament.cancelled"]
        assert [e["type"] for e in ws_owner_w2.events] == ["tournament.cancelled"]
        assert ws_outsider_w1.events == []

        # 2. Club Manager on Worker 2 updates League registration -> Player on Worker 1 & Staff on Worker 2 receive it; Platform Admin & outsider stay isolated
        await dispatch_event(
            EventType.LEAGUE_REGISTRATION_CREATED,
            data={"league_id": "lg-live-1", "user_id": str(player_id), "status": "registered", "payment_id": "pmt-secret"},
            club_id=club_id,
            user_id=player_id,
            manager=worker_2,
        )
        for _ in range(30):
            if len(ws_player_w1.events) >= 2 and len(ws_owner_w2.events) >= 2:
                break
            await asyncio.sleep(0.02)

        assert ws_player_w1.events[1]["type"] == "league.registration.created"
        assert ws_owner_w2.events[1]["type"] == "league.registration.created"
        assert [e["type"] for e in ws_admin_w1.events] == ["tournament.cancelled"]
        assert ws_outsider_w1.events == []

        # 3. Reverse direction: update dispatched on Worker 1 reaches Club Owner on Worker 2 AND Platform Admin
        await dispatch_event(
            EventType.LEAGUE_UPDATED,
            data={"league_id": "lg-live-1", "competition_status": "in_progress", "payment_id": "pmt-secret"},
            club_id=club_id,
            manager=worker_1,
        )
        for _ in range(30):
            if len(ws_owner_w2.events) >= 3 and len(ws_admin_w1.events) >= 2:
                break
            await asyncio.sleep(0.02)

        assert [e["type"] for e in ws_owner_w2.events] == [
            "tournament.cancelled",
            "league.registration.created",
            "league.updated",
        ]
        assert [e["type"] for e in ws_admin_w1.events] == ["tournament.cancelled", "league.updated"]
        assert "payment_id" not in ws_admin_w1.events[1]["data"]
    finally:
        await worker_1.shutdown()
        await worker_2.shutdown()
        await bridge_1.shutdown()
        await bridge_2.shutdown()


@pytest.mark.asyncio
async def test_redis_reconnect_recovery_stalled_socket_and_shutdown():
    """
    Sections 2 & 3D:
      - Redis outage marks bridge unavailable, recovery re-subscribes cleanly without duplicate delivery
      - Stalled client socket never blocks healthy peer sockets in _send_to_sockets
      - worker.shutdown() closes all active WebSockets and clears tracking state
    """
    fake_server = fakeredis.FakeServer()
    flaky_client = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)
    peer_client = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)

    # Inject a one-shot pubsub failure into flaky_client.pubsub() to exercise reconnect loop
    real_pubsub = flaky_client.pubsub
    attempts = {"count": 0}

    def flaky_pubsub(*args, **kwargs):
        attempts["count"] += 1
        if attempts["count"] == 1:
            class _FailingPubSub:
                async def subscribe(self, *a, **kw):
                    raise ConnectionError("Temporary Redis outage")
                async def unsubscribe(self, *a, **kw):
                    pass
                async def aclose(self):
                    pass
            return _FailingPubSub()
        return real_pubsub(*args, **kwargs)

    flaky_client.pubsub = flaky_pubsub

    bridge_1 = RedisEventBridge()
    bridge_2 = RedisEventBridge()
    worker_1 = WebSocketManager(bridge=bridge_1)
    worker_2 = WebSocketManager(bridge=bridge_2)

    await bridge_1.start_with_client(client=flaky_client, channel_prefix="rec:ws", on_message=worker_1.handle_remote_envelope)
    await bridge_2.start_with_client(client=peer_client, channel_prefix="rec:ws", on_message=worker_2.handle_remote_envelope)

    # Immediately after first failed subscribe, bridge_1 is unavailable until backoff retries (~1.0s)
    assert bridge_1.is_healthy is False

    for _ in range(45):
        if bridge_1.is_healthy:
            break
        await asyncio.sleep(0.05)

    assert bridge_1.is_healthy is True
    assert attempts["count"] >= 2

    class _ClosedCheckWS(_RecordingWS):
        def __init__(self):
            super().__init__()
            self.closed_code = None

        async def close(self, code: int = 1000, reason: str = "") -> None:
            self.closed_code = code

    club_id = uuid.uuid4()
    u1, u2 = uuid.uuid4(), uuid.uuid4()
    ws_healthy = _ClosedCheckWS()

    await worker_1.connect(ws_healthy, user_id=str(u1), club_ids=[str(club_id)])
    try:
        # Cross-worker publish after Redis reconnect delivers once
        await dispatch_event(
            EventType.TOURNAMENT_UPDATED,
            data={"tournament_id": "t-after-recover"},
            club_id=club_id,
            manager=worker_2,
        )
        for _ in range(30):
            if ws_healthy.events:
                break
            await asyncio.sleep(0.02)
        assert [e["type"] for e in ws_healthy.events] == ["tournament.updated"]

        # Stalled socket check in _send_to_sockets does not prevent concurrent healthy socket delivery
        class _HungWS(_RecordingWS):
            async def send_text(self, data: str) -> None:
                await asyncio.sleep(0.05)
                raise TimeoutError("simulated send stall")

        ws_hung = _HungWS()
        await worker_1.connect(ws_hung, user_id=str(u2), club_ids=[str(club_id)])
        await worker_1.deliver_event(
            payload={"event_id": "evt-concurrent-send", "type": "tournament.updated", "data": {}},
            target_channels=[str(club_id)],
        )
        assert len(ws_healthy.events) == 2

        # Graceful shutdown closes sockets with 1001 and clears all maps
        await worker_1.shutdown()
        assert ws_healthy.closed_code == 1001
        assert worker_1.get_connected_user_count() == 0
        assert worker_1._club_connections == {}
        assert worker_1._socket_seen_events == {}
    finally:
        await worker_2.shutdown()
        await bridge_1.shutdown()
        await bridge_2.shutdown()


@pytest.mark.asyncio
async def test_db_persistence_not_rolled_back_on_redis_failure_and_rollback_emits_zero_events(db_session):
    """
    Section 7:
      - When Redis publish fails, committed PostgreSQL/DB business state stays persisted and API succeeds.
      - When DB validation/transaction rolls back in EventService/LessonService, zero WS/Redis events are dispatched.
    """
    from datetime import datetime, timedelta, timezone
    from app.models.club import Club
    from app.models.event import Event, EventStatus, EventVisibility
    from app.schemas.event import EventUpdateRequest
    from app.services.event_service import EventService
    from app.core.websocket_manager import ws_manager

    club = Club(name="Consistency Club", slug=f"cons-{uuid.uuid4().hex[:6]}", is_active=True)
    db_session.add(club)
    await db_session.flush()

    now = datetime.now(timezone.utc)
    ev = Event(
        club_id=club.id,
        title="Redis Fail Safe Event",
        status=EventStatus.DRAFT,
        visibility=EventVisibility.MEMBERS_ONLY,
        start_at=now + timedelta(days=5),
        end_at=now + timedelta(days=5, hours=2),
        capacity=10,
    )
    db_session.add(ev)
    await db_session.commit()
    ev_id = ev.id

    # 1. Broken Redis publish must NOT break or revert Event publish persistence
    broken_bridge = RedisEventBridge()

    class _DownRedis:
        async def publish(self, *a, **kw):
            raise ConnectionError("Redis unreachable")
        async def aclose(self):
            pass

    broken_bridge._url = "redis://down:6379/0"
    broken_bridge._client = _DownRedis()
    broken_bridge._connected = True
    prev_bridge = ws_manager._bridge
    ws_manager.set_redis_bridge(broken_bridge)
    try:
        from sqlalchemy import select
        detail = await EventService(db_session).publish_event(ev_id, club.id)
        assert detail.status == EventStatus.PUBLISHED.value
        db_session.expire_all()
        refetched = (await db_session.execute(select(Event).where(Event.id == ev_id))).scalar_one()
        assert refetched.status == EventStatus.PUBLISHED
    finally:
        ws_manager.set_redis_bridge(prev_bridge)

    # 2. Failed Event update validation must emit zero WebSocket/Redis events and zero outbox rows
    from app.models.outbox_event import OutboxEvent
    before_cnt = len((await db_session.execute(select(OutboxEvent))).scalars().all())
    with patch("app.services.event_service.dispatch_event", new=AsyncMock()) as mocked_dispatch:
        bad_payload = EventUpdateRequest(
            registration_opens_at=now + timedelta(days=3),
            registration_closes_at=now + timedelta(days=1),
        )
        with pytest.raises(Exception):
            await EventService(db_session).update_event(ev_id, club.id, bad_payload)
        assert mocked_dispatch.await_count == 0
    after_cnt = len((await db_session.execute(select(OutboxEvent))).scalars().all())
    assert after_cnt == before_cnt


@pytest.mark.asyncio
async def test_transactional_outbox_durability_retry_recovery_dedup_and_cleanup(db_session):
    """
    Task 5 (Transactional Outbox):
      - Committed event publish while Redis is down persists `outbox_events` in `status='pending'`
        with attempts incremented and exponential backoff (`next_attempt_at > now`), while DB update persists.
      - When Redis recovers, `relay_pending_outbox_events` delivers the persisted event across peer workers,
        marks `status='delivered'` with `delivered_at`, and re-running claims 0 rows.
      - WebSocket socket `event_id` deduplication drops any duplicate relay delivery with the same `event_id`.
      - Exceeding `max_attempts` moves permanently failing rows to `status='failed'`.
      - `cleanup_outbox_events` deletes only aged delivered/failed rows past retention windows.
    """
    from datetime import datetime, timedelta, timezone
    from sqlalchemy import select
    from app.core.events import enqueue_outbox_event
    from app.models.club import Club
    from app.models.event import Event, EventStatus, EventVisibility
    from app.models.outbox_event import OutboxEvent, OutboxStatus
    from app.services.event_service import EventService
    from app.services.outbox_relay import cleanup_outbox_events, relay_pending_outbox_events
    from app.core.websocket_manager import ws_manager

    club = Club(name="Outbox Club", slug=f"outbox-{uuid.uuid4().hex[:6]}", is_active=True)
    db_session.add(club)
    await db_session.flush()

    now = datetime.now(timezone.utc)
    ev = Event(
        club_id=club.id,
        title="Outbox Recovery Event",
        status=EventStatus.DRAFT,
        visibility=EventVisibility.MEMBERS_ONLY,
        start_at=now + timedelta(days=4),
        end_at=now + timedelta(days=4, hours=2),
        capacity=12,
    )
    db_session.add(ev)
    await db_session.commit()
    ev_id = ev.id

    # 1. Simulate Redis outage during publish_event -> DB commits PUBLISHED + Outbox stays PENDING for retry
    down_bridge = RedisEventBridge()

    class _OutageRedis:
        async def publish(self, *a, **kw):
            raise ConnectionError("Redis temporarily unavailable")
        async def aclose(self):
            pass

    down_bridge._url = "redis://outage:6379/0"
    down_bridge._client = _OutageRedis()
    down_bridge._connected = True
    prev_bridge = ws_manager._bridge
    ws_manager.set_redis_bridge(down_bridge)
    try:
        detail = await EventService(db_session).publish_event(ev_id, club.id)
        assert detail.status == EventStatus.PUBLISHED.value
    finally:
        ws_manager.set_redis_bridge(prev_bridge)

    pending_rows = (
        await db_session.execute(
            select(OutboxEvent).where(OutboxEvent.aggregate_id == str(ev_id))
        )
    ).scalars().all()
    assert len(pending_rows) == 1
    outbox_row = pending_rows[0]
    assert outbox_row.status == OutboxStatus.PENDING
    assert outbox_row.attempts == 1
    assert outbox_row.last_error == "redis_publish_failed"
    assert outbox_row.delivered_at is None
    saved_event_id = outbox_row.event_id

    # 2. Recover Redis across two independent workers (Worker 1 relays -> Worker 2 receives over Redis Pub/Sub)
    fake_server = fakeredis.FakeServer()
    r1 = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)
    r2 = fakeredis.aioredis.FakeRedis(server=fake_server, decode_responses=True)
    b1 = RedisEventBridge()
    b2 = RedisEventBridge()
    w1 = WebSocketManager(bridge=b1)
    w2 = WebSocketManager(bridge=b2)
    await b1.start_with_client(client=r1, channel_prefix="obx:ws", on_message=w1.handle_remote_envelope)
    await b2.start_with_client(client=r2, channel_prefix="obx:ws", on_message=w2.handle_remote_envelope)

    ws_player_w2 = _RecordingWS()
    await w2.connect(ws_player_w2, user_id=str(uuid.uuid4()), club_ids=[str(club.id)])

    try:
        # Advance next_attempt_at so relay claims it immediately after Redis recovers
        outbox_row.next_attempt_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        await db_session.commit()

        stats = await relay_pending_outbox_events(db_session, manager=w1)
        assert stats["claimed"] == 1
        assert stats["delivered"] == 1
        assert stats["retried"] == 0

        for _ in range(30):
            if ws_player_w2.events:
                break
            await asyncio.sleep(0.02)

        assert [e["type"] for e in ws_player_w2.events] == ["event.published"]
        assert ws_player_w2.events[0]["event_id"] == saved_event_id

        # Second relay run claims nothing; and even if same event_id were re-delivered, socket deduplicates it
        stats_again = await relay_pending_outbox_events(db_session, manager=w1)
        assert stats_again["claimed"] == 0
        await w2.deliver_event(
            payload=ws_player_w2.events[0],
            target_channels=[str(club.id)],
        )
        assert len(ws_player_w2.events) == 1

        await db_session.refresh(outbox_row)
        assert outbox_row.status == OutboxStatus.DELIVERED
        assert outbox_row.delivered_at is not None

        # 3. Dead-letter transition when max_attempts is reached while Redis is broken
        dead_eid = await enqueue_outbox_event(
            db_session,
            event_type=EventType.TOURNAMENT_UPDATED,
            data={"tournament_id": "dead-letter-1"},
            club_id=club.id,
            max_attempts=1,
        )
        await db_session.commit()

        w_broken = WebSocketManager(bridge=down_bridge)
        dl_stats = await relay_pending_outbox_events(db_session, manager=w_broken)
        assert dl_stats["failed"] == 1

        dead_row = (
            await db_session.execute(select(OutboxEvent).where(OutboxEvent.event_id == dead_eid))
        ).scalar_one()
        assert dead_row.status == OutboxStatus.FAILED
        assert dead_row.attempts == 1

        # 4. Retention cleanup deletes aged delivered/failed rows while keeping recent rows intact
        outbox_row.delivered_at = datetime.now(timezone.utc) - timedelta(hours=100)
        dead_row.updated_at = datetime.now(timezone.utc) - timedelta(days=40)
        recent_eid = await enqueue_outbox_event(
            db_session,
            event_type=EventType.LEAGUE_UPDATED,
            data={"league_id": "keep-recent"},
            club_id=club.id,
        )
        await db_session.commit()

        cleaned = await cleanup_outbox_events(
            db_session, delivered_retention_hours=72, failed_retention_days=30
        )
        assert cleaned["deleted_delivered"] >= 1
        assert cleaned["deleted_failed"] >= 1

        remaining_ids = {
            r.event_id for r in (await db_session.execute(select(OutboxEvent))).scalars().all()
        }
        assert saved_event_id not in remaining_ids
        assert dead_eid not in remaining_ids
        assert recent_eid in remaining_ids
    finally:
        await w1.shutdown()
        await w2.shutdown()
        await b1.shutdown()
        await b2.shutdown()
