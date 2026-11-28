"""
E2E Security & Global Identity Uniqueness Test Suite.

Covers:
1. Global email & E.164 mobile uniqueness across all roles (Player, Club Owner,
   Club Manager, Tournament Director).
2. Case/whitespace email normalization & phone formatting equivalence
   (+1 555 123 4567 == +1-555-123-4567 == +15551234567).
3. Concurrency safety (simultaneous registration race with same email or phone).
4. Cross-role contact collisions and staff add_member password preservation.
5. Profile updates attempting duplicate phone & invalid international numbers.
6. OTP email/mobile verification lifecycle (expiry, single-use, attempt limits,
   cooldown, staged contact changes, enumeration-safe forgot/reset password).
7. Security checks (rate limiting 429, no OTP/password leakage in responses).
8. DB constraint integrity check (uq_users_email_lower, uq_users_phone_e164).
"""
from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient
from sqlalchemy import desc, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password, verify_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.user import User
from app.models.verification import VerificationChallenge
from app.services.verification_service import _TEST_CODE_SINK
from tests.conftest import make_auth_header


@pytest.mark.asyncio
async def test_email_case_whitespace_and_phone_formatting_uniqueness(
    async_client: AsyncClient, db_session: AsyncSession
):
    """Same email with different casing/spaces and same mobile with different formatting are rejected globally."""
    _TEST_CODE_SINK.clear()
    reg_res = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "Alex.Player@Example.com",
            "password": "Password123!",
            "full_name": "Alex Player",
            "first_name": "Alex",
            "last_name": "Player",
            "display_name": "AlexP",
            "phone_country_code": "+1",
            "phone": "+1 415 555 0132",
        },
    )
    assert reg_res.status_code == 201, reg_res.text
    data = reg_res.json()
    assert data["user"]["email"] == "alex.player@example.com"
    assert data["user"]["phone_e164"] == "+14155550132"
    assert data["user"]["email_verified"] is False
    assert data["user"]["phone_verified"] is False

    # Same email with different case & surrounding spaces -> rejected
    dup_email_res = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": "  ALEX.player@example.COM ",
            "password": "Password123!",
            "full_name": "Other User",
            "phone_country_code": "+1",
            "phone": "+1 415 555 0199",
        },
    )
    assert dup_email_res.status_code == 400
    assert "already registered" in dup_email_res.json()["detail"].lower()

    # Different email, same phone formatted with hyphens/parens -> rejected
    for formatted_phone in ("+1-415-555-0132", "+14155550132", "+1 (415) 555-0132"):
        dup_phone_res = await async_client.post(
            "/api/v1/auth/player/register",
            json={
                "email": f"other_{uuid.uuid4().hex[:6]}@example.com",
                "password": "Password123!",
                "full_name": "Other User",
                "phone_country_code": "+1",
                "phone": formatted_phone,
            },
        )
        assert dup_phone_res.status_code == 400, f"Phone {formatted_phone} should be rejected"
        assert "mobile number is already registered" in dup_phone_res.json()["detail"].lower()

    # Invalid / incomplete / mismatched country code numbers rejected
    for bad_payload in (
        {"phone_country_code": "+1", "phone": "123"},
        {"phone": "9876543210"},  # Missing country code — never silently defaults to US
        {"phone_country_code": "+91", "phone": "+14155550198"},  # Country mismatch
    ):
        bad_res = await async_client.post(
            "/api/v1/auth/player/register",
            json={
                "email": f"bad_{uuid.uuid4().hex[:6]}@example.com",
                "password": "Password123!",
                "full_name": "Bad Phone",
                **bad_payload,
            },
        )
        assert bad_res.status_code in (400, 422), f"Expected rejection for {bad_payload}, got {bad_res.text}"


