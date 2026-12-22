"""
Regression tests covering the production security, infrastructure, and reliability
remediations applied across backend API, auth, uploads, leagues, CORS, headers, and WS.
"""
from __future__ import annotations

import asyncio
import io
import json
import logging
import pathlib
import uuid
from datetime import date, datetime, time, timedelta, timezone

import pytest
from fastapi import HTTPException, UploadFile
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request
from starlette.testclient import TestClient

from app.core.config import get_settings
from app.core.rate_limit import SlidingWindowRateLimiter, extract_client_ip
from app.core.security import (
    create_access_token,
    create_refresh_token,
    hash_opaque_token,
    hash_password,
)
from app.main import app
from app.models.auth_session import UserSession, WebSocketTicket
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.competition import Team, TeamMember
from app.models.league import League, LeagueStatus
from app.models.player_profile import PlayerProfile
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus
from app.models.tournament_registration import RegistrationStatus, TournamentRegistration
from app.models.user import User
from app.models.verification import VerificationChallenge
from app.schemas.club_application import ClubApplicationSubmitRequest
from app.schemas.club_membership import AddMemberRequest
from app.schemas.verification import ResetPasswordRequest
from app.services.media_storage_service import MediaStorageService
from app.services.verification_service import _hash_code
from tests.conftest import make_auth_header


def _fake_request(headers: dict[str, str], client_host: str = "10.0.0.5") -> Request:
    raw_headers = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()]
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": raw_headers,
        "client": (client_host, 12345),
    }
    return Request(scope)


@pytest.mark.asyncio
async def test_cors_blocks_untrusted_vercel_and_reflects_only_allowed_origins(
    async_client: AsyncClient,
    monkeypatch,
):
    settings = get_settings()
    monkeypatch.setattr(settings, "APP_ENV", "production")
    monkeypatch.setattr(settings, "MIGRATION_SECRET", None)

    evil_res = await async_client.post(
        "/api/v1/system/run-migrations",
        headers={"Origin": "https://evil-attacker.vercel.app"},
    )
    assert evil_res.status_code == 404
    assert "access-control-allow-origin" not in {k.lower() for k in evil_res.headers}

    prod_res = await async_client.post(
        "/api/v1/system/run-migrations",
        headers={"Origin": "https://pickleball-club-management.vercel.app"},
    )
    assert prod_res.status_code == 404
    assert prod_res.headers.get("access-control-allow-origin") == "https://pickleball-club-management.vercel.app"

    preview_res = await async_client.get(
        "/health",
        headers={"Origin": "https://pickleball-club-management-git-fix.vercel.app"},
    )
    assert preview_res.status_code == 200
    assert (
        preview_res.headers.get("access-control-allow-origin")
        == "https://pickleball-club-management-git-fix.vercel.app"
    )
    assert preview_res.headers.get("x-content-type-options") == "nosniff"
    assert preview_res.headers.get("x-frame-options") == "DENY"
    assert preview_res.headers.get("strict-transport-security") == "max-age=31536000; includeSubDomains"


