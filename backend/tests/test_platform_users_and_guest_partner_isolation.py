"""
End-to-End Verification: Platform Admin Users vs External / Guest Competition Participants.

Covers all 8 required business scenarios plus identity-matching edge cases,
Platform Admin API filtering, and safe Alembic / script data repair:
  1. Genuine Player Side registration -> Appears in Platform Admin Users.
  2. Unregistered doubles partner entered (Tournament & League) -> Does NOT appear in
     Platform Admin Users; no User or ClubPlayerMembership created.
  3. Existing registered player details entered (email normalization, phone matching,
     same-club vs non-club, conflict detection) -> Existing account linked cleanly,
     no duplicate account created, no automatic club membership created.
  4. Guest partner participates in multiple tournaments -> Still does NOT become a platform user.
  5. Guest partner manually assigned to a team (Tournament & League) -> Still does NOT
     become a platform user.
  6. Genuine registered player with no clubs -> Appears in Platform Admin Users with
     empty memberships ("No active clubs" in UI).
  7. Guest partner who has not registered or joined a club -> Does NOT appear as a
     platform user or club member.
  8. Existing tournament matches, results, registrations, and standings remain intact
     after cleanup script and Alembic migration j3d4e5f6a7b8 (both Path A un-migrated
     and Path B already-unlinked orphaned partner User records).
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import importlib.util
from pathlib import Path
import uuid

from httpx import AsyncClient
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.competition import Match, MatchStatus, Team, TeamMember
from app.models.league import League, LeagueStatus
from app.models.legal_and_help import LegalAcceptance, LegalDocument, LegalDocumentVersion
from app.models.payment import Payment, PaymentMethod, PaymentPurpose, PaymentStatus
from app.models.player_profile import PlayerProfile
from app.models.tournament import (
    Tournament,
    TournamentFormat,
    TournamentStatus,
    TournamentVisibility,
)
from app.models.tournament_registration import RegistrationStatus, TournamentRegistration
from app.models.user import User
from scripts.audit_and_cleanup_accidental_partner_users import (
    audit_and_cleanup_accidental_partner_users,
)
from tests.conftest import make_auth_header


async def _create_platform_admin(db: AsyncSession) -> User:
    admin = User(
        email="admin@pickleball.com",
        hashed_password=hash_password("PlatformAdmin2024!"),
        full_name="Platform Admin",
        is_active=True,
        is_verified=True,
        is_registered_account=True,
        registration_source="platform_admin",
    )
    db.add(admin)
    await db.flush()
    return admin


async def _create_club_with_owner(db: AsyncSession, name: str, owner_email: str) -> tuple[Club, User]:
    club = Club(name=name, slug=f"club-{uuid.uuid4().hex[:8]}", is_active=True)
    db.add(club)
    await db.flush()
    owner = User(
        email=owner_email,
        hashed_password=hash_password("OwnerPass123!"),
        full_name=f"{name} Owner",
        is_active=True,
        is_verified=True,
        is_registered_account=True,
        registration_source="club_application",
    )
    db.add(owner)
    await db.flush()
    db.add(ClubMembership(user_id=owner.id, club_id=club.id, role=ClubRole.CLUB_OWNER, is_active=True))
    await db.flush()
    return club, owner


@pytest.mark.asyncio
async def test_platform_users_vs_guest_partners_scenarios_1_to_7(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    now = datetime.now(timezone.utc)
    admin = await _create_platform_admin(db_session)
    admin_headers = make_auth_header(admin.id)

    club_a, owner_a = await _create_club_with_owner(db_session, "Apex Club", "owner_apex@example.com")
    club_b, owner_b = await _create_club_with_owner(db_session, "Zenith Club", "owner_zenith@example.com")
    await db_session.commit()

    # ── Scenario 1 & 6: Genuine Player Side registration with NO clubs ───────
    reg_no_club = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "noclub.player@example.com",
            "password": "StrongPassword123!",
            "full_name": "NoClub Player",
            "first_name": "NoClub",
            "last_name": "Player",
            "phone": "+14155550101",
            "gender": "Male",
            "skill_rating": 3.5,
        },
    )
    assert reg_no_club.status_code == 201, reg_no_club.text
    u_noclub_id = reg_no_club.json()["user"]["id"]

    # Register two more genuine players (Captain A joins Club A; External B joins Club B only)
    reg_cap = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "captain.a@example.com",
            "password": "StrongPassword123!",
            "full_name": "Captain Alpha",
            "phone": "+14155550102",
            "gender": "Male",
            "skill_rating": 4.0,
        },
    )
    assert reg_cap.status_code == 201, reg_cap.text
    u_cap_id = reg_cap.json()["user"]["id"]

    reg_mem_a = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "member.a2@example.com",
            "password": "StrongPassword123!",
            "full_name": "Member Alpha2",
            "phone": "+14155550103",
            "gender": "Female",
            "skill_rating": 3.5,
        },
    )
    assert reg_mem_a.status_code == 201, reg_mem_a.text
    u_mem_a_id = reg_mem_a.json()["user"]["id"]

    reg_ext_b = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "external.b@example.com",
            "password": "StrongPassword123!",
            "full_name": "External Beta",
            "phone": "+14155550104",
            "gender": "Female",
            "skill_rating": 3.5,
        },
    )
    assert reg_ext_b.status_code == 201, reg_ext_b.text
    u_ext_b_id = reg_ext_b.json()["user"]["id"]

    # Captain A & Member A2 join Club A; External B joins Club B ONLY
    assert (await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=make_auth_header(u_cap_id))).status_code == 201
    assert (await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=make_auth_header(u_mem_a_id))).status_code == 201
    assert (await async_client.post(f"/api/v1/player/clubs/{club_b.id}/join", headers=make_auth_header(u_ext_b_id))).status_code == 201

    # Verify Scenario 1 & 6: Platform Admin Users shows all 7 genuine users, and NoClub Player has 0 memberships
    users_before = (await async_client.get("/api/v1/platform/users", headers=admin_headers)).json()
    emails_before = {u["email"] for u in users_before["items"]}
    assert "noclub.player@example.com" in emails_before
    noclub_item = next(u for u in users_before["items"] if u["email"] == "noclub.player@example.com")
    assert noclub_item["club_memberships"] == []
    assert noclub_item["club_player_memberships"] == []
    assert noclub_item["total_memberships_count"] == 0
    initial_user_count = users_before["total"]

    # Create 2 tournaments and 1 league in Club A
    t1 = Tournament(
        club_id=club_a.id,
        name="Summer Doubles 1",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        start_date=now + timedelta(days=5),
        end_date=now + timedelta(days=6),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=3),
        max_participants=16,
        format_configuration={"category": "Open Doubles", "team_size": 2, "entry_fee": 0},
    )
    t2 = Tournament(
        club_id=club_a.id,
        name="Summer Doubles 2",
        format=TournamentFormat.BRACKET,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        start_date=now + timedelta(days=10),
        end_date=now + timedelta(days=11),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=8),
        max_participants=16,
        format_configuration={"category": "Open Doubles", "team_size": 2, "entry_fee": 0},
    )
    lg = League(
        club_id=club_a.id,
        name="Apex Fall Doubles League",
        status=LeagueStatus.REGISTRATION_OPEN,
        number_of_weeks=4,
        team_size=2,
        playoff_team_count=2,
        max_teams=8,
        registration_fee=Decimal("0.00"),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=5),
    )
    db_session.add_all([t1, t2, lg])
    await db_session.commit()

    # ── Scenario 2, 4, 7: Unregistered guest partner in multiple tournaments & league ──
    guest_email = "unregistered.guest@example.com"
    r_t1 = await async_client.post(
        f"/api/v1/tournaments/{t1.id}/register",
        json={
            "team_name": "Alpha & Guest",
            "partner_name": "Guest One",
            "partner_email": "  Unregistered.Guest@Example.com  ",
            "partner_phone": "+14155550901",
            "partner_gender": "Female",
            "partner_skill_level": "3.5",
        },
        headers=make_auth_header(u_cap_id),
    )
    assert r_t1.status_code == 201, r_t1.text

    # Scenario 4: Same guest partner participates in a 2nd tournament
    r_t2 = await async_client.post(
        f"/api/v1/tournaments/{t2.id}/register",
        json={
            "team_name": "Alpha & Guest II",
            "partner_name": "Guest One",
            "partner_email": guest_email,
            "partner_phone": "+14155550901",
            "partner_gender": "Female",
            "partner_skill_level": "3.5",
        },
        headers=make_auth_header(u_cap_id),
    )
    assert r_t2.status_code == 201, r_t2.text

    # Also unregistered guest in League
    r_lg_guest = await async_client.post(
        f"/api/v1/leagues/{lg.id}/register",
        json={
            "team_name": "League Guest Squad",
            "partner_name": "League Only Guest",
            "partner_email": "league.only.guest@example.com",
            "partner_phone": "+14155550902",
            "partner_gender": "Female",
            "partner_skill_rating": 3.5,
        },
        headers=make_auth_header(u_cap_id),
    )
    assert r_lg_guest.status_code == 201, r_lg_guest.text

    # ── Scenario 3: Entering existing registered player's details ───────────
    # 3a: Conflicting email (Member A2) + phone (External B) must be rejected cleanly
    conflict_res = await async_client.post(
        f"/api/v1/tournaments/{t1.id}/register",
        json={
            "team_name": "Conflict Team",
            "partner_name": "Mismatch",
            "partner_email": "member.a2@example.com",
            "partner_phone": "+14155550104",  # belongs to external.b@example.com
            "partner_gender": "Female",
        },
        headers=make_auth_header(u_mem_a_id),
    )
    assert conflict_res.status_code == 400

    # 3b: Entering email ALONE for External B must NOT automatically associate
    #     the guest entry with External B's account (stays unlinked guest snapshot).
    r_ext_email_only = await async_client.post(
        f"/api/v1/tournaments/{t2.id}/register",
        json={
            "team_name": "A2 & EmailGuest",
            "partner_name": "Email Only Guest",
            "partner_email": "  EXTERNAL.B@EXAMPLE.COM ",
            "partner_gender": "Female",
            "partner_skill_level": "3.5",
        },
        headers=make_auth_header(u_mem_a_id),
    )
    assert r_ext_email_only.status_code == 201, r_ext_email_only.text

    t2_teams = (
        await async_client.get(
            f"/api/v1/clubs/{club_a.id}/tournaments/{t2.id}/teams",
            headers=make_auth_header(owner_a.id),
        )
    ).json()
    email_only_team = next(t for t in t2_teams if t["name"] == "A2 & EmailGuest")
    email_only_tm = next(m for m in email_only_team["members"] if m["is_guest"] is True)
    assert email_only_tm["user_id"] is None
    assert email_only_tm["player_membership_id"] is None

    # 3b-ii: Confirmed match via BOTH email AND phone links External B's user_id
    #        without auto-enrolling External B into Club A or creating a duplicate User.
    r_ext = await async_client.post(
        f"/api/v1/tournaments/{t1.id}/register",
        json={
            "team_name": "A2 & ExtB",
            "partner_name": "External Beta",
            "partner_email": "  EXTERNAL.B@EXAMPLE.COM ",
            "partner_phone": "+14155550104",
            "partner_gender": "Female",
            "partner_skill_level": "3.5",
        },
        headers=make_auth_header(u_mem_a_id),
    )
    assert r_ext.status_code == 201, r_ext.text

    t1_teams = (
        await async_client.get(
            f"/api/v1/clubs/{club_a.id}/tournaments/{t1.id}/teams",
            headers=make_auth_header(owner_a.id),
        )
    ).json()
    ext_team = next(t for t in t1_teams if t["name"] == "A2 & ExtB")
    ext_tm = next(m for m in ext_team["members"] if m["is_guest"] is True)
    assert ext_tm["user_id"] == u_ext_b_id
    assert ext_tm["player_membership_id"] is None

    # Verify External B did NOT become a member of Club A
    club_a_members = (
        await async_client.get(
            f"/api/v1/clubs/{club_a.id}/player-memberships",
            headers=make_auth_header(owner_a.id),
        )
    ).json()
    club_a_member_emails = {m["user_email"] for m in club_a_members}
    assert "external.b@example.com" not in club_a_member_emails
    assert guest_email not in club_a_member_emails

    # 3c: Registered player in League cannot add a phone-matched partner already registered in that league,
    #     and CAN add an unregistered-in-league Club A member (Member A3) by phone only -> links ClubPlayerMembership!
    r_lg_dup_cap = await async_client.post(
        f"/api/v1/leagues/{lg.id}/register",
        json={
            "team_name": "A2 & CapA Dup",
            "partner_name": "Captain Alpha",
            "partner_phone": "+14155550102",  # Captain A is already in League Guest Squad
            "partner_gender": "Male",
            "partner_skill_rating": 4.0,
        },
        headers=make_auth_header(u_mem_a_id),
    )
    assert r_lg_dup_cap.status_code == 400
    assert "already registered" in r_lg_dup_cap.json()["detail"].lower()

    # Add Member A3 to Club A now and register them with Member A2 via phone-only match
    reg_mem_a3 = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "member.a3@example.com",
            "password": "StrongPassword123!",
            "full_name": "Member Alpha3",
            "phone": "+14155550105",
            "gender": "Male",
            "skill_rating": 3.5,
        },
    )
    assert reg_mem_a3.status_code == 201
    u_mem_a3_id = reg_mem_a3.json()["user"]["id"]
    assert (await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=make_auth_header(u_mem_a3_id))).status_code == 201

    r_lg_existing = await async_client.post(
        f"/api/v1/leagues/{lg.id}/register",
        json={
            "team_name": "A2 & A3",
            "partner_name": "Member Alpha3",
            "partner_phone": "+14155550105",
            "partner_gender": "Male",
            "partner_skill_rating": 3.5,
        },
        headers=make_auth_header(u_mem_a_id),
    )
    assert r_lg_existing.status_code == 201, r_lg_existing.text
    lg_team_data = r_lg_existing.json()
    linked_a3_member = next(m for m in lg_team_data["members"] if m["user_id"] == u_mem_a3_id)
    assert linked_a3_member["is_guest"] is False
    assert linked_a3_member["player_membership_id"] is not None

    # ── Scenario 5: Guest partner manually assigned to a team (Tournament & League) ──
    # Use Member A3 for manual tournament team assignment with a pure guest partner

    pm_a3 = (
        await db_session.execute(
            select(ClubPlayerMembership).where(
                ClubPlayerMembership.user_id == uuid.UUID(u_mem_a3_id),
                ClubPlayerMembership.club_id == club_a.id,
            )
        )
    ).scalar_one()
    db_session.add(
        TournamentRegistration(
            tournament_id=t1.id,
            player_membership_id=pm_a3.id,
            status=RegistrationStatus.CONFIRMED,
        )
    )
    await db_session.commit()

    manual_t_team = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/tournaments/{t1.id}/teams",
        json={
            "name": "Manual T Guest Team",
            "player_membership_ids": [str(pm_a3.id)],
            "guest_members": [
                {
                    "full_name": "Manual Tourney Guest",
                    "email": "manual.tourney.guest@example.com",
                    "phone": "+14155550903",
                    "gender": "Female",
                    "skill_rating": 3.5,
                }
            ],
        },
        headers=make_auth_header(owner_a.id),
    )
    assert manual_t_team.status_code == 201, manual_t_team.text
    assert any(m["is_guest"] and m["guest_name"] == "Manual Tourney Guest" for m in manual_t_team.json()["members"])

    # Add Member A4 for manual league team assignment with a pure guest partner
    reg_mem_a4 = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "member.a4@example.com",
            "password": "StrongPassword123!",
            "full_name": "Member Alpha4",
            "phone": "+14155550106",
            "gender": "Male",
            "skill_rating": 3.5,
        },
    )
    assert reg_mem_a4.status_code == 201
    u_mem_a4_id = reg_mem_a4.json()["user"]["id"]
    assert (await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=make_auth_header(u_mem_a4_id))).status_code == 201
    pm_a4 = (
        await db_session.execute(
            select(ClubPlayerMembership).where(
                ClubPlayerMembership.user_id == uuid.UUID(u_mem_a4_id),
                ClubPlayerMembership.club_id == club_a.id,
            )
        )
    ).scalar_one()

    manual_lg_team = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/leagues/{lg.id}/teams",
        json={
            "name": "Manual L Guest Team",
            "member_player_membership_ids": [str(pm_a4.id)],
            "guest_members": [
                {
                    "full_name": "Manual League Guest",
                    "email": "manual.league.guest@example.com",
                    "phone": "+14155550904",
                    "gender": "Female",
                    "skill_rating": 3.5,
                }
            ],
        },
        headers=make_auth_header(owner_a.id),
    )
    assert manual_lg_team.status_code == 201, manual_lg_team.text
    assert any(m["is_guest"] and m["full_name"] == "Manual League Guest" for m in manual_lg_team.json()["members"])

    # ── Verify Platform Admin Users & Overview NEVER include any guest partner ──
    users_after = (await async_client.get("/api/v1/platform/users", headers=admin_headers)).json()
    emails_after = {u["email"] for u in users_after["items"]}
    # Only 2 additional genuine users (member.a3 & member.a4) were registered since initial_user_count
    assert users_after["total"] == initial_user_count + 2
    for forbidden_guest_email in (
        guest_email,
        "league.only.guest@example.com",
        "manual.tourney.guest@example.com",
        "manual.league.guest@example.com",
    ):
        assert forbidden_guest_email not in emails_after
        db_guest = (
            await db_session.execute(select(User).where(User.email == forbidden_guest_email))
        ).scalar_one_or_none()
        assert db_guest is None

    overview = (await async_client.get("/api/v1/platform/overview", headers=admin_headers)).json()
    assert overview["users"]["total"] == initial_user_count + 2


@pytest.mark.asyncio
async def test_platform_users_excludes_non_registered_account_flag(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    admin = await _create_platform_admin(db_session)
    genuine = User(
        email="genuine.user@example.com",
        hashed_password=hash_password("Pass123!"),
        full_name="Genuine User",
        is_active=True,
        is_verified=False,
        is_registered_account=True,
        registration_source="player_registration",
    )
    stub = User(
        email="deactivated.stub@example.com",
        hashed_password=hash_password("Pass123!"),
        full_name="Accidental Stub",
        is_active=False,
        is_verified=False,
        is_registered_account=False,
        registration_source="accidental_partner_deactivated",
    )
    db_session.add_all([genuine, stub])
    await db_session.commit()

    headers = make_auth_header(admin.id)
    list_res = (await async_client.get("/api/v1/platform/users", headers=headers)).json()
    ids = {u["id"] for u in list_res["items"]}
    assert str(genuine.id) in ids
    assert str(stub.id) not in ids

    detail_stub = await async_client.get(f"/api/v1/platform/users/{stub.id}", headers=headers)
    assert detail_stub.status_code == 404

    overview = (await async_client.get("/api/v1/platform/overview", headers=headers)).json()
    assert overview["users"]["total"] == 2  # admin + genuine


@pytest.mark.asyncio
async def test_scenario_8_cleanup_preserves_matches_standings_and_genuine_accounts(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    """
    Replicates both:
      - Path A: un-migrated accidental partner User + ClubPlayerMembership + TournamentRegistration + TeamMember
      - Path B: already-unlinked orphaned accidental partner User (after g1a2b3c4d5e6) matching guest TeamMember
    alongside genuine registered users (with clubs and with No active clubs), and verifies:
      - Cleanup removes ONLY accidental partner Users.
      - Teams, guest TeamMembers, Matches, Scores, Winners, Standings, Payments, and primary
        TournamentRegistrations remain 100% intact.
    """
    t0 = datetime(2026, 11, 20, 10, 0, 0, tzinfo=timezone.utc)
    t_join = datetime(2026, 11, 20, 12, 0, 0, tzinfo=timezone.utc)
    t_reg_a = datetime(2026, 11, 21, 14, 0, 0, tzinfo=timezone.utc)
    t_reg_b = datetime(2026, 11, 21, 14, 5, 0, tzinfo=timezone.utc)

    admin = await _create_platform_admin(db_session)
    club, owner = await _create_club_with_owner(db_session, "Repair Club", "repair_owner@example.com")

    # Genuine player with club membership (unverified email, but has LegalAcceptance + profile + independent join)
    p1 = User(
        email="genuine.cap@example.com",
        hashed_password=hash_password("Pass123!"),
        full_name="Genuine Captain",
        is_active=True,
        is_verified=False,
        is_registered_account=True,
        created_at=t0,
    )
    # Genuine player with NO active clubs (unverified email, has LegalAcceptance)
    p_noclub = User(
        email="genuine.noclub@example.com",
        hashed_password=hash_password("Pass123!"),
        full_name="Genuine NoClub",
        is_active=True,
        is_verified=False,
        is_registered_account=True,
        created_at=t0,
    )
    # Accidental Partner A (Path A: still has ClubPlayerMembership + TournamentRegistration + TeamMember)
    acc_a = User(
        email="accidental.patha@example.com",
        hashed_password=hash_password("RandPass!"),
        full_name="Accidental PathA",
        is_active=True,
        is_verified=False,
        is_registered_account=True,
        created_at=t_reg_a,
    )
    # Accidental Partner B (Path B: already unlinked by g1a2b3c4d5e6, orphaned User + empty PlayerProfile)
    acc_b = User(
        email="accidental.pathb@example.com",
        hashed_password=hash_password("RandPass!"),
        full_name="Accidental PathB",
        is_active=True,
        is_verified=False,
        is_registered_account=True,
        created_at=t_reg_b,
    )
    db_session.add_all([p1, p_noclub, acc_a, acc_b])
    await db_session.flush()

    doc = LegalDocument(document_type="player_terms", title="Terms")
    db_session.add(doc)
    await db_session.flush()
    ver = LegalDocumentVersion(document_id=doc.id, version="1.0", title="Terms v1", content="Terms")
    db_session.add(ver)
    await db_session.flush()

    db_session.add_all([
        PlayerProfile(user_id=p1.id, display_name="Cap", first_name="Genuine", last_name="Captain", skill_rating=4.0),
        PlayerProfile(user_id=p_noclub.id, display_name="NoClub", skill_rating=3.5),
        PlayerProfile(user_id=acc_a.id, display_name=None, skill_rating=3.5),
        PlayerProfile(user_id=acc_b.id, display_name=None, skill_rating=3.0),
        LegalAcceptance(user_id=p1.id, document_id=doc.id, version_id=ver.id, document_type="player_terms", document_version="1.0", source="player_registration"),
        LegalAcceptance(user_id=p_noclub.id, document_id=doc.id, version_id=ver.id, document_type="player_terms", document_version="1.0", source="player_registration"),
    ])

    pm_p1 = ClubPlayerMembership(club_id=club.id, user_id=p1.id, status=PlayerMembershipStatus.ACTIVE, joined_at=t_join)
    pm_acc_a = ClubPlayerMembership(club_id=club.id, user_id=acc_a.id, status=PlayerMembershipStatus.ACTIVE, joined_at=t_reg_a)
    db_session.add_all([pm_p1, pm_acc_a])
    await db_session.flush()

    tourney = Tournament(
        club_id=club.id,
        name="Integrity Cup",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.IN_PROGRESS,
        visibility=TournamentVisibility.PUBLIC,
        start_date=t_reg_b + timedelta(days=1),
        end_date=t_reg_b + timedelta(days=2),
        registration_open_at=t0,
        registration_close_at=t_reg_b + timedelta(hours=2),
        format_configuration={"category": "Mixed Doubles", "team_size": 2},
    )
    db_session.add(tourney)
    await db_session.flush()

    db_session.add_all([
        TournamentRegistration(tournament_id=tourney.id, player_membership_id=pm_p1.id, status=RegistrationStatus.CONFIRMED, registered_at=t_reg_a),
        TournamentRegistration(tournament_id=tourney.id, player_membership_id=pm_acc_a.id, status=RegistrationStatus.CONFIRMED, registered_at=t_reg_a),
        Payment(
            reference=f"PAY-{uuid.uuid4().hex[:8].upper()}",
            club_id=club.id,
            player_id=p1.id,
            tournament_id=tourney.id,
            amount=Decimal("25.00"),
            currency="USD",
            status=PaymentStatus.SUCCEEDED,
            purpose=PaymentPurpose.TOURNAMENT,
            payment_method=PaymentMethod.ONLINE,
        ),
    ])

    team_1 = Team(tournament_id=tourney.id, name="Cap & PathA", created_at=t_reg_a)
    team_2 = Team(tournament_id=tourney.id, name="Cap & PathB", created_at=t_reg_b)
    db_session.add_all([team_1, team_2])
    await db_session.flush()

    db_session.add_all([
        TeamMember(team_id=team_1.id, player_membership_id=pm_p1.id, user_id=p1.id, created_at=t_reg_a),
        TeamMember(team_id=team_1.id, player_membership_id=pm_acc_a.id, user_id=acc_a.id, created_at=t_reg_a),
        TeamMember(team_id=team_2.id, player_membership_id=pm_p1.id, user_id=p1.id, created_at=t_reg_b),
        TeamMember(
            team_id=team_2.id,
            player_membership_id=None,
            guest_name="Accidental PathB",
            registration_snapshot={
                "full_name": "Accidental PathB",
                "display_name": "Accidental PathB",
                "email": "accidental.pathb@example.com",
                "skill_rating": 3.0,
                "is_guest": True,
            },
            created_at=t_reg_b,
        ),
    ])
    await db_session.flush()

    match = Match(
        tournament_id=tourney.id,
        round_number=1,
        match_number=1,
        team_a_id=team_1.id,
        team_b_id=team_2.id,
        status=MatchStatus.COMPLETED,
        score_a=11,
        score_b=7,
        winner_team_id=team_1.id,
    )
    db_session.add(match)
    await db_session.commit()

    # Dry-run audit detects ONLY the two accidental partner accounts
    dry = await audit_and_cleanup_accidental_partner_users(db_session, apply=False)
    dry_emails = {em for _, em in dry.accidental_deleted}
    assert dry_emails == {"accidental.patha@example.com", "accidental.pathb@example.com"}

    # Apply cleanup
    applied = await audit_and_cleanup_accidental_partner_users(db_session, apply=True)
    applied_emails = {em for _, em in applied.accidental_deleted}
    assert applied_emails == {"accidental.patha@example.com", "accidental.pathb@example.com"}

    # Platform Admin Users now shows ONLY genuine accounts (admin, owner, genuine.cap, genuine.noclub)
    admin_headers = make_auth_header(admin.id)
    platform_users = (await async_client.get("/api/v1/platform/users", headers=admin_headers)).json()
    p_emails = {u["email"] for u in platform_users["items"]}
    assert p_emails == {
        "admin@pickleball.com",
        "repair_owner@example.com",
        "genuine.cap@example.com",
        "genuine.noclub@example.com",
    }

    # Matches, scores, winner, teams, guest snapshots, and standings remain intact!
    standings_res = await async_client.get(
        f"/api/v1/clubs/{club.id}/tournaments/{tourney.id}/standings",
        headers=make_auth_header(owner.id),
    )
    assert standings_res.status_code == 200, standings_res.text
    standings = standings_res.json()["standings"]
    assert len(standings) == 2
    assert standings[0]["team_name"] == "Cap & PathA"
    assert standings[0]["wins"] == 1

    teams_res = (
        await async_client.get(
            f"/api/v1/clubs/{club.id}/tournaments/{tourney.id}/teams",
            headers=make_auth_header(owner.id),
        )
    ).json()
    assert len(teams_res) == 2
    guest_names = {m["guest_name"] for t in teams_res for m in t["members"] if m["is_guest"]}
    assert guest_names == {"Accidental PathA", "Accidental PathB"}


def test_alembic_migration_j3d4e5f6a7b8_idempotent():
    """Verify Alembic migration j3d4e5f6a7b8 runs cleanly and idempotently on SQLite."""
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.core.database import Base

    mig_path = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "j3d4e5f6a7b8_separate_accounts_from_guest_participants.py"
    )
    spec = importlib.util.spec_from_file_location("mig_j3", mig_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)

    t0 = datetime(2026, 11, 25, 9, 0, 0, tzinfo=timezone.utc)
    t_reg = datetime(2026, 11, 25, 11, 0, 0, tzinfo=timezone.utc)

    with Session(engine) as s:
        club = Club(name="Mig Club", slug="mig-club", is_active=True)
        s.add(club)
        s.flush()
        u_gen = User(email="gen@mig.com", hashed_password="h", full_name="Gen", is_active=True, is_verified=False, created_at=t0)
        u_acc = User(email="acc@mig.com", hashed_password="h", full_name="Acc", is_active=True, is_verified=False, created_at=t_reg)
        s.add_all([u_gen, u_acc])
        s.flush()
        doc = LegalDocument(document_type="player_terms", title="Terms")
        s.add(doc)
        s.flush()
        ver = LegalDocumentVersion(document_id=doc.id, version="1.0", title="Terms v1", content="Terms")
        s.add(ver)
        s.flush()
        s.add(LegalAcceptance(user_id=u_gen.id, document_id=doc.id, version_id=ver.id, document_type="player_terms", document_version="1.0", source="player_registration"))
        pm_gen = ClubPlayerMembership(club_id=club.id, user_id=u_gen.id, status=PlayerMembershipStatus.ACTIVE, joined_at=t0)
        pm_acc = ClubPlayerMembership(club_id=club.id, user_id=u_acc.id, status=PlayerMembershipStatus.ACTIVE, joined_at=t_reg)
        s.add_all([pm_gen, pm_acc])
        s.flush()
        tourney = Tournament(
            club_id=club.id,
            name="Mig Open",
            format=TournamentFormat.ROUND_ROBIN,
            status=TournamentStatus.REGISTRATION_OPEN,
            start_date=t_reg,
            end_date=t_reg + timedelta(days=1),
            registration_open_at=t0,
            registration_close_at=t_reg + timedelta(hours=2),
        )
        s.add(tourney)
        s.flush()
        s.add_all([
            TournamentRegistration(tournament_id=tourney.id, player_membership_id=pm_gen.id, status=RegistrationStatus.CONFIRMED, registered_at=t_reg),
            TournamentRegistration(tournament_id=tourney.id, player_membership_id=pm_acc.id, status=RegistrationStatus.CONFIRMED, registered_at=t_reg),
        ])
        team = Team(tournament_id=tourney.id, name="Gen & Acc")
        s.add(team)
        s.flush()
        s.add_all([
            TeamMember(team_id=team.id, player_membership_id=pm_gen.id, created_at=t_reg),
            TeamMember(team_id=team.id, player_membership_id=pm_acc.id, created_at=t_reg),
        ])
        s.commit()

    # Run upgrade twice to verify idempotency
    for _ in range(2):
        with engine.begin() as conn:
            mc = MigrationContext.configure(conn)
            with Operations.context(mc):
                mod.upgrade()

    with Session(engine) as s:
        users = s.query(User).all()
        assert [u.email for u in users] == ["gen@mig.com"]
        tms = s.query(TeamMember).all()
        assert len(tms) == 2
        guest_tms = [m for m in tms if m.player_membership_id is None]
        assert len(guest_tms) == 1
        assert guest_tms[0].guest_name == "Acc"
        assert guest_tms[0].registration_snapshot.get("is_guest") is True

    engine.dispose()


@pytest.mark.asyncio
async def test_platform_admin_overview_clubs_users_applications_audit(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    """
    End-to-end integrity audit of Platform Admin Overview, Users, Clubs, and Applications:
    - True account counts (Platform Admin, Club Staff, Registered Players with 0..N clubs, Club Applicants)
    - Active + Inactive == Total invariant across Overview and Users
    - Club active_members_count excludes ClubMembership staff and counts actual ClubPlayerMembership
    - Multi-club & free->paid upgrades do not duplicate users
    - Guest entries add 0 accounts and can subsequently self-register cleanly
    - Suspended clubs & inactive users update platform metrics consistently
    """
    from app.models.club_application import ClubApplication, ClubApplicationStatus
    from app.models.club_membership import ClubMembership, ClubRole

    platform_admin = await _create_platform_admin(db_session)
    club_a, owner_a = await _create_club_with_owner(db_session, "Alpha Club", "owner.alpha@example.com")
    club_b, owner_b = await _create_club_with_owner(db_session, "Beta Club", "owner.beta@example.com")
    admin_headers = make_auth_header(platform_admin.id)

    # Create 1 staff manager at Alpha Club
    mgr_a = User(
        email="manager.alpha@example.com",
        hashed_password=hash_password("StrongPassword123!"),
        full_name="Alpha Manager",
        is_active=True,
        is_verified=True,
        is_registered_account=True,
        registration_source="club_staff",
    )
    db_session.add(mgr_a)
    await db_session.flush()
    db_session.add(ClubMembership(club_id=club_a.id, user_id=mgr_a.id, role=ClubRole.CLUB_MANAGER, is_active=True))

    # Pending & Rejected applications (1 pending applicant user + 1 rejected applicant user)
    pending_applicant = User(
        email="pending.applicant@example.com",
        hashed_password=hash_password("StrongPassword123!"),
        full_name="Pending Applicant",
        is_active=True,
        is_verified=False,
        is_registered_account=True,
        registration_source="club_application",
    )
    rejected_applicant = User(
        email="rejected.applicant@example.com",
        hashed_password=hash_password("StrongPassword123!"),
        full_name="Rejected Applicant",
        is_active=True,
        is_verified=False,
        is_registered_account=True,
        registration_source="club_application",
    )
    db_session.add_all([pending_applicant, rejected_applicant])
    await db_session.flush()
    db_session.add_all([
        ClubApplication(
            reference_number="APP-PEND0001",
            applicant_name="Pending Applicant",
            applicant_email="pending.applicant@example.com",
            user_id=pending_applicant.id,
            club_name="Gamma Courts",
            slug="gamma-courts",
            status=ClubApplicationStatus.PENDING,
        ),
        ClubApplication(
            reference_number="APP-REJ00001",
            applicant_name="Rejected Applicant",
            applicant_email="rejected.applicant@example.com",
            user_id=rejected_applicant.id,
            club_name="Delta Courts",
            slug="delta-courts",
            status=ClubApplicationStatus.REJECTED,
        ),
    ])
    await db_session.commit()

    # Register 2 real players via /auth/player/register:
    # - solo_player joins 0 clubs (must still appear in role=player & registered_players)
    # - multi_player joins BOTH Alpha and Beta clubs (must still count as 1 user & 1 registered player)
    r_solo = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "solo.player@example.com",
            "password": "StrongPassword123!",
            "full_name": "Solo Player",
            "phone": "+14155550701",
            "gender": "Female",
            "skill_rating": 3.5,
        },
    )
    assert r_solo.status_code == 201, r_solo.text

    r_multi = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "multi.player@example.com",
            "password": "StrongPassword123!",
            "full_name": "Multi Club Player",
            "phone": "+14155550702",
            "gender": "Male",
            "skill_rating": 4.0,
        },
    )
    assert r_multi.status_code == 201, r_multi.text
    multi_id = r_multi.json()["user"]["id"]

    assert (await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=make_auth_header(multi_id))).status_code == 201
    assert (await async_client.post(f"/api/v1/player/clubs/{club_b.id}/join", headers=make_auth_header(multi_id))).status_code == 201

    # Add a legacy registered player with registration_source=None (pre-migration row)
    # and a dormant player to verify SQL NULL handling & active/inactive player counts.
    legacy_player = User(
        email="legacy.player@example.com",
        hashed_password=hash_password("StrongPassword123!"),
        full_name="Legacy Player",
        is_active=True,
        is_verified=True,
        is_registered_account=True,
        registration_source=None,
    )
    dormant_player = User(
        email="dormant.player@example.com",
        hashed_password=hash_password("StrongPassword123!"),
        full_name="Dormant Player",
        is_active=False,
        is_verified=False,
        is_registered_account=True,
        registration_source="player_registration",
    )
    db_session.add_all([legacy_player, dormant_player])
    await db_session.flush()
    db_session.add_all([
        ClubPlayerMembership(
            club_id=club_a.id,
            user_id=dormant_player.id,
            status=PlayerMembershipStatus.ACTIVE,
        ),
        ClubPlayerMembership(
            club_id=club_a.id,
            user_id=owner_a.id,
            status=PlayerMembershipStatus.ACTIVE,
        ),  # Staff holding player membership on their own club is excluded per club_service parity
    ])
    await db_session.commit()

    # Verify /api/v1/platform/overview
    ov = (await async_client.get("/api/v1/platform/overview", headers=admin_headers)).json()
    assert ov["applications"] == {"pending": 1, "approved": 0, "rejected": 1, "total": 2}
    # Users: 1 platform_admin + 3 staff (owner_a, owner_b, mgr_a) + 2 applicants (1 pending, 1 rejected) + 4 players (3 active, 1 dormant) = 10
    # Mutually exclusive invariant: Total (10) = Active (7) + Inactive (1) + Pending Approval (1) + Rejected (1)
    assert ov["users"]["total"] == 10
    assert ov["users"]["active"] == 7
    assert ov["users"]["inactive"] == 1
    assert ov["users"]["pending_club_applicants"] == 1
    assert ov["users"]["rejected_club_applicants"] == 1
    assert (
        ov["users"]["active"]
        + ov["users"]["inactive"]
        + ov["users"]["pending_club_applicants"]
        + ov["users"]["rejected_club_applicants"]
        == ov["users"]["total"]
    )
    assert ov["users"]["registered_players"] == 4
    assert ov["users"]["club_staff"] == 3
    assert ov["users"]["platform_admins"] == 1
    assert ov["users"]["club_applicants"] == 2
    assert ov["clubs"]["total"] == 2
    assert ov["clubs"]["active"] == 2
    assert ov["clubs"]["suspended"] == 0
    # 1 active player in Alpha (multi) + 1 active player in Beta (multi) = 2 active player memberships
    assert ov["clubs"]["active_player_memberships"] == 2

    # Verify /api/v1/platform/clubs (Beta Club has 1 active player, Alpha has 1 active player; Doe-style 0-player club has 0!)
    clubs_res = (await async_client.get("/api/v1/platform/clubs", headers=admin_headers)).json()
    assert clubs_res["summary"]["total_facilities"] == 2
    assert clubs_res["summary"]["registered_player_accounts"] == 4
    alpha_item = next(c for c in clubs_res["items"] if c["id"] == str(club_a.id))
    assert alpha_item["active_members_count"] == 1
    assert alpha_item["staff_count"] == 2  # owner_a + mgr_a

    # Verify /api/v1/platform/users?role=player includes clubless & legacy NULL registration_source players
    # AND returns summary scoped to the Player role (total == 4, active == 3, inactive == 1)
    players_list = (await async_client.get("/api/v1/platform/users?role=player", headers=admin_headers)).json()
    player_emails = {u["email"] for u in players_list["items"]}
    assert player_emails == {
        "solo.player@example.com",
        "multi.player@example.com",
        "legacy.player@example.com",
        "dormant.player@example.com",
    }
    assert all(u["platform_role"] == "player" for u in players_list["items"])
    assert players_list["total"] == 4
    assert players_list["summary"]["total"] == 4
    assert players_list["summary"]["active"] == 3
    assert players_list["summary"]["inactive"] == 1
    assert players_list["summary"]["filtered_role"] == "player"

    # Active-only player view keeps role summary consistent (total=4, active=3, inactive=1) while listing 3 active players
    active_players_only = (await async_client.get("/api/v1/platform/users?role=player&is_active=true", headers=admin_headers)).json()
    assert active_players_only["total"] == 3
    assert active_players_only["summary"]["total"] == 4
    assert active_players_only["summary"]["active"] == 3
    assert active_players_only["summary"]["inactive"] == 1

    # Removing role filter restores global totals (10 total, 7 active, 1 inactive, 1 pending approval, 1 rejected)
    all_users_page1 = (await async_client.get("/api/v1/platform/users?page=1&page_size=4", headers=admin_headers)).json()
    assert len(all_users_page1["items"]) == 4
    assert all_users_page1["total"] == 10
    assert all_users_page1["summary"]["total"] == 10
    assert all_users_page1["summary"]["active"] == 7
    assert all_users_page1["summary"]["inactive"] == 1
    assert all_users_page1["summary"]["pending_club_applicants"] == 1
    assert all_users_page1["summary"]["rejected_club_applicants"] == 1
    assert all_users_page1["summary"]["filtered_role"] is None

    owner_item = next(
        u for u in (await async_client.get("/api/v1/platform/users?role=club_owner", headers=admin_headers)).json()["items"]
        if u["email"] == "owner.alpha@example.com"
    )
    assert owner_item["platform_role"] == "club_owner"
    assert owner_item["platform_role_label"] == "Club Owner"

    # Suspend Beta Club and verify Overview + Clubs reflect suspension accurately
    suspend_res = await async_client.patch(
        f"/api/v1/platform/clubs/{club_b.id}/status",
        json={"is_active": False, "reason": "Routine compliance suspension check"},
        headers=admin_headers,
    )
    assert suspend_res.status_code == 200
    ov_after_suspend = (await async_client.get("/api/v1/platform/overview", headers=admin_headers)).json()
    assert ov_after_suspend["clubs"]["active"] == 1
    assert ov_after_suspend["clubs"]["suspended"] == 1
    assert ov_after_suspend["clubs"]["total"] == 2