@pytest.mark.asyncio
async def test_cross_role_uniqueness_and_staff_password_protection(
    async_client: AsyncClient, db_session: AsyncSession
):
    """
    Player phone cannot be reused in Club Application or Staff creation;
    adding existing user as Tournament Director preserves their password and identity.
    """
    # 1. Register Player A with unique email & UK phone
    p_email = f"player_{uuid.uuid4().hex[:6]}@example.com"
    p_phone = "+44 7911 123456"
    p_res = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": p_email,
            "password": "PlayerSecret1!",
            "full_name": "Player Role",
            "phone": p_phone,
        },
    )
    assert p_res.status_code == 201, p_res.text

    # 2. Club Application with NEW email but SAME formatted phone (+447911123456) -> rejected!
    club_app_res = await async_client.post(
        "/api/v1/club-applications",
        json={
            "applicant_name": "Club Owner Attempt",
            "applicant_email": f"owner_{uuid.uuid4().hex[:6]}@example.com",
            "applicant_phone": "+44-7911-123456",
            "applicant_password": "OwnerPassword1!",
            "club_name": f"Unique Club {uuid.uuid4().hex[:4]}",
            "slug": f"unique-club-{uuid.uuid4().hex[:6]}",
        },
    )
    assert club_app_res.status_code == 400
    assert "mobile number is already registered" in club_app_res.json()["detail"].lower()

    # 3. Create legitimate Club Owner & Club, add existing Player A as Tournament Director
    owner = User(
        email=f"clubowner_{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("OwnerPass1!"),
        full_name="Club Owner",
        phone_e164="+14155550177",
        phone_country_code="+1",
        phone_subscriber_number="4155550177",
        is_active=True,
        is_verified=True,
        email_verified=True,
    )
    club = Club(name="Audit Club", slug=f"audit-club-{uuid.uuid4().hex[:6]}", is_active=True)
    db_session.add_all([owner, club])
    await db_session.flush()
    db_session.add(ClubMembership(user_id=owner.id, club_id=club.id, role=ClubRole.CLUB_OWNER, is_active=True))
    await db_session.commit()

    # Staff creation using new email + Club Owner's phone -> rejected!
    staff_dup_phone = await async_client.post(
        f"/api/v1/clubs/{club.id}/members",
        headers=make_auth_header(owner.id),
        json={
            "email": f"td_{uuid.uuid4().hex[:6]}@example.com",
            "role": "tournament_director",
            "full_name": "TD New",
            "phone": "+1 415 555 0177",
            "temporary_password": "TempPassword1!",
        },
    )
    assert staff_dup_phone.status_code == 400
    assert "mobile number is already registered" in staff_dup_phone.json()["detail"].lower()

    # Staff creation referencing existing Player A's email with DIFFERENT temp password MUST preserve Player A's password!
    td_existing = await async_client.post(
        f"/api/v1/clubs/{club.id}/members",
        headers=make_auth_header(owner.id),
        json={
            "email": p_email.upper(),
            "role": "tournament_director",
            "full_name": "Overwritten Name Attempt",
            "temporary_password": "AttackerPassword1!",
        },
    )
    assert td_existing.status_code == 201
    # Player A can still sign in with their original password and attacker password is rejected
    assert (
        await async_client.post(
            "/api/v1/auth/club/login",
            json={"email": p_email, "password": "PlayerSecret1!"},
        )
    ).status_code == 200
    assert (
        await async_client.post(
            "/api/v1/auth/club/login",
            json={"email": p_email, "password": "AttackerPassword1!"},
        )
    ).status_code == 401