@pytest.mark.asyncio
async def test_cors_preflight_and_429_responses_preserve_allow_origin(
    async_client: AsyncClient,
    monkeypatch,
):
    from app.core.rate_limit import rate_limiter

    settings = get_settings()
    monkeypatch.setattr(settings, "APP_ENV", "production")
    prod_origin = "https://pickleball-club-management.vercel.app"

    # 1. Preflight OPTIONS for /auth/refresh and /auth/platform/login must return 200 with CORS + cache header
    for path in ("/api/v1/auth/refresh", "/api/v1/auth/platform/login"):
        opt_res = await async_client.options(
            path,
            headers={
                "Origin": prod_origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type,authorization",
            },
        )
        assert opt_res.status_code == 200
        assert opt_res.headers.get("access-control-allow-origin") == prod_origin
        assert opt_res.headers.get("access-control-allow-credentials") == "true"
        assert opt_res.headers.get("access-control-max-age") == "3600"

    # 2. Trigger HTTP 429 on /auth/platform/login and verify 429 response STILL carries CORS headers
    rate_limiter.clear()
    got_429 = None
    for _ in range(20):
        res = await async_client.post(
            "/api/v1/auth/platform/login",
            headers={"Origin": prod_origin, "X-Forwarded-For": "198.51.100.88"},
            json={"email": "admin@pickleball.com", "password": "WrongPassword123!"},
        )
        if res.status_code == 429:
            got_429 = res
            break
    assert got_429 is not None
    assert got_429.headers.get("access-control-allow-origin") == prod_origin
    assert got_429.headers.get("access-control-allow-credentials") == "true"
    assert got_429.headers.get("retry-after") is not None

    # 3. Also trigger HTTP 429 on /auth/refresh and verify CORS headers on 429 + subsequent OPTIONS preflight
    got_refresh_429 = None
    for _ in range(65):
        ref_res = await async_client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": prod_origin, "X-Forwarded-For": "198.51.100.88"},
            json={"refresh_token": "invalid.refresh.token"},
        )
        if ref_res.status_code == 429:
            got_refresh_429 = ref_res
            break
    assert got_refresh_429 is not None
    assert got_refresh_429.headers.get("access-control-allow-origin") == prod_origin
    assert got_refresh_429.headers.get("access-control-allow-credentials") == "true"
    assert got_refresh_429.headers.get("retry-after") is not None

    # 4. Preflight OPTIONS must still pass after IP rate limit trips
    post_limit_opt = await async_client.options(
        "/api/v1/auth/refresh",
        headers={
            "Origin": prod_origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
            "X-Forwarded-For": "198.51.100.88",
        },
    )
    assert post_limit_opt.status_code == 200
    assert post_limit_opt.headers.get("access-control-allow-origin") == prod_origin

    # 5. Public branding and banners endpoints include CORS headers
    branding_res = await async_client.get("/api/v1/platform/branding", headers={"Origin": prod_origin})
    assert branding_res.status_code == 200
    assert branding_res.headers.get("access-control-allow-origin") == prod_origin
    banners_res = await async_client.get("/api/v1/platform/banners", headers={"Origin": prod_origin})
    assert banners_res.status_code == 200
    assert banners_res.headers.get("access-control-allow-origin") == prod_origin
    rate_limiter.clear()


@pytest.mark.asyncio
async def test_static_uploads_missing_file_returns_json_404(async_client: AsyncClient):
    res = await async_client.get("/uploads/nonexistent-dir/missing-file-12345.png")
    assert res.status_code == 404
    assert res.json()["detail"] == "Not Found"


def test_rate_limiter_proxy_ip_extraction_and_bounded_memory():
    # Spoofed leftmost IP must be ignored when trusted proxy appends rightmost IP
    req1 = _fake_request({"x-forwarded-for": "1.1.1.1, 198.51.100.77"})
    req2 = _fake_request({"x-forwarded-for": "9.9.9.9, 198.51.100.77"})
    assert extract_client_ip(req1) == "198.51.100.77"
    assert extract_client_ip(req2) == "198.51.100.77"

    # Untrusted direct public peer must ignore X-Forwarded-For completely
    direct_req = _fake_request({"x-forwarded-for": "1.2.3.4"}, client_host="203.0.113.10")
    assert extract_client_ip(direct_req) == "203.0.113.10"

    limiter = SlidingWindowRateLimiter(max_keys=5)
    for idx in range(10):
        limiter.check_and_record(scope="test", key=f"k-{idx}", limit=5, window_seconds=60)
    assert len(limiter._events) <= 5


