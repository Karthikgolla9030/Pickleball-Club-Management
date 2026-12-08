"""Add platform_promotional_ads table for explicit global promotional ads.

Revision ID: m6a7b8c9d0e1
Revises: l5f6a7b8c9d0
Create Date: 2026-12-08 19:45:00.000000
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "m6a7b8c9d0e1"
down_revision: Union[str, None] = "l5f6a7b8c9d0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "platform_promotional_ads",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("title", sa.String(length=255), nullable=True),
        sa.Column("subtitle", sa.String(length=500), nullable=True),
        sa.Column("tag", sa.String(length=100), nullable=True),
        sa.Column("image_url", sa.String(length=1000), nullable=False),
        sa.Column("cta_text", sa.String(length=100), nullable=True),
        sa.Column("cta_route", sa.String(length=255), nullable=True),
        sa.Column("target_audience", sa.String(length=50), nullable=False, server_default="all_players"),
        sa.Column("display_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("start_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("end_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(op.f("ix_platform_promotional_ads_id"), "platform_promotional_ads", ["id"])
    op.create_index(op.f("ix_platform_promotional_ads_target_audience"), "platform_promotional_ads", ["target_audience"])
    op.create_index(op.f("ix_platform_promotional_ads_display_order"), "platform_promotional_ads", ["display_order"])
    op.create_index(op.f("ix_platform_promotional_ads_is_active"), "platform_promotional_ads", ["is_active"])


def downgrade() -> None:
    op.drop_index(op.f("ix_platform_promotional_ads_is_active"), table_name="platform_promotional_ads")
    op.drop_index(op.f("ix_platform_promotional_ads_display_order"), table_name="platform_promotional_ads")
    op.drop_index(op.f("ix_platform_promotional_ads_target_audience"), table_name="platform_promotional_ads")
    op.drop_index(op.f("ix_platform_promotional_ads_id"), table_name="platform_promotional_ads")
    op.drop_table("platform_promotional_ads")
