"""
Concurrency & Integrity Tests for Event Capacity & Registrations

Tests:
  - Event capacity = 1 with two concurrent registrations:
      * waitlist_if_full=False -> [201, 409], registered_count == 1
      * waitlist_if_full=True  -> 1 registered + 1 waitlisted, registered_count == 1
  - 5 simultaneous registrations for 2 spots
  - 10 simultaneous registrations for 5 spots
  - Concurrent duplicate registration by same user
  - Registration cancellation followed by new registration
  - Concurrent cancellation + registration without exceeding capacity
  - Runs against real PostgreSQL when TEST_POSTGRES_URL is provided
"""
from __future__ import annotations

import asyncio
import os
import uuid
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core import database as app_db
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.event import (
    Event,
    EventRegistration,
    EventRegistrationStatus,
    EventStatus,
    EventType,
    EventVisibility,
)
from app.models.user import User
from app.services.event_service import EventService
from tests.conftest import make_auth_header


async def _seed_event_and_users(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    capacity: int,
    user_count: int,
) -> tuple[uuid.UUID, list[User]]:
    async with session_factory() as s:
        club = Club(name=f"Conc Club {uuid.uuid4().hex[:6]}", slug=f"conc-{uuid.uuid4().hex[:8]}", is_active=True)
        s.add(club)
        await s.flush()

        owner = User(
            email=f"conc-own-{uuid.uuid4().hex[:6]}@test.local",
            hashed_password=hash_password("Pass123!"),
            full_name="Conc Owner",
            is_active=True,
            is_verified=True,
        )
        s.add(owner)
        await s.flush()
        s.add(ClubMembership(user_id=owner.id, club_id=club.id, role=ClubRole.CLUB_OWNER, is_active=True))

        now = datetime.now(timezone.utc)
        ev = Event(
            club_id=club.id,
            title=f"Cap{capacity} Event {uuid.uuid4().hex[:6]}",
            event_type=EventType.SOCIAL,
            status=EventStatus.PUBLISHED,
            visibility=EventVisibility.PUBLIC,
            start_at=now + timedelta(days=3),
            end_at=now + timedelta(days=3, hours=2),
            capacity=capacity,
            registration_required=True,
            created_by_user_id=owner.id,
        )
        s.add(ev)
        await s.flush()

        players: list[User] = []
        for idx in range(user_count):
            u = User(
                email=f"conc-p{idx}-{uuid.uuid4().hex[:6]}@test.local",
                hashed_password=hash_password("Pass123!"),
                full_name=f"Conc Player {idx}",
                is_active=True,
                is_verified=True,
            )
            s.add(u)
            players.append(u)
        await s.commit()
        return ev.id, players


