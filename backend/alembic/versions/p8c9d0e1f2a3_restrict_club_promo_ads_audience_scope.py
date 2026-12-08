"""Restrict club_carousel_slides audience_scope strictly to club_members.

Revision ID: p8c9d0e1f2a3
Revises: n7b8c9d0e1f2
Create Date: 2026-12-08 22:15:00.000000
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "p8c9d0e1f2a3"
down_revision: Union[str, None] = "n7b8c9d0e1f2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    conn.execute(
        sa.text(
            "UPDATE club_carousel_slides SET audience_scope = 'club_members' "
            "WHERE audience_scope IS NULL OR audience_scope <> 'club_members'"
        )
    )


def downgrade() -> None:
    pass
