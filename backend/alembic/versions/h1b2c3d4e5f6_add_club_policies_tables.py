"""Add club_policies, club_policy_versions, and club_policy_acceptances tables.

Revision ID: h1b2c3d4e5f6
Revises: g1a2b3c4d5e6
Create Date: 2026-12-03 21:00:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "h1b2c3d4e5f6"
down_revision = "g1a2b3c4d5e6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "club_policies" not in existing_tables:
        op.create_table(
            "club_policies",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "club_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("clubs.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("category", sa.String(length=64), nullable=False),
            sa.Column("custom_category_name", sa.String(length=120), nullable=True),
            sa.Column("title", sa.String(length=255), nullable=False),
            sa.Column("short_description", sa.String(length=500), nullable=True),
            sa.Column("applicable_activities", sa.JSON(), nullable=False),
            sa.Column("show_on_club_profile", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("is_mandatory", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("current_published_version_id", postgresql.UUID(as_uuid=True), nullable=True),
            sa.Column("is_archived", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column(
                "archived_by_user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "created_by_user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "updated_by_user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_club_policies_id", "club_policies", ["id"])
        op.create_index("ix_club_policies_club_id", "club_policies", ["club_id"])
        op.create_index("ix_club_policies_current_published_version_id", "club_policies", ["current_published_version_id"])
        op.create_index("ix_club_policies_is_archived", "club_policies", ["is_archived"])
        op.create_index("ix_club_policies_club_archived", "club_policies", ["club_id", "is_archived"])
        op.create_index("ix_club_policies_club_category", "club_policies", ["club_id", "category"])

    if "club_policy_versions" not in existing_tables:
        op.create_table(
            "club_policy_versions",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "policy_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("club_policies.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "club_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("clubs.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("version_number", sa.Integer(), nullable=False),
            sa.Column("version_label", sa.String(length=32), nullable=False),
            sa.Column("category", sa.String(length=64), nullable=False),
            sa.Column("custom_category_name", sa.String(length=120), nullable=True),
            sa.Column("title", sa.String(length=255), nullable=False),
            sa.Column("short_description", sa.String(length=500), nullable=True),
            sa.Column("content", sa.Text(), nullable=False),
            sa.Column("applicable_activities", sa.JSON(), nullable=False),
            sa.Column("show_on_club_profile", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("is_mandatory", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("requires_renewed_acceptance", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("change_summary", sa.String(length=500), nullable=True),
            sa.Column("effective_date", sa.DateTime(timezone=True), nullable=True),
            sa.Column("status", sa.String(length=32), nullable=False),
            sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column(
                "created_by_user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "published_by_user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "policy_id",
                "version_number",
                name="uq_club_policy_versions_policy_version_num",
            ),
        )
        op.create_index("ix_club_policy_versions_id", "club_policy_versions", ["id"])
        op.create_index("ix_club_policy_versions_policy_id", "club_policy_versions", ["policy_id"])
        op.create_index("ix_club_policy_versions_club_id", "club_policy_versions", ["club_id"])
        op.create_index("ix_club_policy_versions_status", "club_policy_versions", ["status"])
        op.create_index("ix_club_policy_versions_policy_status", "club_policy_versions", ["policy_id", "status"])
        op.create_index("ix_club_policy_versions_club_status", "club_policy_versions", ["club_id", "status"])

    if "club_policy_acceptances" not in existing_tables:
        op.create_table(
            "club_policy_acceptances",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "club_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("clubs.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "policy_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("club_policies.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "policy_version_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("club_policy_versions.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("transaction_type", sa.String(length=64), nullable=False),
            sa.Column("transaction_id", postgresql.UUID(as_uuid=True), nullable=True),
            sa.Column("transaction_reference", sa.String(length=128), nullable=True),
            sa.Column("policy_title_snapshot", sa.String(length=255), nullable=False),
            sa.Column("version_label_snapshot", sa.String(length=32), nullable=False),
            sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("ip_address", sa.String(length=64), nullable=True),
            sa.Column("user_agent", sa.String(length=512), nullable=True),
        )
        op.create_index("ix_club_policy_acceptances_id", "club_policy_acceptances", ["id"])
        op.create_index("ix_club_policy_acceptances_club_id", "club_policy_acceptances", ["club_id"])
        op.create_index("ix_club_policy_acceptances_policy_id", "club_policy_acceptances", ["policy_id"])
        op.create_index("ix_club_policy_acceptances_policy_version_id", "club_policy_acceptances", ["policy_version_id"])
        op.create_index("ix_club_policy_acceptances_user_id", "club_policy_acceptances", ["user_id"])
        op.create_index("ix_club_policy_acceptances_transaction_id", "club_policy_acceptances", ["transaction_id"])
        op.create_index("ix_club_policy_acc_user_policy", "club_policy_acceptances", ["user_id", "policy_id"])
        op.create_index("ix_club_policy_acc_user_version", "club_policy_acceptances", ["user_id", "policy_version_id"])
        op.create_index(
            "ix_club_policy_acc_club_tx",
            "club_policy_acceptances",
            ["club_id", "transaction_type", "transaction_id"],
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "club_policy_acceptances" in existing_tables:
        op.drop_table("club_policy_acceptances")
    if "club_policy_versions" in existing_tables:
        op.drop_table("club_policy_versions")
    if "club_policies" in existing_tables:
        op.drop_table("club_policies")