@pytest.mark.asyncio
async def test_session_revocation_rotation_and_password_byte_cap(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    # >72 byte password must fail cleanly with 422 (never 500 from bcrypt 5.0)
    long_pw = "Ab1" * 26  # 78 bytes
    reg_res = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": f"longpw-{uuid.uuid4().hex[:6]}@test.local",
            "password": long_pw,
            "full_name": "Long Password User",
        },
    )
    assert reg_res.status_code == 422

    u = User(
        email=f"rev-{uuid.uuid4().hex[:6]}@test.local",
        hashed_password=hash_password("OldPass123!"),
        full_name="Session User",
        is_active=True,
        is_verified=True,
    )
    db_session.add(u)
    await db_session.commit()

    old_access = create_access_token(str(u.id), token_version=0)
    old_refresh = create_refresh_token(str(u.id), token_version=0)

    # Refresh rotates refresh_token cleanly
    ref_res = await async_client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    assert ref_res.status_code == 200
    assert ref_res.json().get("refresh_token")

    # Password change bumps token_version, revoking old_access and old_refresh
    chg_res = await async_client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "OldPass123!", "new_password": "NewPass123!"},
        headers={"Authorization": f"Bearer {old_access}"},
    )
    assert chg_res.status_code == 200

    assert (
        await async_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {old_access}"})
    ).status_code == 401
    assert (
        await async_client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    ).status_code == 401

    # Fresh login works and /auth/logout revokes its tokens
    login_res = await async_client.post(
        "/api/v1/auth/login",
        json={"email": u.email, "password": "NewPass123!"},
    )
    assert login_res.status_code == 200
    new_access = login_res.json()["access_token"]
    new_refresh = login_res.json()["refresh_token"]

    logout_res = await async_client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {new_access}"},
    )
    assert logout_res.status_code == 200
    assert (
        await async_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {new_access}"})
    ).status_code == 401
    assert (
        await async_client.post("/api/v1/auth/refresh", json={"refresh_token": new_refresh})
    ).status_code == 401


