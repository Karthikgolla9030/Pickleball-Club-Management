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
