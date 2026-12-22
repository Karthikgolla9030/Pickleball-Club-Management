"""Split Privacy Policy into independent Player Privacy Policy and Club Privacy Policy

Revision ID: w5d6e7f8a9b0
Revises: v4c5d6e7f8a9
Create Date: 2026-12-22 15:10:00.000000

Idempotently:
1. Creates independent `player_privacy` and `club_privacy` legal_documents records when missing.
2. Preserves and copies all existing `privacy_policy` historical versions (published, draft, archived)
   into both `player_privacy` and `club_privacy` without losing timestamps or version numbers.
3. Backfills matching `legal_acceptances` for player and club roles safely without duplicating rows.
4. Restricts legacy `privacy_policy` applicability away from player/club roles while keeping
   historical records intact for audit referential integrity.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone

import sqlalchemy as sa
from alembic import op

revision = "w5d6e7f8a9b0"
down_revision = "v4c5d6e7f8a9"
branch_labels = None
depends_on = None


_SPLIT_TARGETS = (
    {
        "document_type": "player_privacy",
        "title": "Player Privacy Policy",
        "target_audience": "player",
        "applicable_roles": ["player"],
        "role_match": ("player",),
    },
    {
        "document_type": "club_privacy",
        "title": "Club Privacy Policy",
        "target_audience": "club",
        "applicable_roles": [
            "club_owner",
            "club_manager",
            "tournament_director",
            "staff_member",
        ],
        "role_match": ("club_owner", "club_manager", "tournament_director", "staff_member"),
    },
)


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if not insp.has_table("legal_documents") or not insp.has_table("legal_document_versions"):
        return

    now = datetime.now(timezone.utc)
    legacy_doc = conn.execute(
        sa.text(
            "SELECT id, title, is_mandatory, requires_club_scope "
            "FROM legal_documents WHERE document_type = 'privacy_policy' LIMIT 1"
        )
    ).mappings().first()

    legacy_versions = []
    if legacy_doc:
        legacy_versions = conn.execute(
            sa.text(
                "SELECT id, version, title, content, status, effective_date, published_at, "
                "requires_renewed_acceptance, change_summary, created_by_user_id, created_at, updated_at "
                "FROM legal_document_versions WHERE document_id = :doc_id ORDER BY created_at ASC"
            ),
            {"doc_id": legacy_doc["id"]},
        ).mappings().all()

    has_acceptances_table = insp.has_table("legal_acceptances")
    doc_cols = {c["name"] for c in insp.get_columns("legal_documents")}

    for spec in _SPLIT_TARGETS:
        dt = spec["document_type"]
        existing_split = conn.execute(
            sa.text("SELECT id FROM legal_documents WHERE document_type = :dt LIMIT 1"),
            {"dt": dt},
        ).scalar()

        if existing_split:
            continue

        new_doc_id = str(uuid.uuid4())
        if "applicable_roles" in doc_cols:
            conn.execute(
                sa.text(
                    "INSERT INTO legal_documents "
                    "(id, document_type, title, target_audience, applicable_roles, is_mandatory, requires_club_scope, created_at, updated_at) "
                    "VALUES (:id, :dt, :title, :audience, :roles, :mandatory, :club_scope, :ts, :ts)"
                ),
                {
                    "id": new_doc_id,
                    "dt": dt,
                    "title": spec["title"],
                    "audience": spec["target_audience"],
                    "roles": json.dumps(spec["applicable_roles"]),
                    "mandatory": True,
                    "club_scope": False,
                    "ts": now,
                },
            )
        else:
            conn.execute(
                sa.text(
                    "INSERT INTO legal_documents "
                    "(id, document_type, title, target_audience, created_at, updated_at) "
                    "VALUES (:id, :dt, :title, :audience, :ts, :ts)"
                ),
                {
                    "id": new_doc_id,
                    "dt": dt,
                    "title": spec["title"],
                    "audience": spec["target_audience"],
                    "ts": now,
                },
            )

        version_id_map: dict[str, str] = {}
        for ver in legacy_versions:
            new_ver_id = str(uuid.uuid4())
            version_id_map[str(ver["id"])] = new_ver_id
            raw_title = (ver["title"] or "").strip()
            cloned_title = (
                spec["title"]
                if not raw_title or raw_title.lower() in ("privacy policy", "pickleball privacy policy")
                else raw_title
            )
            conn.execute(
                sa.text(
                    "INSERT INTO legal_document_versions "
                    "(id, document_id, version, title, content, status, effective_date, published_at, "
                    "requires_renewed_acceptance, change_summary, created_by_user_id, created_at, updated_at) "
                    "VALUES (:id, :doc_id, :version, :title, :content, :status, :effective_date, :published_at, "
                    ":renewed, :summary, :creator, :created_at, :updated_at)"
                ),
                {
                    "id": new_ver_id,
                    "doc_id": new_doc_id,
                    "version": ver["version"],
                    "title": cloned_title,
                    "content": ver["content"],
                    "status": ver["status"],
                    "effective_date": ver["effective_date"],
                    "published_at": ver["published_at"],
                    "renewed": ver["requires_renewed_acceptance"],
                    "summary": ver["change_summary"],
                    "creator": ver["created_by_user_id"],
                    "created_at": ver["created_at"] or now,
                    "updated_at": ver["updated_at"] or now,
                },
            )

        if has_acceptances_table and legacy_doc and version_id_map:
            acc_cols = {c["name"] for c in insp.get_columns("legal_acceptances")}
            has_role_col = "accepted_role" in acc_cols
            legacy_accs = conn.execute(
                sa.text(
                    "SELECT user_id, version_id, document_version, club_id, source, accepted_at"
                    + (", accepted_role" if has_role_col else "")
                    + ", ip_address, user_agent "
                    "FROM legal_acceptances WHERE document_id = :legacy_doc_id"
                ),
                {"legacy_doc_id": legacy_doc["id"]},
            ).mappings().all()

            for acc in legacy_accs:
                acc_role = (acc.get("accepted_role") or "player") if has_role_col else "player"
                if acc_role not in spec["role_match"]:
                    continue
                mapped_ver_id = version_id_map.get(str(acc["version_id"]))
                if not mapped_ver_id:
                    continue
                dup_check = conn.execute(
                    sa.text(
                        "SELECT id FROM legal_acceptances "
                        "WHERE user_id = :uid AND document_id = :did AND version_id = :vid "
                        "AND club_id IS NOT DISTINCT FROM :cid LIMIT 1"
                        if conn.dialect.name == "postgresql"
                        else "SELECT id FROM legal_acceptances "
                        "WHERE user_id = :uid AND document_id = :did AND version_id = :vid "
                        "AND (:cid IS NULL AND club_id IS NULL OR club_id = :cid) LIMIT 1"
                    ),
                    {
                        "uid": acc["user_id"],
                        "did": new_doc_id,
                        "vid": mapped_ver_id,
                        "cid": acc["club_id"],
                    },
                ).scalar()
                if dup_check:
                    continue

                if has_role_col:
                    conn.execute(
                        sa.text(
                            "INSERT INTO legal_acceptances "
                            "(id, user_id, document_id, version_id, document_type, document_version, "
                            "club_id, accepted_role, source, ip_address, user_agent, accepted_at) "
                            "VALUES (:id, :uid, :did, :vid, :dt, :ver, :cid, :role, :src, :ip, :ua, :ts)"
                        ),
                        {
                            "id": str(uuid.uuid4()),
                            "uid": acc["user_id"],
                            "did": new_doc_id,
                            "vid": mapped_ver_id,
                            "dt": dt,
                            "ver": acc["document_version"],
                            "cid": acc["club_id"],
                            "role": acc_role,
                            "src": acc["source"] or "migration",
                            "ip": acc["ip_address"],
                            "ua": acc["user_agent"],
                            "ts": acc["accepted_at"] or now,
                        },
                    )

    # Restrict legacy privacy_policy away from player & club roles so prompts do not duplicate
    if legacy_doc and "applicable_roles" in doc_cols:
        conn.execute(
            sa.text(
                "UPDATE legal_documents SET applicable_roles = :roles, updated_at = :ts "
                "WHERE id = :id"
            ),
            {
                "id": legacy_doc["id"],
                "roles": json.dumps(["platform_admin"]),
                "ts": now,
            },
        )


def downgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if not insp.has_table("legal_documents"):
        return

    now = datetime.now(timezone.utc)
    doc_cols = {c["name"] for c in insp.get_columns("legal_documents")}
    if "applicable_roles" in doc_cols:
        all_roles = json.dumps(
            ["player", "club_owner", "club_manager", "tournament_director", "staff_member", "platform_admin"]
        )
        conn.execute(
            sa.text(
                "UPDATE legal_documents SET applicable_roles = :roles, updated_at = :ts "
                "WHERE document_type = 'privacy_policy'"
            ),
            {"roles": all_roles, "ts": now},
        )

    for dt in ("player_privacy", "club_privacy"):
        did = conn.execute(
            sa.text("SELECT id FROM legal_documents WHERE document_type = :dt LIMIT 1"),
            {"dt": dt},
        ).scalar()
        if did:
            if insp.has_table("legal_acceptances"):
                conn.execute(
                    sa.text("DELETE FROM legal_acceptances WHERE document_id = :did"),
                    {"did": did},
                )
            if insp.has_table("legal_document_versions"):
                conn.execute(
                    sa.text("DELETE FROM legal_document_versions WHERE document_id = :did"),
                    {"did": did},
                )
            conn.execute(
                sa.text("DELETE FROM legal_documents WHERE id = :did"),
                {"did": did},
            )