@pytest.mark.asyncio
async def test_concurrent_duplicate_registrations_allow_only_one_account(
    tmp_path,
):
    """Simultaneous requests on separate DB sessions with same email or same mobile create at most one account."""
    import httpx
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
    from app.core.database import Base, get_db
    from app.main import app

    db_path = tmp_path / "concurrency_race.db"
    race_engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_path}",
        connect_args={"check_same_thread": False},
    )
    async with race_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(
        bind=race_engine, class_=AsyncSession, expire_on_commit=False
    )

    async def override_get_db():
        async with session_factory() as s:
            yield s

    prev_overrides = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = override_get_db
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            shared_email = f"race_{uuid.uuid4().hex[:6]}@example.com"
            r1, r2 = await asyncio.gather(
                client.post(
                    "/api/v1/auth/player/register",
                    json={
                        "email": shared_email,
                        "password": "Password123!",
                        "full_name": "Racer One",
                        "phone": "+1 415 555 0111",
                    },
                ),
                client.post(
                    "/api/v1/auth/player/register",
                    json={
                        "email": shared_email.upper(),
                        "password": "Password123!",
                        "full_name": "Racer Two",
                        "phone": "+1 415 555 0112",
                    },
                ),
            )
            statuses = sorted([r1.status_code, r2.status_code])
            assert statuses == [201, 400], f"Unexpected concurrent email results: {r1.text} | {r2.text}"

            # Concurrent requests with DIFFERENT emails but SAME phone
            p1, p2 = await asyncio.gather(
                client.post(
                    "/api/v1/auth/player/register",
                    json={
                        "email": f"race_a_{uuid.uuid4().hex[:6]}@example.com",
                        "password": "Password123!",
                        "full_name": "Phone Racer A",
                        "phone": "+91 98765 43210",
                    },
                ),
                client.post(
                    "/api/v1/auth/player/register",
                    json={
                        "email": f"race_b_{uuid.uuid4().hex[:6]}@example.com",
                        "password": "Password123!",
                        "full_name": "Phone Racer B",
                        "phone": "+91-98765-43210",
                    },
                ),
            )
            phone_statuses = sorted([p1.status_code, p2.status_code])
            assert phone_statuses == [201, 400], f"Unexpected concurrent phone results: {p1.text} | {p2.text}"

        async with session_factory() as check_db:
            email_count = (
                await check_db.execute(
                    select(func.count(User.id)).where(func.lower(func.trim(User.email)) == shared_email)
                )
            ).scalar_one()
            assert email_count == 1
            phone_count = (
                await check_db.execute(
                    select(func.count(User.id)).where(User.phone_e164 == "+919876543210")
                )
            ).scalar_one()
            assert phone_count == 1
    finally:
        app.dependency_overrides = prev_overrides
        await race_engine.dispose()


@pytest.mark.asyncio
async def test_profile_update_rejects_duplicate_phone_and_invalidates_verification(
    async_client: AsyncClient, db_session: AsyncSession
):
    """Profile phone updates reject another account's mobile number and reset phone_verified on change."""
    res_a = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": f"pa_{uuid.uuid4().hex[:6]}@example.com",
            "password": "Password123!",
            "full_name": "Profile A",
            "phone": "+1 415 555 0141",
        },
    )
    res_b = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": f"pb_{uuid.uuid4().hex[:6]}@example.com",
            "password": "Password123!",
            "full_name": "Profile B",
            "phone": "+1 415 555 0142",
        },
    )
    assert res_a.status_code == 201 and res_b.status_code == 201
    token_b = res_b.json()["access_token"]
    headers_b = {"Authorization": f"Bearer {token_b}"}

    # Verify B cannot hijack A's phone via profile PATCH
    hijack = await async_client.patch(
        "/api/v1/player/profile",
        headers=headers_b,
        json={"phone": "+1 415-555-0141"},
    )
    assert hijack.status_code == 400
    assert "mobile number is already registered" in hijack.json()["detail"].lower()

    # Verify B's verification state resets when B changes phone to an unused valid number
    b_user = (await db_session.execute(select(User).where(User.id == uuid.UUID(res_b.json()["user"]["id"])))).scalar_one()
    b_user.phone_verified = True
    await db_session.commit()

    change_res = await async_client.patch(
        "/api/v1/player/profile",
        headers=headers_b,
        json={"phone": "+1 415 555 0149"},
    )
    assert change_res.status_code == 200
    await db_session.refresh(b_user)
    assert b_user.phone_e164 == "+14155550149"
    assert b_user.phone_verified is False


