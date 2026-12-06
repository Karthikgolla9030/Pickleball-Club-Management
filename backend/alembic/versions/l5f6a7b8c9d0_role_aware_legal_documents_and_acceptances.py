"""Role-aware legal documents, explicit applicability metadata, and club-scoped acceptances.

Revision ID: l5f6a7b8c9d0
Revises: k4e5f6a7b8c9
Create Date: 2026-12-06 22:15:00.000000

Schema & Data Repair Migration:
1. Adds `applicable_roles`, `is_mandatory`, and `requires_club_scope` to `legal_documents`.
2. Adds `accepted_role` to `legal_acceptances`.
3. Backfills authoritative role applicability metadata on existing baseline `legal_documents`
   (`player_terms`, `club_terms`, `privacy_policy`, `club_agreement`) without altering titles or versions.
4. Safely deduplicates any identical `(user_id, document_id, version_id, club_id)` rows and adds
   partial unique indexes so acceptances remain immutable across versions and isolated across clubs.
"""
from __future__ import annotations

import json
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "l5f6a7b8c9d0"
down_revision: Union[str, None] = "k4e5f6a7b8c9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

BASELINE_DOC_METADATA = {
    "player_terms": {
        "target_audience": "player",
        "applicable_roles": ["player"],
        "is_mandatory": True,
        "requires_club_scope": False,
    },
    "club_terms": {
        "target_audience": "club",
        "applicable_roles": [
            "club_owner",
            "club_manager",
            "tournament_director",
            "staff_member",
        ],
        "is_mandatory": True,
        "requires_club_scope": False,
    },
    "privacy_policy": {
        "target_audience": "all",
        "applicable_roles": [
            "player",
            "club_owner",
            "club_manager",
            "tournament_director",
            "staff_member",
            "platform_admin",
        ],
        "is_mandatory": True,
        "requires_club_scope": False,
    },
    "club_agreement": {
        "target_audience": "club",
        "applicable_roles": ["club_owner"],
        "is_mandatory": True,
        "requires_club_scope": True,
    },
}


def _existing_columns(bind, table_name: str) -> set[str]:
    inspector = sa.inspect(bind)
    if not inspector.has_table(table_name):
        return set()
    return {c["name"] for c in inspector.get_columns(table_name)}


def _existing_indexes(bind, table_name: str) -> set[str]:
    inspector = sa.inspect(bind)
    if not inspector.has_table(table_name):
        return set()
    return {ix["name"] for ix in inspector.get_indexes(table_name) if ix.get("name")}


def upgrade() -> None:
    bind = op.get_bind()

    # 1. legal_documents columns
    doc_cols = _existing_columns(bind, "legal_documents")
    if "applicable_roles" not in doc_cols:
        op.add_column(
            "legal_documents",
            sa.Column(
                "applicable_roles",
                sa.Text(),
                nullable=False,
                server_default='["player"]',
            ),
        )
    if "is_mandatory" not in doc_cols:
        op.add_column(
            "legal_documents",
            sa.Column(
                "is_mandatory",
                sa.Boolean(),
                nullable=False,
                server_default=sa.true(),
            ),
        )
    if "requires_club_scope" not in doc_cols:
        op.add_column(
            "legal_documents",
            sa.Column(
                "requires_club_scope",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
        )

    # 2. legal_acceptances column + index
    acc_cols = _existing_columns(bind, "legal_acceptances")
    if "accepted_role" not in acc_cols:
        op.add_column(
            "legal_acceptances",
            sa.Column("accepted_role", sa.String(length=50), nullable=True),
        )

    acc_indexes = _existing_indexes(bind, "legal_acceptances")
    if "ix_legal_acceptances_accepted_role" not in acc_indexes:
        op.create_index(
            "ix_legal_acceptances_accepted_role",
            "legal_acceptances",
            ["accepted_role"],
            unique=False,
        )

    # 3. Backfill authoritative metadata on baseline documents
    for doc_type, meta in BASELINE_DOC_METADATA.items():
        bind.execute(
            sa.text(
                "UPDATE legal_documents "
                "SET target_audience = :audience, "
                "    applicable_roles = :roles, "
                "    is_mandatory = :mandatory, "
                "    requires_club_scope = :club_scope "
                "WHERE document_type = :doc_type"
            ),
            {
                "audience": meta["target_audience"],
                "roles": json.dumps(meta["applicable_roles"]),
                "mandatory": meta["is_mandatory"],
                "club_scope": meta["requires_club_scope"],
                "doc_type": doc_type,
            },
        )

    # 4. Backfill accepted_role where obvious & safe on existing historical rows
    bind.execute(
        sa.text(
            "UPDATE legal_acceptances SET accepted_role = 'player' "
            "WHERE accepted_role IS NULL AND document_type = 'player_terms'"
        )
    )
    bind.execute(
        sa.text(
            "UPDATE legal_acceptances SET accepted_role = 'club_owner' "
            "WHERE accepted_role IS NULL AND document_type = 'club_agreement'"
        )
    )

    # 5. Deduplicate exact duplicate acceptance records (keeping earliest accepted row per key)
    rows = bind.execute(
        sa.text(
            "SELECT id, user_id, document_id, version_id, club_id, accepted_at "
            "FROM legal_acceptances "
            "ORDER BY accepted_at ASC, id ASC"
        )
    ).mappings().all()

    seen_keys: set[tuple[str, str, str, str | None]] = set()
    dup_ids: list = []
    for r in rows:
        key = (
            str(r["user_id"]),
            str(r["document_id"]),
            str(r["version_id"]),
            str(r["club_id"]) if r["club_id"] is not None else None,
        )
        if key in seen_keys:
            dup_ids.append(r["id"])
        else:
            seen_keys.add(key)

    for dup_id in dup_ids:
        bind.execute(
            sa.text("DELETE FROM legal_acceptances WHERE id = :id"),
            {"id": dup_id},
        )

    # 6. Create partial unique indexes (SQLite & PostgreSQL compatible)
    acc_indexes = _existing_indexes(bind, "legal_acceptances")
    if "uq_legal_acceptance_global_user_version" not in acc_indexes:
        op.create_index(
            "uq_legal_acceptance_global_user_version",
            "legal_acceptances",
            ["user_id", "document_id", "version_id"],
            unique=True,
            sqlite_where=sa.text("club_id IS NULL"),
            postgresql_where=sa.text("club_id IS NULL"),
        )
    if "uq_legal_acceptance_club_user_version" not in acc_indexes:
        op.create_index(
            "uq_legal_acceptance_club_user_version",
            "legal_acceptances",
            ["user_id", "document_id", "version_id", "club_id"],
            unique=True,
            sqlite_where=sa.text("club_id IS NOT NULL"),
            postgresql_where=sa.text("club_id IS NOT NULL"),
        )


def downgrade() -> None:
    bind = op.get_bind()
    acc_indexes = _existing_indexes(bind, "legal_acceptances")
    for ix in (
        "uq_legal_acceptance_club_user_version",
        "uq_legal_acceptance_global_user_version",
        "ix_legal_acceptances_accepted_role",
    ):
        if ix in acc_indexes:
            op.drop_index(ix, table_name="legal_acceptances")

    acc_cols = _existing_columns(bind, "legal_acceptances")
    if "accepted_role" in acc_cols:
        op.drop_column("legal_acceptances", "accepted_role")

    doc_cols = _existing_columns(bind, "legal_documents")
    for col in ("requires_club_scope", "is_mandatory", "applicable_roles"):
        if col in doc_cols:
            op.drop_column("legal_documents", col)
