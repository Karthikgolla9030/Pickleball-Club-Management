"""Add competition lifecycle postponement/manual-close fields and date indexes.

Revision ID: q9d0e1f2a3b4
Revises: p8c9d0e1f2a3
Create Date: 2026-12-11 07:30:00.000000
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "q9d0e1f2a3b4"
down_revision: Union[str, None] = "p8c9d0e1f2a3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "tournaments",
        sa.Column("is_postponed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "tournaments",
        sa.Column("postponed_reason", sa.Text(), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column("postponed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column(
            "registration_closed_manually",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.create_index("ix_tournaments_status_end_date", "tournaments", ["status", "end_date"])
    op.create_index("ix_tournaments_status_start_date", "tournaments", ["status", "start_date"])
    op.create_index("ix_tournaments_status_reg_close", "tournaments", ["status", "registration_close_at"])

    op.add_column(
        "leagues",
        sa.Column("is_postponed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "leagues",
        sa.Column("postponed_reason", sa.Text(), nullable=True),
    )
    op.add_column(
        "leagues",
        sa.Column("postponed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "leagues",
        sa.Column(
            "registration_closed_manually",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.create_index("ix_leagues_status_end_date", "leagues", ["status", "end_date"])
    op.create_index("ix_leagues_status_start_date", "leagues", ["status", "start_date"])
    op.create_index("ix_leagues_status_reg_close", "leagues", ["status", "registration_close_at"])


def downgrade() -> None:
    op.drop_index("ix_leagues_status_reg_close", table_name="leagues")
    op.drop_index("ix_leagues_status_start_date", table_name="leagues")
    op.drop_index("ix_leagues_status_end_date", table_name="leagues")
    op.drop_column("leagues", "registration_closed_manually")
    op.drop_column("leagues", "postponed_at")
    op.drop_column("leagues", "postponed_reason")
    op.drop_column("leagues", "is_postponed")

    op.drop_index("ix_tournaments_status_reg_close", table_name="tournaments")
    op.drop_index("ix_tournaments_status_start_date", table_name="tournaments")
    op.drop_index("ix_tournaments_status_end_date", table_name="tournaments")
    op.drop_column("tournaments", "registration_closed_manually")
    op.drop_column("tournaments", "postponed_at")
    op.drop_column("tournaments", "postponed_reason")
    op.drop_column("tournaments", "is_postponed")
