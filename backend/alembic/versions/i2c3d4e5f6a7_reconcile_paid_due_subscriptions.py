"""Reconcile due payment-verified subscriptions and overdue active subscriptions.

Revision ID: i2c3d4e5f6a7
Revises: h1b2c3d4e5f6
Create Date: 2026-12-04 20:50:00.000000

Safely repairs ONLY:
  1. member_subscriptions in SCHEDULED status whose start_date <= CURRENT_DATE <= end_date
     AND either plan.price <= 0 OR linked payment has status SUCCEEDED / PARTIALLY_REFUNDED.
  2. member_subscriptions in ACTIVE (or paid SCHEDULED) status whose end_date < CURRENT_DATE -> EXPIRED.

Strictly preserves:
  - Unpaid/pending subscriptions (Payment.status != SUCCEEDED) — never activated without payment.
  - Legitimate future-dated paid subscriptions (start_date > CURRENT_DATE).
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal
import logging
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

logger = logging.getLogger(__name__)

revision: str = "i2c3d4e5f6a7"
down_revision: Union[str, None] = "h1b2c3d4e5f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _resolve_enum_labels(bind: sa.Connection, pg_type_name: str, defaults: dict[str, str]) -> dict[str, str]:
    resolved = dict(defaults)
    if bind.dialect.name == "postgresql":
        rows = bind.execute(
            sa.text(
                "SELECT e.enumlabel FROM pg_enum e "
                "JOIN pg_type t ON t.oid = e.enumtypid "
                "WHERE t.typname = :typname"
            ),
            {"typname": pg_type_name},
        ).fetchall()
        labels = [r[0] for r in rows]
        for k, fallback in defaults.items():
            for cand in (k.upper(), k.lower(), fallback):
                if cand in labels:
                    resolved[k] = cand
                    break
    return resolved


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())
    if not {"member_subscriptions", "membership_plans", "payments", "club_player_memberships"}.issubset(tables):
        return

    sub_labels = _resolve_enum_labels(
        bind,
        "subscription_status",
        {"active": "ACTIVE", "scheduled": "SCHEDULED", "expired": "EXPIRED", "cancelled": "CANCELLED"},
    )
    pm_labels = _resolve_enum_labels(
        bind,
        "player_membership_status",
        {"active": "ACTIVE", "inactive": "INACTIVE", "expired": "EXPIRED"},
    )

    today = date.today()
    now_dt = datetime.now(timezone.utc)

    # 1. Expire overdue ACTIVE rows first so partial unique index never conflicts
    active_rows = bind.execute(
        sa.text(
            "SELECT id, end_date FROM member_subscriptions "
            "WHERE LOWER(CAST(status AS TEXT)) = 'active' AND end_date < :today"
        ),
        {"today": today},
    ).mappings().all()
    for row in active_rows:
        bind.execute(
            sa.text("UPDATE member_subscriptions SET status = :st, updated_at = :now WHERE id = :id"),
            {"st": sub_labels["expired"], "now": now_dt, "id": row["id"]},
        )

    # 2. Promote ONLY due (start_date <= today <= end_date) + payment-verified SCHEDULED subscriptions
    sched_rows = bind.execute(
        sa.text(
            "SELECT ms.id, ms.club_id, ms.player_membership_id, ms.start_date, ms.end_date, mp.price "
            "FROM member_subscriptions ms "
            "LEFT JOIN membership_plans mp ON mp.id = ms.membership_plan_id "
            "WHERE LOWER(CAST(ms.status AS TEXT)) = 'scheduled'"
        )
    ).mappings().all()

    for row in sched_rows:
        pmts = bind.execute(
            sa.text(
                "SELECT LOWER(CAST(status AS TEXT)) AS st FROM payments WHERE subscription_id = :sid"
            ),
            {"sid": row["id"]},
        ).mappings().all()
        is_free = Decimal(str(row["price"] or "0.00")) <= Decimal("0.00")
        has_verified = is_free or any(p["st"] in ("succeeded", "partially_refunded") for p in pmts)
        if not has_verified:
            continue

        start_d = row["start_date"]
        end_d = row["end_date"]
        if isinstance(start_d, str):
            start_d = date.fromisoformat(start_d[:10])
        if isinstance(end_d, str):
            end_d = date.fromisoformat(end_d[:10])

        if end_d < today:
            bind.execute(
                sa.text("UPDATE member_subscriptions SET status = :st, updated_at = :now WHERE id = :id"),
                {"st": sub_labels["expired"], "now": now_dt, "id": row["id"]},
            )
            continue

        if start_d <= today <= end_d:
            # Expire any prior ACTIVE sub for same (player_membership_id, club_id) before promoting
            bind.execute(
                sa.text(
                    "UPDATE member_subscriptions SET status = :exp, updated_at = :now "
                    "WHERE player_membership_id = :pm_id AND club_id = :cid "
                    "AND LOWER(CAST(status AS TEXT)) = 'active' AND id != :id"
                ),
                {
                    "exp": sub_labels["expired"],
                    "now": now_dt,
                    "pm_id": row["player_membership_id"],
                    "cid": row["club_id"],
                    "id": row["id"],
                },
            )
            bind.execute(
                sa.text("UPDATE member_subscriptions SET status = :act, updated_at = :now WHERE id = :id"),
                {"act": sub_labels["active"], "now": now_dt, "id": row["id"]},
            )
            bind.execute(
                sa.text(
                    "UPDATE club_player_memberships SET status = :act, updated_at = :now "
                    "WHERE id = :pm_id AND LOWER(CAST(status AS TEXT)) IN ('inactive', 'expired')"
                ),
                {"act": pm_labels["active"], "now": now_dt, "pm_id": row["player_membership_id"]},
            )


def downgrade() -> None:
    # Data reconciliation migration is intentionally non-destructive on downgrade.
    pass