@pytest.mark.asyncio
async def test_refresh_rotation_replay_concurrent_and_multi_device_logout(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    """
    Verify:
    - Reusing a rotated refresh token is rejected with 401.
    - Concurrent refresh attempts with the same refresh token allow at most one success.
    - Ordinary /auth/logout revokes ONLY the calling session while keeping other devices active.
    - /auth/logout-all increments token_version and invalidates every device.
    """
    u = User(
        email=f"multidev-{uuid.uuid4().hex[:6]}@test.local",
        hashed_password=hash_password("Pass123!"),
        full_name="Multi Device User",
        is_active=True,
        is_verified=True,
    )
    db_session.add(u)
    await db_session.commit()

    dev1 = (
        await async_client.post("/api/v1/auth/login", json={"email": u.email, "password": "Pass123!"})
    ).json()
    dev2 = (
        await async_client.post("/api/v1/auth/login", json={"email": u.email, "password": "Pass123!"})
    ).json()

    # 1. Sequential rotation revokes previous refresh token
    r_rot = await async_client.post("/api/v1/auth/refresh", json={"refresh_token": dev1["refresh_token"]})
    assert r_rot.status_code == 200
    dev1_rotated_refresh = r_rot.json()["refresh_token"]
    assert dev1_rotated_refresh != dev1["refresh_token"]

    r_replay = await async_client.post("/api/v1/auth/refresh", json={"refresh_token": dev1["refresh_token"]})
    assert r_replay.status_code == 401

    # 2. Concurrent refresh race using independent DB sessions (1 succeeds, 1 rejected with 401)
    import app.core.database as app_db
    from app.core.database import get_db

    async def _independent_get_db():
        async with app_db.AsyncSessionLocal() as sess:
            yield sess

    prev_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = _independent_get_db
    try:
        c1, c2 = await asyncio.gather(
            async_client.post("/api/v1/auth/refresh", json={"refresh_token": dev1_rotated_refresh}),
            async_client.post("/api/v1/auth/refresh", json={"refresh_token": dev1_rotated_refresh}),
        )
    finally:
        if prev_override is not None:
            app.dependency_overrides[get_db] = prev_override
        else:
            app.dependency_overrides.pop(get_db, None)

    assert sorted([c1.status_code, c2.status_code]) == [200, 401]
    winner = c1 if c1.status_code == 200 else c2
    dev1_final_access = winner.json()["access_token"]
    dev1_final_refresh = winner.json()["refresh_token"]

    # 3. Single-device logout revokes device 1, leaving device 2 signed in
    lo1 = await async_client.post(
        "/api/v1/auth/logout",
        json={"refresh_token": dev1_final_refresh},
        headers={"Authorization": f"Bearer {dev1_final_access}"},
    )
    assert lo1.status_code == 200
    assert (
        await async_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {dev1_final_access}"})
    ).status_code == 401
    assert (
        await async_client.post("/api/v1/auth/refresh", json={"refresh_token": dev1_final_refresh})
    ).status_code == 401
    assert (
        await async_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {dev2['access_token']}"})
    ).status_code == 200

    # 4. Logout-all revokes device 2 + every remaining token across devices
    lo_all = await async_client.post(
        "/api/v1/auth/logout-all",
        headers={"Authorization": f"Bearer {dev2['access_token']}"},
    )
    assert lo_all.status_code == 200
    assert (
        await async_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {dev2['access_token']}"})
    ).status_code == 401
    assert (
        await async_client.post("/api/v1/auth/refresh", json={"refresh_token": dev2["refresh_token"]})
    ).status_code == 401


@pytest.mark.asyncio
async def test_password_reset_revokes_existing_sessions(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    u = User(
        email=f"pwreset-{uuid.uuid4().hex[:6]}@test.local",
        hashed_password=hash_password("InitPass1!"),
        full_name="Reset Session User",
        is_active=True,
        is_verified=True,
    )
    db_session.add(u)
    await db_session.flush()

    cid = uuid.uuid4()
    now = datetime.now(timezone.utc)
    db_session.add(
        VerificationChallenge(
            id=cid,
            user_id=u.id,
            purpose="password_reset",
            channel="email",
            target=u.email,
            code_hash=_hash_code(cid, "654321"),
            expires_at=now + timedelta(minutes=10),
            resend_available_at=now + timedelta(seconds=60),
            created_at=now,
        )
    )
    await db_session.commit()

    login_data = (
        await async_client.post("/api/v1/auth/login", json={"email": u.email, "password": "InitPass1!"})
    ).json()

    reset_res = await async_client.post(
        "/api/v1/auth/reset-password",
        json={"identifier": u.email, "code": "654321", "new_password": "ResetPass2!"},
    )
    assert reset_res.status_code == 200

    # Pre-reset access and refresh tokens must be rejected
    assert (
        await async_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {login_data['access_token']}"})
    ).status_code == 401
    assert (
        await async_client.post("/api/v1/auth/refresh", json={"refresh_token": login_data["refresh_token"]})
    ).status_code == 401

    # New password works
    assert (
        await async_client.post("/api/v1/auth/login", json={"email": u.email, "password": "ResetPass2!"})
    ).status_code == 200


def test_password_utf8_byte_cap_across_all_schemas():
    # 38 Unicode chars = 74 UTF-8 bytes (> 72 byte bcrypt cap)
    multibyte_pw = "A1" + ("é" * 36)
    assert len(multibyte_pw) < 72
    assert len(multibyte_pw.encode("utf-8")) > 72

    with pytest.raises(ValidationError):
        ResetPasswordRequest(identifier="user@test.local", code="123456", new_password=multibyte_pw)

    with pytest.raises(ValidationError):
        AddMemberRequest(email="staff@test.local", full_name="Staff", password=multibyte_pw)

    with pytest.raises(ValidationError):
        AddMemberRequest(email="staff@test.local", full_name="Staff", temporary_password=multibyte_pw)

    with pytest.raises(ValidationError):
        ClubApplicationSubmitRequest(
            applicant_name="Club Applicant",
            applicant_email="app@test.local",
            applicant_password=multibyte_pw,
            club_name="Test Pickleball Club",
        )


@pytest.mark.asyncio
async def test_upload_traversal_blocked_and_streaming_limit_enforced(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    club = Club(name="Upload Club", slug=f"up-{uuid.uuid4().hex[:6]}", is_active=True)
    owner = User(
        email=f"up-own-{uuid.uuid4().hex[:6]}@test.local",
        hashed_password=hash_password("Pass123!"),
        full_name="Upload Owner",
        is_active=True,
        is_verified=True,
    )
    db_session.add_all([club, owner])
    await db_session.flush()
    db_session.add(ClubMembership(user_id=owner.id, club_id=club.id, role=ClubRole.CLUB_OWNER, is_active=True))
    await db_session.commit()

    # Unknown / traversal asset_type rejected with 400
    res = await async_client.post(
        f"/api/v1/clubs/{club.id}/media/upload",
        data={"asset_type": "../../tmp"},
        files={"file": ("test.png", b"\x89PNG\r\n\x1a\n", "image/png")},
        headers=make_auth_header(owner),
    )
    assert res.status_code == 400

    # Category traversal guard inside MediaStorageService
    storage = MediaStorageService(db_session)
    with pytest.raises(HTTPException) as exc_info:
        await storage.store_image(b"\x89PNG\r\n\x1a\n", category="../escape")
    assert exc_info.value.status_code == 400

    # Streaming chunk limit rejects > max_size_bytes with 413
    oversized = UploadFile(filename="big.jpg", file=io.BytesIO(b"x" * 2048))
    with pytest.raises(HTTPException) as size_exc:
        await storage.read_upload_limited(oversized, max_size_bytes=1024, chunk_size=256)
    assert size_exc.value.status_code == 413


@pytest.mark.asyncio
async def test_league_endpoints_require_auth_block_draft_and_strip_public_pii(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    club = Club(name="PII Guard Club", slug=f"pii-{uuid.uuid4().hex[:6]}", is_active=True)
    staff = User(
        email="staff-secret@test.local",
        hashed_password=hash_password("Pass123!"),
        full_name="Staff One",
        is_active=True,
        is_verified=True,
    )
    player = User(
        email="player-secret@test.local",
        phone_e164="+15550001122",
        hashed_password=hash_password("Pass123!"),
        full_name="Player Secret",
        is_active=True,
        is_verified=True,
    )
    viewer = User(
        email="viewer@test.local",
        hashed_password=hash_password("Pass123!"),
        full_name="Viewer Player",
        is_active=True,
        is_verified=True,
    )
    db_session.add_all([club, staff, player, viewer])
    await db_session.flush()
    db_session.add(PlayerProfile(user_id=player.id, display_name="PlayerDisplay", date_of_birth=date(1992, 5, 1)))
    db_session.add(ClubMembership(user_id=staff.id, club_id=club.id, role=ClubRole.CLUB_OWNER, is_active=True))
    pm_p = ClubPlayerMembership(user_id=player.id, club_id=club.id, status=PlayerMembershipStatus.ACTIVE)
    pm_v = ClubPlayerMembership(user_id=viewer.id, club_id=club.id, status=PlayerMembershipStatus.ACTIVE)
    db_session.add_all([pm_p, pm_v])
    await db_session.flush()

    now = datetime.now(timezone.utc)
    open_league = League(
        club_id=club.id,
        name="Open League",
        team_size=1,
        status=LeagueStatus.REGISTRATION_OPEN,
        number_of_weeks=4,
        start_date=now + timedelta(days=5),
        end_date=now + timedelta(days=35),
    )
    draft_league = League(
        club_id=club.id,
        name="Secret Draft League",
        team_size=1,
        status=LeagueStatus.DRAFT,
        number_of_weeks=4,
    )
    tournament = Tournament(
        club_id=club.id,
        name="Open Tournament",
        format=TournamentFormat.BRACKET,
        status=TournamentStatus.REGISTRATION_OPEN,
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=4),
        start_date=now + timedelta(days=5),
        end_date=now + timedelta(days=7),
        created_by_user_id=staff.id,
    )
    db_session.add_all([open_league, draft_league, tournament])
    await db_session.flush()

    lt = Team(league_id=open_league.id, name="Team Secret")
    tt = Team(tournament_id=tournament.id, name="Tourn Team")
    db_session.add_all([lt, tt])
    await db_session.flush()
    db_session.add_all([
        TeamMember(team_id=lt.id, player_membership_id=pm_p.id, user_id=player.id),
        TeamMember(team_id=tt.id, player_membership_id=pm_p.id, user_id=player.id),
        TournamentRegistration(
            tournament_id=tournament.id,
            player_membership_id=pm_p.id,
            status=RegistrationStatus.CONFIRMED,
            registration_snapshot={"email": "player-secret@test.local", "full_name": "Player Secret"},
        ),
    ])
    await db_session.commit()

    # Unauthenticated league access denied across all 7 player endpoints
    for suffix in ("teams", "weeks", "weeks/1", "matches", "standings", "snapshots", "playoffs"):
        r = await async_client.get(f"/api/v1/leagues/{open_league.id}/{suffix}")
        assert r.status_code == 401, f"Expected 401 for unauthenticated /{suffix}"

    # Authenticated player blocked from DRAFT league
    for suffix in ("teams", "standings", "matches", "weeks"):
        r = await async_client.get(
            f"/api/v1/leagues/{draft_league.id}/{suffix}",
            headers=make_auth_header(viewer),
        )
        assert r.status_code == 404

    # Player team endpoint omits email, phone, date_of_birth; staff endpoint retains email
    pl_teams = await async_client.get(
        f"/api/v1/leagues/{open_league.id}/teams",
        headers=make_auth_header(viewer),
    )
    assert pl_teams.status_code == 200
    pl_member = pl_teams.json()[0]["members"][0]
    assert pl_member["email"] is None
    assert pl_member["phone"] is None
    assert pl_member["date_of_birth"] is None

    st_teams = await async_client.get(
        f"/api/v1/clubs/{club.id}/leagues/{open_league.id}/teams",
        headers=make_auth_header(staff),
    )
    assert st_teams.status_code == 200
    assert st_teams.json()[0]["members"][0]["email"] == "player-secret@test.local"

    # Public/player tournament registrations & teams omit user_email
    pl_t_regs = await async_client.get(
        f"/api/v1/tournaments/{tournament.id}/registrations",
        headers=make_auth_header(viewer),
    )
    assert pl_t_regs.status_code == 200
    assert pl_t_regs.json()[0]["user_email"] is None

    pl_t_teams = await async_client.get(
        f"/api/v1/tournaments/{tournament.id}/teams",
        headers=make_auth_header(viewer),
    )
    assert pl_t_teams.status_code == 200
    assert pl_t_teams.json()[0]["members"][0]["user_email"] is None

    # Health endpoint reports outbox counts
    health_res = await async_client.get("/api/v1/health")
    assert health_res.status_code == 200
    assert "outbox" in health_res.json()


def test_websocket_origin_allowlist(monkeypatch):
    from app.api.v1.websocket import _is_ws_origin_allowed

    assert _is_ws_origin_allowed(None) is True
    assert _is_ws_origin_allowed("https://pickleball-club-management.vercel.app") is True
    assert _is_ws_origin_allowed("https://pickleball-club-management-pr42.vercel.app") is True
    assert _is_ws_origin_allowed("https://evil.vercel.app") is False
    assert _is_ws_origin_allowed("https://attacker.com") is False

    settings = get_settings()
    monkeypatch.setattr(settings, "APP_ENV", "production")
    assert _is_ws_origin_allowed("http://localhost:8081") is False
    assert _is_ws_origin_allowed("https://pickleball-club-management.vercel.app") is True


def test_vercel_and_fastapi_security_headers_and_csp():
    root = pathlib.Path(__file__).resolve().parent.parent.parent
    for rel in ("vercel.json", "mobile/vercel.json"):
        cfg = json.loads((root / rel).read_text(encoding="utf-8"))
        sec_rule = next(h for h in cfg["headers"] if h["source"] == "/(.*)")
        hmap = {item["key"]: item["value"] for item in sec_rule["headers"]}
        assert hmap["X-Content-Type-Options"] == "nosniff"
        assert hmap["X-Frame-Options"] == "DENY"
        assert hmap["Referrer-Policy"] == "strict-origin-when-cross-origin"
        assert "max-age=31536000" in hmap["Strict-Transport-Security"]
        csp = hmap["Content-Security-Policy"]
        assert "'unsafe-eval'" not in csp
        assert "https://checkout.razorpay.com" in csp
        assert "https://sdk.cashfree.com" in csp
        assert "https://payments.cashfree.com" in csp
        assert "https://pickleball-club-management.onrender.com" in csp
        assert "wss://pickleball-club-management.onrender.com" in csp
        assert "frame-ancestors 'none'" in csp


@pytest.mark.asyncio
async def test_websocket_single_use_tickets_and_log_sanitization(
    async_client: AsyncClient,
    db_session: AsyncSession,
    caplog,
):
    u = User(
        email=f"wst-{uuid.uuid4().hex[:6]}@test.local",
        hashed_password=hash_password("Pass123!"),
        full_name="WS Ticket User",
        is_active=True,
        is_verified=True,
    )
    db_session.add(u)
    await db_session.commit()

    login_data = (
        await async_client.post("/api/v1/auth/login", json={"email": u.email, "password": "Pass123!"})
    ).json()
    access = login_data["access_token"]

    # 1. Unauthenticated ticket request fails with 401
    assert (await async_client.post("/api/v1/auth/ws-ticket")).status_code == 401

    # 2. Request valid single-use ticket
    t_res = await async_client.post(
        "/api/v1/auth/ws-ticket",
        headers={"Authorization": f"Bearer {access}"},
    )
    assert t_res.status_code == 200
    ticket = t_res.json()["ticket"]
    assert ticket

    # 3. Insert an already-expired ticket cleanly for expiry test
    expired_raw = "expired-ticket-value-123"
    db_session.add(
        WebSocketTicket(
            ticket_hash=hash_opaque_token(expired_raw),
            user_id=u.id,
            token_version=0,
            expires_at=datetime.now(timezone.utc) - timedelta(seconds=10),
            created_at=datetime.now(timezone.utc) - timedelta(seconds=60),
        )
    )
    await db_session.commit()

    def _run_ws_checks() -> None:
        client = TestClient(app)
        # Valid ticket connects and handles ping
        with client.websocket_connect(f"/api/v1/ws?ticket={ticket}") as ws:
            welcome = ws.receive_json()
            assert welcome["type"] == "connection.established"
            assert welcome["user_id"] == str(u.id)
            ws.send_json({"action": "ping", "timestamp": 77})
            assert ws.receive_json()["type"] == "pong"

        # Single-use: replaying same ticket must fail
        with client.websocket_connect(f"/api/v1/ws?ticket={ticket}") as ws:
            err = ws.receive_json()
            assert err["type"] == "auth.failed"
            assert err["code"] == "INVALID_TICKET"

        # Expired ticket must fail
        with client.websocket_connect(f"/api/v1/ws?ticket={expired_raw}") as ws:
            err = ws.receive_json()
            assert err["type"] == "auth.failed"
            assert err["code"] == "TICKET_EXPIRED"

        # Invalid ticket must fail
        with client.websocket_connect("/api/v1/ws?ticket=completely-bogus") as ws:
            err = ws.receive_json()
            assert err["type"] == "auth.failed"
            assert err["code"] == "INVALID_TICKET"

        # Query JWT must be rejected
        with client.websocket_connect(f"/api/v1/ws?token={access}") as ws:
            err = ws.receive_json()
            assert err["type"] == "auth.failed"
            assert err["code"] == "QUERY_TOKEN_NOT_ALLOWED"

        # Untrusted Origin rejected at handshake
        with pytest.raises(Exception):
            with client.websocket_connect(
                f"/api/v1/ws?ticket={ticket}",
                headers={"Origin": "https://evil.vercel.app"},
            ):
                pass

    with caplog.at_level(logging.INFO):
        await asyncio.to_thread(_run_ws_checks)

    # Confirm neither raw ticket nor JWT leaked into backend logs
    joined_logs = "\n".join(rec.getMessage() for rec in caplog.records)
    assert ticket not in joined_logs
    assert access not in joined_logs
    assert expired_raw not in joined_logs
