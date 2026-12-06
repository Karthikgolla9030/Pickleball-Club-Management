"""Separate genuine registered accounts from guest competition participants.

Revision ID: j3d4e5f6a7b8
Revises: i2c3d4e5f6a7
Create Date: 2026-12-06 18:30:00.000000

Schema & Data Repair Migration:
1. Adds `users.is_registered_account` (Boolean, default True) and `users.registration_source` (String(64)).
2. Adds `team_members.user_id` (nullable UUID FK -> users.id, ON DELETE SET NULL) to allow linking
   external registered platform users to competition teams without auto-creating ClubPlayerMembership.
3. Backfills `team_members.user_id` from `club_player_memberships.user_id` where `player_membership_id` is set.
4. Safely audits and repairs any remaining accidental partner-created User records:
   - Never deletes or modifies any genuine registered User account.
   - Preserves all Teams, TeamMembers (migrated to guest representation), Matches, Scores, Standings,
     Payments, and primary TournamentRegistrations.
   - Deletes (or deactivates with is_registered_account=False if referenced) ONLY records confirmed to
     be accidental partner stubs with zero genuine registration/activity provenance.
5. Idempotent: safe to run multiple times on both PostgreSQL and SQLite.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
from typing import Any, Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

logger = logging.getLogger(__name__)

revision: str = "j3d4e5f6a7b8"
down_revision: Union[str, None] = "i2c3d4e5f6a7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _ensure_utc(val: Any) -> datetime | None:
    if val is None:
        return None
    if isinstance(val, str):
        try:
            val = datetime.fromisoformat(val.replace("Z", "+00:00"))
        except ValueError:
            return None
    if isinstance(val, datetime):
        if val.tzinfo is None:
            return val.replace(tzinfo=timezone.utc)
        return val.astimezone(timezone.utc)
    return None


def _parse_json(val: Any) -> dict[str, Any]:
    if isinstance(val, dict):
        return dict(val)
    if isinstance(val, str) and val.strip():
        try:
            parsed = json.loads(val)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
    return {}


def _has_row(bind: sa.Connection, tables: set[str], table_name: str, where_sql: str, params: dict[str, Any]) -> bool:
    if table_name not in tables:
        return False
    row = bind.execute(sa.text(f"SELECT 1 FROM {table_name} WHERE {where_sql} LIMIT 1"), params).first()
    return row is not None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())

    # ─── 1. Schema Upgrades (Idempotent) ──────────────────────────────────────
    if "users" in tables:
        user_cols = {c["name"] for c in insp.get_columns("users")}
        if "is_registered_account" not in user_cols:
            op.add_column(
                "users",
                sa.Column(
                    "is_registered_account",
                    sa.Boolean(),
                    nullable=False,
                    server_default=sa.true(),
                ),
            )
        if "registration_source" not in user_cols:
            op.add_column(
                "users",
                sa.Column("registration_source", sa.String(length=64), nullable=True),
            )
        user_indexes = {idx["name"] for idx in insp.get_indexes("users")}
        if "ix_users_is_registered_account" not in user_indexes:
            op.create_index(
                "ix_users_is_registered_account",
                "users",
                ["is_registered_account"],
                unique=False,
            )

    if "team_members" in tables:
        tm_cols = {c["name"] for c in insp.get_columns("team_members")}
        if "user_id" not in tm_cols:
            if bind.dialect.name == "postgresql":
                op.add_column(
                    "team_members",
                    sa.Column(
                        "user_id",
                        postgresql.UUID(as_uuid=True),
                        sa.ForeignKey("users.id", ondelete="SET NULL"),
                        nullable=True,
                    ),
                )
            else:
                op.add_column(
                    "team_members",
                    sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=True),
                )
        tm_indexes = {idx["name"] for idx in insp.get_indexes("team_members")}
        if "ix_team_members_user_id" not in tm_indexes:
            op.create_index(
                "ix_team_members_user_id",
                "team_members",
                ["user_id"],
                unique=False,
            )

        # Backfill user_id for club-member team_members
        if "club_player_memberships" in tables:
            bind.execute(
                sa.text(
                    "UPDATE team_members "
                    "SET user_id = ("
                    "  SELECT pm.user_id FROM club_player_memberships pm "
                    "  WHERE pm.id = team_members.player_membership_id"
                    ") "
                    "WHERE player_membership_id IS NOT NULL AND user_id IS NULL"
                )
            )

    # ─── 2. Safe Forensic Repair of Accidental Partner User Accounts ──────────
    required_for_repair = {
        "users",
        "club_player_memberships",
        "team_members",
        "teams",
        "tournament_registrations",
    }
    if not required_for_repair.issubset(tables):
        return

    # Pre-load guest TeamMembers keyed by lowercase snapshot email for Path B detection
    guest_tms_by_email: dict[str, list[dict[str, Any]]] = {}
    guest_tm_rows = bind.execute(
        sa.text(
            "SELECT tm.id, tm.team_id, tm.guest_name, tm.registration_snapshot, tm.created_at "
            "FROM team_members tm "
            "WHERE tm.player_membership_id IS NULL"
        )
    ).mappings().all()
    for tm in guest_tm_rows:
        snap = _parse_json(tm.get("registration_snapshot"))
        if not snap.get("is_guest"):
            continue
        em = str(snap.get("email") or "").strip().lower()
        if em:
            guest_tms_by_email.setdefault(em, []).append(dict(tm))

    users = bind.execute(
        sa.text(
            "SELECT id, email, full_name, is_active, is_verified, "
            "email_verified, phone_verified, email_verified_at, phone_verified_at, "
            "is_registered_account, created_at "
            "FROM users ORDER BY created_at ASC"
        )
    ).mappings().all()

    deleted_users = 0
    deactivated_users = 0
    migrated_team_members = 0

    for u in users:
        uid = u["id"]
        norm_email = (u["email"] or "").strip().lower()
        if not norm_email or norm_email == "admin@pickleball.com":
            continue

        # Never touch already-verified accounts
        if (
            bool(u["is_verified"])
            or bool(u["email_verified"])
            or bool(u["phone_verified"])
            or u["email_verified_at"] is not None
            or u["phone_verified_at"] is not None
        ):
            continue

        # Check all genuine account / activity signals
        if (
            _has_row(bind, tables, "club_memberships", "user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "club_applications", "user_id = :uid OR reviewed_by_id = :uid OR LOWER(TRIM(applicant_email)) = :em", {"uid": uid, "em": norm_email})
            or _has_row(bind, tables, "legal_acceptances", "user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "club_policy_acceptances", "user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "verification_challenges", "user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "payments", "player_id = :uid OR created_by_user_id = :uid OR status_changed_by_user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "bookings", "player_id = :uid OR booked_by_user_id = :uid OR cancelled_by_user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "event_registrations", "user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "events", "created_by_user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "lesson_registrations", "user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "lessons", "created_by_user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "coaches", "user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "club_membership_requests", "user_id = :uid OR reviewed_by_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "support_tickets", "requester_id = :uid OR assigned_admin_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "support_ticket_messages", "sender_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "platform_audit_logs", "actor_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "tournament_favorites", "user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "tournaments", "created_by_user_id = :uid", {"uid": uid})
        ):
            continue

        # Check PlayerProfile for any self-authored fields
        if "player_profiles" in tables:
            prof = bind.execute(
                sa.text(
                    "SELECT display_name, first_name, last_name, bio, play_style, "
                    "preferred_format, dominant_hand, profile_image_url, date_of_birth "
                    "FROM player_profiles WHERE user_id = :uid LIMIT 1"
                ),
                {"uid": uid},
            ).mappings().first()
            if prof and any(
                (
                    prof["date_of_birth"] is not None,
                    bool((prof["display_name"] or "").strip()),
                    bool((prof["first_name"] or "").strip()),
                    bool((prof["last_name"] or "").strip()),
                    bool((prof["bio"] or "").strip()),
                    bool((prof["play_style"] or "").strip()),
                    bool((prof["preferred_format"] or "").strip()),
                    bool((prof["dominant_hand"] or "").strip()),
                    bool((prof["profile_image_url"] or "").strip()),
                )
            ):
                continue

        u_created_dt = _ensure_utc(u["created_at"])

        pms = bind.execute(
            sa.text(
                "SELECT id, club_id, membership_number, joined_at "
                "FROM club_player_memberships WHERE user_id = :uid"
            ),
            {"uid": uid},
        ).mappings().all()

        if any((pm["membership_number"] or "").strip() for pm in pms):
            continue
        if any(
            _has_row(bind, tables, "member_subscriptions", "player_membership_id = :pm_id", {"pm_id": pm["id"]})
            for pm in pms
        ):
            continue

        is_confirmed_accidental = False
        partner_tms_to_migrate: list[dict[str, Any]] = []
        pm_ids_to_delete: list[Any] = []

        if pms:
            # Path A: Un-migrated synthetic partner memberships & user
            all_pms_partner = True
            for pm in pms:
                pm_id = pm["id"]
                join_dt = _ensure_utc(pm["joined_at"])
                if not join_dt or not u_created_dt or abs((join_dt - u_created_dt).total_seconds()) > 10:
                    all_pms_partner = False
                    break

                t_regs = bind.execute(
                    sa.text(
                        "SELECT id, tournament_id, registered_at "
                        "FROM tournament_registrations WHERE player_membership_id = :pm_id"
                    ),
                    {"pm_id": pm_id},
                ).mappings().all()

                tm_rows = bind.execute(
                    sa.text(
                        "SELECT tm.id, tm.team_id, tm.guest_name, tm.registration_snapshot, tm.created_at "
                        "FROM team_members tm WHERE tm.player_membership_id = :pm_id"
                    ),
                    {"pm_id": pm_id},
                ).mappings().all()

                if not t_regs and not tm_rows:
                    all_pms_partner = False
                    break

                for tm in tm_rows:
                    co = bind.execute(
                        sa.text(
                            "SELECT id FROM team_members WHERE team_id = :team_id AND id != :tm_id LIMIT 1"
                        ),
                        {"team_id": tm["team_id"], "tm_id": tm["id"]},
                    ).first()
                    if not co:
                        all_pms_partner = False
                        break
                    partner_tms_to_migrate.append(dict(tm))

                if not all_pms_partner:
                    break
                pm_ids_to_delete.append(pm_id)

            if all_pms_partner and pm_ids_to_delete:
                is_confirmed_accidental = True
        else:
            # Path B: Orphaned accidental partner User whose ClubPlayerMembership was already
            # cleaned up by g1a2b3c4d5e6, leaving guest TeamMember snapshot(s) with matching email.
            matched_guest_tms = guest_tms_by_email.get(norm_email, [])
            if matched_guest_tms and u_created_dt is not None:
                for gtm in matched_guest_tms:
                    tm_dt = _ensure_utc(gtm.get("created_at"))
                    if tm_dt is not None and (tm_dt - u_created_dt).total_seconds() >= -10:
                        is_confirmed_accidental = True
                        break

        if not is_confirmed_accidental:
            continue

        # 1. Migrate any remaining TeamMember rows to pure guest representation
        full_name = (u["full_name"] or "").strip()
        guest_display = full_name or (norm_email.split("@")[0] if norm_email else "Partner")
        for tm in partner_tms_to_migrate:
            snap = _parse_json(tm.get("registration_snapshot"))
            snap["full_name"] = snap.get("full_name") or guest_display
            snap["display_name"] = snap.get("display_name") or guest_display
            if norm_email and "email" not in snap:
                snap["email"] = norm_email
            snap["is_guest"] = True
            snap.pop("linked_user_id", None)
            stmt = sa.text(
                "UPDATE team_members SET player_membership_id = NULL, user_id = NULL, "
                "guest_name = :g_name, registration_snapshot = :snap WHERE id = :tm_id"
            ).bindparams(sa.bindparam("snap", value=snap, type_=sa.JSON()))
            bind.execute(
                stmt,
                {
                    "g_name": tm.get("guest_name") or guest_display,
                    "tm_id": tm["id"],
                },
            )
            migrated_team_members += 1

        # Clear any TeamMember.user_id pointing to this accidental user
        bind.execute(
            sa.text("UPDATE team_members SET user_id = NULL WHERE user_id = :uid"),
            {"uid": uid},
        )

        # 2. Delete synthetic tournament registrations & club player memberships
        for pm_id in pm_ids_to_delete:
            bind.execute(
                sa.text("DELETE FROM tournament_registrations WHERE player_membership_id = :pm_id"),
                {"pm_id": pm_id},
            )
            bind.execute(
                sa.text("DELETE FROM club_player_memberships WHERE id = :pm_id"),
                {"pm_id": pm_id},
            )

        # 3. Check for any remaining secondary FK references that prevent safe hard delete
        has_secondary_refs = (
            _has_row(bind, tables, "club_media_assets", "uploaded_by_user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "club_policies", "created_by_user_id = :uid OR updated_by_user_id = :uid OR archived_by_user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "club_policy_versions", "created_by_user_id = :uid OR published_by_user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "legal_document_versions", "created_by_user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "member_subscriptions", "cancelled_by_user_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "platform_banners", "updated_by_id = :uid", {"uid": uid})
            or _has_row(bind, tables, "platform_settings", "updated_by_id = :uid", {"uid": uid})
        )

        if has_secondary_refs:
            bind.execute(
                sa.text(
                    "UPDATE users SET is_registered_account = :reg, is_active = :act, "
                    "registration_source = 'accidental_partner_deactivated' WHERE id = :uid"
                ),
                {"reg": False, "act": False, "uid": uid},
            )
            deactivated_users += 1
        else:
            for tbl in ("notifications", "notification_preferences", "verification_challenges", "player_profiles"):
                if tbl in tables:
                    bind.execute(sa.text(f"DELETE FROM {tbl} WHERE user_id = :uid"), {"uid": uid})
            bind.execute(sa.text("DELETE FROM users WHERE id = :uid"), {"uid": uid})
            deleted_users += 1

    logger.info(
        "Alembic data repair j3d4e5f6a7b8 complete: deleted_users=%d deactivated_users=%d migrated_team_members=%d",
        deleted_users,
        deactivated_users,
        migrated_team_members,
    )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())

    if "team_members" in tables:
        tm_indexes = {idx["name"] for idx in insp.get_indexes("team_members")}
        if "ix_team_members_user_id" in tm_indexes:
            op.drop_index("ix_team_members_user_id", table_name="team_members")
        tm_cols = {c["name"] for c in insp.get_columns("team_members")}
        if "user_id" in tm_cols:
            op.drop_column("team_members", "user_id")

    if "users" in tables:
        user_indexes = {idx["name"] for idx in insp.get_indexes("users")}
        if "ix_users_is_registered_account" in user_indexes:
            op.drop_index("ix_users_is_registered_account", table_name="users")
        user_cols = {c["name"] for c in insp.get_columns("users")}
        if "registration_source" in user_cols:
            op.drop_column("users", "registration_source")
        if "is_registered_account" in user_cols:
            op.drop_column("users", "is_registered_account")
