"""Add user_sessions, consumed_refresh_tokens, and ws_tickets tables

Revision ID: u3b4c5d6e7f8
Revises: t2a3b4c5d6e7
Create Date: 2026-12-12 09:10:00.000000

"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "u3b4c5d6e7f8"
down_revision = "t2a3b4c5d6e7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    if not inspector.has_table("user_sessions"):
        op.create_table(
            "user_sessions",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("current_jti_hash", sa.String(length=64), nullable=False),
            sa.Column(
                "token_version",
                sa.Integer(),
                server_default=sa.text("0"),
                nullable=False,
            ),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("last_refreshed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_user_sessions_user_id", "user_sessions", ["user_id"])
        op.create_index("ix_user_sessions_current_jti_hash", "user_sessions", ["current_jti_hash"])
        op.create_index("ix_user_sessions_expires_at", "user_sessions", ["expires_at"])
        op.create_index("ix_user_sessions_revoked_at", "user_sessions", ["revoked_at"])

    if not inspector.has_table("consumed_refresh_tokens"):
        op.create_table(
            "consumed_refresh_tokens",
            sa.Column("jti_hash", sa.String(length=64), primary_key=True, nullable=False),
            sa.Column(
                "user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_consumed_refresh_tokens_user_id", "consumed_refresh_tokens", ["user_id"])
        op.create_index("ix_consumed_refresh_tokens_expires_at", "consumed_refresh_tokens", ["expires_at"])

    if not inspector.has_table("ws_tickets"):
        op.create_table(
            "ws_tickets",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("ticket_hash", sa.String(length=64), nullable=False),
            sa.Column(
                "user_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "session_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("user_sessions.id", ondelete="CASCADE"),
                nullable=True,
            ),
            sa.Column(
                "token_version",
                sa.Integer(),
                server_default=sa.text("0"),
                nullable=False,
            ),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_ws_tickets_ticket_hash", "ws_tickets", ["ticket_hash"], unique=True)
        op.create_index("ix_ws_tickets_user_id", "ws_tickets", ["user_id"])
        op.create_index("ix_ws_tickets_session_id", "ws_tickets", ["session_id"])
        op.create_index("ix_ws_tickets_expires_at", "ws_tickets", ["expires_at"])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if inspector.has_table("ws_tickets"):
        op.drop_table("ws_tickets")
    if inspector.has_table("consumed_refresh_tokens"):
        op.drop_table("consumed_refresh_tokens")
    if inspector.has_table("user_sessions"):
        op.drop_table("user_sessions")