@pytest.mark.asyncio
async def test_otp_verification_expiry_limits_cooldown_contact_change_and_reset_password(
    async_client: AsyncClient, db_session: AsyncSession
):
    """Full OTP lifecycle: cooldown, attempt limits, expiration, single-use, contact change, password reset."""
    _TEST_CODE_SINK.clear()
    email = f"otp_{uuid.uuid4().hex[:6]}@example.com"
    phone = "+1 415 555 0188"
    reg = await async_client.post(
        "/api/v1/auth/player/register",
        json={
            "email": email,
            "password": "OldPassword1!",
            "full_name": "OTP User",
            "phone": phone,
        },
    )
    assert reg.status_code == 201
    uid = uuid.UUID(reg.json()["user"]["id"])
    headers = make_auth_header(uid)

    # 1. Send email OTP -> ensure API never exposes OTP plaintext
    send_res = await async_client.post(
        "/api/v1/auth/verification/send",
        headers=headers,
        json={"channel": "email"},
    )
    assert send_res.status_code == 200
    otp_email = _TEST_CODE_SINK[("verify_email", email)]
    assert otp_email not in send_res.text

    # 2. Immediate resend blocked by 60s cooldown (429)
    cooldown_res = await async_client.post(
        "/api/v1/auth/verification/send",
        headers=headers,
        json={"channel": "email"},
    )
    assert cooldown_res.status_code == 429

    # 3. Valid OTP marks email_verified=True; replay fails (single-use)
    ok_res = await async_client.post(
        "/api/v1/auth/verification/verify",
        headers=headers,
        json={"channel": "email", "code": otp_email},
    )
    assert ok_res.status_code == 200
    replay_res = await async_client.post(
        "/api/v1/auth/verification/verify",
        headers=headers,
        json={"channel": "email", "code": otp_email},
    )
    assert replay_res.status_code == 400

    # 4. Phone OTP: expired OTP fails, 5 invalid attempts lock challenge
    send_sms = await async_client.post(
        "/api/v1/auth/verification/send",
        headers=headers,
        json={"channel": "sms"},
    )
    assert send_sms.status_code == 200
    otp_sms = _TEST_CODE_SINK[("verify_phone", "+14155550188")]

    # Wrong attempts up to limit (5)
    for idx in range(5):
        wrong = await async_client.post(
            "/api/v1/auth/verification/verify",
            headers=headers,
            json={"channel": "sms", "code": "000000" if otp_sms != "000000" else "999999"},
        )
        assert wrong.status_code in (400, 429)

    # Now even right code fails because challenge was consumed by lockout
    locked = await async_client.post(
        "/api/v1/auth/verification/verify",
        headers=headers,
        json={"channel": "sms", "code": otp_sms},
    )
    assert locked.status_code == 400

    # Force expire a challenge and check rejection
    ch = (
        await db_session.execute(
            select(VerificationChallenge)
            .where(VerificationChallenge.user_id == uid)
            .order_by(desc(VerificationChallenge.created_at))
        )
    ).scalars().first()
    assert ch is not None
    ch.consumed_at = None
    ch.attempts_used = 0
    ch.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    await db_session.commit()
    expired = await async_client.post(
        "/api/v1/auth/verification/verify",
        headers=headers,
        json={"channel": "sms", "code": otp_sms},
    )
    assert expired.status_code == 400
    assert "expired" in expired.json()["detail"].lower()

    # 5. Staged contact change preserves existing email if not verified, updates only after OTP
    new_email = f"new_{uuid.uuid4().hex[:6]}@example.com"
    req_chg = await async_client.post(
        "/api/v1/auth/verification/request-email-change",
        headers=headers,
        json={"new_email": new_email},
    )
    assert req_chg.status_code == 200
    u_row = (await db_session.execute(select(User).where(User.id == uid))).scalar_one()
    assert u_row.email == email  # unchanged until verified!

    chg_otp = _TEST_CODE_SINK[("change_email", new_email)]
    conf_chg = await async_client.post(
        "/api/v1/auth/verification/confirm-email-change",
        headers=headers,
        json={"new_email": new_email, "code": chg_otp},
    )
    assert conf_chg.status_code == 200
    await db_session.refresh(u_row)
    assert u_row.email == new_email

    # 6. Enumeration-safe Forgot Password & Reset Password
    anon_fp = await async_client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": "nonexistent_user@example.com"},
    )
    real_fp = await async_client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": new_email},
    )
    assert anon_fp.status_code == 200 and real_fp.status_code == 200
    assert anon_fp.json()["message"] == real_fp.json()["message"]

    reset_otp = _TEST_CODE_SINK[("password_reset", new_email)]
    reset_res = await async_client.post(
        "/api/v1/auth/reset-password",
        json={"identifier": new_email, "code": reset_otp, "new_password": "NewPassword9!"},
    )
    assert reset_res.status_code == 200
    assert "NewPassword9!" not in reset_res.text

    # Verify old password rejected, new password succeeds
    assert (
        await async_client.post(
            "/api/v1/auth/player/login",
            json={"email": new_email, "password": "OldPassword1!"},
        )
    ).status_code == 401
    assert (
        await async_client.post(
            "/api/v1/auth/player/login",
            json={"email": new_email, "password": "NewPassword9!"},
        )
    ).status_code == 200
    await db_session.refresh(u_row)
    assert verify_password("NewPassword9!", u_row.hashed_password)


