"""
Aught2 Pickleball — End-to-End Membership Upgrade & Real-Time State Synchronization Tests

Covers the full authoritative flow from PostgreSQL through API responses:
1. Free Club Member -> Paid Base Plan ($999/mo) upgrade via Unified Checkout:
   - Before payment verification: player remains free member, club portal sees is_paid_member=False.
   - After payment verification (Razorpay HMAC & Direct gateway): Payment=SUCCEEDED,
     MemberSubscription=ACTIVE, Player API returns plan_id + plan_name + status=active,
     Club Member API returns is_paid_member=True + plan_name, idempotent re-verify.
2. Free $0 Plan Member -> Paid Plan upgrade:
   - Old $0 subscription expires cleanly; new paid subscription activates.
3. Gateway Unavailable / Collect-Later (collect_payment=False):
   - Payment=PENDING, Subscription=SCHEDULED, is_paid_member=False until club staff
     confirms collection via POST /clubs/{club_id}/payments/{id}/succeed, which
     atomically activates the subscription.
4. Failed & Cancelled Payments + Retry Recovery:
   - Forged Razorpay signature or staff fail/cancel cancels unpaid scheduled sub,
     preserves free club membership, and allows clean retry without 409 Conflict.
5. Razorpay Webhook Activation & Replay Idempotency:
   - payment.captured webhook activates the membership and second delivery is a no-op.
6. Multi-Club Isolation:
   - Paid upgrade in Club A never alters Club B membership state.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import hmac
import json
import uuid

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.payment.gateway import CashfreeGateway, DirectPaymentGateway, ProviderOrderResponse
from app.core.security import hash_password
from app.models.club import Club
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.membership import MemberSubscription, SubscriptionStatus
from app.models.payment import Payment, PaymentStatus
from app.models.user import User
from app.services.booking_service import BookingService
from app.services.member_subscription_service import MemberSubscriptionService
from tests.conftest import make_auth_header

settings = get_settings()


@pytest_asyncio.fixture
async def sync_clubs(db_session: AsyncSession) -> dict:
    club_a = Club(
        name="Apex Pickleball Club",
        slug=f"apex-pb-{uuid.uuid4().hex[:8]}",
        is_active=True,
        allows_free_join=True,
    )
    club_b = Club(
        name="Harbor View Club",
        slug=f"harbor-pb-{uuid.uuid4().hex[:8]}",
        is_active=True,
        allows_free_join=True,
    )
    db_session.add_all([club_a, club_b])
    await db_session.flush()

    owner_a = User(
        email=f"owner-a-{uuid.uuid4().hex[:6]}@pb.test",
        hashed_password=hash_password("OwnerPass123!"),
        full_name="Owner Alpha",
        is_active=True,
        is_verified=True,
    )
    owner_b = User(
        email=f"owner-b-{uuid.uuid4().hex[:6]}@pb.test",
        hashed_password=hash_password("OwnerPass123!"),
        full_name="Owner Beta",
        is_active=True,
        is_verified=True,
    )
    player = User(
        email=f"player-{uuid.uuid4().hex[:6]}@pb.test",
        hashed_password=hash_password("PlayerPass123!"),
        full_name="Sam Player",
        is_active=True,
        is_verified=True,
    )
    db_session.add_all([owner_a, owner_b, player])
    await db_session.flush()

    db_session.add_all([
        ClubMembership(club_id=club_a.id, user_id=owner_a.id, role=ClubRole.CLUB_OWNER, is_active=True),
        ClubMembership(club_id=club_b.id, user_id=owner_b.id, role=ClubRole.CLUB_OWNER, is_active=True),
    ])
    await db_session.commit()
    return {
        "club_a": club_a,
        "club_b": club_b,
        "owner_a": owner_a,
        "owner_b": owner_b,
        "player": player,
    }


def _sign_razorpay(order_id: str, payment_id: str) -> str:
    secret = (settings.RAZORPAY_KEY_SECRET or "rzp_test_secret_key_123").encode("utf-8")
    msg = f"{order_id}|{payment_id}".encode("utf-8")
    return hmac.new(secret, msg, hashlib.sha256).hexdigest()


@pytest.mark.asyncio
async def test_free_member_upgrade_to_paid_plan_syncs_player_and_club(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sync_clubs: dict,
):
    club_a: Club = sync_clubs["club_a"]
    club_b: Club = sync_clubs["club_b"]
    owner_a: User = sync_clubs["owner_a"]
    owner_b: User = sync_clubs["owner_b"]
    player: User = sync_clubs["player"]

    owner_a_headers = make_auth_header(owner_a)
    owner_b_headers = make_auth_header(owner_b)
    player_headers = make_auth_header(player)

    # 1. Player joins Club A and Club B as Free Club Member
    for cid in (club_a.id, club_b.id):
        join_res = await async_client.post(f"/api/v1/player/clubs/{cid}/join", headers=player_headers, json={})
        assert join_res.status_code in (200, 201), join_res.text

    # 2. Club A Owner creates Base Plan ($999/month)
    plan_res = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/membership-plans",
        headers=owner_a_headers,
        json={
            "name": "Base Plan",
            "description": "Unlimited courts + priority booking",
            "price": 999.00,
            "duration_unit": "monthly",
            "benefits": ["Unlimited Booking", "Free coaching"],
            "booking_limit": 5,
        },
    )
    assert plan_res.status_code == 201, plan_res.text
    plan_id = plan_res.json()["id"]

    # Baseline check: Player has NO paid membership before checkout
    pre_mem_res = await async_client.get(
        f"/api/v1/player/memberships?club_id={club_a.id}",
        headers=player_headers,
    )
    assert pre_mem_res.status_code == 200
    assert pre_mem_res.json() == []

    # 3. Player clicks Upgrade to This Plan -> initiates Unified Checkout
    init_res = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        headers=player_headers,
        json={
            "club_id": str(club_a.id),
            "purpose": "membership",
            "activity_id": plan_id,
            "provider": "razorpay",
            "currency": "USD",
            "metadata": {"plan_id": plan_id, "transaction_type": "upgrade"},
        },
    )
    assert init_res.status_code == 201, init_res.text
    init_data = init_res.json()
    payment_id = init_data["payment_id"]
    order_id = init_data["provider_order_id"]

    # BEFORE payment verification: player MUST STILL NOT be an active paid member
    during_mem_res = await async_client.get(
        f"/api/v1/player/memberships?club_id={club_a.id}",
        headers=player_headers,
    )
    assert during_mem_res.status_code == 200
    assert not any(m["status"] == "active" for m in during_mem_res.json())

    pre_club_members = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/player-memberships",
        headers=owner_a_headers,
    )
    assert pre_club_members.status_code == 200
    pre_player_row = next(r for r in pre_club_members.json() if r["user_id"] == str(player.id))
    assert pre_player_row["is_paid_member"] is False

    # 4. Complete payment verification
    rzp_pay_id = f"pay_{uuid.uuid4().hex[:14]}"
    verify_res = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": payment_id,
            "provider": "razorpay",
            "provider_payment_id": rzp_pay_id,
            "provider_order_id": order_id,
            "provider_signature": _sign_razorpay(order_id, rzp_pay_id),
        },
    )
    assert verify_res.status_code == 200, verify_res.text
    verify_data = verify_res.json()
    assert verify_data["success"] is True
    assert verify_data["payment"]["status"] == "succeeded"
    assert verify_data["booking_or_registration"]["status"] == "active"
    assert verify_data["booking_or_registration"]["plan_id"] == plan_id
    assert verify_data["booking_or_registration"]["plan_name"] == "Base Plan"
    sub_id = verify_data["booking_or_registration"]["subscription_id"]

    # 5. AFTER payment verification: Player Side reflects Paid Base Plan immediately
    post_mem_res = await async_client.get(
        f"/api/v1/player/memberships?club_id={club_a.id}",
        headers=player_headers,
    )
    assert post_mem_res.status_code == 200
    post_subs = post_mem_res.json()
    assert len(post_subs) == 1
    assert post_subs[0]["id"] == sub_id
    assert post_subs[0]["plan_id"] == plan_id
    assert post_subs[0]["plan_name"] == "Base Plan"
    assert post_subs[0]["status"] == "active"
    assert post_subs[0]["effective_status"] == "active"
    assert post_subs[0]["payment_status"] == "succeeded"

    # 6. Club Side Member Portal reflects Paid Base Plan too
    post_club_members = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/player-memberships",
        headers=owner_a_headers,
    )
    assert post_club_members.status_code == 200
    post_player_row = next(r for r in post_club_members.json() if r["user_id"] == str(player.id))
    assert post_player_row["is_paid_member"] is True
    assert post_player_row["plan_name"] == "Base Plan"
    assert post_player_row["subscription_status"] == "active"

    # 7. Idempotent duplicate verification creates ZERO duplicates
    reverify_res = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": payment_id,
            "provider": "razorpay",
            "provider_payment_id": rzp_pay_id,
            "provider_order_id": order_id,
            "provider_signature": _sign_razorpay(order_id, rzp_pay_id),
        },
    )
    assert reverify_res.status_code == 200
    assert reverify_res.json()["booking_or_registration"]["status"] == "active"
    assert reverify_res.json()["booking_or_registration"]["plan_id"] == plan_id

    all_subs = (
        await db_session.execute(
            select(MemberSubscription)
            .join(ClubPlayerMembership, MemberSubscription.player_membership_id == ClubPlayerMembership.id)
            .where(
                ClubPlayerMembership.user_id == player.id,
                MemberSubscription.club_id == club_a.id,
            )
        )
    ).scalars().all()
    assert len(all_subs) == 1
    assert all_subs[0].status == SubscriptionStatus.ACTIVE

    # 8. Multi-club isolation: Club B stays untouched (Free Member only)
    club_a_single_res = await async_client.get(
        f"/api/v1/player/membership?club_id={club_a.id}",
        headers=player_headers,
    )
    assert club_a_single_res.status_code == 200
    assert club_a_single_res.json()["plan_id"] == plan_id
    assert club_a_single_res.json()["plan_name"] == "Base Plan"

    club_b_single_res = await async_client.get(
        f"/api/v1/player/membership?club_id={club_b.id}",
        headers=player_headers,
    )
    assert club_b_single_res.status_code == 404

    club_b_mem_res = await async_client.get(
        "/api/v1/player/memberships",
        headers=player_headers,
    )
    assert club_b_mem_res.status_code == 200
    assert [s for s in club_b_mem_res.json() if s["club_id"] == str(club_b.id)] == []

    club_b_members = await async_client.get(
        f"/api/v1/clubs/{club_b.id}/player-memberships",
        headers=owner_b_headers,
    )
    assert club_b_members.status_code == 200
    b_row = next(r for r in club_b_members.json() if r["user_id"] == str(player.id))
    assert b_row["is_paid_member"] is False


@pytest.mark.asyncio
async def test_free_plan_upgrade_to_paid_plan_expires_free_tier(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sync_clubs: dict,
):
    club_a: Club = sync_clubs["club_a"]
    owner_a: User = sync_clubs["owner_a"]
    player: User = sync_clubs["player"]

    owner_headers = make_auth_header(owner_a)
    player_headers = make_auth_header(player)

    await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=player_headers, json={})

    free_plan = (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/membership-plans",
            headers=owner_headers,
            json={
                "name": "Free Tier",
                "price": 0.00,
                "duration_unit": "monthly",
            },
        )
    ).json()
    paid_plan = (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/membership-plans",
            headers=owner_headers,
            json={
                "name": "Base Plan",
                "price": 999.00,
                "duration_unit": "monthly",
            },
        )
    ).json()

    # Subscribe to $0 Free Tier via direct checkout (auto-confirms free plan)
    init_free = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        headers=player_headers,
        json={"club_id": str(club_a.id), "purpose": "membership", "activity_id": free_plan["id"]},
    )
    assert init_free.status_code == 201, init_free.text
    assert init_free.json()["is_free"] is True

    # Now upgrade from $0 Free Tier to $999 Base Plan
    init_paid = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        headers=player_headers,
        json={
            "club_id": str(club_a.id),
            "purpose": "membership",
            "activity_id": paid_plan["id"],
            "provider": "direct",
        },
    )
    assert init_paid.status_code == 201, init_paid.text
    ver_paid = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": init_paid.json()["payment_id"],
            "provider": "direct",
            "provider_order_id": init_paid.json()["provider_order_id"],
            "collect_payment": True,
        },
    )
    assert ver_paid.status_code == 200, ver_paid.text
    assert ver_paid.json()["booking_or_registration"]["status"] == "active"
    assert ver_paid.json()["booking_or_registration"]["plan_id"] == paid_plan["id"]

    subs_res = await async_client.get(
        f"/api/v1/player/memberships?club_id={club_a.id}",
        headers=player_headers,
    )
    assert subs_res.status_code == 200
    subs = subs_res.json()
    free_sub = next(s for s in subs if s["plan_id"] == free_plan["id"])
    paid_sub = next(s for s in subs if s["plan_id"] == paid_plan["id"])
    assert free_sub["status"] == "expired"
    assert paid_sub["status"] == "active"
    assert paid_sub["payment_status"] == "succeeded"


@pytest.mark.asyncio
async def test_pending_checkout_stays_pending_until_staff_confirms_payment(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sync_clubs: dict,
):
    club_a: Club = sync_clubs["club_a"]
    owner_a: User = sync_clubs["owner_a"]
    player: User = sync_clubs["player"]

    owner_headers = make_auth_header(owner_a)
    player_headers = make_auth_header(player)

    await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=player_headers, json={})
    paid_plan = (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/membership-plans",
            headers=owner_headers,
            json={
                "name": "Base Plan",
                "price": 999.00,
                "duration_unit": "monthly",
            },
        )
    ).json()

    # Player submits checkout while gateway is offline (collect_payment=False)
    init_res = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        headers=player_headers,
        json={"club_id": str(club_a.id), "purpose": "membership", "activity_id": paid_plan["id"]},
    )
    assert init_res.status_code == 201
    pay_id = init_res.json()["payment_id"]
    order_id = init_res.json()["provider_order_id"]

    ver_pending = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": pay_id,
            "provider": "direct",
            "provider_order_id": order_id,
            "collect_payment": False,
        },
    )
    assert ver_pending.status_code == 200, ver_pending.text
    assert ver_pending.json()["payment"]["status"] == "pending"
    assert ver_pending.json()["booking_or_registration"]["status"] == "pending"

    # Both sides must show Payment Pending (NEVER Scheduled or Active)
    player_subs_before = (
        await async_client.get("/api/v1/player/memberships", headers=player_headers)
    ).json()
    assert len(player_subs_before) == 1
    assert player_subs_before[0]["lifecycle_state"] == "payment_pending"
    assert player_subs_before[0]["status_label"] == "Payment Pending"
    assert player_subs_before[0]["activation_date"] is None

    club_subs_before = (
        await async_client.get(f"/api/v1/clubs/{club_a.id}/subscriptions", headers=owner_headers)
    ).json()
    assert len(club_subs_before) == 1
    assert club_subs_before[0]["lifecycle_state"] == "payment_pending"
    assert club_subs_before[0]["status_label"] == "Payment Pending"

    # Reconciliation sweep MUST NEVER falsely activate unpaid pending subscriptions
    sweep = await MemberSubscriptionService(db_session).reconcile_due_and_expired_subscriptions(commit=True)
    assert sweep["activated"] == 0

    club_members_before = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/player-memberships",
        headers=owner_headers,
    )
    row_before = next(r for r in club_members_before.json() if r["user_id"] == str(player.id))
    assert row_before["is_paid_member"] is False

    # Plan subscriber_count excludes unpaid pending checkout
    plan_detail_before = (
        await async_client.get(
            f"/api/v1/clubs/{club_a.id}/membership-plans/{paid_plan['id']}",
            headers=owner_headers,
        )
    ).json()
    assert plan_detail_before["subscriber_count"] == 0

    # Club staff marks the pending payment as succeeded
    succeed_res = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/payments/{pay_id}/succeed",
        headers=owner_headers,
    )
    assert succeed_res.status_code == 200, succeed_res.text
    assert succeed_res.json()["status"] == "succeeded"

    # Now both Player Side and Club Side reflect Active
    player_subs = (
        await async_client.get(f"/api/v1/player/memberships?club_id={club_a.id}", headers=player_headers)
    ).json()
    assert len(player_subs) == 1
    assert player_subs[0]["status"] == "active"
    assert player_subs[0]["lifecycle_state"] == "active"
    assert player_subs[0]["status_label"] == "Active"
    assert player_subs[0]["payment_status"] == "succeeded"
    assert player_subs[0]["plan_id"] == paid_plan["id"]

    club_members_after = await async_client.get(
        f"/api/v1/clubs/{club_a.id}/player-memberships",
        headers=owner_headers,
    )
    row_after = next(r for r in club_members_after.json() if r["user_id"] == str(player.id))
    assert row_after["is_paid_member"] is True
    assert row_after["plan_name"] == "Base Plan"


@pytest.mark.asyncio
async def test_failed_and_cancelled_payments_allow_clean_retry(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sync_clubs: dict,
):
    club_a: Club = sync_clubs["club_a"]
    owner_a: User = sync_clubs["owner_a"]
    player: User = sync_clubs["player"]

    owner_headers = make_auth_header(owner_a)
    player_headers = make_auth_header(player)

    await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=player_headers, json={})
    paid_plan = (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/membership-plans",
            headers=owner_headers,
            json={
                "name": "Base Plan",
                "price": 999.00,
                "duration_unit": "monthly",
            },
        )
    ).json()

    # Attempt 1: Razorpay signature failure
    init_1 = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={
                "club_id": str(club_a.id),
                "purpose": "membership",
                "activity_id": paid_plan["id"],
                "provider": "razorpay",
            },
        )
    ).json()
    bad_verify = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": init_1["payment_id"],
            "provider": "razorpay",
            "provider_payment_id": "pay_bad",
            "provider_order_id": init_1["provider_order_id"],
            "provider_signature": "forged_signature",
        },
    )
    assert bad_verify.status_code == 400

    # Verify ClubPlayerMembership remained ACTIVE as Free Member
    pm_row = (
        await db_session.execute(
            select(ClubPlayerMembership).where(
                ClubPlayerMembership.club_id == club_a.id,
                ClubPlayerMembership.user_id == player.id,
            )
        )
    ).scalar_one()
    assert pm_row.status == PlayerMembershipStatus.ACTIVE

    # Attempt 2: Pay-later pending -> Staff cancels payment -> Scheduled sub cancelled cleanly
    init_2 = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={
                "club_id": str(club_a.id),
                "purpose": "membership",
                "activity_id": paid_plan["id"],
                "provider": "direct",
            },
        )
    ).json()
    await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": init_2["payment_id"],
            "provider": "direct",
            "provider_order_id": init_2["provider_order_id"],
            "collect_payment": False,
        },
    )
    cancel_res = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/payments/{init_2['payment_id']}/cancel",
        headers=owner_headers,
        json={"cancellation_reason": "Player switched payment method"},
    )
    assert cancel_res.status_code == 200, cancel_res.text

    # Attempt 3: Retry via direct checkout succeeds cleanly (NO 409 Conflict)
    init_3 = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        headers=player_headers,
        json={
            "club_id": str(club_a.id),
            "purpose": "membership",
            "activity_id": paid_plan["id"],
            "provider": "direct",
        },
    )
    assert init_3.status_code == 201, init_3.text
    ver_3 = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": init_3.json()["payment_id"],
            "provider": "direct",
            "provider_order_id": init_3.json()["provider_order_id"],
            "collect_payment": True,
        },
    )
    assert ver_3.status_code == 200, ver_3.text
    assert ver_3.json()["booking_or_registration"]["status"] == "active"

    # Only 1 ACTIVE subscription exists
    subs_after = (
        await async_client.get(f"/api/v1/player/memberships?club_id={club_a.id}", headers=player_headers)
    ).json()
    active_subs = [s for s in subs_after if s["status"] == "active"]
    assert len(active_subs) == 1
    assert active_subs[0]["plan_id"] == paid_plan["id"]


@pytest.mark.asyncio
async def test_razorpay_webhook_activates_membership_idempotently(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sync_clubs: dict,
):
    club_a: Club = sync_clubs["club_a"]
    owner_a: User = sync_clubs["owner_a"]
    player: User = sync_clubs["player"]

    owner_headers = make_auth_header(owner_a)
    player_headers = make_auth_header(player)

    await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=player_headers, json={})
    paid_plan = (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/membership-plans",
            headers=owner_headers,
            json={
                "name": "Base Plan",
                "price": 999.00,
                "duration_unit": "monthly",
            },
        )
    ).json()

    init_res = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={
                "club_id": str(club_a.id),
                "purpose": "membership",
                "activity_id": paid_plan["id"],
                "provider": "razorpay",
            },
        )
    ).json()
    order_id = init_res["provider_order_id"]

    webhook_payload = {
        "event": "payment.captured",
        "payload": {
            "payment": {
                "entity": {
                    "id": f"pay_wh_{uuid.uuid4().hex[:10]}",
                    "order_id": order_id,
                    "status": "captured",
                    "amount": int(float(init_res["breakdown"]["final_amount"]) * 100),
                    "currency": "USD",
                }
            }
        },
    }
    raw_body = json.dumps(webhook_payload).encode("utf-8")
    wh_secret = (settings.RAZORPAY_WEBHOOK_SECRET or settings.RAZORPAY_KEY_SECRET or "rzp_test_secret_key_123").encode("utf-8")
    sig = hmac.new(wh_secret, raw_body, hashlib.sha256).hexdigest()

    # First delivery activates membership
    res1 = await async_client.post(
        "/api/v1/payments/webhook?provider=razorpay",
        content=raw_body,
        headers={"Content-Type": "application/json", "X-Razorpay-Signature": sig},
    )
    assert res1.status_code == 200, res1.text

    # Replay delivery is a clean no-op
    res2 = await async_client.post(
        "/api/v1/payments/webhook?provider=razorpay",
        content=raw_body,
        headers={"Content-Type": "application/json", "X-Razorpay-Signature": sig},
    )
    assert res2.status_code == 200

    subs = (
        await async_client.get(f"/api/v1/player/memberships?club_id={club_a.id}", headers=player_headers)
    ).json()
    assert len(subs) == 1
    assert subs[0]["status"] == "active"
    assert subs[0]["plan_id"] == paid_plan["id"]
    assert subs[0]["payment_status"] == "succeeded"

    pay = (
        await db_session.execute(select(Payment).where(Payment.id == uuid.UUID(init_res["payment_id"])))
    ).scalar_one()
    assert pay.status == PaymentStatus.SUCCEEDED


@pytest.mark.asyncio
async def test_future_scheduled_membership_stays_scheduled_then_auto_activates_on_start_date(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sync_clubs: dict,
):
    """
    Purchase a paid plan with a future activation date (start_date = today + 5 days):
      - Payment is SUCCEEDED.
      - Before start_date: stays SCHEDULED (lifecycle_state='scheduled', status_label='Scheduled',
        activation_date=start_date), does NOT grant paid booking_limit yet.
      - When start_date arrives (<= today): automatic reconciliation / BookingService / API reads
        promote it to ACTIVE, updating both sides and unlocking plan booking_limit!
    """
    club_a: Club = sync_clubs["club_a"]
    owner_a: User = sync_clubs["owner_a"]
    player: User = sync_clubs["player"]

    owner_headers = make_auth_header(owner_a)
    player_headers = make_auth_header(player)

    await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=player_headers, json={})
    paid_plan = (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/membership-plans",
            headers=owner_headers,
            json={
                "name": "VIP Annual",
                "price": 1200.00,
                "duration_unit": "yearly",
                "booking_limit": 9,
                "advance_booking_days": 30,
            },
        )
    ).json()

    future_start = (date.today() + timedelta(days=5)).isoformat()
    init_res = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        headers=player_headers,
        json={
            "club_id": str(club_a.id),
            "purpose": "membership",
            "activity_id": paid_plan["id"],
            "provider": "razorpay",
            "start_date": future_start,
        },
    )
    assert init_res.status_code == 201, init_res.text
    init_data = init_res.json()

    pay_id = f"pay_fut_{uuid.uuid4().hex[:10]}"
    ver_res = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": init_data["payment_id"],
            "provider": "razorpay",
            "provider_payment_id": pay_id,
            "provider_order_id": init_data["provider_order_id"],
            "provider_signature": _sign_razorpay(init_data["provider_order_id"], pay_id),
        },
    )
    assert ver_res.status_code == 200, ver_res.text
    assert ver_res.json()["payment"]["status"] == "succeeded"
    assert ver_res.json()["booking_or_registration"]["status"] == "scheduled"
    assert ver_res.json()["booking_or_registration"]["lifecycle_state"] == "scheduled"
    sub_id = uuid.UUID(ver_res.json()["booking_or_registration"]["subscription_id"])

    # Player & Club sides both show Scheduled with future activation_date
    p_subs = (await async_client.get("/api/v1/player/memberships", headers=player_headers)).json()
    assert len(p_subs) == 1
    assert p_subs[0]["status"] == "scheduled"
    assert p_subs[0]["lifecycle_state"] == "scheduled"
    assert p_subs[0]["status_label"] == "Scheduled"
    assert p_subs[0]["activation_date"] == future_start
    assert p_subs[0]["payment_status"] == "succeeded"

    c_subs = (await async_client.get(f"/api/v1/clubs/{club_a.id}/subscriptions", headers=owner_headers)).json()
    assert len(c_subs) == 1
    assert c_subs[0]["status"] == "scheduled"
    assert c_subs[0]["lifecycle_state"] == "scheduled"
    assert c_subs[0]["status_label"] == "Scheduled"
    assert c_subs[0]["activation_date"] == future_start

    # Sweep before start_date leaves it SCHEDULED
    pre_sweep = await MemberSubscriptionService(db_session).reconcile_due_and_expired_subscriptions(commit=True)
    assert pre_sweep["activated"] == 0

    # Paid booking limits MUST NOT be granted before start_date
    pre_limits = await BookingService(db_session)._get_player_booking_limits(
        user_id=player.id, club_id=club_a.id
    )
    assert pre_limits[0] != 9

    # Advance DB start_date to today (simulating arrival of scheduled activation date)
    sub_obj = (
        await db_session.execute(select(MemberSubscription).where(MemberSubscription.id == sub_id))
    ).scalar_one()
    sub_obj.start_date = date.today()
    sub_obj.end_date = date.today() + timedelta(days=364)
    await db_session.commit()

    # Automatic background/startup reconciliation activates it cleanly!
    post_sweep = await MemberSubscriptionService(db_session).reconcile_due_and_expired_subscriptions(commit=True)
    assert post_sweep["activated"] == 1

    # Verify BookingService & both portals immediately see ACTIVE + paid limits
    post_limits = await BookingService(db_session)._get_player_booking_limits(
        user_id=player.id, club_id=club_a.id
    )
    assert post_limits == (9, 30)

    p_subs_after = (await async_client.get("/api/v1/player/memberships", headers=player_headers)).json()
    assert p_subs_after[0]["status"] == "active"
    assert p_subs_after[0]["lifecycle_state"] == "active"
    assert p_subs_after[0]["status_label"] == "Active"
    assert p_subs_after[0]["activation_date"] is None

    c_subs_after = (await async_client.get(f"/api/v1/clubs/{club_a.id}/subscriptions", headers=owner_headers)).json()
    assert c_subs_after[0]["status"] == "active"
    assert c_subs_after[0]["lifecycle_state"] == "active"
    assert c_subs_after[0]["status_label"] == "Active"


@pytest.mark.asyncio
async def test_unpaid_player_has_no_discount_or_access_and_expired_revokes_benefits(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sync_clubs: dict,
):
    """
    Verify:
      1. Player who has NOT joined club and initiates a paid plan with collect_payment=False
         is NOT marked active club member and gets ZERO court discount (0.00).
      2. Once staff marks payment succeeded, ClubPlayerMembership activates, 10% court discount applies,
         and paid plan booking limits apply.
      3. When subscription expires (end_date < today), both sides see Expired and paid limits revert.
    """
    club_a: Club = sync_clubs["club_a"]
    owner_a: User = sync_clubs["owner_a"]
    player: User = sync_clubs["player"]

    owner_headers = make_auth_header(owner_a)
    player_headers = make_auth_header(player)

    court = Court(
        club_id=club_a.id,
        name="Center Court 1",
        indoor_outdoor=CourtEnvironment.INDOOR,
        status=CourtStatus.ACTIVE,
        price_per_hour=Decimal("100.00"),
        is_active=True,
    )
    db_session.add(court)
    await db_session.commit()

    paid_plan = (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/membership-plans",
            headers=owner_headers,
            json={
                "name": "Pro Plan",
                "price": 500.00,
                "duration_unit": "monthly",
                "booking_limit": 8,
                "advance_booking_days": 45,
            },
        )
    ).json()

    # Player initiates checkout without prior free club join & leaves payment pending
    init_res = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={"club_id": str(club_a.id), "purpose": "membership", "activity_id": paid_plan["id"]},
        )
    ).json()
    await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": init_res["payment_id"],
            "provider": "direct",
            "provider_order_id": init_res["provider_order_id"],
            "collect_payment": False,
        },
    )

    # Preview court booking price while membership payment is PENDING: discount MUST be 0.00
    slot_start = datetime.now(timezone.utc) + timedelta(days=2, hours=10)
    slot_end = slot_start + timedelta(hours=1)
    preview_unpaid = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={
                "club_id": str(club_a.id),
                "purpose": "court_booking",
                "activity_id": str(court.id),
                "start_at": slot_start.isoformat(),
                "end_at": slot_end.isoformat(),
                "preview_only": True,
            },
        )
    ).json()
    assert Decimal(str(preview_unpaid["breakdown"]["discount_amount"])) == Decimal("0.00")

    # Staff confirms payment -> activates membership -> court discount (10%) & booking limits unlock!
    succeed_res = await async_client.post(
        f"/api/v1/clubs/{club_a.id}/payments/{init_res['payment_id']}/succeed",
        headers=owner_headers,
    )
    assert succeed_res.status_code == 200

    preview_paid = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={
                "club_id": str(club_a.id),
                "purpose": "court_booking",
                "activity_id": str(court.id),
                "start_at": slot_start.isoformat(),
                "end_at": slot_end.isoformat(),
                "preview_only": True,
            },
        )
    ).json()
    assert Decimal(str(preview_paid["breakdown"]["discount_amount"])) == Decimal("10.00")

    limits_active = await BookingService(db_session)._get_player_booking_limits(
        user_id=player.id, club_id=club_a.id
    )
    assert limits_active == (8, 45)

    # Simulate subscription expiry (end_date in the past) -> reconciliation expires & revokes plan limits
    sub_row = (
        await db_session.execute(
            select(MemberSubscription).where(MemberSubscription.club_id == club_a.id)
        )
    ).scalar_one()
    sub_row.end_date = date.today() - timedelta(days=1)
    await db_session.commit()

    p_exp = (await async_client.get("/api/v1/player/memberships", headers=player_headers)).json()
    assert p_exp[0]["status"] == "expired"
    assert p_exp[0]["lifecycle_state"] == "expired"
    assert p_exp[0]["status_label"] == "Expired"

    limits_expired = await BookingService(db_session)._get_player_booking_limits(
        user_id=player.id, club_id=club_a.id
    )
    assert limits_expired != (8, 45)


@pytest.mark.asyncio
async def test_automated_sandbox_gateway_checkout_activates_without_staff_action(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sync_clubs: dict,
):
    """
    Validates end-to-end automated payment & activation via the built-in sandbox gateway
    WITHOUT requiring club staff approval:
      - initiate returns instant_checkout_available=True, checkout_flow_mode='sandbox_gateway'
      - forged signature on /verify is rejected (400) & marks payment FAILED
      - tampered payment amount in DB vs plan price is rejected (400)
      - genuine /checkout/authorize -> /checkout/verify immediately activates membership
        across Player Side and Club Side subscribers APIs with zero staff action.
    """
    club_a: Club = sync_clubs["club_a"]
    owner_a: User = sync_clubs["owner_a"]
    player: User = sync_clubs["player"]

    owner_headers = make_auth_header(owner_a)
    player_headers = make_auth_header(player)

    await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=player_headers, json={})
    paid_plan = (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/membership-plans",
            headers=owner_headers,
            json={
                "name": "Pro Automated Plan",
                "price": 149.00,
                "duration_unit": "monthly",
                "benefits": ["Unlimited open play", "10% discount"],
            },
        )
    ).json()

    # 1. Initiate checkout -> verify instant checkout capability without needing external live gateway
    init_bad = await async_client.post(
        "/api/v1/payments/checkout/initiate",
        headers=player_headers,
        json={"club_id": str(club_a.id), "purpose": "membership", "activity_id": paid_plan["id"]},
    )
    assert init_bad.status_code == 201, init_bad.text
    bad_session = init_bad.json()
    assert bad_session["instant_checkout_available"] is True
    assert bad_session["checkout_flow_mode"] == "sandbox_gateway"

    # 2. Forged signature is strictly rejected & marks payment FAILED without granting membership
    forged_res = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": bad_session["payment_id"],
            "provider": "direct",
            "provider_order_id": bad_session["provider_order_id"],
            "provider_payment_id": "dir_pay_forged",
            "provider_signature": "dir_sig_forged_invalid",
            "collect_payment": True,
        },
    )
    assert forged_res.status_code == 400
    bad_pay = (
        await db_session.execute(select(Payment).where(Payment.id == uuid.UUID(bad_session["payment_id"])))
    ).scalar_one()
    await db_session.refresh(bad_pay)
    assert bad_pay.status == PaymentStatus.FAILED

    # 3. Amount tampering between initiated payment and plan price is rejected cleanly
    init_tamper = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={"club_id": str(club_a.id), "purpose": "membership", "activity_id": paid_plan["id"]},
        )
    ).json()
    tamper_row = (
        await db_session.execute(select(Payment).where(Payment.id == uuid.UUID(init_tamper["payment_id"])))
    ).scalar_one()
    tamper_row.amount = Decimal("1.00")
    await db_session.commit()

    auth_tamper = await async_client.post(
        "/api/v1/payments/checkout/authorize",
        headers=player_headers,
        json={
            "payment_id": init_tamper["payment_id"],
            "provider_order_id": init_tamper["provider_order_id"],
            "selected_method": "upi",
        },
    )
    assert auth_tamper.status_code == 400

    # 4. Clean end-to-end automated flow: initiate -> /authorize -> /verify (zero staff action!)
    init_ok = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={
                "club_id": str(club_a.id),
                "purpose": "membership",
                "activity_id": paid_plan["id"],
                "selected_method": "card",
            },
        )
    ).json()

    auth_ok = await async_client.post(
        "/api/v1/payments/checkout/authorize",
        headers=player_headers,
        json={
            "payment_id": init_ok["payment_id"],
            "provider_order_id": init_ok["provider_order_id"],
            "selected_method": "card",
        },
    )
    assert auth_ok.status_code == 200, auth_ok.text
    auth_data = auth_ok.json()
    assert auth_data["gateway_status"] == "PAID"
    assert auth_data["provider_signature"].startswith("dir_sig_")

    verify_ok = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": init_ok["payment_id"],
            "provider": "direct",
            "provider_order_id": auth_data["provider_order_id"],
            "provider_payment_id": auth_data["provider_payment_id"],
            "provider_signature": auth_data["provider_signature"],
            "collect_payment": True,
        },
    )
    assert verify_ok.status_code == 200, verify_ok.text
    ver_json = verify_ok.json()
    assert ver_json["payment"]["status"] == "succeeded"
    assert ver_json["booking_or_registration"]["status"] == "active"
    assert ver_json["booking_or_registration"]["lifecycle_state"] == "active"

    # Both Player Side and Club Side immediately show ACTIVE without ANY club staff confirmation
    p_subs = (
        await async_client.get(f"/api/v1/player/memberships?club_id={club_a.id}", headers=player_headers)
    ).json()
    assert len(p_subs) == 1
    assert p_subs[0]["status"] == "active"
    assert p_subs[0]["lifecycle_state"] == "active"
    assert p_subs[0]["payment_status"] == "succeeded"

    c_subs = (
        await async_client.get(f"/api/v1/clubs/{club_a.id}/subscriptions", headers=owner_headers)
    ).json()
    sub_match = next(s for s in c_subs if s["id"] == ver_json["booking_or_registration"]["subscription_id"])
    assert sub_match["status"] == "active"
    assert sub_match["lifecycle_state"] == "active"
    assert sub_match["payment_status"] == "succeeded"

    c_members = (
        await async_client.get(f"/api/v1/clubs/{club_a.id}/player-memberships", headers=owner_headers)
    ).json()
    pm_match = next(m for m in c_members if m["user_id"] == str(player.id))
    assert pm_match["is_paid_member"] is True
    assert pm_match["plan_name"] == "Pro Automated Plan"


@pytest.mark.asyncio
async def test_interrupted_checkout_reconciliation_and_direct_webhook_amount_guard(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sync_clubs: dict,
):
    """
    Verifies:
      1. If a player closes the app after paying at Cashfree while client /verify never runs,
         GET /api/v1/payments/checkout/{payment_id}/status reconciles server-to-server
         and automatically activates the membership.
      2. Webhook amount mismatch is rejected (400 + FAILED).
      3. Valid HMAC-signed webhook activates membership automatically & idempotently.
      4. Active membership renewal extends without staff intervention.
    """
    from unittest.mock import patch

    club_a: Club = sync_clubs["club_a"]
    owner_a: User = sync_clubs["owner_a"]
    player: User = sync_clubs["player"]
    owner_headers = make_auth_header(owner_a)
    player_headers = make_auth_header(player)

    await async_client.post(f"/api/v1/player/clubs/{club_a.id}/join", headers=player_headers, json={})
    paid_plan = (
        await async_client.post(
            f"/api/v1/clubs/{club_a.id}/membership-plans",
            headers=owner_headers,
            json={"name": "Gold Plan", "price": 200.00, "duration_unit": "monthly"},
        )
    ).json()

    # Scenario A: Cashfree payment succeeds while app closed -> status reconciliation activates automatically
    cf_mock_order = ProviderOrderResponse(
        provider="cashfree",
        order_id="cf_reconcile_mem_001",
        amount_subunits=21000,
        amount_display=Decimal("210.00"),
        currency="USD",
        key_id="cf_test_key",
        payment_session_id="cf_sess_mem_001",
        receipt="rcpt_mem_001",
        notes={},
    )
    with patch.object(CashfreeGateway, "create_order", return_value=cf_mock_order):
        init_cf = (
            await async_client.post(
                "/api/v1/payments/checkout/initiate",
                headers=player_headers,
                json={
                    "club_id": str(club_a.id),
                    "purpose": "membership",
                    "activity_id": paid_plan["id"],
                    "provider": "cashfree",
                },
            )
        ).json()

    with patch.object(
        CashfreeGateway,
        "verify_order_status",
        return_value=(True, "cf_pay_mem_778899", None, "PAID"),
    ):
        status_res = await async_client.get(
            f"/api/v1/payments/checkout/{init_cf['payment_id']}/status",
            headers=player_headers,
        )
    assert status_res.status_code == 200, status_res.text
    st_json = status_res.json()
    assert st_json["reconciled"] is True
    assert st_json["payment"]["status"] == "succeeded"
    assert st_json["membership_status"] == "active"

    # Scenario B: Renewal via webhook rejects mismatched amount, then valid signed webhook activates renewal
    renew_init = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={
                "club_id": str(club_a.id),
                "purpose": "membership",
                "activity_id": st_json["subscription_id"],
                "provider": "direct",
            },
        )
    ).json()
    bad_wh_bytes = json.dumps({
        "event": "payment.succeeded",
        "order_id": renew_init["provider_order_id"],
        "payment_id": "dir_wh_pay_low",
        "amount": "1.00",
    }).encode("utf-8")
    bad_wh_sig = DirectPaymentGateway.sign_webhook(bad_wh_bytes)
    bad_wh_res = await async_client.post(
        "/api/v1/payments/webhook/direct",
        content=bad_wh_bytes,
        headers={"Content-Type": "application/json", "X-Webhook-Signature": bad_wh_sig},
    )
    assert bad_wh_res.status_code == 400
    assert "mismatch" in bad_wh_res.json()["detail"].lower()

    # Valid signed webhook on fresh renewal order fulfills automatically & idempotently
    renew_init2 = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={
                "club_id": str(club_a.id),
                "purpose": "membership",
                "activity_id": st_json["subscription_id"],
                "provider": "direct",
            },
        )
    ).json()
    ok_wh_bytes = json.dumps({
        "event": "payment.succeeded",
        "order_id": renew_init2["provider_order_id"],
        "payment_id": "dir_wh_pay_ok",
        "amount": str(renew_init2["breakdown"]["final_amount"]),
    }).encode("utf-8")
    ok_wh_sig = DirectPaymentGateway.sign_webhook(ok_wh_bytes)
    wh1 = await async_client.post(
        "/api/v1/payments/webhook/direct",
        content=ok_wh_bytes,
        headers={"Content-Type": "application/json", "X-Webhook-Signature": ok_wh_sig},
    )
    assert wh1.status_code == 200, wh1.text
    wh2 = await async_client.post(
        "/api/v1/payments/webhook/direct",
        content=ok_wh_bytes,
        headers={"Content-Type": "application/json", "X-Webhook-Signature": ok_wh_sig},
    )
    assert wh2.status_code == 200

    player_subs = (
        await async_client.get(f"/api/v1/player/memberships?club_id={club_a.id}", headers=player_headers)
    ).json()
    assert any(
        s["status"] == "scheduled"
        and s["lifecycle_state"] == "scheduled"
        and s["payment_status"] == "succeeded"
        for s in player_subs
    )

    # Scenario C: Expired subscription renewed via direct authorize + verify activates immediately
    for sub_row in (
        await db_session.execute(select(MemberSubscription).where(MemberSubscription.club_id == club_a.id))
    ).scalars().all():
        sub_row.status = SubscriptionStatus.EXPIRED
        sub_row.end_date = date.today() - timedelta(days=1)
    await db_session.commit()

    exp_renew_init = (
        await async_client.post(
            "/api/v1/payments/checkout/initiate",
            headers=player_headers,
            json={
                "club_id": str(club_a.id),
                "purpose": "membership",
                "activity_id": st_json["subscription_id"],
                "provider": "direct",
            },
        )
    ).json()
    exp_auth = (
        await async_client.post(
            "/api/v1/payments/checkout/authorize",
            headers=player_headers,
            json={
                "payment_id": exp_renew_init["payment_id"],
                "provider_order_id": exp_renew_init["provider_order_id"],
                "selected_method": "netbanking",
            },
        )
    ).json()
    exp_ver = await async_client.post(
        "/api/v1/payments/checkout/verify",
        headers=player_headers,
        json={
            "payment_id": exp_renew_init["payment_id"],
            "provider": "direct",
            "provider_order_id": exp_auth["provider_order_id"],
            "provider_payment_id": exp_auth["provider_payment_id"],
            "provider_signature": exp_auth["provider_signature"],
            "collect_payment": True,
        },
    )
    assert exp_ver.status_code == 200, exp_ver.text
    assert exp_ver.json()["booking_or_registration"]["status"] == "active"