@pytest.mark.asyncio
async def test_concurrent_event_capacity_matrix_and_waitlist(tmp_path):
    """Verify serialized capacity & waitlist guarantees using independent AsyncSessions per request."""
    db_file = tmp_path / "event_concurrency.db"
    conc_engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_file}",
        poolclass=NullPool,
        connect_args={"timeout": 30},
        echo=False,
    )
    async with conc_engine.begin() as conn:
        await conn.execute(text("PRAGMA journal_mode=WAL"))
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=conc_engine, class_=AsyncSession, expire_on_commit=False)
    orig_engine, orig_sm = app_db.engine, app_db.AsyncSessionLocal
    app_db.engine = conc_engine
    app_db.AsyncSessionLocal = session_factory

    async def override_get_db():
        async with session_factory() as s:
            try:
                yield s
                await s.commit()
            except Exception:
                await s.rollback()
                raise

    app.dependency_overrides[get_db] = override_get_db
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Capacity = 1 with waitlist_if_full=False -> [201, 409]
            ev1_id, p_two = await _seed_event_and_users(session_factory, capacity=1, user_count=2)
            r_a, r_b = await asyncio.gather(
                client.post(
                    f"/api/v1/players/me/events/{ev1_id}/register",
                    headers=make_auth_header(p_two[0]),
                    json={"waitlist_if_full": False},
                ),
                client.post(
                    f"/api/v1/players/me/events/{ev1_id}/register",
                    headers=make_auth_header(p_two[1]),
                    json={"waitlist_if_full": False},
                ),
            )
            assert sorted([r_a.status_code, r_b.status_code]) == [201, 409], (r_a.status_code, r_a.text, r_b.status_code, r_b.text)
            async with session_factory() as vs:
                rows = (await vs.execute(select(EventRegistration).where(EventRegistration.event_id == ev1_id))).scalars().all()
                assert len([x for x in rows if x.status == EventRegistrationStatus.REGISTERED]) == 1

            # 2. Capacity = 1 with default waitlist_if_full=True -> 1 registered, 1 waitlisted
            ev1w_id, p_w = await _seed_event_and_users(session_factory, capacity=1, user_count=2)
            rw_a, rw_b = await asyncio.gather(
                client.post(f"/api/v1/players/me/events/{ev1w_id}/register", headers=make_auth_header(p_w[0]), json={}),
                client.post(f"/api/v1/players/me/events/{ev1w_id}/register", headers=make_auth_header(p_w[1]), json={}),
            )
            assert rw_a.status_code == 201 and rw_b.status_code == 201
            assert sorted([rw_a.json()["status"], rw_b.json()["status"]]) == ["registered", "waitlisted"]

            # 3. 5 simultaneous requests for 2 spots -> 2 registered, 3 waitlisted (and 3x 409 if waitlist_if_full=False)
            ev2_id, p_five = await _seed_event_and_users(session_factory, capacity=2, user_count=5)
            res5 = await asyncio.gather(*[
                client.post(f"/api/v1/players/me/events/{ev2_id}/register", headers=make_auth_header(u), json={})
                for u in p_five
            ])
            statuses5 = [r.json()["status"] for r in res5]
            assert statuses5.count("registered") == 2
            assert statuses5.count("waitlisted") == 3

            # 4. 10 simultaneous requests for 5 spots -> 5 registered, 5 waitlisted
            ev5_id, p_ten = await _seed_event_and_users(session_factory, capacity=5, user_count=10)
            res10 = await asyncio.gather(*[
                client.post(f"/api/v1/players/me/events/{ev5_id}/register", headers=make_auth_header(u), json={})
                for u in p_ten
            ])
            statuses10 = [r.json()["status"] for r in res10]
            assert statuses10.count("registered") == 5
            assert statuses10.count("waitlisted") == 5

            # 5. Concurrent duplicate registration by same user -> 1 succeeds, 1 fails (400/409)
            ev_dup_id, p_one = await _seed_event_and_users(session_factory, capacity=5, user_count=1)
            d1, d2 = await asyncio.gather(
                client.post(f"/api/v1/players/me/events/{ev_dup_id}/register", headers=make_auth_header(p_one[0]), json={}),
                client.post(f"/api/v1/players/me/events/{ev_dup_id}/register", headers=make_auth_header(p_one[0]), json={}),
            )
            assert sorted([d1.status_code, d2.status_code]) in ([201, 400], [201, 409])

            # 6. Cancellation followed by new registration + concurrent cancellation & registration never exceed cap
            ev_cc_id, p_three = await _seed_event_and_users(session_factory, capacity=1, user_count=3)
            init_r = await client.post(
                f"/api/v1/players/me/events/{ev_cc_id}/register",
                headers=make_auth_header(p_three[0]),
                json={"waitlist_if_full": False},
            )
            assert init_r.status_code == 201 and init_r.json()["status"] == "registered"

            # Race cancel of p_three[0] against registrations by p_three[1] & p_three[2]
            c_res, r1_res, r2_res = await asyncio.gather(
                client.post(f"/api/v1/players/me/events/{ev_cc_id}/cancel", headers=make_auth_header(p_three[0])),
                client.post(f"/api/v1/players/me/events/{ev_cc_id}/register", headers=make_auth_header(p_three[1]), json={"waitlist_if_full": False}),
                client.post(f"/api/v1/players/me/events/{ev_cc_id}/register", headers=make_auth_header(p_three[2]), json={"waitlist_if_full": False}),
            )
            assert c_res.status_code == 200
            async with session_factory() as vs2:
                rows2 = (
                    await vs2.execute(
                        select(EventRegistration).where(
                            EventRegistration.event_id == ev_cc_id,
                            EventRegistration.status == EventRegistrationStatus.REGISTERED,
                        )
                    )
                ).scalars().all()
                assert len(rows2) <= 1
    finally:
        app.dependency_overrides.clear()
        app_db.engine = orig_engine
        app_db.AsyncSessionLocal = orig_sm
        await conc_engine.dispose()