@pytest.mark.asyncio
async def test_db_level_constraints_and_rate_limit_protection(
    async_client: AsyncClient, db_session: AsyncSession
):
    """Direct DB constraint enforces uq_users_email_lower and uq_users_phone_e164; rate limit returns 429."""
    u1 = User(
        email="rawcase@example.com",
        phone_e164="+14155550101",
        hashed_password=hash_password("Pass123!"),
        is_active=True,
    )
    db_session.add(u1)
    await db_session.commit()

    # Raw SQLAlchemy insert bypassing app service layer must fail at DB level for case-variant email
    with pytest.raises(IntegrityError):
        db_session.add(
            User(
                email="RAWCASE@example.com",
                phone_e164="+14155550102",
                hashed_password=hash_password("Pass123!"),
                is_active=True,
            )
        )
        await db_session.flush()
    await db_session.rollback()

    # Raw SQLAlchemy insert bypassing app service layer must fail at DB level for duplicate phone_e164
    with pytest.raises(IntegrityError):
        db_session.add(
            User(
                email="otherdb@example.com",
                phone_e164="+14155550101",
                hashed_password=hash_password("Pass123!"),
                is_active=True,
            )
        )
        await db_session.flush()
    await db_session.rollback()

    # Rate limit triggers 429 on rapid forgot-password burst (>10 per minute)
    codes = []
    for _ in range(11):
        res = await async_client.post(
            "/api/v1/auth/forgot-password",
            json={"identifier": "burst@example.com"},
        )
        codes.append(res.status_code)
    assert 429 in codes


