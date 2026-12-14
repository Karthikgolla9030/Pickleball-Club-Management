"""
End-to-End Verification: Club Application Approval Status in Platform Admin Users & Clubs.

Verifies:
  1. New club applicant registers -> Application Pending, User login account preserved (is_active=True).
  2. Application is not approved -> Club is not shown as an approved active club in Clubs, Overview, or public discovery.
  3. Pending applicant appears in Platform Admin -> Users with club_applications & latest_club_application_status="pending",
     distinguishable from approved Club Owners.
  4. Platform Admin approves application -> Club becomes approved & active, user transitions to club_owner,
     counts update accurately.
  5. Platform Admin rejects application -> Club remains unapproved, user reflects latest_club_application_status="rejected"
     with rejection_reason.
  6. Existing approved clubs and unrelated player accounts continue to work normally.
  7. Even if a Club row is linked to a non-approved ClubApplication, Clubs/Overview/public discovery never treat it as active.
"""
from __future__ import annotations

import uuid
from datetime import time

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import hash_password
from app.models.club import Club
from app.models.club_application import ClubApplication, ClubApplicationStatus
from app.models.club_membership import ClubMembership, ClubRole
from app.models.user import User
from tests.conftest import make_auth_header


async def _seed_platform_admin_and_existing_club(db: AsyncSession) -> tuple[User, Club, User]:
    settings = get_settings()
    admin_email = settings.PLATFORM_OWNER_EMAILS[0] if settings.PLATFORM_OWNER_EMAILS else "admin@pickleball.com"
    admin = User(
        email=admin_email,
        hashed_password=hash_password("PlatformAdmin2026!"),
        full_name="Platform Admin",
        is_active=True,
        is_verified=True,
        is_registered_account=True,
        registration_source="platform_admin",
    )
    db.add(admin)

    existing_club = Club(
        name="Heritage Pickleball Club",
        slug=f"heritage-{uuid.uuid4().hex[:6]}",
        is_active=True,
        opening_time=time(6, 0),
        closing_time=time(22, 0),
    )
    db.add(existing_club)
    await db.flush()

    existing_owner = User(
        email=f"heritage.owner.{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("OwnerPass123!"),
        full_name="Heritage Owner",
        is_active=True,
        is_verified=True,
        is_registered_account=True,
        registration_source="club_application",
    )
    db.add(existing_owner)
    await db.flush()

    db.add(
        ClubMembership(
            user_id=existing_owner.id,
            club_id=existing_club.id,
            role=ClubRole.CLUB_OWNER,
            is_active=True,
        )
    )
    await db.commit()
    return admin, existing_club, existing_owner


