"""Add outbox_events table for transactional real-time event delivery.

Revision ID: r0e1f2a3b4c5
Revises: q9d0e1f2a3b4
Create Date: 2026-12-11 12:15:00.000000
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = "r0e1f2a3b4c5"
down_revision: Union[str, None] = "q9d0e1f2a3b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if not insp.has_table("outbox_events"):
        op.create_table(
            "outbox_events",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("event_id", sa.String(length=64), nullable=False),
            sa.Column("event_type", sa.String(length=128), nullable=False),
            sa.Column("privacy", sa.String(length=32), nullable=False),
            sa.Column("aggregate_type", sa.String(length=64), nullable=True),
            sa.Column("aggregate_id", sa.String(length=64), nullable=True),
            sa.Column("club_id", postgresql.UUID(as_uuid=True), nullable=True),
            sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=True),
            sa.Column("envelope", postgresql.JSON(astext_type=sa.Text()), nullable=False),
            sa.Column("status", sa.String(length=24), nullable=False, server_default=sa.text("'pending'")),
            sa.Column("attempts", sa.Integer(), nullable=False, server_default=sa.text("0")),
            sa.Column("max_attempts", sa.Integer(), nullable=False, server_default=sa.text("12")),
            sa.Column(
                "next_attempt_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.text("CURRENT_TIMESTAMP"),
            ),
            sa.Column("last_error", sa.Text(), nullable=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.text("CURRENT_TIMESTAMP"),
            ),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.text("CURRENT_TIMESTAMP"),
            ),
            sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        )

    existing_indexes = {idx["name"] for idx in insp.get_indexes("outbox_events")} if insp.has_table("outbox_events") else set()
    index_specs = [
        ("ix_outbox_events_event_id", ["event_id"], True),
        ("ix_outbox_events_event_type", ["event_type"], False),
        ("ix_outbox_events_club_id", ["club_id"], False),
        ("ix_outbox_events_user_id", ["user_id"], False),
        ("ix_outbox_events_status", ["status"], False),
        ("ix_outbox_events_status_next_attempt", ["status", "next_attempt_at"], False),
        ("ix_outbox_events_delivered_at", ["delivered_at"], False),
        ("ix_outbox_events_created_at", ["created_at"], False),
    ]
    for idx_name, cols, is_unique in index_specs:
        if idx_name not in existing_indexes:
            op.create_index(idx_name, "outbox_events", cols, unique=is_unique)


def downgrade() -> None:
    op.drop_index("ix_outbox_events_created_at", table_name="outbox_events")
    op.drop_index("ix_outbox_events_delivered_at", table_name="outbox_events")
    op.drop_index("ix_outbox_events_status_next_attempt", table_name="outbox_events")
    op.drop_index("ix_outbox_events_status", table_name="outbox_events")
    op.drop_index("ix_outbox_events_user_id", table_name="outbox_events")
    op.drop_index("ix_outbox_events_club_id", table_name="outbox_events")
    op.drop_index("ix_outbox_events_event_type", table_name="outbox_events")
    op.drop_index("ix_outbox_events_event_id", table_name="outbox_events")
    op.drop_table("outbox_events")
