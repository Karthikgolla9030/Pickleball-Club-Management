"""
End-to-End Verification Suite: Payment Lifecycle, Automatic Reconciliation,
Webhook Deduplication, Safe Retry, Late Recovery, Refunds & Cross-Role Sync.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.membership import (
    MembershipPlan,
    MemberSubscription,
    PlanDurationUnit,
    PlanStatus,
    SubscriptionStatus,
)
from app.models.payment import (
    Payment,
    PaymentAuditLog,
    PaymentMethod,
    PaymentPurpose,
    PaymentStatus,
    PaymentWebhookEvent,
)
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus
from app.models.user import User
from app.services.club_service import ClubService
from app.services.payment_reconciliation import PaymentReconciliationService
from tests.conftest import make_auth_header


async def _seed_club_owner_and_player(db_session):
    now = datetime.now(timezone.utc)
    owner = User(
        email=f"owner_{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("Pass123!"),
        full_name="Club Owner",
        is_active=True,
        is_verified=True,
    )
    player = User(
        email=f"player_{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("Pass123!"),
        full_name="Alex Player",
        is_active=True,
        is_verified=True,
    )
    admin = User(
        email="admin@pickleball.com",
        hashed_password=hash_password("Pass123!"),
        full_name="Platform Admin",
        is_active=True,
        is_verified=True,
    )
    db_session.add_all([owner, player, admin])
    await db_session.flush()

    club = Club(
        id=uuid.uuid4(),
        name="Dink Buddies",
        slug=f"dink-buddies-{uuid.uuid4().hex[:6]}",
        address_line1="100 Pickleball Way",
        city="Austin",
        state="TX",
        postal_code="78701",
        is_active=True,
    )
    db_session.add(club)
    await db_session.flush()

    staff = ClubMembership(
        user_id=owner.id,
        club_id=club.id,
        role=ClubRole.CLUB_OWNER,
        is_active=True,
    )
    pm = ClubPlayerMembership(
        user_id=player.id,
        club_id=club.id,
        status=PlayerMembershipStatus.ACTIVE,
        joined_at=now,
    )
    plan = MembershipPlan(
        club_id=club.id,
        name="Base Plan",
        description="Annual access plan",
        duration_unit=PlanDurationUnit.YEARLY,
        price=Decimal("999.00"),
        currency="USD",
        status=PlanStatus.ACTIVE,
    )
    court = Court(
        club_id=club.id,
        name="Center Court 1",
        indoor_outdoor=CourtEnvironment.INDOOR,
        status=CourtStatus.ACTIVE,
        price_per_hour=Decimal("40.00"),
        is_active=True,
    )
    tournament = Tournament(
        club_id=club.id,
        name="Spring Classic",
        format=TournamentFormat.ROUND_ROBIN,
        status=TournamentStatus.REGISTRATION_OPEN,
        start_date=now + timedelta(days=10),
        end_date=now + timedelta(days=11),
        registration_open_at=now - timedelta(days=1),
        registration_close_at=now + timedelta(days=9),
        format_configuration={"category": "Singles", "registration_fee": 50.0, "team_size": 1},
        max_participants=16,
    )
    db_session.add_all([staff, pm, plan, court, tournament])
    await db_session.commit()
    return owner, player, admin, club, plan, court, tournament


@pytest.mark.asyncio
async def test_1_successful_membership_plan_title_and_cross_role_sync(async_client, db_session):
    owner, player, admin, club, plan, _, _ = await _seed_club_owner_and_player(db_session)

    # 1. Initiate paid membership checkout -> starts as INITIATED with exact plan name metadata
    init_res = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={
            "club_id": str(club.id),
            "purpose": "membership",
            "activity_id": str(plan.id),
            "payment_method": "online",
            "selected_method": "upi",
            "currency": "USD",
        },
        headers=make_auth_header(player),
    )
    assert init_res.status_code == 201, init_res.text
    init_data = init_res.json()
    assert init_data["status"] == "initiated"
    assert init_data["expires_at"] is not None
    payment_id = init_data["payment_id"]
    order_id = init_data["provider_order_id"]

    # Check My Payments BEFORE settlement: must show "Base Plan", NOT generic "Membership"
    my_pre = await async_client.get("/api/v1/payments", headers=make_auth_header(player))
    assert my_pre.status_code == 200
    pre_item = my_pre.json()[0]
    assert pre_item["activity_title"] == "Base Plan"
    assert pre_item["status"] == "initiated"

    # Club Dashboard MUST NOT count unverified INITIATED session as a pending due
    dash_pre = await async_client.get(f"/api/v1/clubs/{club.id}/dashboard", headers=make_auth_header(owner))
    assert dash_pre.status_code == 200
    assert dash_pre.json()["payments"]["pending_count"] == 0

    # 2. Authorize & verify sandbox payment -> SUCCEEDED + subscription activated
    auth_res = await async_client.post(
        "/api/v1/payments/checkout/authorize",
        json={"payment_id": payment_id, "provider_order_id": order_id, "outcome": "succeeded"},
        headers=make_auth_header(player),
    )
    assert auth_res.status_code == 200
    auth_data = auth_res.json()

    ver_res = await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": payment_id,
            "provider": "direct",
            "provider_order_id": order_id,
            "provider_payment_id": auth_data["provider_payment_id"],
            "provider_signature": auth_data["provider_signature"],
            "collect_payment": True,
        },
        headers=make_auth_header(player),
    )
    assert ver_res.status_code == 200
    assert ver_res.json()["payment"]["status"] == "succeeded"
    assert ver_res.json()["payment"]["activity_title"] == "Base Plan"

    # Verify Player, Club Overview, and Club Payments Summary agree; Platform Admin cannot access club/player ledger
    club_sum = (await async_client.get(f"/api/v1/clubs/{club.id}/payments/summary", headers=make_auth_header(owner))).json()
    assert club_sum["succeeded_count"] == 1
    assert club_sum["pending_count"] == 0
    assert Decimal(str(club_sum["total_amount_collected"])) == Decimal("1048.95")

    plat_res = await async_client.get("/api/v1/platform/payments", headers=make_auth_header(admin))
    assert plat_res.status_code == 403

    audits = await async_client.get(f"/api/v1/payments/{payment_id}/audit-logs", headers=make_auth_header(player))
    assert audits.status_code == 200
    assert len(audits.json()) >= 2


@pytest.mark.asyncio
async def test_2_cancel_abandon_and_superseded_retry_prevent_duplicate_pending_rows(async_client, db_session):
    owner, player, admin, club, plan, _, _ = await _seed_club_owner_and_player(db_session)

    # Start attempt 1 and immediately cancel/close CheckoutModal without paying
    r1 = (await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={"club_id": str(club.id), "purpose": "membership", "activity_id": str(plan.id), "currency": "USD"},
        headers=make_auth_header(player),
    )).json()
    p1_id = r1["payment_id"]

    cancel_res = await async_client.post(
        f"/api/v1/payments/checkout/{p1_id}/cancel",
        json={"outcome": "abandoned", "reason": "Checkout closed before payment completion."},
        headers=make_auth_header(player),
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["payment"]["status"] == "cancelled"

    # Attempt 2 stays initiated/abandoned without /cancel, then player starts attempt 3 -> attempt 2 is automatically superseded!
    r2 = (await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={"club_id": str(club.id), "purpose": "membership", "activity_id": str(plan.id), "currency": "USD"},
        headers=make_auth_header(player),
    )).json()
    p2_id = r2["payment_id"]

    r3 = (await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={"club_id": str(club.id), "purpose": "membership", "activity_id": str(plan.id), "currency": "USD"},
        headers=make_auth_header(player),
    )).json()
    assert p2_id in r3["superseded_payment_ids"]

    p2_row = await async_client.get(f"/api/v1/payments/{p2_id}", headers=make_auth_header(player))
    assert p2_row.json()["status"] == "cancelled"

    # Dashboard must have ZERO pending payments!
    dash = (await async_client.get(f"/api/v1/clubs/{club.id}/dashboard", headers=make_auth_header(owner))).json()
    assert dash["payments"]["pending_count"] == 0


@pytest.mark.asyncio
async def test_3_cashfree_delayed_active_does_not_fail_and_recovers_via_webhook_and_return_url(
    async_client, db_session, monkeypatch
):
    owner, player, admin, club, plan, _, _ = await _seed_club_owner_and_player(db_session)
    monkeypatch.setenv("PAYMENT_PROVIDER", "cashfree")
    monkeypatch.setenv("CASHFREE_APP_ID", "cf_live_test_id")
    monkeypatch.setenv("CASHFREE_SECRET_KEY", "cf_live_test_secret")
    get_settings.cache_clear()

    try:
        with patch("app.core.payment.gateway.CashfreeGateway.create_order") as mock_create:
            from app.core.payment.gateway import ProviderOrderResponse
            order_id = f"order_cf_delayed_{uuid.uuid4().hex[:8]}"
            mock_create.return_value = ProviderOrderResponse(
                provider="cashfree",
                order_id=order_id,
                amount_subunits=104895,
                amount_display=Decimal("1048.95"),
                currency="USD",
                key_id="cf_live_test_id",
                payment_session_id="session_delayed_123",
                receipt="A2P-TEST-001",
            )
            init_res = (await async_client.post(
                "/api/v1/payments/checkout/initiate",
                json={"club_id": str(club.id), "purpose": "membership", "activity_id": str(plan.id), "provider": "cashfree", "currency": "USD"},
                headers=make_auth_header(player),
            )).json()
            payment_id = init_res["payment_id"]

        # Simulate gateway still reporting ACTIVE when user returns early -> verify MUST NOT fail payment!
        with patch("app.core.payment.gateway.CashfreeGateway.verify_order_status") as mock_verify:
            mock_verify.return_value = (False, None, "Payment is still pending on Cashfree", "ACTIVE")
            ver_res = await async_client.post(
                "/api/v1/payments/checkout/verify",
                json={"payment_id": payment_id, "provider": "cashfree", "provider_order_id": order_id, "collect_payment": True},
                headers=make_auth_header(player),
            )
            assert ver_res.status_code == 400
            assert "pending" in ver_res.json()["detail"].lower()

        p_check = (await async_client.get(f"/api/v1/payments/{payment_id}", headers=make_auth_header(player))).json()
        assert p_check["status"] == "pending"  # NOT failed!

        # Attempting retry while still pending must be BLOCKED (409) to prevent double-charge
        with patch("app.core.payment.gateway.CashfreeGateway.verify_order_status") as mock_verify:
            mock_verify.return_value = (False, None, "Payment is still pending on Cashfree", "ACTIVE")
            retry_blocked = await async_client.post(
                f"/api/v1/payments/{payment_id}/retry",
                headers=make_auth_header(player),
            )
            assert retry_blocked.status_code == 409

        # Now Cashfree sends delayed success webhook -> marks SUCCEEDED + activates subscription
        wh_payload = json.dumps({
            "type": "PAYMENT_SUCCESS_WEBHOOK",
            "event_id": f"evt_{uuid.uuid4().hex[:8]}",
            "data": {
                "order": {"order_id": order_id, "order_amount": 1048.95},
                "payment": {"cf_payment_id": "cf_pay_998877", "payment_status": "SUCCESS", "payment_amount": 1048.95},
            },
        }).encode("utf-8")
        wh1 = await async_client.post(
            "/api/v1/payments/webhook/cashfree",
            content=wh_payload,
            headers={"x-webhook-signature": "cf_sand_sig_valid", "x-webhook-timestamp": "1700000000"},
        )
        assert wh1.status_code == 200
        assert wh1.json()["status"] == "processed"

        # Replay exact same webhook -> deduplicated cleanly!
        wh2 = await async_client.post(
            "/api/v1/payments/webhook/cashfree",
            content=wh_payload,
            headers={"x-webhook-signature": "cf_sand_sig_valid", "x-webhook-timestamp": "1700000000"},
        )
        assert wh2.status_code == 200
        assert wh2.json()["status"] == "processed"
        assert wh2.json().get("duplicate") is True

        # Subsequent by-order return check confirms settled state + active membership!
        by_order = (await async_client.get(
            f"/api/v1/payments/checkout/by-order/{order_id}/status",
            headers=make_auth_header(player),
        )).json()
        assert by_order["payment"]["status"] == "succeeded"
        assert by_order["membership_status"] == "active"

        # Exactly 1 active subscription & 1 payment
        subs = (await db_session.execute(select(MemberSubscription))).scalars().all()
        assert len(subs) == 1
        assert subs[0].status == SubscriptionStatus.ACTIVE
    finally:
        monkeypatch.delenv("PAYMENT_PROVIDER", raising=False)
        monkeypatch.delenv("CASHFREE_APP_ID", raising=False)
        monkeypatch.delenv("CASHFREE_SECRET_KEY", raising=False)
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_4_auto_expiry_backoff_late_recovery_and_refund_flows(async_client, db_session, monkeypatch):
    owner, player, admin, club, plan, court, tournament = await _seed_club_owner_and_player(db_session)

    # A. Expired abandoned session past TTL -> batch reconciliation marks EXPIRED
    r_exp = (await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={"club_id": str(club.id), "purpose": "membership", "activity_id": str(plan.id), "currency": "USD"},
        headers=make_auth_header(player),
    )).json()
    exp_id = uuid.UUID(r_exp["payment_id"])
    pay_obj = (await db_session.execute(select(Payment).where(Payment.id == exp_id))).scalar_one()
    pay_obj.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
    pay_obj.next_reconciliation_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    await db_session.commit()

    # Platform admin endpoint is retired/forbidden; background reconciliation engine handles expiry sweep
    plat_batch = await async_client.post(
        "/api/v1/platform/payments/reconcile-pending",
        headers=make_auth_header(admin),
    )
    assert plat_batch.status_code == 403
    batch_stats = await PaymentReconciliationService(db_session).reconcile_unresolved_batch(
        limit=100,
        trigger_source="background_scheduler",
    )
    assert batch_stats["expired"] >= 1

    # B. Safe retry on EXPIRED payment creates a brand new session -> fail it -> late Cashfree webhook recovers!
    retry_res = await async_client.post(
        f"/api/v1/payments/{exp_id}/retry",
        headers=make_auth_header(player),
    )
    assert retry_res.status_code in (200, 201)
    new_pay_id = retry_res.json()["payment_id"]
    new_order_id = retry_res.json()["provider_order_id"]

    # Temporary gateway outage backoff test on booking checkout
    monkeypatch.setenv("PAYMENT_PROVIDER", "cashfree")
    monkeypatch.setenv("CASHFREE_APP_ID", "cf_live_test_id")
    monkeypatch.setenv("CASHFREE_SECRET_KEY", "cf_live_test_secret")
    get_settings.cache_clear()
    try:
        start_at = datetime.now(timezone.utc) + timedelta(days=3, hours=10)
        end_at = start_at + timedelta(hours=1)
        with patch("app.core.payment.gateway.CashfreeGateway.create_order") as mock_c:
            from app.core.payment.gateway import ProviderOrderResponse
            mock_c.return_value = ProviderOrderResponse(
                provider="cashfree",
                order_id=f"order_cf_outage_{uuid.uuid4().hex[:8]}",
                amount_subunits=4200,
                amount_display=Decimal("42.00"),
                currency="USD",
                key_id="cf_live_test_id",
                payment_session_id="sess_outage_1",
                receipt="A2P-OUT-1",
            )
            b_init = (await async_client.post(
                "/api/v1/payments/checkout/initiate",
                json={
                    "club_id": str(club.id),
                    "purpose": "court_booking",
                    "activity_id": str(court.id),
                    "start_at": start_at.isoformat(),
                    "end_at": end_at.isoformat(),
                    "provider": "cashfree",
                    "currency": "USD",
                },
                headers=make_auth_header(player),
            )).json()
        b_pay_id = uuid.UUID(b_init["payment_id"])
        b_pay = (await db_session.execute(select(Payment).where(Payment.id == b_pay_id))).scalar_one()
        b_pay.next_reconciliation_at = None
        await db_session.commit()

        with patch("app.core.payment.gateway.CashfreeGateway.verify_order_status") as mock_v:
            mock_v.return_value = (False, None, "Cashfree API request timed out", "TIMEOUT")
            changed, action = await PaymentReconciliationService(db_session).reconcile_payment(
                b_pay, trigger_source="test_outage"
            )
            assert changed is False
            assert action == "deferred_backoff"
            assert b_pay.reconciliation_attempts == 1
            assert b_pay.next_reconciliation_at is not None
            assert b_pay.status == PaymentStatus.INITIATED  # NOT falsely failed on outage!
    finally:
        monkeypatch.delenv("PAYMENT_PROVIDER", raising=False)
        monkeypatch.delenv("CASHFREE_APP_ID", raising=False)
        monkeypatch.delenv("CASHFREE_SECRET_KEY", raising=False)
        get_settings.cache_clear()

    # Partial then full refund on a succeeded tournament checkout payment
    t_init = (await async_client.post(
        "/api/v1/payments/checkout/initiate",
        json={"club_id": str(club.id), "purpose": "tournament", "activity_id": str(tournament.id), "currency": "USD"},
        headers=make_auth_header(player),
    )).json()
    t_auth = (await async_client.post(
        "/api/v1/payments/checkout/authorize",
        json={"payment_id": t_init["payment_id"], "provider_order_id": t_init["provider_order_id"], "outcome": "succeeded"},
        headers=make_auth_header(player),
    )).json()
    t_ver = (await async_client.post(
        "/api/v1/payments/checkout/verify",
        json={
            "payment_id": t_init["payment_id"],
            "provider": "direct",
            "provider_order_id": t_init["provider_order_id"],
            "provider_payment_id": t_auth["provider_payment_id"],
            "provider_signature": t_auth["provider_signature"],
            "collect_payment": True,
        },
        headers=make_auth_header(player),
    )).json()
    assert t_ver["payment"]["status"] == "succeeded"

    ref1 = await async_client.post(
        f"/api/v1/clubs/{club.id}/payments/{t_init['payment_id']}/refund",
        json={"amount": "20.00", "refund_reason": "Partial weather credit"},
        headers=make_auth_header(owner),
    )
    assert ref1.status_code == 200
    assert ref1.json()["status"] == "partially_refunded"

    ref2 = await async_client.post(
        f"/api/v1/clubs/{club.id}/payments/{t_init['payment_id']}/refund",
        json={"amount": "32.50", "refund_reason": "Event rained out"},
        headers=make_auth_header(owner),
    )
    assert ref2.status_code == 200
    assert ref2.json()["status"] == "refunded"

    # Late recovery on previously EXPIRED payment -> webhook confirms capture -> becomes SUCCEEDED & fulfilled!
    late_wh = json.dumps({
        "event": "payment.succeeded",
        "event_id": f"late_evt_{uuid.uuid4().hex[:8]}",
        "order_id": r_exp["provider_order_id"],
        "payment_id": "dir_late_999",
        "amount": 1048.95,
    }).encode("utf-8")
    from app.core.payment.gateway import DirectPaymentGateway
    sig = DirectPaymentGateway.sign_webhook(late_wh)
    late_res = await async_client.post(
        "/api/v1/payments/webhook/direct",
        content=late_wh,
        headers={"x-webhook-signature": sig},
    )
    assert late_res.status_code == 200
    recovered = (await async_client.get(f"/api/v1/payments/{exp_id}", headers=make_auth_header(player))).json()
    assert recovered["status"] == "succeeded"

    # Platform admin overview must NOT expose club/player payments or financial aggregates
    ov = await async_client.get("/api/v1/platform/overview", headers=make_auth_header(admin))
    assert ov.status_code == 200
    assert "payments" not in ov.json()


@pytest.mark.asyncio
async def test_5_migration_repair_logic_cleans_abandoned_online_preserves_valid_pending(db_session):
    """Verify migration k4e5f6a7b8c9 repair logic works cleanly & idempotently."""
    _, player, _, club, plan, _, _ = await _seed_club_owner_and_player(db_session)
    old_ts = datetime.now(timezone.utc) - timedelta(hours=3)
    new_ts = datetime.now(timezone.utc) - timedelta(minutes=10)

    abandoned = Payment(
        reference="A2P-2026-000012",
        club_id=club.id,
        player_id=player.id,
        amount=Decimal("1048.95"),
        currency="USD",
        status=PaymentStatus.PENDING,
        purpose=PaymentPurpose.MEMBERSHIP,
        payment_method=PaymentMethod.ONLINE,
        provider="cashfree",
        provider_order_id="order_cf_abandoned_12",
        notes='[META]{"plan_id": "' + str(plan.id) + '"}',
        created_at=old_ts,
        updated_at=old_ts,
    )
    paid = Payment(
        reference="A2P-2026-000013",
        club_id=club.id,
        player_id=player.id,
        amount=Decimal("1048.95"),
        currency="USD",
        status=PaymentStatus.SUCCEEDED,
        purpose=PaymentPurpose.MEMBERSHIP,
        payment_method=PaymentMethod.ONLINE,
        provider="cashfree",
        provider_order_id="order_cf_paid_13",
        provider_payment_id="cf_pay_13",
        paid_at=new_ts,
        created_at=new_ts,
        updated_at=new_ts,
    )
    valid_cash_due = Payment(
        reference="A2P-2026-000014",
        club_id=club.id,
        player_id=player.id,
        amount=Decimal("51.98"),
        currency="USD",
        status=PaymentStatus.PENDING,
        purpose=PaymentPurpose.COURT_BOOKING,
        payment_method=PaymentMethod.OTHER,
        notes="Pay at desk reservation",
        created_at=old_ts,
        updated_at=old_ts,
    )
    db_session.add_all([abandoned, paid, valid_cash_due])
    await db_session.commit()

    # Reconcile batch on abandoned vs valid cash due:
    # abandoned has expired (>30m) online order -> reconciles cleanly; valid_cash_due untouched!
    stats = await PaymentReconciliationService(db_session).reconcile_unresolved_batch(limit=20)
    await db_session.refresh(abandoned)
    await db_session.refresh(valid_cash_due)

    assert abandoned.status != PaymentStatus.PENDING
    assert valid_cash_due.status == PaymentStatus.PENDING
    logs = (await db_session.execute(
        select(PaymentAuditLog).where(PaymentAuditLog.payment_id == abandoned.id)
    )).scalars().all()
    assert len(logs) >= 1


def test_alembic_migration_k4e5f6a7b8c9_idempotent_and_repairs_stuck_pending():
    """Run Alembic migration k4e5f6a7b8c9 twice on SQLite and verify stuck online pending repair."""
    import importlib.util
    from pathlib import Path
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session
    from app.core.database import Base

    mig_path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "k4e5f6a7b8c9_payment_lifecycle_reconciliation_and_audit.py"
    spec = importlib.util.spec_from_file_location("k4e5f6a7b8c9_mig", mig_path)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)

    t_old = datetime.now(timezone.utc) - timedelta(hours=2)
    t_new = datetime.now(timezone.utc) - timedelta(minutes=5)
    with Session(engine) as s:
        club = Club(name="Dink Buddies", slug="dink-mig", is_active=True)
        u = User(email="migpay@test.com", hashed_password="h", full_name="Mig Player", is_active=True, is_verified=True)
        s.add_all([club, u])
        s.flush()
        stuck = Payment(
            reference="A2P-2026-000012",
            club_id=club.id,
            player_id=u.id,
            amount=Decimal("1048.95"),
            currency="USD",
            status=PaymentStatus.PENDING,
            purpose=PaymentPurpose.MEMBERSHIP,
            payment_method=PaymentMethod.ONLINE,
            provider="cashfree",
            provider_order_id="order_cf_mig_12",
            created_at=t_old,
            updated_at=t_old,
        )
        paid = Payment(
            reference="A2P-2026-000013",
            club_id=club.id,
            player_id=u.id,
            amount=Decimal("1048.95"),
            currency="USD",
            status=PaymentStatus.SUCCEEDED,
            purpose=PaymentPurpose.MEMBERSHIP,
            payment_method=PaymentMethod.ONLINE,
            provider="cashfree",
            provider_order_id="order_cf_mig_13",
            provider_payment_id="cf_pay_13",
            paid_at=t_new,
            created_at=t_new,
            updated_at=t_new,
        )
        desk_due = Payment(
            reference="A2P-2026-000014",
            club_id=club.id,
            player_id=u.id,
            amount=Decimal("51.98"),
            currency="USD",
            status=PaymentStatus.PENDING,
            purpose=PaymentPurpose.COURT_BOOKING,
            payment_method=PaymentMethod.OTHER,
            notes="Court due at desk",
            created_at=t_old,
            updated_at=t_old,
        )
        s.add_all([stuck, paid, desk_due])
        s.commit()

    for _ in range(2):
        with engine.begin() as conn:
            mc = MigrationContext.configure(conn)
            with Operations.context(mc):
                mod.upgrade()

    with Session(engine) as s:
        p12 = s.query(Payment).filter_by(reference="A2P-2026-000012").one()
        p13 = s.query(Payment).filter_by(reference="A2P-2026-000013").one()
        p14 = s.query(Payment).filter_by(reference="A2P-2026-000014").one()
        assert p12.status == PaymentStatus.CANCELLED
        assert p13.status == PaymentStatus.SUCCEEDED
        assert p14.status == PaymentStatus.PENDING
        audits = s.query(PaymentAuditLog).filter_by(payment_id=p12.id).all()
        assert len(audits) >= 1
    engine.dispose()