@pytest.mark.asyncio
async def test_club_applicant_approval_and_rejection_lifecycle_in_platform_users_and_clubs(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    admin, existing_club, existing_owner = await _seed_platform_admin_and_existing_club(db_session)
    admin_headers = make_auth_header(admin.id)

    # Also register an unrelated player account
    player_res = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "regular.player@example.com",
            "password": "PlayerPassword123!",
            "full_name": "Regular Player",
            "phone": "+14155550801",
            "gender": "Female",
            "skill_rating": 3.5,
        },
    )
    assert player_res.status_code == 201, player_res.text

    # ── 1. New club applicants register & submit applications ─────────────────
    app_jane_res = await async_client.post(
        "/api/v1/club-applications",
        json={
            "applicant_name": "Jane Applicant",
            "applicant_email": "jane.applicant@example.com",
            "applicant_phone": "+14155550802",
            "applicant_password": "ClubPassword123!",
            "club_name": "Sunrise Courts",
            "slug": "sunrise-courts",
            "city": "Austin",
            "state": "TX",
        },
    )
    assert app_jane_res.status_code == 201, app_jane_res.text
    jane_app = app_jane_res.json()
    assert jane_app["status"] == "pending"
    assert jane_app["club_id"] is None

    app_doe_res = await async_client.post(
        "/api/v1/club-applications",
        json={
            "applicant_name": "Doe Applicant",
            "applicant_email": "doe.applicant@example.com",
            "applicant_phone": "+14155550803",
            "applicant_password": "ClubPassword123!",
            "club_name": "Twilight Courts",
            "slug": "twilight-courts",
            "city": "Austin",
            "state": "TX",
        },
    )
    assert app_doe_res.status_code == 201, app_doe_res.text
    doe_app = app_doe_res.json()
    assert doe_app["status"] == "pending"
    assert doe_app["club_id"] is None

    # ── 2. Unapproved clubs do NOT appear as active clubs in Clubs or Public Discovery ──
    clubs_before = (await async_client.get("/api/v1/platform/clubs", headers=admin_headers)).json()
    club_names_before = {c["name"] for c in clubs_before["items"]}
    assert club_names_before == {existing_club.name}
    assert clubs_before["summary"]["total_facilities"] == 1
    assert clubs_before["summary"]["active_facilities"] == 1

    pub_before = (await async_client.get("/api/v1/clubs/public")).json()
    pub_names_before = {c["name"] for c in pub_before["items"]}
    assert pub_names_before == {existing_club.name}

    # ── 3. Platform Admin -> Users exposes pending status clearly while preserving login account status ──
    users_res = (await async_client.get("/api/v1/platform/users", headers=admin_headers)).json()
    assert users_res["summary"]["total"] == 5  # admin, existing_owner, player, jane, doe
    assert users_res["summary"]["active"] == 5
    assert users_res["summary"]["inactive"] == 0
    assert users_res["summary"]["club_applicants"] == 2
    assert users_res["summary"]["pending_club_applicants"] == 2
    assert users_res["summary"]["rejected_club_applicants"] == 0
    assert users_res["summary"]["club_staff"] == 1
    assert users_res["summary"]["registered_players"] == 1

    jane_user = next(u for u in users_res["items"] if u["email"] == "jane.applicant@example.com")
    assert jane_user["is_active"] is True
    assert jane_user["account_status"] == "active"
    assert jane_user["platform_role"] == "club_applicant"
    assert jane_user["platform_role_label"] == "Club Applicant"
    assert jane_user["club_memberships"] == []
    assert jane_user["latest_club_application_status"] == "pending"
    assert jane_user["latest_club_application_status_label"] == "Pending Review"
    assert len(jane_user["club_applications"]) == 1
    assert jane_user["club_applications"][0]["club_name"] == "Sunrise Courts"
    assert jane_user["club_applications"][0]["status"] == "pending"

    # Detail endpoint matches list endpoint
    jane_detail = (
        await async_client.get(f"/api/v1/platform/users/{jane_user['id']}", headers=admin_headers)
    ).json()
    assert jane_detail["latest_club_application_status"] == "pending"
    assert len(jane_detail["club_applications"]) == 1

    # Filter by application_status=pending returns only pending applicants
    pending_only = (
        await async_client.get(
            "/api/v1/platform/users?application_status=pending",
            headers=admin_headers,
        )
    ).json()
    assert {u["email"] for u in pending_only["items"]} == {
        "jane.applicant@example.com",
        "doe.applicant@example.com",
    }

    # ── 4. Platform Admin approves Jane's application ─────────────────────────
    approve_res = await async_client.post(
        f"/api/v1/platform/club-applications/{jane_app['id']}/approve",
        headers=admin_headers,
    )
    assert approve_res.status_code == 200, approve_res.text
    approved_data = approve_res.json()
    assert approved_data["status"] == "approved"
    assert approved_data["club_id"] is not None

    # Jane is now Club Owner with an active approved club
    users_after_approve = (await async_client.get("/api/v1/platform/users", headers=admin_headers)).json()
    assert users_after_approve["summary"]["club_staff"] == 2
    assert users_after_approve["summary"]["club_applicants"] == 1
    assert users_after_approve["summary"]["pending_club_applicants"] == 1

    jane_after = next(
        u for u in users_after_approve["items"] if u["email"] == "jane.applicant@example.com"
    )
    assert jane_after["is_active"] is True
    assert jane_after["platform_role"] == "club_owner"
    assert jane_after["platform_role_label"] == "Club Owner"
    assert jane_after["latest_club_application_status"] == "approved"
    assert jane_after["latest_club_application_status_label"] == "Approved"
    assert len(jane_after["club_memberships"]) == 1
    assert jane_after["club_memberships"][0]["club_name"] == "Sunrise Courts"
    assert jane_after["club_memberships"][0]["is_active"] is True

    clubs_after_approve = (await async_client.get("/api/v1/platform/clubs", headers=admin_headers)).json()
    assert {c["name"] for c in clubs_after_approve["items"]} == {
        existing_club.name,
        "Sunrise Courts",
    }
    assert clubs_after_approve["summary"]["active_facilities"] == 2

    # ── 5. Platform Admin rejects Doe's application ──────────────────────────
    reject_res = await async_client.post(
        f"/api/v1/platform/club-applications/{doe_app['id']}/reject",
        json={"rejection_reason": "Missing facility insurance documentation"},
        headers=admin_headers,
    )
    assert reject_res.status_code == 200, reject_res.text
    assert reject_res.json()["status"] == "rejected"

    # Twilight Courts must remain unapproved and absent from Clubs & public discovery
    clubs_after_reject = (await async_client.get("/api/v1/platform/clubs", headers=admin_headers)).json()
    assert {c["name"] for c in clubs_after_reject["items"]} == {
        existing_club.name,
        "Sunrise Courts",
    }
    pub_after = (await async_client.get("/api/v1/clubs/public")).json()
    assert "Twilight Courts" not in {c["name"] for c in pub_after["items"]}

    # Doe retains login account (is_active=True) while Users clearly reflects rejected application status
    users_after_reject = (await async_client.get("/api/v1/platform/users", headers=admin_headers)).json()
    assert users_after_reject["summary"]["pending_club_applicants"] == 0
    assert users_after_reject["summary"]["rejected_club_applicants"] == 1

    doe_after = next(
        u for u in users_after_reject["items"] if u["email"] == "doe.applicant@example.com"
    )
    assert doe_after["is_active"] is True
    assert doe_after["platform_role"] == "club_applicant"
    assert doe_after["club_memberships"] == []
    assert doe_after["latest_club_application_status"] == "rejected"
    assert doe_after["latest_club_application_status_label"] == "Rejected"
    assert doe_after["club_applications"][0]["rejection_reason"] == "Missing facility insurance documentation"

    rejected_only = (
        await async_client.get(
            "/api/v1/platform/users?application_status=rejected",
            headers=admin_headers,
        )
    ).json()
    assert {u["email"] for u in rejected_only["items"]} == {"doe.applicant@example.com"}

    # Overview counts remain fully consistent
    overview = (await async_client.get("/api/v1/platform/overview", headers=admin_headers)).json()
    assert overview["applications"] == {"pending": 0, "approved": 1, "rejected": 1, "total": 2}
    assert overview["clubs"]["total"] == 2
    assert overview["clubs"]["active"] == 2
    assert overview["users"]["total"] == 5
    assert overview["users"]["active"] == 5
    assert overview["users"]["club_staff"] == 2
    assert overview["users"]["club_applicants"] == 1
    assert overview["users"]["pending_club_applicants"] == 0
    assert overview["users"]["rejected_club_applicants"] == 1
    assert overview["users"]["registered_players"] == 1

    # ── 6. Existing approved club and unrelated player continue working normally ──
    owner_clubs = (
        await async_client.get("/api/v1/clubs", headers=make_auth_header(existing_owner.id))
    ).json()
    assert any(c["id"] == str(existing_club.id) and c["is_active"] is True for c in owner_clubs)


