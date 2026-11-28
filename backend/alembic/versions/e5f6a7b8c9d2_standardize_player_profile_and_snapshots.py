"""standardize player profile and registration snapshots

Revision ID: e5f6a7b8c9d2
Revises: d4e5f6a7b8c0
Create Date: 2026-11-28 21:05:00.000000

"""
from __future__ import annotations

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e5f6a7b8c9d2'
down_revision: Union[str, None] = 'd4e5f6a7b8c0'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _add_col_if_missing(table: str, col_name: str, col: sa.Column) -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if table not in insp.get_table_names():
        return
    existing = {c["name"] for c in insp.get_columns(table)}
    if col_name not in existing:
        op.add_column(table, col)


def _drop_col_if_exists(table: str, col_name: str) -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if table not in insp.get_table_names():
        return
    existing = {c["name"] for c in insp.get_columns(table)}
    if col_name in existing:
        op.drop_column(table, col_name)


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    if "player_profiles" in insp.get_table_names():
        _add_col_if_missing("player_profiles", "phone_country_code", sa.Column("phone_country_code", sa.String(16), nullable=True))
        _add_col_if_missing("player_profiles", "play_style", sa.Column("play_style", sa.String(50), nullable=True))
        _add_col_if_missing("player_profiles", "preferred_format", sa.Column("preferred_format", sa.String(50), nullable=True))
        _add_col_if_missing("player_profiles", "dominant_hand", sa.Column("dominant_hand", sa.String(50), nullable=True))
        _add_col_if_missing("player_profiles", "skill_rating", sa.Column("skill_rating", sa.Float(), nullable=True))

        # Allow display_name to remain null unless explicitly provided by the player
        if bind.dialect.name == "postgresql":
            op.alter_column(
                "player_profiles",
                "display_name",
                existing_type=sa.String(255),
                nullable=True,
            )

    for reg_table in (
        "tournament_registrations",
        "event_registrations",
        "lesson_registrations",
        "team_members",
    ):
        _add_col_if_missing(reg_table, "registration_snapshot", sa.Column("registration_snapshot", sa.JSON(), nullable=True))


def downgrade() -> None:
    for reg_table in (
        "tournament_registrations",
        "event_registrations",
        "lesson_registrations",
        "team_members",
    ):
        _drop_col_if_exists(reg_table, "registration_snapshot")

    _drop_col_if_exists("player_profiles", "dominant_hand")
    _drop_col_if_exists("player_profiles", "preferred_format")
    _drop_col_if_exists("player_profiles", "play_style")
    _drop_col_if_exists("player_profiles", "phone_country_code")
