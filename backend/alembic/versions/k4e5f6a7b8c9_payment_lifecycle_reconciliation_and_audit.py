"""Payment lifecycle, automatic reconciliation, audit logging, and abandoned record repair.

Revision ID: k4e5f6a7b8c9
Revises: j3d4e5f6a7b8
Create Date: 2026-12-06 20:30:00.000000

Schema & Data Repair Migration:
1. Adds `initiated` and `expired` values to PostgreSQL `payment_status` enum cleanly.
2. Adds lifecycle, expiry, reconciliation, idempotency, refund, and fulfillment columns to `payments`.
3. Creates `payment_audit_logs` and `payment_webhook_events` tables.
4. Safely repairs stuck abandoned online `pending` payments without deleting any historical row:
   - Superseded online `pending` payments followed by a verified `succeeded`/`TEST_SUCCESS` payment for
     the same player/club/purpose are marked `cancelled` with an audit trail.
   - Unverified abandoned online checkout sessions older than 30 minutes are marked `expired`.
   - Any orphaned unpaid `pending`/`scheduled` MemberSubscription rows tied solely to repaired
     abandoned payments (when another active/paid subscription exists or payment was expired) are
     safely cancelled.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
from typing import Any, Sequence, Union
import uuid

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

logger = logging.getLogger(__name__)

revision: str = "k4e5f6a7b8c9"
down_revision: Union[str, None] = "j3d4e5f6a7b8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _ensure_utc(val: Any) -> datetime | None:
    if val is None:
        return None
    if isinstance(val, str):
        try:
            val = datetime.fromisoformat(val.replace("Z", "+00:00"))
        except ValueError:
            return None
    if isinstance(val, datetime):
        if val.tzinfo is None:
            return val.replace(tzinfo=timezone.utc)
        return val.astimezone(timezone.utc)
    return None


def _existing_columns(bind: sa.Connection, table_name: str) -> set[str]:
    inspector = sa.inspect(bind)
    if not inspector.has_table(table_name):
        return set()
    return {col["name"] for col in inspector.get_columns(table_name)}


def _existing_indexes(bind: sa.Connection, table_name: str) -> set[str]:
    inspector = sa.inspect(bind)
    if not inspector.has_table(table_name):
        return set()
    return {idx["name"] for idx in inspector.get_indexes(table_name) if idx.get("name")}


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    inspector = sa.inspect(bind)

    # 1. Expand PostgreSQL enum safely inside autocommit block (SQLAlchemy stores enum NAMES by default)
    if dialect == "postgresql":
        with op.get_context().autocommit_block():
            op.execute(sa.text("ALTER TYPE payment_status ADD VALUE IF NOT EXISTS 'INITIATED'"))
            op.execute(sa.text("ALTER TYPE payment_status ADD VALUE IF NOT EXISTS 'EXPIRED'"))
            op.execute(sa.text("ALTER TYPE payment_status ADD VALUE IF NOT EXISTS 'initiated'"))
            op.execute(sa.text("ALTER TYPE payment_status ADD VALUE IF NOT EXISTS 'expired'"))

    # 2. Add new lifecycle/reconciliation columns to payments idempotently
    existing_cols = _existing_columns(bind, "payments")
    columns_to_add = [
        ("initiated_at", sa.DateTime(timezone=True), True, None),
        ("expires_at", sa.DateTime(timezone=True), True, None),
        ("expired_at", sa.DateTime(timezone=True), True, None),
        ("reconciled_at", sa.DateTime(timezone=True), True, None),
        ("reconciliation_attempts", sa.Integer(), False, sa.text("0")),
        ("next_reconciliation_at", sa.DateTime(timezone=True), True, None),
        ("last_reconciliation_error", sa.Text(), True, None),
        ("idempotency_key", sa.String(length=128), True, None),
        ("provider_event_id", sa.String(length=128), True, None),
        ("refunded_amount", sa.Numeric(precision=10, scale=2), True, None),
        ("refunded_at", sa.DateTime(timezone=True), True, None),
        ("fulfillment_status", sa.String(length=32), False, sa.text("'pending'")),
        ("fulfillment_error", sa.Text(), True, None),
        ("fulfilled_at", sa.DateTime(timezone=True), True, None),
    ]
    for col_name, col_type, nullable, server_default in columns_to_add:
        if col_name not in existing_cols:
            op.add_column(
                "payments",
                sa.Column(col_name, col_type, nullable=nullable, server_default=server_default),
            )

    existing_idxs = _existing_indexes(bind, "payments")
    if "ix_payments_expires_at" not in existing_idxs:
        op.create_index("ix_payments_expires_at", "payments", ["expires_at"])
    if "ix_payments_next_reconciliation_at" not in existing_idxs:
        op.create_index("ix_payments_next_reconciliation_at", "payments", ["next_reconciliation_at"])
    if "ix_payments_idempotency_key" not in existing_idxs:
        op.create_index("ix_payments_idempotency_key", "payments", ["idempotency_key"], unique=True)
    if "ix_payments_provider_event_id" not in existing_idxs:
        op.create_index("ix_payments_provider_event_id", "payments", ["provider_event_id"])

    # 3. Create payment_audit_logs table
    uuid_type = postgresql.UUID(as_uuid=True) if dialect == "postgresql" else sa.String(36)
    if not inspector.has_table("payment_audit_logs"):
        op.create_table(
            "payment_audit_logs",
            sa.Column("id", uuid_type, primary_key=True, nullable=False),
            sa.Column("payment_id", uuid_type, sa.ForeignKey("payments.id", ondelete="CASCADE"), nullable=False),
            sa.Column("from_status", sa.String(length=40), nullable=True),
            sa.Column("to_status", sa.String(length=40), nullable=False),
            sa.Column("trigger_source", sa.String(length=64), nullable=False, server_default="system"),
            sa.Column("provider_status", sa.String(length=64), nullable=True),
            sa.Column("provider_event_id", sa.String(length=128), nullable=True),
            sa.Column("actor_user_id", uuid_type, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("message", sa.Text(), nullable=True),
            sa.Column("details_json", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_payment_audit_logs_payment_id", "payment_audit_logs", ["payment_id"])
        op.create_index("ix_payment_audit_logs_created_at", "payment_audit_logs", ["created_at"])

    # 4. Create payment_webhook_events table
    if not inspector.has_table("payment_webhook_events"):
        op.create_table(
            "payment_webhook_events",
            sa.Column("id", uuid_type, primary_key=True, nullable=False),
            sa.Column("provider", sa.String(length=40), nullable=False),
            sa.Column("event_id", sa.String(length=160), nullable=False),
            sa.Column("event_type", sa.String(length=80), nullable=True),
            sa.Column("provider_order_id", sa.String(length=128), nullable=True),
            sa.Column("provider_payment_id", sa.String(length=128), nullable=True),
            sa.Column("payment_id", uuid_type, sa.ForeignKey("payments.id", ondelete="SET NULL"), nullable=True),
            sa.Column("signature_verified", sa.Boolean(), nullable=False, server_default=sa.text("false") if dialect == "postgresql" else sa.text("0")),
            sa.Column("processing_status", sa.String(length=32), nullable=False, server_default="received"),
            sa.Column("payload_hash", sa.String(length=128), nullable=True),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index("ix_payment_webhook_events_provider", "payment_webhook_events", ["provider"])
        op.create_index("ix_payment_webhook_events_event_id", "payment_webhook_events", ["event_id"], unique=True)
        op.create_index("ix_payment_webhook_events_provider_order_id", "payment_webhook_events", ["provider_order_id"])
        op.create_index("ix_payment_webhook_events_provider_payment_id", "payment_webhook_events", ["provider_payment_id"])
        op.create_index("ix_payment_webhook_events_payment_id", "payment_webhook_events", ["payment_id"])
        op.create_index("ix_payment_webhook_events_received_at", "payment_webhook_events", ["received_at"])

    # 5. Backfill fulfillment_status and initiated_at cleanly on existing rows
    op.execute(
        sa.text(
            "UPDATE payments SET initiated_at = created_at WHERE initiated_at IS NULL"
        )
    )
    op.execute(
        sa.text(
            "UPDATE payments SET fulfillment_status = 'fulfilled', fulfilled_at = COALESCE(paid_at, updated_at, created_at) "
            "WHERE UPPER(CAST(status AS VARCHAR)) IN ('SUCCEEDED', 'TEST_SUCCESS') "
            "AND fulfillment_status = 'pending'"
        )
    )
    op.execute(
        sa.text(
            "UPDATE payments SET fulfillment_status = 'not_required' "
            "WHERE UPPER(CAST(status AS VARCHAR)) IN ('FAILED', 'CANCELLED', 'EXPIRED', 'REFUNDED') "
            "AND fulfillment_status = 'pending'"
        )
    )

    # 6. Repair stuck abandoned online checkout PENDING rows safely (preserving audit history)
    now = datetime.now(timezone.utc)
    stale_cutoff = now - timedelta(minutes=30)

    pending_rows = bind.execute(
        sa.text(
            "SELECT id, reference, club_id, player_id, purpose, payment_method, provider, "
            "provider_order_id, provider_payment_id, subscription_id, notes, created_at "
            "FROM payments WHERE LOWER(CAST(status AS VARCHAR)) IN ('pending', 'processing')"
        )
    ).mappings().all()

    succeeded_rows = bind.execute(
        sa.text(
            "SELECT id, reference, club_id, player_id, purpose, created_at "
            "FROM payments WHERE UPPER(CAST(status AS VARCHAR)) IN ('SUCCEEDED', 'TEST_SUCCESS')"
        )
    ).mappings().all()

    for row in pending_rows:
        method_val = str(row["payment_method"] or "").lower()
        provider_val = str(row["provider"] or "").lower()
        notes_val = str(row["notes"] or "")
        has_online_session = bool(row["provider_order_id"]) or provider_val in {
            "cashfree", "razorpay", "stripe", "sandbox"
        } or ("Checkout Session" in notes_val or "[META]" in notes_val)

        # Only auto-resolve abandoned online gateway checkout attempts, never valid cash/offline dues
        if method_val != "online" and not has_online_session:
            continue
        if row["provider_payment_id"]:
            # Has a provider_payment_id recorded; let live reconciliation verify it
            continue

        created_at = _ensure_utc(row["created_at"]) or now
        has_newer_success = any(
            str(s["player_id"]) == str(row["player_id"])
            and str(s["club_id"]) == str(row["club_id"])
            and str(s["purpose"]).lower() == str(row["purpose"]).lower()
            and (_ensure_utc(s["created_at"]) or created_at) >= created_at
            for s in succeeded_rows
        )

        # Match case convention of SQLAlchemy Enum storage ('CANCELLED' / 'EXPIRED' uppercase names)
        if has_newer_success:
            target_status = "CANCELLED"
            reason = (
                "Migration repair: superseded abandoned online checkout pending payment "
                "replaced by a subsequent verified successful payment."
            )
        elif created_at <= stale_cutoff:
            target_status = "EXPIRED"
            reason = (
                "Migration repair: abandoned online checkout session exceeded 30-minute "
                "expiry window without gateway confirmation."
            )
        else:
            continue

        update_sql = (
            "UPDATE payments SET status = :st, reconciled_at = :now, "
            "fulfillment_status = 'not_required', updated_at = :now, "
            "last_reconciliation_error = :reason, "
            + ("cancelled_at = :now " if target_status == "CANCELLED" else "expired_at = :now ")
            + "WHERE id = :pid"
        )
        bind.execute(
            sa.text(update_sql),
            {"st": target_status, "now": now, "reason": reason, "pid": row["id"]},
        )

        audit_id = uuid.uuid4() if dialect == "postgresql" else str(uuid.uuid4())
        bind.execute(
            sa.text(
                "INSERT INTO payment_audit_logs "
                "(id, payment_id, from_status, to_status, trigger_source, message, created_at) "
                "VALUES (:id, :pid, 'pending', :to_st, 'migration_repair', :msg, :now)"
            ),
            {
                "id": audit_id,
                "pid": row["id"],
                "to_st": target_status.lower(),
                "msg": reason,
                "now": now,
            },
        )

        # Clean up orphaned unpaid subscription ONLY if it was tied to this abandoned payment
        # and has zero succeeded payments attached.
        if row["subscription_id"] is not None:
            paid_count = bind.execute(
                sa.text(
                    "SELECT COUNT(1) FROM payments "
                    "WHERE subscription_id = :sid AND UPPER(CAST(status AS VARCHAR)) IN ('SUCCEEDED', 'TEST_SUCCESS')"
                ),
                {"sid": row["subscription_id"]},
            ).scalar()
            if not paid_count:
                bind.execute(
                    sa.text(
                        "UPDATE member_subscriptions SET status = 'CANCELLED', updated_at = :now "
                        "WHERE id = :sid AND UPPER(CAST(status AS VARCHAR)) IN ('PENDING', 'SCHEDULED')"
                    ),
                    {"sid": row["subscription_id"], "now": now},
                )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if inspector.has_table("payment_webhook_events"):
        op.drop_table("payment_webhook_events")
    if inspector.has_table("payment_audit_logs"):
        op.drop_table("payment_audit_logs")
    existing_cols = _existing_columns(bind, "payments")
    for col_name in (
        "fulfilled_at",
        "fulfillment_error",
        "fulfillment_status",
        "refunded_at",
        "refunded_amount",
        "provider_event_id",
        "idempotency_key",
        "last_reconciliation_error",
        "next_reconciliation_at",
        "reconciliation_attempts",
        "reconciled_at",
        "expired_at",
        "expires_at",
        "initiated_at",
    ):
        if col_name in existing_cols:
            op.drop_column("payments", col_name)