@pytest.mark.asyncio
async def test_clubs_section_never_treats_unapproved_club_record_as_active(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    """
    Defense-in-depth: even if a Club row is linked to a PENDING or REJECTED ClubApplication,
    /platform/clubs, /platform/overview, and /clubs/public never treat it as an active approved club.
    """
    admin, existing_club, _ = await _seed_platform_admin_and_existing_club(db_session)
    admin_headers = make_auth_header(admin.id)

    rogue_club = Club(
        name="Prematurely Activated Club",
        slug=f"premature-{uuid.uuid4().hex[:6]}",
        is_active=True,
    )
    db_session.add(rogue_club)
    await db_session.flush()

    db_session.add(
        ClubApplication(
            reference_number=f"APP-{uuid.uuid4().hex[:8].upper()}",
            applicant_name="Rogue Applicant",
            applicant_email="rogue.applicant@example.com",
            club_name="Prematurely Activated Club",
            slug=rogue_club.slug,
            status=ClubApplicationStatus.PENDING,
            club_id=rogue_club.id,
        )
    )
    await db_session.commit()

    clubs_res = (await async_client.get("/api/v1/platform/clubs", headers=admin_headers)).json()
    assert {c["name"] for c in clubs_res["items"]} == {existing_club.name}
    assert clubs_res["summary"]["total_facilities"] == 1
    assert clubs_res["summary"]["active_facilities"] == 1

    overview = (await async_client.get("/api/v1/platform/overview", headers=admin_headers)).json()
    assert overview["clubs"]["total"] == 1
    assert overview["clubs"]["active"] == 1

    pub = (await async_client.get("/api/v1/clubs/public")).json()
    assert {c["name"] for c in pub["items"]} == {existing_club.name}

    detail_rogue = (
        await async_client.get(f"/api/v1/platform/clubs/{rogue_club.id}", headers=admin_headers)
    ).json()
    assert detail_rogue["is_active"] is False

    pub_rogue = await async_client.get(f"/api/v1/clubs/{rogue_club.id}/public")
    assert pub_rogue.status_code == 404
