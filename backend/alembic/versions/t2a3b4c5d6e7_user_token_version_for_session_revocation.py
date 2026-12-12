"""Add token_version column on users for session/refresh-token revocation

Revision ID: t2a3b4c5d6e7
Revises: s1f2a3b4c5d6
Create Date: 2026-12-12 08:00:00.000000

"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "t2a3b4c5d6e7"
down_revision = "s1f2a3b4c5d6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_cols = {col["name"] for col in inspector.get_columns("users")}
    if "token_version" not in existing_cols:
        op.add_column(
            "users",
            sa.Column(
                "token_version",
                sa.Integer(),
                server_default=sa.text("0"),
                nullable=False,
            ),
        )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_cols = {col["name"] for col in inspector.get_columns("users")}
    if "token_version" in existing_cols:
        op.drop_column("users", "token_version")
