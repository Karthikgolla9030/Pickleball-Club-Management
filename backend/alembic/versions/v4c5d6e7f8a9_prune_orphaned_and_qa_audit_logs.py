"""Prune orphaned and stale QA platform audit log entries

Revision ID: v4c5d6e7f8a9
Revises: u3b4c5d6e7f8
Create Date: 2026-12-21 23:45:00.000000

Removes historical platform_audit_logs rows whose target entity (club,
club_application, user, club_membership, support_ticket, tournament, league)
no longer exists after database cleanups, as well as residual QA test markers.
"""
from __future__ import annotations

import json
import uuid
from typing import Any

from alembic import op
import sqlalchemy as sa

revision = "v4c5d6e7f8a9"
down_revision = "u3b4c5d6e7f8"
branch_labels = None
depends_on = None


def _norm_uuid_str(val: Any) -> str | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s:
        return None
    try:
        return str(uuid.UUID(s)).lower()
    except Exception:
        return s.lower()


def _load_id_set(bind, inspector, table_name: str) -> set[str]:
    if not inspector.has_table(table_name):
        return set()
    rows = bind.execute(sa.text(f"SELECT id FROM {table_name}")).all()
    out: set[str] = set()
    for (raw_id,) in rows:
        norm = _norm_uuid_str(raw_id)
        if norm:
            out.add(norm)
    return out


def _is_qa_marker(actor_email: str | None, entity_name: str | None) -> bool:
    email_l = (actor_email or "").strip().lower()
    name_l = (entity_name or "").strip().lower()
    if email_l.endswith("@audit.local") or email_l.startswith("qa_"):
        return True
    if name_l.startswith("qa ") or name_l.endswith("@audit.local") or name_l.startswith("qa_"):
        return True
    return False


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("platform_audit_logs"):
        return

    live_clubs = _load_id_set(bind, inspector, "clubs")
    live_apps = _load_id_set(bind, inspector, "club_applications")
    live_users = _load_id_set(bind, inspector, "users")
    live_memberships = _load_id_set(bind, inspector, "club_memberships")
    live_custom_roles = _load_id_set(bind, inspector, "club_custom_roles")
    live_tickets = _load_id_set(bind, inspector, "support_tickets")
    live_settings = _load_id_set(bind, inspector, "platform_settings")
    live_tournaments = _load_id_set(bind, inspector, "tournaments")
    live_leagues = _load_id_set(bind, inspector, "leagues")

    rows = bind.execute(
        sa.text(
            "SELECT id, entity_type, entity_id, entity_name, actor_id, actor_email, details "
            "FROM platform_audit_logs"
        )
    ).all()

    delete_ids: list[Any] = []
    for row_id, entity_type, entity_id, entity_name, actor_id, actor_email, raw_details in rows:
        et = (entity_type or "").strip().lower()
        eid_norm = _norm_uuid_str(entity_id)

        details: dict[str, Any] = {}
        if isinstance(raw_details, dict):
            details = raw_details
        elif isinstance(raw_details, str) and raw_details.strip():
            try:
                parsed = json.loads(raw_details)
                if isinstance(parsed, dict):
                    details = parsed
            except Exception:
                details = {}

        club_id_in_details = _norm_uuid_str(details.get("club_id"))

        if _is_qa_marker(actor_email, entity_name):
            delete_ids.append(row_id)
            continue

        should_prune = False
        if et == "club_application":
            should_prune = eid_norm not in live_apps
        elif et == "club":
            should_prune = eid_norm not in live_clubs
        elif et == "user":
            should_prune = eid_norm not in live_users
        elif et == "club_membership":
            should_prune = (
                eid_norm not in live_memberships
                or (club_id_in_details is not None and club_id_in_details not in live_clubs)
            )
        elif et == "club_custom_role":
            if club_id_in_details is not None:
                should_prune = club_id_in_details not in live_clubs
            else:
                should_prune = eid_norm not in live_custom_roles
        elif et == "support_ticket":
            should_prune = eid_norm not in live_tickets
        elif et == "platform_settings":
            actor_norm = _norm_uuid_str(actor_id)
            is_global_or_live = (eid_norm == "global") or (eid_norm in live_settings)
            has_deleted_actor = actor_norm is not None and actor_norm not in live_users
            should_prune = (not is_global_or_live) or has_deleted_actor
        elif et == "tournament":
            should_prune = eid_norm not in live_tournaments
        elif et == "league":
            should_prune = eid_norm not in live_leagues

        if should_prune:
            delete_ids.append(row_id)

    if delete_ids:
        audit_tbl = sa.table("platform_audit_logs", sa.column("id"))
        batch_size = 200
        for idx in range(0, len(delete_ids), batch_size):
            batch = delete_ids[idx : idx + batch_size]
            bind.execute(audit_tbl.delete().where(audit_tbl.c.id.in_(batch)))


def downgrade() -> None:
    # Irreversible data hygiene pruning of orphaned/stale audit log entries
    pass
