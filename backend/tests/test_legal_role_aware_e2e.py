"""
End-to-End Tests: Centralized Role-Aware Legal Documents, Acceptance Scoping,
Versioned Renewal, Authorization Enforcement, WebSocket Sync, and Migration Verification.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from unittest.mock import AsyncMock, patch
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.events import EventType
from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.legal_and_help import (
    DocumentVersionStatus,
    LegalAcceptance,
    LegalDocument,
    LegalDocumentType,
    LegalDocumentVersion,
)
from app.models.user import User
from app.services.legal_and_help_service import LegalAndHelpService
from tests.conftest import make_auth_header


async def _create_user(
    db: AsyncSession,
    email: str,
    full_name: str = "Test User",
    registration_source: str | None = None,
) -> User:
    u = User(
        id=uuid.uuid4(),
        email=email.lower().strip(),
        hashed_password=hash_password("TestPass123!"),
        full_name=full_name,
        is_active=True,
        is_verified=True,
        email_verified=True,
        is_registered_account=True,
        registration_source=registration_source,
    )
    db.add(u)
    await db.flush()
    return u


async def _create_club(db: AsyncSession, name: str, slug: str) -> Club:
    c = Club(
        id=uuid.uuid4(),
        name=name,
        slug=slug,
        is_active=True,
        timezone="UTC",
    )
    db.add(c)
    await db.flush()
    return c


async def _add_club_staff(
    db: AsyncSession,
    user: User,
    club: Club,
    role: ClubRole,
) -> ClubMembership:
    m = ClubMembership(
        id=uuid.uuid4(),
        user_id=user.id,
        club_id=club.id,
        role=role,
        is_active=True,
    )
    db.add(m)
    await db.flush()
    return m


def _doc_types(pending_resp_json: dict) -> set[str]:
    return {item["document_type"] for item in pending_resp_json.get("pending_documents", [])}


@pytest.mark.asyncio
async def test_player_role_receives_only_player_terms_and_privacy(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    await LegalAndHelpService(db_session).seed_defaults_if_empty()
    player = await _create_user(db_session, "player.legal@example.com", "Player One", "player_registration")
    await db_session.commit()

    headers = make_auth_header(player)

    pending_resp = await async_client.get("/api/v1/legal/pending-acceptances", headers=headers)
    assert pending_resp.status_code == 200
    data = pending_resp.json()
    assert data["has_pending"] is True
    assert data["resolved_role"] == "player"
    assert _doc_types(data) == {"player_terms", "player_privacy"}

    # Applicable endpoint also excludes club docs
    app_resp = await async_client.get("/api/v1/legal/applicable-documents", headers=headers)
    assert app_resp.status_code == 200
    assert {d["document_type"] for d in app_resp.json()} == {"player_terms", "player_privacy"}

    # Cannot accept club_agreement or club_terms as a Player
    spoof_resp = await async_client.post(
        "/api/v1/legal/acceptances",
        json={"document_type": "club_agreement", "source": "player_web"},
        headers=headers,
    )
    assert spoof_resp.status_code == 403

    # Direct API call to protected endpoint blocked before legal acceptance
    blocked_resp = await async_client.patch(
        "/api/v1/player/profile",
        json={"bio": "Should be blocked until accepted"},
        headers=headers,
    )
    assert blocked_resp.status_code == 403
    assert blocked_resp.json()["detail"]["code"] == "legal_acceptance_required"

    # Reading full documents and accepting them succeeds
    for item in data["pending_documents"]:
        doc_read = await async_client.get(f"/api/v1/legal/documents/{item['document_type']}")
        assert doc_read.status_code == 200
        acc = await async_client.post(
            "/api/v1/legal/acceptances",
            json={
                "document_type": item["document_type"],
                "version_id": item["version_id"],
                "source": "player_onboarding",
            },
            headers=headers,
        )
        assert acc.status_code == 201
        assert acc.json()["accepted_role"] == "player"

    after_pending = await async_client.get("/api/v1/legal/pending-acceptances", headers=headers)
    assert after_pending.status_code == 200
    assert after_pending.json()["has_pending"] is False
    assert after_pending.json()["pending_documents"] == []


@pytest.mark.asyncio
async def test_club_owner_never_receives_player_terms_and_is_club_scoped(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    await LegalAndHelpService(db_session).seed_defaults_if_empty()
    owner = await _create_user(db_session, "owner.legal@example.com", "Club Owner", "club_application")
    club_a = await _create_club(db_session, "Apex Pickleball Club", "apex-pickleball")
    club_b = await _create_club(db_session, "Summit Courts", "summit-courts")
    await _add_club_staff(db_session, owner, club_a, ClubRole.CLUB_OWNER)
    await db_session.commit()

    headers = make_auth_header(owner)

    # Check both without club_id (fresh login) and with club_id
    for url in (
        "/api/v1/legal/pending-acceptances",
        f"/api/v1/legal/pending-acceptances?club_id={club_a.id}",
    ):
        resp = await async_client.get(url, headers=headers)
        assert resp.status_code == 200
        data = resp.json()
        assert data["resolved_role"] == "club_owner"
        doc_types = _doc_types(data)
        assert "player_terms" not in doc_types
        assert doc_types == {"club_terms", "club_agreement", "club_privacy"}

        agreement_item = next(
            d for d in data["pending_documents"] if d["document_type"] == "club_agreement"
        )
        assert agreement_item["club_id"] == str(club_a.id)
        assert agreement_item["club_name"] == "Apex Pickleball Club"
        assert agreement_item["requires_club_scope"] is True

    # Protected club mutation is blocked before accepting club agreements
    blocked_court = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/courts",
        json={"name": "Court 1", "surface_type": "acrylic", "is_indoor": False},
        headers=headers,
    )
    assert blocked_court.status_code == 403
    assert blocked_court.json()["detail"]["code"] == "legal_acceptance_required"

    # Accept all 3 Club Owner documents (using club_id for club_agreement)
    pending = (await async_client.get("/api/v1/legal/pending-acceptances", headers=headers)).json()
    for item in pending["pending_documents"]:
        acc = await async_client.post(
            "/api/v1/legal/acceptances",
            json={
                "document_type": item["document_type"],
                "version_id": item["version_id"],
                "club_id": item.get("club_id"),
                "source": "club_onboarding",
            },
            headers=headers,
        )
        assert acc.status_code == 201
        assert acc.json()["accepted_role"] == "club_owner"

    assert (await async_client.get("/api/v1/legal/pending-acceptances", headers=headers)).json()["has_pending"] is False

    # Now add ownership of Club B: only club_agreement for Club B is required, NOT global docs again
    await _add_club_staff(db_session, owner, club_b, ClubRole.CLUB_OWNER)
    await db_session.commit()

    resp_b = await async_client.get(
        f"/api/v1/legal/pending-acceptances?club_id={club_b.id}",
        headers=headers,
    )
    assert resp_b.status_code == 200
    data_b = resp_b.json()
    assert _doc_types(data_b) == {"club_agreement"}
    assert data_b["pending_documents"][0]["club_id"] == str(club_b.id)
    assert data_b["pending_documents"][0]["club_name"] == "Summit Courts"

    # Accept Club B agreement and verify independent Club A & Club B acceptance rows
    acc_b = await async_client.post(
        "/api/v1/legal/acceptances",
        json={
            "document_type": "club_agreement",
            "version_id": data_b["pending_documents"][0]["version_id"],
            "club_id": str(club_b.id),
            "source": "club_onboarding",
        },
        headers=headers,
    )
    assert acc_b.status_code == 201

    my_acc = (await async_client.get("/api/v1/legal/my-acceptances", headers=headers)).json()
    club_agreements = [a for a in my_acc if a["document_type"] == "club_agreement"]
    assert {a["club_id"] for a in club_agreements} == {str(club_a.id), str(club_b.id)}


@pytest.mark.asyncio
async def test_club_manager_and_tournament_director_exclude_player_terms_and_owner_agreement(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    await LegalAndHelpService(db_session).seed_defaults_if_empty()
    club = await _create_club(db_session, "Metro Pickle", "metro-pickle")
    manager = await _create_user(db_session, "manager.legal@example.com", "Club Manager", "club_staff")
    director = await _create_user(db_session, "td.legal@example.com", "Tournament Director", "club_staff")
    await _add_club_staff(db_session, manager, club, ClubRole.CLUB_MANAGER)
    await _add_club_staff(db_session, director, club, ClubRole.TOURNAMENT_DIRECTOR)
    await db_session.commit()

    for user_obj, expected_role in ((manager, "club_manager"), (director, "tournament_director")):
        headers = make_auth_header(user_obj)
        resp = await async_client.get("/api/v1/legal/pending-acceptances", headers=headers)
        assert resp.status_code == 200
        data = resp.json()
        assert data["resolved_role"] == expected_role
        assert _doc_types(data) == {"club_terms", "club_privacy"}
        assert "player_terms" not in _doc_types(data)
        assert "club_agreement" not in _doc_types(data)

        # Accepting owner agreement must be forbidden for manager / director
        forbidden = await async_client.post(
            "/api/v1/legal/acceptances",
            json={
                "document_type": "club_agreement",
                "club_id": str(club.id),
                "source": "staff_portal",
            },
            headers=headers,
        )
        assert forbidden.status_code == 403


@pytest.mark.asyncio
async def test_platform_admin_receives_only_privacy_and_configured_admin_docs(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    await LegalAndHelpService(db_session).seed_defaults_if_empty()
    settings = get_settings()
    admin_email = settings.PLATFORM_OWNER_EMAILS[0]
    admin_user = await _create_user(db_session, admin_email, "Platform Owner")
    player_user = await _create_user(db_session, "ordinary.player@example.com", "Ordinary Player", "player_registration")
    await db_session.commit()

    admin_headers = make_auth_header(admin_user)
    player_headers = make_auth_header(player_user)

    resp = await async_client.get("/api/v1/legal/pending-acceptances", headers=admin_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["resolved_role"] == "platform_admin"
    assert _doc_types(data) == set()
    assert "player_terms" not in _doc_types(data)
    assert "club_terms" not in _doc_types(data)
    assert "club_agreement" not in _doc_types(data)

    # Admin capabilities must never be locked out even before accepting documents
    admin_docs = await async_client.get("/api/v1/platform/legal/documents", headers=admin_headers)
    assert admin_docs.status_code == 200
    assert len(admin_docs.json()) == 5

    # Configure a Platform Admin specific legal document explicitly
    create_doc_resp = await async_client.post(
        "/api/v1/platform/legal/documents",
        json={
            "document_type": "admin_code_of_conduct",
            "title": "Platform Administrator Code of Conduct",
            "target_audience": "platform_admin",
            "applicable_roles": ["platform_admin"],
            "is_mandatory": True,
            "requires_club_scope": False,
        },
        headers=admin_headers,
    )
    assert create_doc_resp.status_code == 201
    new_doc_id = create_doc_resp.json()["id"]

    ver_resp = await async_client.post(
        f"/api/v1/platform/legal/documents/{new_doc_id}/versions",
        json={
            "version": "1.0",
            "title": "Platform Administrator Code of Conduct",
            "content": "# Platform Administrator Code of Conduct\nAll admin operations are audited.",
            "requires_renewed_acceptance": True,
        },
        headers=admin_headers,
    )
    assert ver_resp.status_code == 201
    pub_resp = await async_client.post(
        f"/api/v1/platform/legal/versions/{ver_resp.json()['id']}/publish",
        json={"requires_renewed_acceptance": True},
        headers=admin_headers,
    )
    assert pub_resp.status_code == 200

    # Platform admin sees only the newly configured admin doc; player sees player_terms & player_privacy
    admin_pending_after = await async_client.get("/api/v1/legal/pending-acceptances", headers=admin_headers)
    assert _doc_types(admin_pending_after.json()) == {"admin_code_of_conduct"}

    player_pending_after = await async_client.get("/api/v1/legal/pending-acceptances", headers=player_headers)
    assert _doc_types(player_pending_after.json()) == {"player_terms", "player_privacy"}
    assert "admin_code_of_conduct" not in _doc_types(player_pending_after.json())


@pytest.mark.asyncio
async def test_version_renewal_effective_dates_and_ws_events_isolated_by_role(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    await LegalAndHelpService(db_session).seed_defaults_if_empty()
    settings = get_settings()
    admin_user = await _create_user(db_session, settings.PLATFORM_OWNER_EMAILS[0], "Platform Admin")
    player = await _create_user(db_session, "v2.player@example.com", "Player V2", "player_registration")
    owner = await _create_user(db_session, "v2.owner@example.com", "Owner V2", "club_application")
    club = await _create_club(db_session, "Harbor Pickleball", "harbor-pickle")
    await _add_club_staff(db_session, owner, club, ClubRole.CLUB_OWNER)
    await db_session.commit()

    # Accept all initial v1.0 documents for player and owner
    for u in (player, owner):
        h = make_auth_header(u)
        pending = (await async_client.get("/api/v1/legal/pending-acceptances", headers=h)).json()
        for item in pending["pending_documents"]:
            r = await async_client.post(
                "/api/v1/legal/acceptances",
                json={
                    "document_type": item["document_type"],
                    "version_id": item["version_id"],
                    "club_id": item.get("club_id"),
                },
                headers=h,
            )
            assert r.status_code == 201

    admin_headers = make_auth_header(admin_user)
    player_headers = make_auth_header(player)
    owner_headers = make_auth_header(owner)

    club_terms_doc = (
        await async_client.get("/api/v1/platform/legal/documents/by-type/club_terms", headers=admin_headers)
    ).json()

    # 1. Draft v1.1 should NOT trigger pending acceptances
    draft_resp = await async_client.post(
        f"/api/v1/platform/legal/documents/{club_terms_doc['id']}/versions",
        json={
            "version": "1.1",
            "title": "Club & Facility Terms of Service",
            "content": "# Club Terms 1.1\nUpdated liability and facility rules for clubs.",
            "requires_renewed_acceptance": True,
            "change_summary": "Updated club liability rules.",
        },
        headers=admin_headers,
    )
    assert draft_resp.status_code == 201
    draft_ver_id = draft_resp.json()["id"]
    assert (await async_client.get("/api/v1/legal/pending-acceptances", headers=owner_headers)).json()["has_pending"] is False

    # 2. Publishing with future effective_date should NOT trigger immediate pending acceptances
    future_date = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
    pub_future = await async_client.post(
        f"/api/v1/platform/legal/versions/{draft_ver_id}/publish",
        json={"effective_date": future_date, "requires_renewed_acceptance": True},
        headers=admin_headers,
    )
    assert pub_future.status_code == 200
    assert (await async_client.get("/api/v1/legal/pending-acceptances", headers=owner_headers)).json()["has_pending"] is False

    # 3. Publish v1.2 effective now -> emits WS event and prompts ONLY Club roles, NOT Player
    v12_draft = await async_client.post(
        f"/api/v1/platform/legal/documents/{club_terms_doc['id']}/versions",
        json={
            "version": "1.2",
            "title": "Club & Facility Terms of Service",
            "content": "# Club Terms 1.2\nImmediate effective club terms update.",
            "requires_renewed_acceptance": True,
            "change_summary": "Immediate club update.",
        },
        headers=admin_headers,
    )
    assert v12_draft.status_code == 201
    v12_id = v12_draft.json()["id"]

    with patch("app.services.legal_and_help_service.dispatch_event", new_callable=AsyncMock) as mock_ws:
        pub_now = await async_client.post(
            f"/api/v1/platform/legal/versions/{v12_id}/publish",
            json={"effective_date": datetime.now(timezone.utc).isoformat(), "requires_renewed_acceptance": True},
            headers=admin_headers,
        )
        assert pub_now.status_code == 200
        assert mock_ws.await_count >= 1
        assert mock_ws.await_args_list[0].args[0] == EventType.LEGAL_DOCUMENT_PUBLISHED

    owner_pending_v12 = (await async_client.get("/api/v1/legal/pending-acceptances", headers=owner_headers)).json()
    assert _doc_types(owner_pending_v12) == {"club_terms"}
    assert owner_pending_v12["pending_documents"][0]["version"] == "1.2"
    assert owner_pending_v12["pending_documents"][0]["requires_renewed_acceptance"] is True

    player_pending_v12 = (await async_client.get("/api/v1/legal/pending-acceptances", headers=player_headers)).json()
    assert player_pending_v12["has_pending"] is False

    # 4. Accepting v1.2 emits WS event to user, preserves v1.0 audit record, and is idempotent
    with patch("app.services.legal_and_help_service.dispatch_event", new_callable=AsyncMock) as mock_ws_acc:
        acc_v12 = await async_client.post(
            "/api/v1/legal/acceptances",
            json={"document_type": "club_terms", "version_id": v12_id, "source": "renewed_acceptance_modal"},
            headers=owner_headers,
        )
        assert acc_v12.status_code == 201
        assert mock_ws_acc.await_count >= 1
        assert mock_ws_acc.await_args_list[0].args[0] == EventType.LEGAL_ACCEPTANCE_UPDATED

        # Second repeat acceptance returns existing row cleanly without duplicate
        acc_v12_dup = await async_client.post(
            "/api/v1/legal/acceptances",
            json={"document_type": "club_terms", "version_id": v12_id, "source": "renewed_acceptance_modal"},
            headers=owner_headers,
        )
        assert acc_v12_dup.status_code == 201
        assert acc_v12_dup.json()["id"] == acc_v12.json()["id"]

    history = (await async_client.get("/api/v1/legal/my-acceptances", headers=owner_headers)).json()
    club_terms_versions = [a["document_version"] for a in history if a["document_type"] == "club_terms"]
    assert set(club_terms_versions) == {"1.0", "1.2"}


@pytest.mark.asyncio
async def test_club_application_approval_first_login_shows_club_owner_docs_only(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    """
    Reproduces and verifies fix for the reported production bug:
    Newly registered Club Owner logs in after club application approval ->
    must receive Club Terms, Club/Facility Operating Agreement, and Privacy Policy ONLY
    (never Player Terms of Service), even though approval provisions a PlayerProfile.
    """
    await LegalAndHelpService(db_session).seed_defaults_if_empty()
    settings = get_settings()
    admin_user = await _create_user(db_session, settings.PLATFORM_OWNER_EMAILS[0], "Platform Admin")
    await db_session.commit()

    submit_resp = await async_client.post(
        "/api/v1/club-applications",
        json={
            "applicant_name": "Alex Founder",
            "applicant_email": "alex.founder@newclub.example.com",
            "applicant_password": "ClubOwnerPass123!",
            "club_name": "Desert Palms Pickleball",
            "slug": f"desert-palms-{uuid.uuid4().hex[:6]}",
            "city": "Scottsdale",
            "state": "AZ",
        },
    )
    assert submit_resp.status_code == 201, submit_resp.text
    app_id = submit_resp.json()["id"]

    approve_resp = await async_client.post(
        f"/api/v1/platform/club-applications/{app_id}/approve",
        headers=make_auth_header(admin_user),
    )
    assert approve_resp.status_code == 200, approve_resp.text
    approved_club_id = approve_resp.json()["club_id"]
    assert approved_club_id

    login_resp = await async_client.post(
        "/api/v1/auth/login",
        json={
            "email": "alex.founder@newclub.example.com",
            "password": "ClubOwnerPass123!",
        },
    )
    assert login_resp.status_code == 200, login_resp.text
    token = login_resp.json()["access_token"]
    owner_headers = {"Authorization": f"Bearer {token}"}

    pending_resp = await async_client.get(
        f"/api/v1/legal/pending-acceptances?club_id={approved_club_id}",
        headers=owner_headers,
    )
    assert pending_resp.status_code == 200
    data = pending_resp.json()
    assert data["resolved_role"] == "club_owner"
    assert _doc_types(data) == {"club_terms", "club_agreement", "club_privacy"}
    assert "player_terms" not in _doc_types(data)


@pytest.mark.asyncio
async def test_alembic_migration_l5f6a7b8c9d0_idempotent_and_backfills_metadata(tmp_path):
    """Verify migration l5f6a7b8c9d0 adds columns, backfills role metadata, deduplicates, and is idempotent."""
    import importlib.util
    from pathlib import Path
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    import sqlalchemy as sa

    db_file = tmp_path / "legal_mig_test.db"
    engine = sa.create_engine(f"sqlite:///{db_file}")

    mig_path = (
        Path(__file__).resolve().parent.parent
        / "alembic"
        / "versions"
        / "l5f6a7b8c9d0_role_aware_legal_documents_and_acceptances.py"
    )
    spec = importlib.util.spec_from_file_location("l5f6a7b8c9d0", mig_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    with engine.begin() as conn:
        # Simulate pre-l5f6a7b8c9d0 minimal tables & rows
        conn.execute(sa.text("CREATE TABLE users (id VARCHAR(36) PRIMARY KEY)"))
        conn.execute(sa.text("CREATE TABLE clubs (id VARCHAR(36) PRIMARY KEY)"))
        conn.execute(
            sa.text(
                "CREATE TABLE legal_documents ("
                "id VARCHAR(36) PRIMARY KEY, "
                "document_type VARCHAR(50) NOT NULL UNIQUE, "
                "title VARCHAR(255) NOT NULL, "
                "target_audience VARCHAR(50) NOT NULL)"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE legal_document_versions ("
                "id VARCHAR(36) PRIMARY KEY, "
                "document_id VARCHAR(36) NOT NULL, "
                "version VARCHAR(20) NOT NULL)"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE legal_acceptances ("
                "id VARCHAR(36) PRIMARY KEY, "
                "user_id VARCHAR(36) NOT NULL, "
                "document_id VARCHAR(36) NOT NULL, "
                "version_id VARCHAR(36) NOT NULL, "
                "document_type VARCHAR(50) NOT NULL, "
                "document_version VARCHAR(20) NOT NULL, "
                "club_id VARCHAR(36), "
                "source VARCHAR(50) NOT NULL, "
                "accepted_at DATETIME NOT NULL)"
            )
        )

        uid = str(uuid.uuid4())
        ver_id = str(uuid.uuid4())
        doc_ids = {
            dt: str(uuid.uuid4())
            for dt in ("player_terms", "club_terms", "privacy_policy", "club_agreement")
        }
        for dt, did in doc_ids.items():
            conn.execute(
                sa.text(
                    "INSERT INTO legal_documents (id, document_type, title, target_audience) "
                    "VALUES (:id, :dt, :title, 'all')"
                ),
                {"id": did, "dt": dt, "title": dt},
            )
        conn.execute(
            sa.text(
                "INSERT INTO legal_document_versions (id, document_id, version) "
                "VALUES (:vid, :did, '1.0')"
            ),
            {"vid": ver_id, "did": doc_ids["player_terms"]},
        )
        # Insert duplicate acceptance rows for the same user/doc/version/global scope
        now_iso = datetime.now(timezone.utc).isoformat()
        for _ in range(2):
            conn.execute(
                sa.text(
                    "INSERT INTO legal_acceptances "
                    "(id, user_id, document_id, version_id, document_type, document_version, club_id, source, accepted_at) "
                    "VALUES (:id, :uid, :did, :vid, 'player_terms', '1.0', NULL, 'player_registration', :ts)"
                ),
                {"id": str(uuid.uuid4()), "uid": uid, "did": doc_ids["player_terms"], "vid": ver_id, "ts": now_iso},
            )

        def run_with_ctx(fn):
            ctx = MigrationContext.configure(conn)
            with Operations.context(ctx):
                fn()

        run_with_ctx(mod.upgrade)
        # Second upgrade invocation must remain idempotent
        run_with_ctx(mod.upgrade)

        rows = conn.execute(
            sa.text(
                "SELECT document_type, applicable_roles, is_mandatory, requires_club_scope "
                "FROM legal_documents"
            )
        ).mappings().all()
        by_type = {r["document_type"]: r for r in rows}
        assert json.loads(by_type["player_terms"]["applicable_roles"]) == ["player"]
        assert json.loads(by_type["club_agreement"]["applicable_roles"]) == ["club_owner"]
        assert bool(by_type["club_agreement"]["requires_club_scope"]) is True
        assert "club_manager" in json.loads(by_type["club_terms"]["applicable_roles"])
        assert "platform_admin" in json.loads(by_type["privacy_policy"]["applicable_roles"])

        acc_count = conn.execute(sa.text("SELECT COUNT(1) FROM legal_acceptances")).scalar()
        assert acc_count == 1
        acc_role = conn.execute(sa.text("SELECT accepted_role FROM legal_acceptances")).scalar()
        assert acc_role == "player"

        insp = sa.inspect(conn)
        idx_names = {ix["name"] for ix in insp.get_indexes("legal_acceptances")}
        assert "uq_legal_acceptance_global_user_version" in idx_names
        assert "uq_legal_acceptance_club_user_version" in idx_names

        run_with_ctx(mod.downgrade)
        run_with_ctx(mod.upgrade)
    engine.dispose()


@pytest.mark.asyncio
async def test_alembic_migration_w5d6e7f8a9b0_splits_privacy_policy_and_preserves_history(tmp_path):
    """Verify migration w5d6e7f8a9b0 splits privacy_policy into player_privacy and club_privacy without losing versions or acceptances."""
    import importlib.util
    from pathlib import Path
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    import sqlalchemy as sa

    db_file = tmp_path / "legal_privacy_split.db"
    engine = sa.create_engine(f"sqlite:///{db_file}")

    mig_path = (
        Path(__file__).resolve().parent.parent
        / "alembic"
        / "versions"
        / "w5d6e7f8a9b0_split_player_and_club_privacy_policies.py"
    )
    spec = importlib.util.spec_from_file_location("w5d6e7f8a9b0", mig_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE legal_documents ("
                "id VARCHAR(36) PRIMARY KEY, "
                "document_type VARCHAR(50) UNIQUE NOT NULL, "
                "title VARCHAR(255) NOT NULL, "
                "target_audience VARCHAR(20) NOT NULL, "
                "applicable_roles TEXT, "
                "is_mandatory BOOLEAN NOT NULL DEFAULT 1, "
                "requires_club_scope BOOLEAN NOT NULL DEFAULT 0, "
                "created_at DATETIME NOT NULL, "
                "updated_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE legal_document_versions ("
                "id VARCHAR(36) PRIMARY KEY, "
                "document_id VARCHAR(36) NOT NULL, "
                "version VARCHAR(20) NOT NULL, "
                "title VARCHAR(255) NOT NULL, "
                "content TEXT NOT NULL, "
                "status VARCHAR(20) NOT NULL, "
                "effective_date DATETIME, "
                "published_at DATETIME, "
                "requires_renewed_acceptance BOOLEAN NOT NULL DEFAULT 0, "
                "change_summary TEXT, "
                "created_by_user_id VARCHAR(36), "
                "created_at DATETIME NOT NULL, "
                "updated_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE legal_acceptances ("
                "id VARCHAR(36) PRIMARY KEY, "
                "user_id VARCHAR(36) NOT NULL, "
                "document_id VARCHAR(36) NOT NULL, "
                "version_id VARCHAR(36) NOT NULL, "
                "document_type VARCHAR(50) NOT NULL, "
                "document_version VARCHAR(20) NOT NULL, "
                "club_id VARCHAR(36), "
                "accepted_role VARCHAR(40) NOT NULL, "
                "source VARCHAR(50) NOT NULL, "
                "ip_address VARCHAR(64), "
                "user_agent VARCHAR(255), "
                "accepted_at DATETIME NOT NULL)"
            )
        )

        now_iso = datetime.now(timezone.utc).isoformat()
        legacy_id = str(uuid.uuid4())
        v1_id = str(uuid.uuid4())
        v2_id = str(uuid.uuid4())
        conn.execute(
            sa.text(
                "INSERT INTO legal_documents "
                "(id, document_type, title, target_audience, applicable_roles, is_mandatory, requires_club_scope, created_at, updated_at) "
                "VALUES (:id, 'privacy_policy', 'Privacy Policy', 'all', '[\"player\", \"club_owner\", \"platform_admin\"]', 1, 0, :ts, :ts)"
            ),
            {"id": legacy_id, "ts": now_iso},
        )
        conn.execute(
            sa.text(
                "INSERT INTO legal_document_versions "
                "(id, document_id, version, title, content, status, effective_date, published_at, requires_renewed_acceptance, change_summary, created_at, updated_at) "
                "VALUES (:id, :did, '1.0', 'Privacy Policy', '# Legacy Privacy v1.0', 'archived', :ts, :ts, 0, 'Initial v1', :ts, :ts)"
            ),
            {"id": v1_id, "did": legacy_id, "ts": now_iso},
        )
        conn.execute(
            sa.text(
                "INSERT INTO legal_document_versions "
                "(id, document_id, version, title, content, status, effective_date, published_at, requires_renewed_acceptance, change_summary, created_at, updated_at) "
                "VALUES (:id, :did, '1.1', 'Privacy Policy', '# Legacy Privacy v1.1', 'published', :ts, :ts, 1, 'Updated retention', :ts, :ts)"
            ),
            {"id": v2_id, "did": legacy_id, "ts": now_iso},
        )
        p_uid = str(uuid.uuid4())
        c_uid = str(uuid.uuid4())
        conn.execute(
            sa.text(
                "INSERT INTO legal_acceptances "
                "(id, user_id, document_id, version_id, document_type, document_version, club_id, accepted_role, source, accepted_at) "
                "VALUES (:id, :uid, :did, :vid, 'privacy_policy', '1.1', NULL, 'player', 'player_registration', :ts)"
            ),
            {"id": str(uuid.uuid4()), "uid": p_uid, "did": legacy_id, "vid": v2_id, "ts": now_iso},
        )
        conn.execute(
            sa.text(
                "INSERT INTO legal_acceptances "
                "(id, user_id, document_id, version_id, document_type, document_version, club_id, accepted_role, source, accepted_at) "
                "VALUES (:id, :uid, :did, :vid, 'privacy_policy', '1.1', NULL, 'club_owner', 'club_registration', :ts)"
            ),
            {"id": str(uuid.uuid4()), "uid": c_uid, "did": legacy_id, "vid": v2_id, "ts": now_iso},
        )

        def run_with_ctx(fn):
            ctx = MigrationContext.configure(conn)
            with Operations.context(ctx):
                fn()

        run_with_ctx(mod.upgrade)
        # Idempotent second upgrade
        run_with_ctx(mod.upgrade)

        docs = {
            r["document_type"]: r
            for r in conn.execute(sa.text("SELECT id, document_type, title, target_audience, applicable_roles FROM legal_documents")).mappings().all()
        }
        assert "player_privacy" in docs
        assert "club_privacy" in docs
        assert json.loads(docs["player_privacy"]["applicable_roles"]) == ["player"]
        assert "club_owner" in json.loads(docs["club_privacy"]["applicable_roles"])

        for dt in ("player_privacy", "club_privacy"):
            vers = conn.execute(
                sa.text("SELECT version, status, change_summary FROM legal_document_versions WHERE document_id = :did ORDER BY version ASC"),
                {"did": docs[dt]["id"]},
            ).mappings().all()
            assert [(v["version"], v["status"]) for v in vers] == [("1.0", "archived"), ("1.1", "published")]

        p_acc = conn.execute(
            sa.text("SELECT COUNT(1) FROM legal_acceptances WHERE document_type = 'player_privacy' AND user_id = :uid"),
            {"uid": p_uid},
        ).scalar()
        c_acc = conn.execute(
            sa.text("SELECT COUNT(1) FROM legal_acceptances WHERE document_type = 'club_privacy' AND user_id = :uid"),
            {"uid": c_uid},
        ).scalar()
        assert p_acc == 1
        assert c_acc == 1

        run_with_ctx(mod.downgrade)
        run_with_ctx(mod.upgrade)
    engine.dispose()
