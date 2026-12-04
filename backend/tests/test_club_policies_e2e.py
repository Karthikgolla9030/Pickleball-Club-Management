"""
End-to-End Integration Tests for Club-Specific Policies:
- Authoring, Draft vs Published vs Archived lifecycle
- Immutable version snapshots on edit & publish
- Mandatory vs Informational policy behavior
- Conditional re-acceptance (requires_renewed_acceptance=True vs False)
- Transaction enforcement across Bookings, Memberships, Events, Lessons, Tournaments, Leagues, and Checkout
- Role-based authorization & strict multi-tenant club isolation
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password as get_password_hash
from app.models.club import Club
from app.models.club_custom_role import ClubCustomRole
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.event import Event, EventStatus, EventType, EventVisibility
from app.models.lesson import Lesson, LessonStatus, LessonType
from app.models.membership import MembershipPlan, PlanDurationUnit, PlanStatus
from app.models.player_profile import PlayerProfile
from app.models.user import User
from tests.conftest import make_auth_header


async def _seed_club_and_users(db: AsyncSession):
    owner = User(
        id=uuid.uuid4(),
        email="owner_pol@example.com",
        hashed_password=get_password_hash("Pass123!"),
        full_name="Owner Policy",
        is_active=True,
    )
    manager_no_perm = User(
        id=uuid.uuid4(),
        email="mgr_noperm@example.com",
        hashed_password=get_password_hash("Pass123!"),
        full_name="Manager NoPerm",
        is_active=True,
    )
    manager_with_perm = User(
        id=uuid.uuid4(),
        email="mgr_perm@example.com",
        hashed_password=get_password_hash("Pass123!"),
        full_name="Manager WithPerm",
        is_active=True,
    )
    td = User(
        id=uuid.uuid4(),
        email="td_pol@example.com",
        hashed_password=get_password_hash("Pass123!"),
        full_name="TD Policy",
        is_active=True,
    )
    other_owner = User(
        id=uuid.uuid4(),
        email="other_owner@example.com",
        hashed_password=get_password_hash("Pass123!"),
        full_name="Other Owner",
        is_active=True,
    )
    player = User(
        id=uuid.uuid4(),
        email="player_pol@example.com",
        hashed_password=get_password_hash("Pass123!"),
        full_name="Player Policy",
        is_active=True,
    )
    db.add_all([owner, manager_no_perm, manager_with_perm, td, other_owner, player])
    await db.flush()

    club = Club(
        id=uuid.uuid4(),
        name="Alpha Pickleball Club",
        slug=f"alpha-club-{uuid.uuid4().hex[:6]}",
        is_active=True,
        allows_free_join=True,
    )
    other_club = Club(
        id=uuid.uuid4(),
        name="Beta Pickleball Club",
        slug=f"beta-club-{uuid.uuid4().hex[:6]}",
        is_active=True,
    )
    db.add_all([club, other_club])
    await db.flush()

    custom_policy_role = ClubCustomRole(
        id=uuid.uuid4(),
        club_id=club.id,
        name="Policy Manager",
        description="Explicitly granted policy management permission",
        permissions=["manage_policies", "manage_bookings"],
    )
    db.add(custom_policy_role)
    await db.flush()

    db.add_all([
        ClubMembership(club_id=club.id, user_id=owner.id, role=ClubRole.CLUB_OWNER, is_active=True),
        ClubMembership(club_id=club.id, user_id=manager_no_perm.id, role=ClubRole.CLUB_MANAGER, is_active=True),
        ClubMembership(
            club_id=club.id,
            user_id=manager_with_perm.id,
            role=ClubRole.CLUB_MANAGER,
            custom_role_id=custom_policy_role.id,
            is_active=True,
        ),
        ClubMembership(club_id=club.id, user_id=td.id, role=ClubRole.TOURNAMENT_DIRECTOR, is_active=True),
        ClubMembership(club_id=other_club.id, user_id=other_owner.id, role=ClubRole.CLUB_OWNER, is_active=True),
    ])

    profile = PlayerProfile(
        id=uuid.uuid4(),
        user_id=player.id,
        display_name="Player Pol",
    )
    court = Court(
        id=uuid.uuid4(),
        club_id=club.id,
        name="Court 1",
        indoor_outdoor=CourtEnvironment.INDOOR,
        status=CourtStatus.ACTIVE,
        is_active=True,
        price_per_hour=Decimal("25.00"),
    )
    db.add_all([profile, court])
    await db.commit()

    return {
        "owner": owner,
        "manager_no_perm": manager_no_perm,
        "manager_with_perm": manager_with_perm,
        "td": td,
        "other_owner": other_owner,
        "player": player,
        "club": club,
        "other_club": other_club,
        "court": court,
    }


@pytest.mark.asyncio
async def test_policy_lifecycle_versioning_permissions_and_tenant_isolation(
    async_client: AsyncClient, db_session: AsyncSession
):
    data = await _seed_club_and_users(db_session)
    club = data["club"]
    other_club = data["other_club"]

    # 1. Unauthorized roles cannot create or manage policies
    policy_payload = {
        "category": "court_booking_cancellation",
        "title": "24-Hour Cancellation Rule",
        "short_description": "Cancel 24h prior to receive full refund.",
        "content": "## Cancellation\nPlayers must cancel at least **24 hours** before court time.",
        "applicable_activities": ["court_booking"],
        "show_on_club_profile": True,
        "is_mandatory": True,
        "requires_renewed_acceptance": True,
        "publish_immediately": False,
    }
    for unauth_user in (data["player"], data["td"], data["manager_no_perm"], data["other_owner"]):
        r = await async_client.post(
            f"/api/v1/clubs/{club.id}/policies",
            json=policy_payload,
            headers=make_auth_header(unauth_user),
        )
        assert r.status_code == 403, f"Expected 403 for {unauth_user.email}, got {r.status_code}"

    # 2. Club Owner creates Draft -> hidden from Players!
    create_resp = await async_client.post(
        f"/api/v1/clubs/{club.id}/policies",
        json=policy_payload,
        headers=make_auth_header(data["owner"]),
    )
    assert create_resp.status_code == 201
    pol = create_resp.json()
    policy_id = pol["id"]
    assert pol["status"] == "draft"
    assert pol["latest_draft_version"]["version_label"] == "1.0"

    pub_check = await async_client.get(
        f"/api/v1/clubs/{club.id}/policies/public",
        headers=make_auth_header(data["player"]),
    )
    assert pub_check.status_code == 200
    assert pub_check.json()["total"] == 0

    # 3. Cross-tenant check: Other Club owner cannot see Club A's drafts or details
    cross_get = await async_client.get(
        f"/api/v1/clubs/{club.id}/policies/{policy_id}",
        headers=make_auth_header(data["other_owner"]),
    )
    assert cross_get.status_code == 403

    # Also verify Club B policies endpoint returns 404 for Club A's policy ID
    cross_id_get = await async_client.get(
        f"/api/v1/clubs/{other_club.id}/policies/{policy_id}",
        headers=make_auth_header(data["other_owner"]),
    )
    assert cross_id_get.status_code == 404

    # 4. Club Manager WITH explicit custom `manage_policies` permission publishes the draft
    pub_resp = await async_client.post(
        f"/api/v1/clubs/{club.id}/policies/{policy_id}/publish",
        json={},
        headers=make_auth_header(data["manager_with_perm"]),
    )
    assert pub_resp.status_code == 200
    pub_data = pub_resp.json()
    assert pub_data["status"] == "published"
    v1_id = pub_data["current_published_version_id"]

    # Now Player sees v1.0 in public endpoint
    player_pub = await async_client.get(
        f"/api/v1/clubs/{club.id}/policies/public?activity=court_booking",
        headers=make_auth_header(data["player"]),
    )
    assert player_pub.status_code == 200
    assert player_pub.json()["total"] == 1
    assert player_pub.json()["items"][0]["version_id"] == v1_id
    assert player_pub.json()["items"][0]["requires_player_acceptance_now"] is True

    # 5. Editing a published policy creates Draft v2.0 WITHOUT mutating published v1.0!
    edit_resp = await async_client.put(
        f"/api/v1/clubs/{club.id}/policies/{policy_id}",
        json={
            "content": "## Cancellation v2\nUpdated to **12 hours** prior.",
            "requires_renewed_acceptance": False,
            "change_summary": "Relaxed cancellation window to 12 hours",
        },
        headers=make_auth_header(data["owner"]),
    )
    assert edit_resp.status_code == 200
    edited = edit_resp.json()
    assert edited["has_unpublished_draft"] is True
    assert edited["current_published_version"]["version_label"] == "1.0"
    assert "24 hours" in edited["current_published_version"]["content"]
    assert edited["latest_draft_version"]["version_label"] == "2.0"
    assert "12 hours" in edited["latest_draft_version"]["content"]

    # Player still sees immutable v1.0 until v2.0 is published!
    player_still_v1 = await async_client.get(
        f"/api/v1/clubs/{club.id}/policies/public",
        headers=make_auth_header(data["player"]),
    )
    assert player_still_v1.json()["items"][0]["version_id"] == v1_id

    # 6. Publish v2.0 -> v1.0 becomes archived, v2.0 becomes active
    pub_v2 = await async_client.post(
        f"/api/v1/clubs/{club.id}/policies/{policy_id}/publish",
        json={},
        headers=make_auth_header(data["owner"]),
    )
    assert pub_v2.status_code == 200
    v2_data = pub_v2.json()
    v2_id = v2_data["current_published_version_id"]
    assert v2_id != v1_id
    statuses = {v["version_label"]: v["status"] for v in v2_data["versions"]}
    assert statuses["1.0"] == "archived"
    assert statuses["2.0"] == "published"

    # 7. Archive policy -> hidden from players while version history remains preserved
    arch_resp = await async_client.post(
        f"/api/v1/clubs/{club.id}/policies/{policy_id}/archive",
        headers=make_auth_header(data["owner"]),
    )
    assert arch_resp.status_code == 200
    assert arch_resp.json()["status"] == "archived"
    assert arch_resp.json()["is_archived"] is True

    after_arch = await async_client.get(
        f"/api/v1/clubs/{club.id}/policies/public",
        headers=make_auth_header(data["player"]),
    )
    assert after_arch.json()["total"] == 0


@pytest.mark.asyncio
async def test_transactional_enforcement_and_reacceptance_matrix(
    async_client: AsyncClient, db_session: AsyncSession
):
    data = await _seed_club_and_users(db_session)
    club = data["club"]
    player = data["player"]
    owner = data["owner"]

    # Create a published informational policy (should NOT block) & a mandatory policy for membership+court_booking+event
    info_resp = await async_client.post(
        f"/api/v1/clubs/{club.id}/policies",
        json={
            "category": "refund",
            "title": "Rain Check Information",
            "content": "Rain credits are issued automatically for outdoor weather closures.",
            "applicable_activities": ["court_booking", "membership", "event"],
            "show_on_club_profile": True,
            "is_mandatory": False,
            "requires_renewed_acceptance": False,
            "publish_immediately": True,
        },
        headers=make_auth_header(owner),
    )
    assert info_resp.status_code == 201

    mand_resp = await async_client.post(
        f"/api/v1/clubs/{club.id}/policies",
        json={
            "category": "membership_terms",
            "title": "Club Safety & Liability Waiver",
            "content": "## Waiver\nMembers agree to follow court safety rules.",
            "applicable_activities": ["court_booking", "membership", "event"],
            "show_on_club_profile": True,
            "is_mandatory": True,
            "requires_renewed_acceptance": True,
            "publish_immediately": True,
        },
        headers=make_auth_header(owner),
    )
    assert mand_resp.status_code == 201
    mand_pol = mand_resp.json()
    mand_id = mand_pol["id"]
    mand_v1_id = mand_pol["current_published_version_id"]

    # 1. Join Club WITHOUT accepting mandatory policy -> blocked with 422
    join_fail = await async_client.post(
        f"/api/v1/player/clubs/{club.id}/join",
        json={},
        headers=make_auth_header(player),
    )
    assert join_fail.status_code == 422

    # 2. Join Club WITH accepted mandatory policy v1 -> succeeds and records acceptance!
    join_ok = await async_client.post(
        f"/api/v1/player/clubs/{club.id}/join",
        json={"accepted_policy_version_ids": [mand_v1_id]},
        headers=make_auth_header(player),
    )
    assert join_ok.status_code == 201

    my_acc = await async_client.get(
        f"/api/v1/clubs/{club.id}/policies/my-acceptances",
        headers=make_auth_header(player),
    )
    assert my_acc.status_code == 200
    assert len(my_acc.json()) == 1
    assert my_acc.json()[0]["policy_version_id"] == mand_v1_id
    assert my_acc.json()[0]["transaction_type"] == "club_join"

    # 3. Publish v2 WITHOUT requires_renewed_acceptance -> returning player is NOT re-blocked!
    await async_client.put(
        f"/api/v1/clubs/{club.id}/policies/{mand_id}",
        json={
            "content": "## Waiver v2\nMinor wording clarification.",
            "requires_renewed_acceptance": False,
        },
        headers=make_auth_header(owner),
    )
    pub_v2 = await async_client.post(
        f"/api/v1/clubs/{club.id}/policies/{mand_id}/publish",
        json={},
        headers=make_auth_header(owner),
    )
    assert pub_v2.status_code == 200

    # Check player view: has_unaccepted_update=True, requires_player_acceptance_now=False
    pview_v2 = await async_client.get(
        f"/api/v1/clubs/{club.id}/policies/public?activity=court_booking",
        headers=make_auth_header(player),
    )
    mand_item = [x for x in pview_v2.json()["items"] if x["policy_id"] == mand_id][0]
    assert mand_item["has_unaccepted_update"] is True
    assert mand_item["requires_player_acceptance_now"] is False

    # Checkout initiate for court booking works WITHOUT needing to force re-acceptance for v2!
    start_dt = (datetime.now(timezone.utc) + timedelta(days=2)).replace(hour=14, minute=0, second=0, microsecond=0)
    end_dt = start_dt + timedelta(hours=1)
    chk_ok = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "court_booking",
            "activity_id": str(data["court"].id),
            "start_at": start_dt.isoformat(),
            "end_at": end_dt.isoformat(),
            "currency": "USD",
            "preview_only": False,
        },
        headers=make_auth_header(player),
    )
    assert chk_ok.status_code in (200, 201)

    # 4. Publish v3 WITH requires_renewed_acceptance=True -> returning player IS re-prompted and blocked!
    await async_client.put(
        f"/api/v1/clubs/{club.id}/policies/{mand_id}",
        json={
            "content": "## Waiver v3\nMaterial safety update requiring fresh sign-off.",
            "requires_renewed_acceptance": True,
        },
        headers=make_auth_header(owner),
    )
    pub_v3 = await async_client.post(
        f"/api/v1/clubs/{club.id}/policies/{mand_id}/publish",
        json={},
        headers=make_auth_header(owner),
    )
    mand_v3_id = pub_v3.json()["current_published_version_id"]

    # Preview mode must still work so CheckoutModal can render summary & policy checklist!
    start_dt2 = start_dt + timedelta(days=1)
    end_dt2 = start_dt2 + timedelta(hours=1)
    chk_preview = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "court_booking",
            "activity_id": str(data["court"].id),
            "start_at": start_dt2.isoformat(),
            "end_at": end_dt2.isoformat(),
            "currency": "USD",
            "preview_only": True,
        },
        headers=make_auth_header(player),
    )
    assert chk_preview.status_code in (200, 201)

    # Non-preview Checkout initiate WITHOUT accepting v3 -> rejected 422!
    chk_blocked = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "court_booking",
            "activity_id": str(data["court"].id),
            "start_at": start_dt2.isoformat(),
            "end_at": end_dt2.isoformat(),
            "currency": "USD",
            "preview_only": False,
        },
        headers=make_auth_header(player),
    )
    assert chk_blocked.status_code == 422

    # Non-preview Checkout initiate + verify WITH v3 accepted -> succeeds & persists acceptance!
    chk_v3 = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "court_booking",
            "activity_id": str(data["court"].id),
            "start_at": start_dt2.isoformat(),
            "end_at": end_dt2.isoformat(),
            "currency": "USD",
            "preview_only": False,
            "accepted_policy_version_ids": [mand_v3_id],
        },
        headers=make_auth_header(player),
    )
    assert chk_v3.status_code in (200, 201)
    pay = chk_v3.json()
    verify_res = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": pay["payment_id"],
            "provider": pay["provider"],
            "provider_order_id": pay["provider_order_id"],
            "collect_payment": False,
        },
        headers=make_auth_header(player),
    )
    assert verify_res.status_code == 200

    my_acc_after = await async_client.get(
        f"/api/v1/clubs/{club.id}/policies/my-acceptances",
        headers=make_auth_header(player),
    )
    versions_accepted = [a["policy_version_id"] for a in my_acc_after.json()]
    assert mand_v3_id in versions_accepted


async def _publish_policy(
    async_client: AsyncClient,
    owner: User,
    club_id: uuid.UUID,
    *,
    title: str,
    activities: list[str],
    category: str = "custom",
    is_mandatory: bool = True,
    requires_renewed_acceptance: bool = True,
) -> dict:
    resp = await async_client.post(
        f"/api/v1/clubs/{club_id}/policies",
        json={
            "category": category,
            "title": title,
            "short_description": f"{title} summary",
            "content": f"## {title}\nPlayers must review and obey {title}.",
            "applicable_activities": activities,
            "show_on_club_profile": True,
            "is_mandatory": is_mandatory,
            "requires_renewed_acceptance": requires_renewed_acceptance,
            "publish_immediately": True,
        },
        headers=make_auth_header(owner),
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_all_six_workflows_and_cross_club_tampering(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Independently verifies all 6 Player Side applicability workflows end-to-end:
    1. court_booking (direct booking API)
    2. membership (club join, membership request, free plan subscribe)
    3. tournament (direct registration API)
    4. league (direct registration API)
    5. event (direct registration + waitlist on full event)
    6. lesson (direct registration API)
    Plus strict club-isolation, informational non-blocking, and tampering rejection.
    """
    from datetime import date
    from sqlalchemy import select
    from app.models.club_policy import ClubPolicyAcceptance
    from app.models.league import League, LeagueStatus
    from app.models.lesson import Coach, LessonType
    from app.models.tournament import Tournament, TournamentFormat, TournamentStatus

    data = await _seed_club_and_users(db_session)
    club = data["club"]
    other_club = data["other_club"]
    owner = data["owner"]
    other_owner = data["other_owner"]
    player = data["player"]
    court = data["court"]

    # Second player to fill 1-spot event capacity so main player exercises Event Waitlist
    waitlist_blocker = User(
        id=uuid.uuid4(),
        email="blocker_ev@example.com",
        hashed_password=get_password_hash("Pass123!"),
        full_name="Blocker User",
        is_active=True,
    )
    # Third club with allows_free_join=False to test membership request workflow
    req_club = Club(
        id=uuid.uuid4(),
        name="Gamma Request Club",
        slug=f"gamma-club-{uuid.uuid4().hex[:6]}",
        is_active=True,
        allows_free_join=False,
    )
    req_owner = User(
        id=uuid.uuid4(),
        email="gamma_owner@example.com",
        hashed_password=get_password_hash("Pass123!"),
        full_name="Gamma Owner",
        is_active=True,
    )
    db_session.add_all([waitlist_blocker, req_club, req_owner])
    await db_session.flush()
    db_session.add(ClubMembership(club_id=req_club.id, user_id=req_owner.id, role=ClubRole.CLUB_OWNER, is_active=True))

    # Activate player membership in Club A
    pm_a = ClubPlayerMembership(
        club_id=club.id,
        user_id=player.id,
        status=PlayerMembershipStatus.ACTIVE,
        joined_at=datetime.now(timezone.utc),
    )
    pm_blocker = ClubPlayerMembership(
        club_id=club.id,
        user_id=waitlist_blocker.id,
        status=PlayerMembershipStatus.ACTIVE,
        joined_at=datetime.now(timezone.utc),
    )
    db_session.add_all([pm_a, pm_blocker])

    now = datetime.now(timezone.utc)
    free_plan = MembershipPlan(
        club_id=club.id,
        name="Community Free Tier",
        duration_unit=PlanDurationUnit.MONTHLY,
        price=Decimal("0.00"),
        currency="USD",
        status=PlanStatus.ACTIVE,
    )
    tournament = Tournament(
        club_id=club.id,
        name="Autumn Open Singles",
        format=TournamentFormat.BRACKET,
        status=TournamentStatus.REGISTRATION_OPEN,
        start_date=date.today() + timedelta(days=10),
        end_date=date.today() + timedelta(days=12),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=5),
        format_configuration={"registration_fee": 0.00, "category": "Open Singles"},
    )
    league = League(
        club_id=club.id,
        name="Ladder League",
        status=LeagueStatus.REGISTRATION_OPEN,
        number_of_weeks=4,
        team_size=1,
        max_teams=8,
        registration_fee=Decimal("0.00"),
    )
    open_event = Event(
        club_id=club.id,
        title="Sunday Mixer",
        event_type=EventType.SOCIAL,
        status=EventStatus.PUBLISHED,
        visibility=EventVisibility.PUBLIC,
        start_at=now + timedelta(days=4),
        end_at=now + timedelta(days=4, hours=2),
        capacity=10,
        registration_fee=Decimal("0.00"),
    )
    full_event = Event(
        club_id=club.id,
        title="Limited Clinic (Full)",
        event_type=EventType.CLINIC,
        status=EventStatus.PUBLISHED,
        visibility=EventVisibility.PUBLIC,
        start_at=now + timedelta(days=5),
        end_at=now + timedelta(days=5, hours=2),
        capacity=1,
        registration_fee=Decimal("0.00"),
    )
    coach = Coach(club_id=club.id, name="Coach Lee", is_active=True)
    ltype = LessonType(club_id=club.id, name="Dink Clinic", default_price=Decimal("0.00"), is_active=True)
    db_session.add_all([free_plan, tournament, league, open_event, full_event, coach, ltype])
    await db_session.flush()

    lesson = Lesson(
        club_id=club.id,
        lesson_type_id=ltype.id,
        coach_id=coach.id,
        title="Morning Footwork Session",
        start_at=now + timedelta(days=6),
        end_at=now + timedelta(days=6, hours=1),
        capacity=6,
        price=Decimal("0.00"),
        status=LessonStatus.PUBLISHED,
    )
    db_session.add(lesson)
    await db_session.commit()

    # Fill 1-spot capacity on full_event with blocker BEFORE creating mandatory event policy
    reg_blocker = await async_client.post(
        f"/api/v1/players/me/events/{full_event.id}/register",
        json={},
        headers=make_auth_header(waitlist_blocker),
    )
    assert reg_blocker.status_code == 201, reg_blocker.text

    # Publish isolated per-activity mandatory policies in Club A + 1 informational policy
    p_info = await _publish_policy(async_client, owner, club.id, title="Optional Etiquette", activities=["court_booking", "tournament", "league", "event", "lesson", "membership"], is_mandatory=False)
    p_court = await _publish_policy(async_client, owner, club.id, title="Court Rules", activities=["court_booking"], category="court_booking_cancellation")
    p_mem = await _publish_policy(async_client, owner, club.id, title="Membership Terms", activities=["membership"], category="membership_terms")
    p_tourn = await _publish_policy(async_client, owner, club.id, title="Tournament Waiver", activities=["tournament"], category="tournament_rules")
    p_league = await _publish_policy(async_client, owner, club.id, title="League Sportsmanship", activities=["league"], category="league_rules")
    p_event = await _publish_policy(async_client, owner, club.id, title="Event Safety", activities=["event"], category="event_safety")
    p_lesson = await _publish_policy(async_client, owner, club.id, title="Coaching Waiver", activities=["lesson"], category="lesson_coaching")

    # Policies on Club B and Club C
    other_club_mem_pol = await _publish_policy(async_client, other_owner, other_club.id, title="Beta Club Waiver", activities=["membership", "court_booking"])
    req_club_mem_pol = await _publish_policy(async_client, req_owner, req_club.id, title="Gamma Request Agreement", activities=["membership"])
    # Ensure Club B allows free join so join test works
    other_club.allows_free_join = True
    await db_session.commit()

    # Activity filter check: asking Club A for `league` returns only p_league + p_info (never Beta/Gamma or court rules)
    league_pub = await async_client.get(
        f"/api/v1/clubs/{club.id}/policies/public?activity=league",
        headers=make_auth_header(player),
    )
    assert league_pub.status_code == 200
    league_titles = {item["title"] for item in league_pub.json()["items"]}
    assert league_titles == {"League Sportsmanship", "Optional Etiquette"}
    assert league_pub.json()["mandatory_pending_count"] == 1

    # Tampering check 1: submitting Club B's version ID to Club A booking -> rejected 404
    b_start = (now + timedelta(days=3)).replace(hour=14, minute=0, second=0, microsecond=0)
    b_end = b_start + timedelta(hours=1)
    tamper_club = await async_client.post(
        f"/api/v1/clubs/{club.id}/bookings",
        json={
            "court_id": str(court.id),
            "start_at": b_start.isoformat(),
            "end_at": b_end.isoformat(),
            "accepted_policy_version_ids": [other_club_mem_pol["current_published_version_id"]],
        },
        headers=make_auth_header(player),
    )
    assert tamper_club.status_code == 404

    # Tampering check 2: submitting League policy version ID to Court Booking -> rejected 400
    tamper_act = await async_client.post(
        f"/api/v1/clubs/{club.id}/bookings",
        json={
            "court_id": str(court.id),
            "start_at": b_start.isoformat(),
            "end_at": b_end.isoformat(),
            "accepted_policy_version_ids": [p_league["current_published_version_id"]],
        },
        headers=make_auth_header(player),
    )
    assert tamper_act.status_code == 400

    # Workflow 1: Court Booking direct API (422 without acceptance -> 201 with court policy)
    bk_fail = await async_client.post(
        f"/api/v1/clubs/{club.id}/bookings",
        json={"court_id": str(court.id), "start_at": b_start.isoformat(), "end_at": b_end.isoformat()},
        headers=make_auth_header(player),
    )
    assert bk_fail.status_code == 422

    bk_ok = await async_client.post(
        f"/api/v1/clubs/{club.id}/bookings",
        json={
            "court_id": str(court.id),
            "start_at": b_start.isoformat(),
            "end_at": b_end.isoformat(),
            "accepted_policy_version_ids": [p_court["current_published_version_id"]],
        },
        headers=make_auth_header(player),
    )
    assert bk_ok.status_code == 201, bk_ok.text

    # Workflow 2a: Join Club B (422 without Club B policy -> 201 with it)
    jb_fail = await async_client.post(
        f"/api/v1/player/clubs/{other_club.id}/join",
        json={},
        headers=make_auth_header(player),
    )
    assert jb_fail.status_code == 422
    jb_ok = await async_client.post(
        f"/api/v1/player/clubs/{other_club.id}/join",
        json={"accepted_policy_version_ids": [other_club_mem_pol["current_published_version_id"]]},
        headers=make_auth_header(player),
    )
    assert jb_ok.status_code == 201, jb_ok.text

    # Workflow 2b: Membership Request on Club Gamma (422 without Gamma policy -> 201 with it)
    req_fail = await async_client.post(
        f"/api/v1/player/clubs/{req_club.id}/membership-requests",
        json={"message": "Want to play"},
        headers=make_auth_header(player),
    )
    assert req_fail.status_code == 422
    req_ok = await async_client.post(
        f"/api/v1/player/clubs/{req_club.id}/membership-requests",
        json={
            "message": "Want to play",
            "accepted_policy_version_ids": [req_club_mem_pol["current_published_version_id"]],
        },
        headers=make_auth_header(player),
    )
    assert req_ok.status_code == 201, req_ok.text

    # Workflow 2c: Free Plan Subscription (422 without Club A membership policy -> 201 & recorded immediately)
    sub_fail = await async_client.post(
        f"/api/v1/clubs/{club.id}/membership-plans/{free_plan.id}/subscribe",
        json={"membership_plan_id": str(free_plan.id)},
        headers=make_auth_header(player),
    )
    assert sub_fail.status_code == 422
    sub_ok = await async_client.post(
        f"/api/v1/clubs/{club.id}/membership-plans/{free_plan.id}/subscribe",
        json={
            "membership_plan_id": str(free_plan.id),
            "accepted_policy_version_ids": [p_mem["current_published_version_id"]],
        },
        headers=make_auth_header(player),
    )
    assert sub_ok.status_code == 201, sub_ok.text

    # Workflow 3: Tournament Registration (422 -> 201)
    t_fail = await async_client.post(
        f"/api/v1/tournaments/{tournament.id}/register",
        json={},
        headers=make_auth_header(player),
    )
    assert t_fail.status_code == 422
    t_ok = await async_client.post(
        f"/api/v1/tournaments/{tournament.id}/register",
        json={"accepted_policy_version_ids": [p_tourn["current_published_version_id"]]},
        headers=make_auth_header(player),
    )
    assert t_ok.status_code == 201, t_ok.text

    # Workflow 4: League Registration (422 -> 201)
    lg_fail = await async_client.post(
        f"/api/v1/leagues/{league.id}/register",
        json={"team_name": "Solo Player"},
        headers=make_auth_header(player),
    )
    assert lg_fail.status_code == 422
    lg_ok = await async_client.post(
        f"/api/v1/leagues/{league.id}/register",
        json={
            "team_name": "Solo Player",
            "accepted_policy_version_ids": [p_league["current_published_version_id"]],
        },
        headers=make_auth_header(player),
    )
    assert lg_ok.status_code == 201, lg_ok.text

    # Workflow 5a & 5b: Event Registration + Waitlist (both enforce p_event; informational p_info not needed)
    ev_fail = await async_client.post(
        f"/api/v1/players/me/events/{open_event.id}/register",
        json={},
        headers=make_auth_header(player),
    )
    assert ev_fail.status_code == 422

    # Waitlist must also reject without acceptance!
    wl_fail = await async_client.post(
        f"/api/v1/players/me/events/{full_event.id}/register",
        json={},
        headers=make_auth_header(player),
    )
    assert wl_fail.status_code == 422

    # Accept p_event during open_event -> recorded, and returned on waitlist without needing repeat accept!
    ev_ok = await async_client.post(
        f"/api/v1/players/me/events/{open_event.id}/register",
        json={"accepted_policy_version_ids": [p_event["current_published_version_id"]]},
        headers=make_auth_header(player),
    )
    assert ev_ok.status_code == 201, ev_ok.text
    wl_ok = await async_client.post(
        f"/api/v1/players/me/events/{full_event.id}/register",
        json={},
        headers=make_auth_header(player),
    )
    assert wl_ok.status_code == 201, wl_ok.text
    assert wl_ok.json()["status"] == "waitlisted"

    # Workflow 6: Lesson Registration (422 -> 201)
    ls_fail = await async_client.post(
        f"/api/v1/players/me/lessons/{lesson.id}/register",
        json={},
        headers=make_auth_header(player),
    )
    assert ls_fail.status_code == 422
    ls_ok = await async_client.post(
        f"/api/v1/players/me/lessons/{lesson.id}/register",
        json={"accepted_policy_version_ids": [p_lesson["current_published_version_id"]]},
        headers=make_auth_header(player),
    )
    assert ls_ok.status_code == 201, ls_ok.text

    # Verify Club A acceptance ledger contains all 6 activities + none for informational policy
    acc_rows = (
        await db_session.execute(
            select(ClubPolicyAcceptance).where(
                ClubPolicyAcceptance.club_id == club.id,
                ClubPolicyAcceptance.user_id == player.id,
            )
        )
    ).scalars().all()
    recorded_versions = {r.policy_version_id for r in acc_rows}
    assert recorded_versions == {
        uuid.UUID(p_court["current_published_version_id"]),
        uuid.UUID(p_mem["current_published_version_id"]),
        uuid.UUID(p_tourn["current_published_version_id"]),
        uuid.UUID(p_league["current_published_version_id"]),
        uuid.UUID(p_event["current_published_version_id"]),
        uuid.UUID(p_lesson["current_published_version_id"]),
    }
    assert uuid.UUID(p_info["current_published_version_id"]) not in recorded_versions