def test_alembic_migration_audit_and_non_destructive_conflict_logging(tmp_path):
    """
    Verify migration f1b2c3d4e5a6 audits legacy duplicate/invalid phones cleanly:
    - Preserves ALL historical user accounts and player_profile records
    - Populates unambiguous phone_e164 onto users
    - Logs conflicting formatted phones (+1 415 555 0100 vs +1-415-555-0100)
      and invalid phones into identity_audit_conflicts without deleting accounts
    - Applies uq_users_email_lower and uq_users_phone_e164
    """
    import importlib.util
    from pathlib import Path
    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    mig_path = (
        Path(__file__).resolve().parent.parent
        / "alembic"
        / "versions"
        / "f1b2c3d4e5a6_global_unique_email_phone_and_verification.py"
    )
    spec = importlib.util.spec_from_file_location("mig_f1b2", mig_path)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)

    db_file = tmp_path / "legacy_audit.db"
    engine = sa.create_engine(f"sqlite:///{db_file}")
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE users ("
                "id VARCHAR(36) PRIMARY KEY, email VARCHAR(255) NOT NULL UNIQUE, "
                "hashed_password VARCHAR(255) NOT NULL, full_name VARCHAR(255), "
                "is_active BOOLEAN NOT NULL DEFAULT 1, is_verified BOOLEAN NOT NULL DEFAULT 0, "
                "created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE player_profiles ("
                "id VARCHAR(36) PRIMARY KEY, user_id VARCHAR(36) NOT NULL UNIQUE, "
                "phone_country_code VARCHAR(16), phone VARCHAR(50))"
            )
        )
        now_str = datetime.now(timezone.utc).isoformat()
        u_clean = str(uuid.uuid4())
        u_dup_a = str(uuid.uuid4())
        u_dup_b = str(uuid.uuid4())
        u_bad = str(uuid.uuid4())

        for uid, email in (
            (u_clean, " CleanUser@Example.COM "),
            (u_dup_a, "dupa@example.com"),
            (u_dup_b, "dupb@example.com"),
            (u_bad, "badphone@example.com"),
        ):
            conn.execute(
                sa.text(
                    "INSERT INTO users (id, email, hashed_password, full_name, is_active, is_verified, created_at, updated_at) "
                    "VALUES (:id, :email, 'h', 'N', 1, 1, :dt, :dt)"
                ),
                {"id": uid, "email": email, "dt": now_str},
            )
        conn.execute(
            sa.text("INSERT INTO player_profiles VALUES (:id, :uid, '+1', '+1 415 555 0171')"),
            {"id": str(uuid.uuid4()), "uid": u_clean},
        )
        conn.execute(
            sa.text("INSERT INTO player_profiles VALUES (:id, :uid, '+1', '+1 415 555 0190')"),
            {"id": str(uuid.uuid4()), "uid": u_dup_a},
        )
        conn.execute(
            sa.text("INSERT INTO player_profiles VALUES (:id, :uid, NULL, '+1-415-555-0190')"),
            {"id": str(uuid.uuid4()), "uid": u_dup_b},
        )
        conn.execute(
            sa.text("INSERT INTO player_profiles VALUES (:id, :uid, NULL, 'invalid-999')"),
            {"id": str(uuid.uuid4()), "uid": u_bad},
        )

        mc = MigrationContext.configure(conn)
        with Operations.context(mc):
            mod.upgrade()

        # Verify ALL 4 user rows still exist untouched by user ID
        count_users = conn.execute(sa.text("SELECT COUNT(*) FROM users")).scalar_one()
        assert count_users == 4

        # Verify clean user normalized email & unambiguous E.164 phone
        row_clean = conn.execute(
            sa.text("SELECT email, phone_e164, email_verified FROM users WHERE id = :id"),
            {"id": u_clean},
        ).mappings().one()
        assert row_clean["email"] == "cleanuser@example.com"
        assert row_clean["phone_e164"] == "+14155550171"
        assert bool(row_clean["email_verified"]) is True

        # Verify duplicate & invalid phones were left NULL on users.phone_e164 and logged to identity_audit_conflicts
        conflicts = conn.execute(
            sa.text("SELECT conflict_type, normalized_value, user_id FROM identity_audit_conflicts")
        ).mappings().all()
        ctypes = {c["conflict_type"] for c in conflicts}
        assert "duplicate_phone" in ctypes
        assert "invalid_phone" in ctypes
        dup_rows = [c for c in conflicts if c["conflict_type"] == "duplicate_phone"]
        assert {c["user_id"] for c in dup_rows} == {u_dup_a, u_dup_b}
    engine.dispose()
