"""Repair invalid club_player_memberships created by activity partner side effects.

Revision ID: g1a2b3c4d5e6
Revises: f1b2c3d4e5a6
Create Date: 2026-12-01 22:50:00.000000

Safely removes ONLY invalid ClubPlayerMembership rows that were created solely
as side effects of legacy tournament/league partner auto-enrollment, lesson
auto-enrollment, or unconfirmed paid checkouts without legitimate club
membership provenance.

Data safety guarantees:
  - Preserves all User accounts and PlayerProfiles.
  - Preserves all Teams, Matches, Payments, Bookings, EventRegistrations,
    LessonRegistrations, and primary TournamentRegistrations.
  - Converts synthetic partner TeamMember rows to guest entries
    (player_membership_id = NULL, guest_name, registration_snapshot.is_guest = True)
    before unlinking partner registrations and deleting invalid memberships.
  - Preserves all genuine free joins, approved ClubMembershipRequests, and
    verified active/paid MemberSubscriptions.
  - Idempotent: safe to run multiple times.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
from typing import Any, Sequence, Union

from alembic import op
import sqlalchemy as sa

logger = logging.getLogger(__name__)

# revision identifiers, used by Alembic.
revision: str = "g1a2b3c4d5e6"
down_revision: Union[str, None] = "f1b2c3d4e5a6"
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


def _resolve_inactive_status_label(bind: sa.Connection) -> str:
    if bind.dialect.name == "postgresql":
        rows = bind.execute(
            sa.text(
                "SELECT e.enumlabel FROM pg_enum e "
                "JOIN pg_type t ON t.oid = e.enumtypid "
                "WHERE t.typname = 'player_membership_status'"
            )
        ).fetchall()
        labels = [r[0] for r in rows]
        for cand in ("INACTIVE", "inactive"):
            if cand in labels:
                return cand
    return "INACTIVE"


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())
    required = {
        "club_player_memberships",
        "users",
        "club_membership_requests",
        "member_subscriptions",
        "payments",
        "bookings",
        "event_registrations",
        "events",
        "lesson_registrations",
        "lessons",
        "club_memberships",
        "tournament_registrations",
        "team_members",
        "teams",
    }
    if not required.issubset(tables):
        return

    inactive_label = _resolve_inactive_status_label(bind)

    pm_rows = bind.execute(
        sa.text(
            "SELECT pm.id, pm.user_id, pm.club_id, pm.membership_number, "
            "LOWER(CAST(pm.status AS TEXT)) AS status_val, pm.joined_at, "
            "u.email, u.full_name, u.is_verified, u.created_at "
            "FROM club_player_memberships pm "
            "JOIN users u ON u.id = pm.user_id "
            "ORDER BY pm.joined_at ASC"
        )
    ).mappings().all()

    removed_partner = 0
    removed_lesson = 0
    deactivated_unpaid = 0

    for pm in pm_rows:
        pm_id = pm["id"]
        user_id = pm["user_id"]
        club_id = pm["club_id"]
        join_dt = _ensure_utc(pm["joined_at"])
        mem_num = (pm["membership_number"] or "").strip()

        # 1. Preserve approved membership requests
        approved_req = bind.execute(
            sa.text(
                "SELECT id FROM club_membership_requests "
                "WHERE club_id = :club_id AND user_id = :user_id "
                "AND LOWER(CAST(status AS TEXT)) = 'approved' LIMIT 1"
            ),
            {"club_id": club_id, "user_id": user_id},
        ).first()
        if approved_req:
            continue

        # 2. Check subscriptions on this membership
        subs = bind.execute(
            sa.text(
                "SELECT id, LOWER(CAST(status AS TEXT)) AS status_val "
                "FROM member_subscriptions WHERE player_membership_id = :pm_id"
            ),
            {"pm_id": pm_id},
        ).mappings().all()

        has_verified_sub = False
        has_only_unpaid_sub = bool(subs)
        for sub in subs:
            pmts = bind.execute(
                sa.text(
                    "SELECT LOWER(CAST(status AS TEXT)) AS status_val "
                    "FROM payments WHERE subscription_id = :sub_id"
                ),
                {"sub_id": sub["id"]},
            ).mappings().all()
            has_paid = any(
                p["status_val"] in ("succeeded", "partially_refunded") for p in pmts
            )
            has_unpaid = any(
                p["status_val"] in ("pending", "processing", "failed", "cancelled")
                for p in pmts
            )
            if (
                sub["status_val"] == "active"
                or has_paid
                or (sub["status_val"] == "scheduled" and not has_unpaid)
            ):
                has_verified_sub = True
                has_only_unpaid_sub = False
                break

        if has_verified_sub:
            continue

        # 3. Unconfirmed paid checkout: deactivate membership instead of deleting (FK restrict)
        has_booking = bind.execute(
            sa.text(
                "SELECT id FROM bookings WHERE club_id = :club_id AND player_id = :user_id LIMIT 1"
            ),
            {"club_id": club_id, "user_id": user_id},
        ).first()

        t_regs = bind.execute(
            sa.text(
                "SELECT id, tournament_id, registered_at "
                "FROM tournament_registrations WHERE player_membership_id = :pm_id"
            ),
            {"pm_id": pm_id},
        ).mappings().all()

        if has_only_unpaid_sub:
            if not has_booking and not t_regs:
                if pm["status_val"] != "inactive":
                    bind.execute(
                        sa.text(
                            "UPDATE club_player_memberships SET status = :st WHERE id = :pm_id"
                        ),
                        {"st": inactive_label, "pm_id": pm_id},
                    )
                    deactivated_unpaid += 1
            continue

        # 4. Preserve court bookings or members-only event registrations
        has_members_event = bind.execute(
            sa.text(
                "SELECT er.id FROM event_registrations er "
                "JOIN events e ON e.id = er.event_id "
                "WHERE e.club_id = :club_id AND er.user_id = :user_id "
                "AND LOWER(CAST(e.visibility AS TEXT)) = 'members_only' LIMIT 1"
            ),
            {"club_id": club_id, "user_id": user_id},
        ).first()
        if has_booking or has_members_event:
            continue

        # 5. Lesson auto-enrollment cleanup
        if not t_regs and not subs:
            lesson_regs = bind.execute(
                sa.text(
                    "SELECT lr.registered_at FROM lesson_registrations lr "
                    "JOIN lessons l ON l.id = lr.lesson_id "
                    "WHERE l.club_id = :club_id AND lr.user_id = :user_id"
                ),
                {"club_id": club_id, "user_id": user_id},
            ).mappings().all()
            is_staff = bind.execute(
                sa.text(
                    "SELECT id FROM club_memberships WHERE club_id = :club_id AND user_id = :user_id LIMIT 1"
                ),
                {"club_id": club_id, "user_id": user_id},
            ).first()
            matched_lesson = False
            for lr in lesson_regs:
                lr_dt = _ensure_utc(lr["registered_at"])
                if lr_dt and join_dt and abs((lr_dt - join_dt).total_seconds()) <= 10:
                    matched_lesson = True
                    break
            if matched_lesson or (is_staff and lesson_regs):
                bind.execute(
                    sa.text("DELETE FROM club_player_memberships WHERE id = :pm_id"),
                    {"pm_id": pm_id},
                )
                removed_lesson += 1
                continue

        # 6. Tournament doubles partner auto-enrollment cleanup
        if t_regs and not subs and not mem_num:
            earliest_tr_dt = min(
                (_ensure_utc(tr["registered_at"]) for tr in t_regs if tr["registered_at"] is not None),
                default=None,
            )
            user_created_dt = _ensure_utc(pm["created_at"])
            user_created_at_join = (
                not bool(pm["is_verified"])
                and user_created_dt is not None
                and join_dt is not None
                and abs((user_created_dt - join_dt).total_seconds()) <= 10
            )
            all_partner_origin = (
                join_dt is not None
                and earliest_tr_dt is not None
                and abs((earliest_tr_dt - join_dt).total_seconds()) <= 10
            )
            partner_tms: list[dict[str, Any]] = []
            if all_partner_origin:
                for tr in t_regs:
                    own_pmt = bind.execute(
                        sa.text(
                            "SELECT id FROM payments WHERE club_id = :club_id "
                            "AND tournament_id = :t_id AND player_id = :user_id "
                            "AND LOWER(CAST(purpose AS TEXT)) = 'tournament' LIMIT 1"
                        ),
                        {"club_id": club_id, "t_id": tr["tournament_id"], "user_id": user_id},
                    ).first()
                    if own_pmt:
                        all_partner_origin = False
                        break
                    tm_rows = bind.execute(
                        sa.text(
                            "SELECT tm.id, tm.team_id, tm.guest_name, tm.registration_snapshot "
                            "FROM team_members tm JOIN teams t ON t.id = tm.team_id "
                            "WHERE t.tournament_id = :t_id AND tm.player_membership_id = :pm_id"
                        ),
                        {"t_id": tr["tournament_id"], "pm_id": pm_id},
                    ).mappings().all()
                    if not tm_rows:
                        if not user_created_at_join:
                            all_partner_origin = False
                            break
                        continue
                    for tm in tm_rows:
                        co = bind.execute(
                            sa.text(
                                "SELECT id FROM team_members WHERE team_id = :team_id AND id != :tm_id LIMIT 1"
                            ),
                            {"team_id": tm["team_id"], "tm_id": tm["id"]},
                        ).first()
                        if not co:
                            all_partner_origin = False
                            break
                        partner_tms.append(dict(tm))
                    if not all_partner_origin:
                        break

            if all_partner_origin and (partner_tms or user_created_at_join):
                email = pm["email"] or ""
                full_name = (pm["full_name"] or "").strip()
                guest_display = full_name or (email.split("@")[0] if email else "Partner")
                for tm in partner_tms:
                    snap = _parse_json(tm.get("registration_snapshot"))
                    snap["full_name"] = snap.get("full_name") or guest_display
                    snap["display_name"] = snap.get("display_name") or guest_display
                    if email and "email" not in snap:
                        snap["email"] = email
                    snap["is_guest"] = True
                    stmt = sa.text(
                        "UPDATE team_members SET player_membership_id = NULL, "
                        "guest_name = :g_name, registration_snapshot = :snap WHERE id = :tm_id"
                    ).bindparams(sa.bindparam("snap", value=snap, type_=sa.JSON()))
                    bind.execute(
                        stmt,
                        {
                            "g_name": tm.get("guest_name") or guest_display,
                            "tm_id": tm["id"],
                        },
                    )
                bind.execute(
                    sa.text("DELETE FROM tournament_registrations WHERE player_membership_id = :pm_id"),
                    {"pm_id": pm_id},
                )
                bind.execute(
                    sa.text("DELETE FROM club_player_memberships WHERE id = :pm_id"),
                    {"pm_id": pm_id},
                )
                removed_partner += 1
                continue

        # 7. League doubles partner auto-enrollment cleanup
        if not t_regs and not subs and not mem_num:
            league_tms = bind.execute(
                sa.text(
                    "SELECT tm.id, tm.team_id, tm.guest_name, tm.registration_snapshot, "
                    "tm.created_at, t.league_id "
                    "FROM team_members tm JOIN teams t ON t.id = tm.team_id "
                    "WHERE t.league_id IS NOT NULL AND tm.player_membership_id = :pm_id"
                ),
                {"pm_id": pm_id},
            ).mappings().all()
            if league_tms:
                all_league_partner = True
                for tm in league_tms:
                    tm_dt = _ensure_utc(tm["created_at"])
                    if not tm_dt or not join_dt or abs((tm_dt - join_dt).total_seconds()) > 10:
                        all_league_partner = False
                        break
                    own_l_pmt = bind.execute(
                        sa.text(
                            "SELECT id FROM payments WHERE club_id = :club_id "
                            "AND league_id = :l_id AND player_id = :user_id "
                            "AND LOWER(CAST(purpose AS TEXT)) = 'league' LIMIT 1"
                        ),
                        {"club_id": club_id, "l_id": tm["league_id"], "user_id": user_id},
                    ).first()
                    if own_l_pmt:
                        all_league_partner = False
                        break
                    co = bind.execute(
                        sa.text(
                            "SELECT id FROM team_members WHERE team_id = :team_id AND id != :tm_id LIMIT 1"
                        ),
                        {"team_id": tm["team_id"], "tm_id": tm["id"]},
                    ).first()
                    if not co:
                        all_league_partner = False
                        break
                if all_league_partner:
                    email = pm["email"] or ""
                    full_name = (pm["full_name"] or "").strip()
                    guest_display = full_name or (email.split("@")[0] if email else "Partner")
                    for tm in league_tms:
                        snap = _parse_json(tm.get("registration_snapshot"))
                        snap["full_name"] = snap.get("full_name") or guest_display
                        snap["display_name"] = snap.get("display_name") or guest_display
                        if email and "email" not in snap:
                            snap["email"] = email
                        snap["is_guest"] = True
                        stmt = sa.text(
                            "UPDATE team_members SET player_membership_id = NULL, "
                            "guest_name = :g_name, registration_snapshot = :snap WHERE id = :tm_id"
                        ).bindparams(sa.bindparam("snap", value=snap, type_=sa.JSON()))
                        bind.execute(
                            stmt,
                            {
                                "g_name": tm.get("guest_name") or guest_display,
                                "tm_id": tm["id"],
                            },
                        )
                    bind.execute(
                        sa.text("DELETE FROM club_player_memberships WHERE id = :pm_id"),
                        {"pm_id": pm_id},
                    )
                    removed_partner += 1

    logger.info(
        "Alembic data repair g1a2b3c4d5e6 complete: removed_partner=%d removed_lesson=%d deactivated_unpaid=%d",
        removed_partner,
        removed_lesson,
        deactivated_unpaid,
    )


def downgrade() -> None:
    # Data repair migration does not restore invalid synthetic partner memberships.
    pass
