"""Add structured destination_type, destination_id, and audience_scope to club_carousel_slides.

Revision ID: n7b8c9d0e1f2
Revises: m6a7b8c9d0e1
Create Date: 2026-12-08 20:30:00.000000

Also safely maps unambiguous legacy cta_route entries pointing to existing
same-club records without guessing from title/description text.
"""
from __future__ import annotations

import re
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "n7b8c9d0e1f2"
down_revision: Union[str, None] = "m6a7b8c9d0e1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_UUID_RE = re.compile(
    r"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})"
)


def upgrade() -> None:
    op.add_column(
        "club_carousel_slides",
        sa.Column("destination_type", sa.String(length=50), nullable=True),
    )
    op.add_column(
        "club_carousel_slides",
        sa.Column("destination_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "club_carousel_slides",
        sa.Column(
            "audience_scope",
            sa.String(length=50),
            nullable=False,
            server_default="club_members",
        ),
    )
    op.create_index(
        op.f("ix_club_carousel_slides_destination_type"),
        "club_carousel_slides",
        ["destination_type"],
    )
    op.create_index(
        op.f("ix_club_carousel_slides_destination_id"),
        "club_carousel_slides",
        ["destination_id"],
    )
    op.create_index(
        op.f("ix_club_carousel_slides_audience_scope"),
        "club_carousel_slides",
        ["audience_scope"],
    )

    # Safe backfill for unambiguous legacy cta_route links belonging to the owning club
    conn = op.get_bind()
    slides = conn.execute(
        sa.text("SELECT id, club_id, cta_route FROM club_carousel_slides")
    ).fetchall()

    table_by_hint = [
        ("tournament", "tournaments"),
        ("league", "leagues"),
        ("event", "events"),
        ("lesson", "lessons"),
        ("membership", "membership_plans"),
    ]

    for slide_id, club_id, cta_route in slides:
        if not cta_route:
            continue
        route_l = str(cta_route).strip().lower()
        if "/bookings" in route_l or "/courts" in route_l:
            conn.execute(
                sa.text(
                    "UPDATE club_carousel_slides SET destination_type = 'court_booking', destination_id = NULL WHERE id = :sid"
                ),
                {"sid": slide_id},
            )
            continue

        match = _UUID_RE.search(route_l)
        if not match:
            # Generic routes without record ID stay unmapped so admins are flagged cleanly
            continue

        candidate_uuid = match.group(1)
        for dest_type, table_name in table_by_hint:
            if dest_type in route_l:
                exists = conn.execute(
                    sa.text(
                        f"SELECT 1 FROM {table_name} WHERE id = :rec_id AND club_id = :cid LIMIT 1"
                    ),
                    {"rec_id": candidate_uuid, "cid": club_id},
                ).first()
                if exists:
                    conn.execute(
                        sa.text(
                            "UPDATE club_carousel_slides SET destination_type = :dtype, destination_id = :did WHERE id = :sid"
                        ),
                        {"dtype": dest_type, "did": candidate_uuid, "sid": slide_id},
                    )
                break


def downgrade() -> None:
    op.drop_index(op.f("ix_club_carousel_slides_audience_scope"), table_name="club_carousel_slides")
    op.drop_index(op.f("ix_club_carousel_slides_destination_id"), table_name="club_carousel_slides")
    op.drop_index(op.f("ix_club_carousel_slides_destination_type"), table_name="club_carousel_slides")
    op.drop_column("club_carousel_slides", "audience_scope")
    op.drop_column("club_carousel_slides", "destination_id")
    op.drop_column("club_carousel_slides", "destination_type")
