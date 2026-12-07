"""
Platform Admin Financial Privacy, Payments & Access Control Regression Suite.

Validates Scenario A architectural enforcement:
1. Platform Admin cannot retrieve individual or cross-club transaction records,
   amounts, references, player payment histories, gateway IDs, or financial totals
   via any /api/v1/platform/* endpoint, audit logs, query params, or WebSockets.
2. Multi-club tenant isolation: Club A owners/managers only access Club A's payments;
   Club B owners/managers cannot access Club A's payments or analytics/exports.
3. Multi-player isolation: Player A only accesses Player A's payments, receipts,
   checkouts, retries, cancellations, and audit logs — never Player B's.
4. Club role permissions: Club Owner & Club Manager have MANAGE_PAYMENTS; Tournament
   Director does not and receives 403.
5. Cashfree checkout, verification, webhook processing, failed/cancelled/expired/refund
   lifecycle flows remain fully functional without deleting any payment history.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.events import EventType, dispatch_event
from app.core.payment.gateway import ProviderOrderResponse
from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.membership import MembershipPlan, PlanDurationUnit, PlanStatus
from app.models.payment import Payment, PaymentMethod, PaymentPurpose, PaymentStatus
from app.models.platform_audit_log import PlatformAuditLog
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus, TournamentVisibility
from app.models.user import User
from app.services.payment_reconciliation import PaymentReconciliationService
from tests.conftest import make_auth_header


async def _make_user(db: AsyncSession, email: str, full_name: str) -> User:
    u = User(
        email=email.lower(),
        hashed_password=hash_password("SecurePass123!"),
        full_name=full_name,
        is_active=True,
        is_verified=True,
        is_registered_account=True,
    )
    db.add(u)
    await db.flush()
    return u


async def _make_club(db: AsyncSession, name: str, slug: str) -> Club:
    c = Club(name=name, slug=slug, is_active=True, timezone="America/Phoenix")
    db.add(c)
    await db.flush()
    return c


async def _add_staff(db: AsyncSession, user_id: uuid.UUID, club_id: uuid.UUID, role: ClubRole) -> None:
    db.add(ClubMembership(user_id=user_id, club_id=club_id, role=role, is_active=True))
    await db.flush()


async def _add_player_member(db: AsyncSession, user_id: uuid.UUID, club_id: uuid.UUID) -> None:
    db.add(
        ClubPlayerMembership(
            user_id=user_id,
            club_id=club_id,
            status=PlayerMembershipStatus.ACTIVE,
        )
    )
    await db.flush()


@pytest.mark.asyncio
async def test_platform_admin_blocked_from_all_payment_apis_and_leaks(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    """
    Verify General Platform Admin is strictly denied (403) on all retired payment/ledger
    APIs and that /overview, /clubs, /users, and /audit-logs expose zero financial records.
    """
    settings = get_settings()
    admin_email = next(iter(settings.PLATFORM_OWNER_EMAILS))
    admin = await _make_user(db_session, admin_email, "Platform Owner")
    owner_a = await _make_user(db_session, "ownera@privacy.test", "Owner A")
    player_a = await _make_user(db_session, "playera@privacy.test", "Player A")

    club_a = await _make_club(db_session, "Privacy Club A", f"priv-a-{uuid.uuid4().hex[:6]}")
    await _add_staff(db_session, owner_a.id, club_a.id, ClubRole.CLUB_OWNER)
    await _add_player_member(db_session, player_a.id, club_a.id)

    plan_a = MembershipPlan(
        club_id=club_a.id,
        name="Gold Annual",
        price=Decimal("200.00"),
        duration_unit=PlanDurationUnit.YEARLY,
        status=PlanStatus.ACTIVE,
        currency="USD",
    )
    db_session.add(plan_a)
    await db_session.flush()

    payment = Payment(
        reference="A2P-2026-990001",
        club_id=club_a.id,
        player_id=player_a.id,
        amount=Decimal("210.00"),
        currency="USD",
        status=PaymentStatus.SUCCEEDED,
        purpose=PaymentPurpose.MEMBERSHIP,
        payment_method=PaymentMethod.ONLINE,
        provider="cashfree",
        provider_order_id="order_cf_priv_secret_001",
        provider_payment_id="cf_pay_priv_secret_001",
        paid_at=datetime.now(timezone.utc),
    )
    db_session.add(payment)

    # Seed legacy payment audit entry in platform_audit_logs to confirm query-level filtering
    legacy_audit = PlatformAuditLog(
        id=uuid.uuid4(),
        created_at=datetime.now(timezone.utc),
        actor_id=admin.id,
        actor_email=admin.email,
        actor_name=admin.full_name,
        action="payment.reconciled",
        entity_type="payment",
        entity_id=str(payment.id),
        entity_name=payment.reference,
        outcome="success",
        details={"amount": "210.00"},
    )
    non_payment_audit = PlatformAuditLog(
        id=uuid.uuid4(),
        created_at=datetime.now(timezone.utc),
        actor_id=admin.id,
        actor_email=admin.email,
        actor_name=admin.full_name,
        action="club.suspended",
        entity_type="club",
        entity_id=str(club_a.id),
        entity_name=club_a.name,
        outcome="success",
    )
    db_session.add_all([legacy_audit, non_payment_audit])
    await db_session.commit()

    admin_hdr = make_auth_header(admin.id)

    # 1. All retired Platform Admin payment endpoints return 403 (401 if unauthenticated)
    retired_endpoints = [
        ("GET", "/api/v1/platform/payments"),
        ("GET", f"/api/v1/platform/payments?club_id={club_a.id}&search=order_cf"),
        ("GET", "/api/v1/platform/payments/summary"),
        ("GET", f"/api/v1/platform/payments/summary?club_id={club_a.id}"),
        ("POST", "/api/v1/platform/payments/reconcile-pending"),
        ("POST", f"/api/v1/platform/payments/{payment.id}/reconcile"),
        ("GET", f"/api/v1/platform/payments/{payment.id}/audit-logs"),
    ]
    for method, url in retired_endpoints:
        unauth = await async_client.request(method, url)
        assert unauth.status_code in (401, 403), f"{method} {url} unauth={unauth.status_code}"

        res = await async_client.request(method, url, headers=admin_hdr)
        assert res.status_code == 403, f"{method} {url} admin={res.status_code}"
        body = res.text
        assert payment.reference not in body
        assert "order_cf_priv_secret_001" not in body
        assert "210.00" not in body

    # 2. Platform Admin without club staff membership cannot hit Club Payment APIs
    for url in (
        f"/api/v1/clubs/{club_a.id}/payments",
        f"/api/v1/clubs/{club_a.id}/payments/summary",
        f"/api/v1/clubs/{club_a.id}/payments/{payment.id}",
        f"/api/v1/clubs/{club_a.id}/analytics/payments",
    ):
        r = await async_client.get(url, headers=admin_hdr)
        assert r.status_code == 403, f"Admin accessed club endpoint {url}: {r.status_code}"

    # 3. Platform Overview, Clubs, Users, Audit Logs must leak ZERO transaction info
    ov = await async_client.get("/api/v1/platform/overview", headers=admin_hdr)
    assert ov.status_code == 200
    ov_json = ov.json()
    assert "payments" not in ov_json
    assert "210.00" not in json.dumps(ov_json)

    clubs_res = await async_client.get("/api/v1/platform/clubs", headers=admin_hdr)
    assert clubs_res.status_code == 200
    clubs_dump = json.dumps(clubs_res.json())
    assert "210.00" not in clubs_dump
    assert payment.reference not in clubs_dump

    users_res = await async_client.get("/api/v1/platform/users", headers=admin_hdr)
    assert users_res.status_code == 200
    users_dump = json.dumps(users_res.json())
    assert "210.00" not in users_dump
    assert payment.reference not in users_dump

    audit_list = await async_client.get("/api/v1/platform/audit-logs", headers=admin_hdr)
    assert audit_list.status_code == 200
    audit_dump = json.dumps(audit_list.json())
    assert payment.reference not in audit_dump
    assert "payment.reconciled" not in audit_dump
    assert club_a.name in audit_dump

    # Searching specifically for the legacy payment ref returns 0 hits
    audit_search = await async_client.get(
        f"/api/v1/platform/audit-logs?search={payment.reference}",
        headers=admin_hdr,
    )
    assert audit_search.status_code == 200
    assert audit_search.json()["total"] == 0

    # Direct single-entry lookup for payment audit log returns 404
    audit_single = await async_client.get(
        f"/api/v1/platform/audit-logs/{legacy_audit.id}",
        headers=admin_hdr,
    )
    assert audit_single.status_code == 404

    # Confirm financial record in DB was preserved untouched
    db_payment = (await db_session.execute(select(Payment).where(Payment.id == payment.id))).scalar_one()
    assert db_payment.amount == Decimal("210.00")


@pytest.mark.asyncio
async def test_multi_club_and_multi_player_isolation_and_rbac(
    async_client: AsyncClient,
    db_session: AsyncSession,
):
    """
    Verify:
    - Club A owner/manager see only Club A payments and cannot access Club B.
    - Tournament Director receives 403 on club financial routes.
    - Player A sees only Player A payments and receives 403/404 when attempting
      to access Player B's payment/order/retry/cancel/audit endpoints.
    """
    owner_a = await _make_user(db_session, "ownera2@iso.test", "Owner Alpha")
    mgr_a = await _make_user(db_session, "mgra2@iso.test", "Manager Alpha")
    td_a = await _make_user(db_session, "tda2@iso.test", "TD Alpha")
    owner_b = await _make_user(db_session, "ownerb2@iso.test", "Owner Beta")
    player_a = await _make_user(db_session, "playera2@iso.test", "Player Alpha")
    player_b = await _make_user(db_session, "playerb2@iso.test", "Player Beta")

    club_a = await _make_club(db_session, "Club Alpha", f"alpha-{uuid.uuid4().hex[:6]}")
    club_b = await _make_club(db_session, "Club Beta", f"beta-{uuid.uuid4().hex[:6]}")

    await _add_staff(db_session, owner_a.id, club_a.id, ClubRole.CLUB_OWNER)
    await _add_staff(db_session, mgr_a.id, club_a.id, ClubRole.CLUB_MANAGER)
    await _add_staff(db_session, td_a.id, club_a.id, ClubRole.TOURNAMENT_DIRECTOR)
    await _add_staff(db_session, owner_b.id, club_b.id, ClubRole.CLUB_OWNER)

    pay_a = Payment(
        reference="A2P-2026-880001",
        club_id=club_a.id,
        player_id=player_a.id,
        amount=Decimal("45.00"),
        currency="USD",
        status=PaymentStatus.SUCCEEDED,
        purpose=PaymentPurpose.COURT_BOOKING,
        payment_method=PaymentMethod.ONLINE,
        provider="cashfree",
        provider_order_id="order_cf_alpha_001",
        provider_payment_id="cf_pay_alpha_001",
        paid_at=datetime.now(timezone.utc),
    )
    pay_b = Payment(
        reference="A2P-2026-880002",
        club_id=club_b.id,
        player_id=player_b.id,
        amount=Decimal("90.00"),
        currency="USD",
        status=PaymentStatus.PENDING,
        purpose=PaymentPurpose.TOURNAMENT,
        payment_method=PaymentMethod.ONLINE,
        provider="cashfree",
        provider_order_id="order_cf_beta_002",
    )
    db_session.add_all([pay_a, pay_b])
    await db_session.commit()

    # 1. Club Owner A & Manager A see only pay_a; Tournament Director A denied (403)
    for hdr in (make_auth_header(owner_a.id), make_auth_header(mgr_a.id)):
        list_a = await async_client.get(f"/api/v1/clubs/{club_a.id}/payments", headers=hdr)
        assert list_a.status_code == 200
        refs_a = [item["reference"] for item in list_a.json()]
        assert refs_a == ["A2P-2026-880001"]

        sum_a = await async_client.get(f"/api/v1/clubs/{club_a.id}/payments/summary", headers=hdr)
        assert sum_a.status_code == 200
        assert Decimal(str(sum_a.json()["total_amount_collected"])) == Decimal("45.00")

        det_a = await async_client.get(f"/api/v1/clubs/{club_a.id}/payments/{pay_a.id}", headers=hdr)
        assert det_a.status_code == 200
        assert det_a.json()["provider_order_id"] == "order_cf_alpha_001"

    td_res = await async_client.get(f"/api/v1/clubs/{club_a.id}/payments", headers=make_auth_header(td_a.id))
    assert td_res.status_code == 403

    # 2. Cross-club isolation: Club A owner cannot read Club B list, summary, detail, or analytics
    hdr_owner_a = make_auth_header(owner_a.id)
    assert (await async_client.get(f"/api/v1/clubs/{club_b.id}/payments", headers=hdr_owner_a)).status_code == 403
    assert (await async_client.get(f"/api/v1/clubs/{club_b.id}/payments/summary", headers=hdr_owner_a)).status_code == 403
    assert (await async_client.get(f"/api/v1/clubs/{club_b.id}/payments/{pay_b.id}", headers=hdr_owner_a)).status_code == 403
    assert (await async_client.get(f"/api/v1/clubs/{club_b.id}/analytics/payments", headers=hdr_owner_a)).status_code == 403

    # Manipulating club_a URL with pay_b ID returns 404 (club_id enforced from auth + club scope)
    assert (await async_client.get(f"/api/v1/clubs/{club_a.id}/payments/{pay_b.id}", headers=hdr_owner_a)).status_code == 404
    assert (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/payments/{pay_b.id}/refund",
            json={"refund_reason": "cross-club attempt"},
            headers=hdr_owner_a,
        )
    ).status_code == 404

    # 3. Cross-player isolation: Player A only sees pay_a, cannot touch pay_b or order_cf_beta_002
    hdr_player_a = make_auth_header(player_a.id)
    plist_a = await async_client.get("/api/v1/payments", headers=hdr_player_a)
    assert plist_a.status_code == 200
    assert [p["reference"] for p in plist_a.json()] == ["A2P-2026-880001"]

    assert (await async_client.get(f"/api/v1/payments/{pay_a.id}", headers=hdr_player_a)).status_code == 200
    assert (await async_client.get(f"/api/v1/payments/{pay_b.id}", headers=hdr_player_a)).status_code == 404
    assert (await async_client.get(f"/api/v1/payments/checkout/{pay_b.id}/status", headers=hdr_player_a)).status_code == 403
    assert (
        await async_client.get(
            f"/api/v1/payments/checkout/by-order/{pay_b.provider_order_id}/status",
            headers=hdr_player_a,
        )
    ).status_code == 403
    assert (
        await async_client.post(
            f"/api/v1/payments/checkout/{pay_b.id}/cancel",
            json={"outcome": "cancelled"},
            headers=hdr_player_a,
        )
    ).status_code == 403
    assert (await async_client.post(f"/api/v1/payments/{pay_b.id}/retry", headers=hdr_player_a)).status_code == 403
    assert (await async_client.get(f"/api/v1/payments/{pay_b.id}/audit-logs", headers=hdr_player_a)).status_code == 404


@pytest.mark.asyncio
async def test_cashfree_checkout_webhook_expiry_refund_and_websocket_isolation(
    async_client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    """
    Verify Cashfree order creation, verified webhook completion, refund, expiry handling,
    and that real-time payment WebSocket broadcasts reach club & player sockets ONLY — never
    the 'platform' WebSocket channel.
    """
    settings = get_settings()
    admin_email = next(iter(settings.PLATFORM_OWNER_EMAILS))
    admin = await _make_user(db_session, admin_email, "Platform Owner")
    owner = await _make_user(db_session, "owner_cf@flow.test", "Club Owner CF")
    player = await _make_user(db_session, "player_cf@flow.test", "Player CF")
    club = await _make_club(db_session, "Cashfree Club", f"cf-club-{uuid.uuid4().hex[:6]}")
    await _add_staff(db_session, owner.id, club.id, ClubRole.CLUB_OWNER)
    await _add_player_member(db_session, player.id, club.id)

    now = datetime.now(timezone.utc)
    tourn = Tournament(
        club_id=club.id,
        name="Privacy Open",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        visibility=TournamentVisibility.PUBLIC,
        format_configuration={"category": "Singles", "registration_fee": 40.0, "team_size": 1},
        max_participants=16,
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=10),
        start_date=now + timedelta(days=12),
        end_date=now + timedelta(days=13),
    )
    db_session.add(tourn)
    await db_session.commit()

    monkeypatch.setenv("PAYMENT_PROVIDER", "cashfree")
    monkeypatch.setenv("CASHFREE_APP_ID", "cf_sandbox_test_id")
    monkeypatch.setenv("CASHFREE_SECRET_KEY", "cf_sandbox_test_secret")
    get_settings.cache_clear()

    try:
        order_id = f"order_cf_flow_{uuid.uuid4().hex[:10]}"
        with patch("app.core.payment.gateway.CashfreeGateway.create_order") as mock_create:
            mock_create.return_value = ProviderOrderResponse(
                provider="cashfree",
                order_id=order_id,
                amount_subunits=4200,
                amount_display=Decimal("42.00"),
                currency="USD",
                key_id="cf_sandbox_test_id",
                payment_session_id="session_cf_test_xyz",
                receipt="A2P-FLOW-1",
            )
            init_res = await async_client.post(
                "/api/v1/payments/checkout/initiate",
                json={
                    "club_id": str(club.id),
                    "purpose": "tournament",
                    "activity_id": str(tourn.id),
                    "provider": "cashfree",
                    "currency": "USD",
                },
                headers=make_auth_header(player.id),
            )
        assert init_res.status_code == 201
        pay_id = init_res.json()["payment_id"]

        # Cashfree webhook marks payment succeeded -> club & player see it, platform blocked
        wh_payload = json.dumps(
            {
                "type": "PAYMENT_SUCCESS_WEBHOOK",
                "event_id": f"evt_{uuid.uuid4().hex[:8]}",
                "data": {
                    "order": {"order_id": order_id, "order_amount": 42.00},
                    "payment": {
                        "cf_payment_id": "cf_pay_flow_001",
                        "payment_status": "SUCCESS",
                        "payment_amount": 42.00,
                    },
                },
            }
        ).encode("utf-8")
        wh_res = await async_client.post(
            "/api/v1/payments/webhook/cashfree",
            content=wh_payload,
            headers={
                "x-webhook-signature": "cf_sand_sig_flow",
                "x-webhook-timestamp": "1700000123",
            },
        )
        assert wh_res.status_code == 200
        assert wh_res.json()["status"] == "processed"

        # Player & Club both see succeeded payment with amount 42.00
        p_view = await async_client.get(f"/api/v1/payments/{pay_id}", headers=make_auth_header(player.id))
        assert p_view.status_code == 200
        assert p_view.json()["status"] == "succeeded"

        c_view = await async_client.get(
            f"/api/v1/clubs/{club.id}/payments/{pay_id}",
            headers=make_auth_header(owner.id),
        )
        assert c_view.status_code == 200
        assert c_view.json()["status"] == "succeeded"

        # Refund by Club Owner works via Cashfree gateway refund
        with patch("app.core.payment.gateway.CashfreeGateway.issue_refund") as mock_refund:
            mock_refund.return_value = (True, "cf_ref_privacy_001", None, "SUCCESS")
            ref_res = await async_client.post(
                f"/api/v1/clubs/{club.id}/payments/{pay_id}/refund",
                json={"amount": "42.00", "refund_reason": "Player withdrawal refund"},
                headers=make_auth_header(owner.id),
            )
        assert ref_res.status_code == 200
        assert ref_res.json()["status"] == "refunded"

        # Player & Club both see refunded state, while Platform Admin still receives 403
        p_refunded = await async_client.get(f"/api/v1/payments/{pay_id}", headers=make_auth_header(player.id))
        assert p_refunded.status_code == 200
        assert p_refunded.json()["status"] == "refunded"
        assert Decimal(str(p_refunded.json()["refunded_amount"])) == Decimal("42.00")

        assert (
            await async_client.get(f"/api/v1/platform/payments?club_id={club.id}", headers=make_auth_header(admin.id))
        ).status_code == 403

        # Background reconciliation still handles expired checkouts cleanly
        exp_payment = Payment(
            reference=f"A2P-2026-{uuid.uuid4().hex[:6]}",
            club_id=club.id,
            player_id=player.id,
            amount=Decimal("20.00"),
            currency="USD",
            status=PaymentStatus.PENDING,
            purpose=PaymentPurpose.COURT_BOOKING,
            payment_method=PaymentMethod.ONLINE,
            provider="cashfree",
            provider_order_id="cf_sand_exp_timeout_check",
            expires_at=datetime.now(timezone.utc) - timedelta(minutes=10),
        )
        db_session.add(exp_payment)
        await db_session.commit()
        with patch("app.core.payment.gateway.CashfreeGateway.verify_order_status") as mock_verify:
            mock_verify.return_value = (False, None, "Order status is EXPIRED", "EXPIRED")
            stats = await PaymentReconciliationService(db_session).reconcile_unresolved_batch(limit=20)
        assert stats["expired"] >= 1
    finally:
        monkeypatch.delenv("PAYMENT_PROVIDER", raising=False)
        monkeypatch.delenv("CASHFREE_APP_ID", raising=False)
        monkeypatch.delenv("CASHFREE_SECRET_KEY", raising=False)
        get_settings.cache_clear()

    # Verify WebSocket event routing never broadcasts payment.* to "platform" channel
    with (
        patch("app.core.events.ws_manager.broadcast_to_club", new=AsyncMock()) as mock_club_ws,
        patch("app.core.events.ws_manager.broadcast_to_user", new=AsyncMock()) as mock_user_ws,
    ):
        await dispatch_event(
            event_type=EventType.PAYMENT_CONFIRMED,
            data={
                "payment_id": str(uuid.uuid4()),
                "reference": "A2P-WS-SECRET",
                "amount": 99.0,
                "club_id": str(club.id),
                "player_id": str(player.id),
            },
            club_id=club.id,
            user_id=player.id,
        )
        club_targets = [call.args[0] for call in mock_club_ws.await_args_list]
        assert club.id in club_targets
        assert "platform" not in club_targets
        assert mock_user_ws.await_count == 1

        # Platform-relevant membership updates strip payment references before reaching "platform"
        mock_club_ws.reset_mock()
        await dispatch_event(
            event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
            data={
                "subscription_id": str(uuid.uuid4()),
                "club_id": str(club.id),
                "user_id": str(player.id),
                "status": "active",
                "payment_reference": "A2P-SECRET-REF",
                "payment_status": "succeeded",
            },
            club_id=club.id,
            user_id=player.id,
        )
        platform_calls = [c for c in mock_club_ws.await_args_list if c.args[0] == "platform"]
        assert len(platform_calls) == 1
        plat_payload = platform_calls[0].args[1]
        assert "payment_reference" not in plat_payload["data"]
        assert "payment_status" not in plat_payload["data"]