@pytest.mark.asyncio
async def test_paid_subscription_deferred_acceptance_and_renewal_bypass_closed(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Regression tests for P0 & P1 membership policy fixes:
    1. Paid subscription (`player_subscribe`) verifies mandatory policy upfront,
       does NOT record ClubPolicyAcceptance while Payment is PENDING,
       does NOT record if Payment fails, and records atomically once Payment succeeds.
    2. `POST /api/v1/player/memberships/{subscription_id}/renew` enforces mandatory policies (422 bypass closed)
       and follows paid-vs-free acceptance timing cleanly.
    """
    from sqlalchemy import select
    from app.models.club_policy import ClubPolicyAcceptance
    from app.models.membership import MemberSubscription, SubscriptionStatus

    data = await _seed_club_and_users(db_session)
    club = data["club"]
    owner = data["owner"]
    player = data["player"]

    db_session.add(
        ClubPlayerMembership(
            club_id=club.id,
            user_id=player.id,
            status=PlayerMembershipStatus.ACTIVE,
            joined_at=datetime.now(timezone.utc),
        )
    )
    paid_plan = MembershipPlan(
        club_id=club.id,
        name="Gold Annual",
        duration_unit=PlanDurationUnit.MONTHLY,
        price=Decimal("49.00"),
        currency="USD",
        status=PlanStatus.ACTIVE,
    )
    db_session.add(paid_plan)
    await db_session.commit()

    p_mem = await _publish_policy(
        async_client,
        owner,
        club.id,
        title="Paid Membership Terms",
        activities=["membership"],
        category="membership_terms",
    )
    v1_id = p_mem["current_published_version_id"]

    # 1. Paid subscribe WITHOUT policy acceptance -> 422
    sub_no_pol = await async_client.post(
        f"/api/v1/clubs/{club.id}/membership-plans/{paid_plan.id}/subscribe",
        json={"membership_plan_id": str(paid_plan.id), "payment_method": "cash"},
        headers=make_auth_header(player),
    )
    assert sub_no_pol.status_code == 422

    # 2. Paid subscribe WITH policy acceptance -> creates PENDING payment, ZERO acceptance row yet!
    sub_ok = await async_client.post(
        f"/api/v1/clubs/{club.id}/membership-plans/{paid_plan.id}/subscribe",
        json={
            "membership_plan_id": str(paid_plan.id),
            "payment_method": "cash",
            "accepted_policy_version_ids": [v1_id],
        },
        headers=make_auth_header(player),
    )
    assert sub_ok.status_code == 201, sub_ok.text
    sub_data = sub_ok.json()
    assert sub_data["payment_status"] == "pending"

    acc_while_pending = (
        await db_session.execute(
            select(ClubPolicyAcceptance).where(
                ClubPolicyAcceptance.club_id == club.id,
                ClubPolicyAcceptance.user_id == player.id,
            )
        )
    ).scalars().all()
    assert len(acc_while_pending) == 0

    # 3. Failing that pending payment leaves ZERO acceptance records
    fail_pay = await async_client.post(
        f"/api/v1/clubs/{club.id}/payments/{sub_data['payment_id']}/fail",
        json={"failure_reason": "Player abandoned payment"},
        headers=make_auth_header(owner),
    )
    assert fail_pay.status_code == 200
    acc_after_fail = (
        await db_session.execute(
            select(ClubPolicyAcceptance).where(
                ClubPolicyAcceptance.club_id == club.id,
                ClubPolicyAcceptance.user_id == player.id,
            )
        )
    ).scalars().all()
    assert len(acc_after_fail) == 0

    # 4. Cancel conflicting scheduled sub so player can re-subscribe and pay successfully
    old_sub = (
        await db_session.execute(
            select(MemberSubscription).where(MemberSubscription.id == uuid.UUID(sub_data["id"]))
        )
    ).scalar_one()
    old_sub.status = SubscriptionStatus.CANCELLED
    await db_session.commit()

    sub_ok2 = await async_client.post(
        f"/api/v1/clubs/{club.id}/membership-plans/{paid_plan.id}/subscribe",
        json={
            "membership_plan_id": str(paid_plan.id),
            "payment_method": "cash",
            "accepted_policy_version_ids": [v1_id],
        },
        headers=make_auth_header(player),
    )
    assert sub_ok2.status_code == 201
    sub2 = sub_ok2.json()
    assert sub2["payment_status"] == "pending"

    # Confirming payment activates subscription AND persists acceptance atomically!
    succ_pay = await async_client.post(
        f"/api/v1/clubs/{club.id}/payments/{sub2['payment_id']}/succeed",
        headers=make_auth_header(owner),
    )
    assert succ_pay.status_code == 200, succ_pay.text

    acc_after_succeed = (
        await db_session.execute(
            select(ClubPolicyAcceptance).where(
                ClubPolicyAcceptance.club_id == club.id,
                ClubPolicyAcceptance.user_id == player.id,
            )
        )
    ).scalars().all()
    assert len(acc_after_succeed) == 1
    assert str(acc_after_succeed[0].policy_version_id) == v1_id
    assert acc_after_succeed[0].transaction_id == uuid.UUID(sub2["id"])

    # 5. Publish v2 with requires_renewed_acceptance=True and test Renewal Bypass Closure
    await async_client.put(
        f"/api/v1/clubs/{club.id}/policies/{p_mem['id']}",
        json={
            "content": "## Paid Membership Terms v2\nUpdated renewal arbitration terms.",
            "requires_renewed_acceptance": True,
        },
        headers=make_auth_header(owner),
    )
    pub_v2 = await async_client.post(
        f"/api/v1/clubs/{club.id}/policies/{p_mem['id']}/publish",
        json={},
        headers=make_auth_header(owner),
    )
    v2_id = pub_v2.json()["current_published_version_id"]

    # Direct renewal call without accepting v2 -> MUST fail with 422!
    renew_bypass = await async_client.post(
        f"/api/v1/player/memberships/{sub2['id']}/renew",
        json={},
        headers=make_auth_header(player),
    )
    assert renew_bypass.status_code == 422

    # Direct renewal WITH v2 accepted -> succeeds with pending payment; acceptance deferred until payment succeeds!
    renew_ok = await async_client.post(
        f"/api/v1/player/memberships/{sub2['id']}/renew",
        json={"accepted_policy_version_ids": [v2_id]},
        headers=make_auth_header(player),
    )
    assert renew_ok.status_code == 200, renew_ok.text
    renewed_sub = renew_ok.json()
    assert renewed_sub["payment_status"] == "pending"

    acc_before_renew_pay = (
        await db_session.execute(
            select(ClubPolicyAcceptance).where(
                ClubPolicyAcceptance.policy_version_id == uuid.UUID(v2_id),
                ClubPolicyAcceptance.user_id == player.id,
            )
        )
    ).scalars().all()
    assert len(acc_before_renew_pay) == 0

    renew_pay_succ = await async_client.post(
        f"/api/v1/clubs/{club.id}/payments/{renewed_sub['payment_id']}/succeed",
        headers=make_auth_header(owner),
    )
    assert renew_pay_succ.status_code == 200
    acc_after_renew_pay = (
        await db_session.execute(
            select(ClubPolicyAcceptance).where(
                ClubPolicyAcceptance.policy_version_id == uuid.UUID(v2_id),
                ClubPolicyAcceptance.user_id == player.id,
            )
        )
    ).scalars().all()
    assert len(acc_after_renew_pay) == 1
    assert acc_after_renew_pay[0].transaction_type == "membership_renewal"
    assert acc_after_renew_pay[0].transaction_id == uuid.UUID(renewed_sub["id"])


@pytest.mark.asyncio
async def test_checkout_fulfillment_atomicity_failed_payment_and_refund_safety(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Regression tests for P0 & P1 checkout fulfillment / payment failure safety:
    1. Failed Razorpay signature verification -> HTTP 400, FAILED payment, zero booking, zero acceptance.
    2. Mandatory policy updated (`requires_renewed_acceptance=True`) after checkout initiate
       -> verify_checkout rejects (422), rolls back booking, zero acceptance, refunds captured payment.
    3. Activity fulfillment failure (e.g. closed event during checkout verify)
       -> does NOT swallow error or report confirmed; rolls back, zero acceptance, marks payment REFUNDED.
    """
    from sqlalchemy import select
    from app.models.booking import Booking
    from app.models.club_policy import ClubPolicyAcceptance
    from app.models.payment import Payment, PaymentStatus

    data = await _seed_club_and_users(db_session)
    club = data["club"]
    owner = data["owner"]
    player = data["player"]
    court = data["court"]

    db_session.add(
        ClubPlayerMembership(
            club_id=club.id,
            user_id=player.id,
            status=PlayerMembershipStatus.ACTIVE,
            joined_at=datetime.now(timezone.utc),
        )
    )
    now = datetime.now(timezone.utc)
    paid_event = Event(
        club_id=club.id,
        title="Paid Charity Gala",
        event_type=EventType.SPECIAL,
        status=EventStatus.PUBLISHED,
        visibility=EventVisibility.PUBLIC,
        start_at=now + timedelta(days=8),
        end_at=now + timedelta(days=8, hours=2),
        capacity=10,
        registration_fee=Decimal("30.00"),
    )
    db_session.add(paid_event)
    await db_session.flush()
    paid_event_id = paid_event.id
    await db_session.commit()

    p_court = await _publish_policy(async_client, owner, club.id, title="Court Policy", activities=["court_booking"])
    p_event = await _publish_policy(async_client, owner, club.id, title="Event Policy", activities=["event"])
    c_v1 = p_court["current_published_version_id"]
    e_v1 = p_event["current_published_version_id"]

    # 1. Failed Razorpay signature verification creates NO booking & NO acceptance
    s1 = (now + timedelta(days=2)).replace(hour=15, minute=0, second=0, microsecond=0)
    e1 = s1 + timedelta(hours=1)
    init_rzp = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "court_booking",
            "activity_id": str(court.id),
            "start_at": s1.isoformat(),
            "end_at": e1.isoformat(),
            "provider": "razorpay",
            "currency": "USD",
            "accepted_policy_version_ids": [c_v1],
        },
        headers=make_auth_header(player),
    )
    assert init_rzp.status_code == 201, init_rzp.text
    pay1 = init_rzp.json()

    bad_sig = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": pay1["payment_id"],
            "provider": "razorpay",
            "provider_payment_id": "pay_tampered",
            "provider_order_id": pay1["provider_order_id"],
            "provider_signature": "invalid_signature_xyz",
            "collect_payment": True,
        },
        headers=make_auth_header(player),
    )
    assert bad_sig.status_code == 400

    p1_db = (await db_session.execute(select(Payment).where(Payment.id == uuid.UUID(pay1["payment_id"])))).scalar_one()
    assert p1_db.status == PaymentStatus.FAILED
    bookings_after_bad = (await db_session.execute(select(Booking).where(Booking.club_id == club.id))).scalars().all()
    assert len(bookings_after_bad) == 0
    acc_after_bad = (await db_session.execute(select(ClubPolicyAcceptance).where(ClubPolicyAcceptance.club_id == club.id))).scalars().all()
    assert len(acc_after_bad) == 0

    # 2. Policy updated to v2 (requires_renewed_acceptance=True) between initiate & verify
    s2 = s1 + timedelta(days=1)
    e2 = s2 + timedelta(hours=1)
    init_dir = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "court_booking",
            "activity_id": str(court.id),
            "start_at": s2.isoformat(),
            "end_at": e2.isoformat(),
            "provider": "direct",
            "currency": "USD",
            "accepted_policy_version_ids": [c_v1],
        },
        headers=make_auth_header(player),
    )
    assert init_dir.status_code == 201
    pay2 = init_dir.json()

    await async_client.put(
        f"/api/v1/clubs/{club.id}/policies/{p_court['id']}",
        json={
            "content": "## Court Policy v2\nNon-marking shoes mandatory.",
            "requires_renewed_acceptance": True,
        },
        headers=make_auth_header(owner),
    )
    await async_client.post(
        f"/api/v1/clubs/{club.id}/policies/{p_court['id']}/publish",
        json={},
        headers=make_auth_header(owner),
    )

    verify_stale = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": pay2["payment_id"],
            "provider": "direct",
            "provider_order_id": pay2["provider_order_id"],
            "collect_payment": True,
        },
        headers=make_auth_header(player),
    )
    assert verify_stale.status_code == 422

    # Booking was rolled back, acceptance was NOT created, and captured payment transitioned to REFUNDED
    p2_db = (await db_session.execute(select(Payment).where(Payment.id == uuid.UUID(pay2["payment_id"])))).scalar_one()
    await db_session.refresh(p2_db)
    assert p2_db.status == PaymentStatus.REFUNDED
    bookings_after_stale = (await db_session.execute(select(Booking).where(Booking.club_id == club.id))).scalars().all()
    assert len(bookings_after_stale) == 0
    acc_after_stale = (await db_session.execute(select(ClubPolicyAcceptance).where(ClubPolicyAcceptance.club_id == club.id))).scalars().all()
    assert len(acc_after_stale) == 0

    # 3. Event fulfillment failure (cancelled before verify_checkout completes): no silent swallow, refunded, 0 acceptance
    init_ev = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "event",
            "activity_id": str(paid_event_id),
            "provider": "direct",
            "currency": "USD",
            "accepted_policy_version_ids": [e_v1],
        },
        headers=make_auth_header(player),
    )
    assert init_ev.status_code == 201
    pay3 = init_ev.json()

    ev_obj = (await db_session.execute(select(Event).where(Event.id == paid_event_id))).scalar_one()
    ev_obj.status = EventStatus.CANCELLED
    await db_session.commit()

    verify_closed_ev = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": pay3["payment_id"],
            "provider": "direct",
            "provider_order_id": pay3["provider_order_id"],
            "collect_payment": True,
        },
        headers=make_auth_header(player),
    )
    assert verify_closed_ev.status_code == 400

    p3_db = (await db_session.execute(select(Payment).where(Payment.id == uuid.UUID(pay3["payment_id"])))).scalar_one()
    await db_session.refresh(p3_db)
    assert p3_db.status == PaymentStatus.REFUNDED
    acc_after_ev_fail = (await db_session.execute(select(ClubPolicyAcceptance).where(ClubPolicyAcceptance.club_id == club.id))).scalars().all()
    assert len(acc_after_ev_fail) == 0