@pytest.mark.asyncio
async def test_postgresql_event_concurrency_if_configured():
    """
    Runs concurrent SELECT ... FOR UPDATE capacity tests directly against a real
    PostgreSQL database when TEST_POSTGRES_URL is provided in the environment.
    """
    pg_url = os.getenv("TEST_POSTGRES_URL")
    if not pg_url:
        pytest.skip("TEST_POSTGRES_URL not configured locally (PostgreSQL concurrency validated separately when URL provided)")

    from fastapi import HTTPException
    from sqlalchemy import delete
    from app.core.config import normalize_async_database_url
    from app.models.notification import Notification
    from app.models.outbox_event import OutboxEvent

    normalized_url = normalize_async_database_url(pg_url)
    engine = create_async_engine(normalized_url, echo=False, pool_pre_ping=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

    created_events: list[uuid.UUID] = []
    created_clubs: list[uuid.UUID] = []
    created_users: list[uuid.UUID] = []
    try:
        # Case 1: capacity = 1 with waitlist_if_full=True -> 1 registered, 1 waitlisted
        ev_id, players = await _seed_event_and_users(session_factory, capacity=1, user_count=2)
        created_events.append(ev_id)
        created_users.extend(p.id for p in players)
        async with session_factory() as s:
            ev_obj = await s.get(Event, ev_id)
            if ev_obj:
                created_clubs.append(ev_obj.club_id)
                if ev_obj.created_by_user_id:
                    created_users.append(ev_obj.created_by_user_id)

        async def try_register(target_ev: uuid.UUID, uid: uuid.UUID, *, waitlist_if_full: bool):
            async with session_factory() as s:
                return await EventService(s).register_player(
                    event_id=target_ev, user_id=uid, waitlist_if_full=waitlist_if_full
                )

        res_a, res_b = await asyncio.gather(
            try_register(ev_id, players[0].id, waitlist_if_full=True),
            try_register(ev_id, players[1].id, waitlist_if_full=True),
        )
        assert sorted([res_a.status.value, res_b.status.value]) == ["registered", "waitlisted"]

        # Case 2: capacity = 1 with waitlist_if_full=False -> 1 succeeds, 1 fails with 409 Conflict
        ev2_id, players2 = await _seed_event_and_users(session_factory, capacity=1, user_count=2)
        created_events.append(ev2_id)
        created_users.extend(p.id for p in players2)
        async with session_factory() as s:
            ev2_obj = await s.get(Event, ev2_id)
            if ev2_obj:
                created_clubs.append(ev2_obj.club_id)
                if ev2_obj.created_by_user_id:
                    created_users.append(ev2_obj.created_by_user_id)

        r1, r2 = await asyncio.gather(
            try_register(ev2_id, players2[0].id, waitlist_if_full=False),
            try_register(ev2_id, players2[1].id, waitlist_if_full=False),
            return_exceptions=True,
        )
        outcomes = [r1, r2]
        successes = [o for o in outcomes if not isinstance(o, Exception)]
        conflicts = [o for o in outcomes if isinstance(o, HTTPException) and o.status_code == 409]
        assert len(successes) == 1, f"Expected 1 success, got {outcomes}"
        assert len(conflicts) == 1, f"Expected 1 409 Conflict, got {outcomes}"

        async with session_factory() as vs:
            rows = (await vs.execute(select(EventRegistration).where(EventRegistration.event_id == ev2_id))).scalars().all()
            assert len([r for r in rows if r.status == EventRegistrationStatus.REGISTERED]) == 1
    finally:
        # Clean up only synthetic rows created by this test run
        try:
            async with session_factory() as cs:
                if created_events:
                    await cs.execute(delete(OutboxEvent).where(OutboxEvent.aggregate_id.in_([str(x) for x in created_events])))
                    await cs.execute(delete(EventRegistration).where(EventRegistration.event_id.in_(created_events)))
                    await cs.execute(delete(Event).where(Event.id.in_(created_events)))
                if created_clubs:
                    await cs.execute(delete(Notification).where(Notification.club_id.in_(created_clubs)))
                    await cs.execute(delete(ClubMembership).where(ClubMembership.club_id.in_(created_clubs)))
                    await cs.execute(delete(Club).where(Club.id.in_(created_clubs)))
                if created_users:
                    await cs.execute(delete(Notification).where(Notification.user_id.in_(created_users)))
                    await cs.execute(delete(User).where(User.id.in_(created_users)))
                await cs.commit()
        except Exception:
            pass
        await engine.dispose()
