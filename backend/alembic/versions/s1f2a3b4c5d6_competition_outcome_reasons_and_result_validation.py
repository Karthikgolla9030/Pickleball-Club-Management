"""Competition outcome reasons, result validation columns, and safe historical audit

Revision ID: s1f2a3b4c5d6
Revises: r0e1f2a3b4c5
Create Date: 2026-12-11 22:55:00.000000

"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import uuid

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "s1f2a3b4c5d6"
down_revision = "r0e1f2a3b4c5"
branch_labels = None
depends_on = None


def _add_column_if_missing(table_name: str, column: sa.Column, existing_cols: set[str]) -> None:
    if column.name not in existing_cols:
        op.add_column(table_name, column)


def upgrade() -> None:
    bind = op.get_bind()
    dialect_name = bind.dialect.name
    inspector = sa.inspect(bind)

    # 1. Extend native PostgreSQL enums safely outside active transaction block
    # SQLAlchemy Enum(TournamentStatus / LeagueStatus) binds uppercase member names;
    # include both uppercase and lowercase labels for compatibility across ORM & raw SQL.
    if dialect_name == "postgresql":
        with op.get_context().autocommit_block():
            op.execute("ALTER TYPE tournament_status ADD VALUE IF NOT EXISTS 'NOT_CONDUCTED'")
            op.execute("ALTER TYPE tournament_status ADD VALUE IF NOT EXISTS 'RESULTS_PENDING'")
            op.execute("ALTER TYPE tournament_status ADD VALUE IF NOT EXISTS 'not_conducted'")
            op.execute("ALTER TYPE tournament_status ADD VALUE IF NOT EXISTS 'results_pending'")
            op.execute("ALTER TYPE league_status ADD VALUE IF NOT EXISTS 'NOT_CONDUCTED'")
            op.execute("ALTER TYPE league_status ADD VALUE IF NOT EXISTS 'RESULTS_PENDING'")
            op.execute("ALTER TYPE league_status ADD VALUE IF NOT EXISTS 'not_conducted'")
            op.execute("ALTER TYPE league_status ADD VALUE IF NOT EXISTS 'results_pending'")

    uuid_type = postgresql.UUID(as_uuid=True) if dialect_name == "postgresql" else sa.String(36)

    # 2. Add outcome, result validation, cancellation, postponement, and override columns to tournaments
    t_cols = {c["name"] for c in inspector.get_columns("tournaments")}
    for col in [
        sa.Column("outcome_reason", sa.String(64), nullable=True),
        sa.Column("outcome_reason_message", sa.Text(), nullable=True),
        sa.Column("result_status", sa.String(32), nullable=False, server_default="not_available"),
        sa.Column("winner_summary", sa.JSON(), nullable=True),
        sa.Column("runner_up_summary", sa.JSON(), nullable=True),
        sa.Column("finalized_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finalized_by_user_id", uuid_type, nullable=True),
        sa.Column("cancelled_by_user_id", uuid_type, nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancellation_reason", sa.Text(), nullable=True),
        sa.Column("original_start_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("original_end_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("minimum_override", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("minimum_override_reason", sa.Text(), nullable=True),
        sa.Column("minimum_override_by_user_id", uuid_type, nullable=True),
        sa.Column("minimum_override_at", sa.DateTime(timezone=True), nullable=True),
    ]:
        _add_column_if_missing("tournaments", col, t_cols)

    t_indexes = {idx["name"] for idx in inspector.get_indexes("tournaments")}
    if "ix_tournaments_outcome_reason" not in t_indexes:
        op.create_index("ix_tournaments_outcome_reason", "tournaments", ["outcome_reason"])
    if "ix_tournaments_result_status" not in t_indexes:
        op.create_index("ix_tournaments_result_status", "tournaments", ["result_status"])

    # 3. Add matching columns + min_teams to leagues
    l_cols = {c["name"] for c in inspector.get_columns("leagues")}
    for col in [
        sa.Column("min_teams", sa.SmallInteger(), nullable=True, server_default="2"),
        sa.Column("outcome_reason", sa.String(64), nullable=True),
        sa.Column("outcome_reason_message", sa.Text(), nullable=True),
        sa.Column("result_status", sa.String(32), nullable=False, server_default="not_available"),
        sa.Column("winner_summary", sa.JSON(), nullable=True),
        sa.Column("runner_up_summary", sa.JSON(), nullable=True),
        sa.Column("finalized_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finalized_by_user_id", uuid_type, nullable=True),
        sa.Column("cancelled_by_user_id", uuid_type, nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancellation_reason", sa.Text(), nullable=True),
        sa.Column("original_start_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("original_end_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("minimum_override", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("minimum_override_reason", sa.Text(), nullable=True),
        sa.Column("minimum_override_by_user_id", uuid_type, nullable=True),
        sa.Column("minimum_override_at", sa.DateTime(timezone=True), nullable=True),
    ]:
        _add_column_if_missing("leagues", col, l_cols)

    l_indexes = {idx["name"] for idx in inspector.get_indexes("leagues")}
    if "ix_leagues_outcome_reason" not in l_indexes:
        op.create_index("ix_leagues_outcome_reason", "leagues", ["outcome_reason"])
    if "ix_leagues_result_status" not in l_indexes:
        op.create_index("ix_leagues_result_status", "leagues", ["result_status"])

    # 4. Safe historical data audit & correction (never deletes registrations or real matches)
    now_utc = datetime.now(timezone.utc)
    has_audit_tbl = "platform_audit_logs" in inspector.get_table_names()

    t_rows = bind.execute(
        sa.text(
            "SELECT id, name, status::text AS st, format::text AS fmt, "
            "min_participants, is_postponed, format_configuration, updated_at "
            "FROM tournaments"
        )
    ).mappings().all()

    for row in t_rows:
        tid = row["id"]
        st = (row["st"] or "").lower()
        fmt = (row["fmt"] or "").lower()
        cfg = row["format_configuration"]
        if isinstance(cfg, str):
            try:
                cfg = json.loads(cfg)
            except Exception:
                cfg = {}
        cfg = dict(cfg or {})

        if st == "cancelled":
            bind.execute(
                sa.text(
                    "UPDATE tournaments SET outcome_reason = COALESCE(outcome_reason, 'ORGANIZER_CANCELLED'), "
                    "result_status = 'not_available' WHERE id = :tid"
                ),
                {"tid": tid},
            )
            continue

        if row["is_postponed"]:
            bind.execute(
                sa.text(
                    "UPDATE tournaments SET outcome_reason = COALESCE(outcome_reason, 'ORGANIZER_POSTPONED') "
                    "WHERE id = :tid"
                ),
                {"tid": tid},
            )

        if st != "completed":
            continue

        completed_matches = int(
            bind.execute(
                sa.text("SELECT COUNT(*) FROM matches WHERE tournament_id = :tid AND LOWER(status::text) = 'completed'"),
                {"tid": tid},
            ).scalar()
            or 0
        )
        unfinished_matches = int(
            bind.execute(
                sa.text(
                    "SELECT COUNT(*) FROM matches WHERE tournament_id = :tid "
                    "AND LOWER(status::text) IN ('pending', 'in_progress')"
                ),
                {"tid": tid},
            ).scalar()
            or 0
        )

        if completed_matches == 0:
            # Never had any real played matches: cannot be Completed or have winners!
            confirmed_count = int(
                bind.execute(
                    sa.text(
                        "SELECT COUNT(*) FROM tournament_registrations tr "
                        "JOIN club_player_memberships cpm ON cpm.id = tr.player_membership_id "
                        "WHERE tr.tournament_id = :tid AND LOWER(tr.status::text) = 'confirmed' "
                        "AND LOWER(cpm.status::text) = 'active'"
                    ),
                    {"tid": tid},
                ).scalar()
                or 0
            )
            default_min = 4 if fmt in ("pool_play", "scramble") else 2
            eff_min = max(default_min, int(row["min_participants"] or 0))
            reason_code = (
                "MINIMUM_PARTICIPATION_NOT_MET"
                if confirmed_count < eff_min
                else "COMPETITION_NOT_STARTED"
            )
            cleaned_cfg = dict(cfg)
            cleaned_cfg.pop("winner", None)
            cleaned_cfg.pop("podium", None)
            cleaned_cfg.pop("final_results", None)
            cleaned_cfg.pop("completed_at", None)
            if isinstance(cleaned_cfg.get("pool_play_state"), dict):
                pps = dict(cleaned_cfg["pool_play_state"])
                pps.pop("completed", None)
                pps.pop("is_completed", None)
                pps.pop("winner", None)
                cleaned_cfg["pool_play_state"] = pps
            if cleaned_cfg.get("configuration_stage") == "completed":
                cleaned_cfg["configuration_stage"] = "not_conducted"

            bind.execute(
                sa.text(
                    "UPDATE tournaments SET status = 'NOT_CONDUCTED', result_status = 'not_available', "
                    "outcome_reason = :reason, winner_summary = NULL, runner_up_summary = NULL, "
                    "finalized_at = NULL, format_configuration = :cfg WHERE id = :tid"
                ),
                {"tid": tid, "reason": reason_code, "cfg": json.dumps(cleaned_cfg)},
            )
            if has_audit_tbl:
                bind.execute(
                    sa.text(
                        "INSERT INTO platform_audit_logs "
                        "(id, created_at, actor_email, actor_name, action, entity_type, entity_id, entity_name, outcome, reason, details) "
                        "VALUES (:id, :ts, 'system@migration.local', 'Migration Audit', "
                        "'tournament.historical_audit_reclassified', 'tournament', :eid, :ename, 'success', :reason, :details)"
                    ),
                    {
                        "id": str(uuid.uuid4()) if dialect_name != "postgresql" else uuid.uuid4(),
                        "ts": now_utc,
                        "eid": str(tid),
                        "ename": row["name"],
                        "reason": f"Reclassified false completed tournament with 0 completed matches to not_conducted ({reason_code})",
                        "details": json.dumps({
                            "previous_status": "completed",
                            "new_status": "not_conducted",
                            "reason_code": reason_code,
                            "confirmed_count": confirmed_count,
                            "min_required": eff_min,
                        }),
                    },
                )
        elif unfinished_matches > 0:
            cleaned_cfg = dict(cfg)
            cleaned_cfg.pop("winner", None)
            cleaned_cfg.pop("final_results", None)
            bind.execute(
                sa.text(
                    "UPDATE tournaments SET status = 'RESULTS_PENDING', result_status = 'pending', "
                    "outcome_reason = 'RESULTS_NOT_FINALIZED', winner_summary = NULL, runner_up_summary = NULL, "
                    "format_configuration = :cfg WHERE id = :tid"
                ),
                {"tid": tid, "cfg": json.dumps(cleaned_cfg)},
            )
        else:
            existing_winner = cfg.get("winner") if isinstance(cfg.get("winner"), dict) else None
            podium = cfg.get("podium") if isinstance(cfg.get("podium"), list) else []
            runner_up = podium[1] if len(podium) > 1 and isinstance(podium[1], dict) else None
            bind.execute(
                sa.text(
                    "UPDATE tournaments SET result_status = 'finalized', outcome_reason = 'ALL_MATCHES_FINALIZED', "
                    "finalized_at = COALESCE(finalized_at, updated_at), "
                    "winner_summary = COALESCE(winner_summary, :wsum), "
                    "runner_up_summary = COALESCE(runner_up_summary, :rsum) "
                    "WHERE id = :tid"
                ),
                {
                    "tid": tid,
                    "wsum": json.dumps(existing_winner) if existing_winner else None,
                    "rsum": json.dumps(runner_up) if runner_up else None,
                },
            )

    l_rows = bind.execute(
        sa.text(
            "SELECT id, name, status::text AS st, min_teams, is_postponed, updated_at FROM leagues"
        )
    ).mappings().all()

    for row in l_rows:
        lid = row["id"]
        st = (row["st"] or "").lower()
        if st == "cancelled":
            bind.execute(
                sa.text(
                    "UPDATE leagues SET outcome_reason = COALESCE(outcome_reason, 'ORGANIZER_CANCELLED'), "
                    "result_status = 'not_available' WHERE id = :lid"
                ),
                {"lid": lid},
            )
            continue

        if row["is_postponed"]:
            bind.execute(
                sa.text(
                    "UPDATE leagues SET outcome_reason = COALESCE(outcome_reason, 'ORGANIZER_POSTPONED') "
                    "WHERE id = :lid"
                ),
                {"lid": lid},
            )

        if st != "completed":
            continue

        completed_matches = int(
            bind.execute(
                sa.text("SELECT COUNT(*) FROM matches WHERE league_id = :lid AND LOWER(status::text) = 'completed'"),
                {"lid": lid},
            ).scalar()
            or 0
        )
        unfinished_matches = int(
            bind.execute(
                sa.text(
                    "SELECT COUNT(*) FROM matches WHERE league_id = :lid "
                    "AND LOWER(status::text) IN ('pending', 'in_progress')"
                ),
                {"lid": lid},
            ).scalar()
            or 0
        )
        if completed_matches == 0:
            teams_cnt = int(
                bind.execute(
                    sa.text("SELECT COUNT(*) FROM teams WHERE league_id = :lid"),
                    {"lid": lid},
                ).scalar()
                or 0
            )
            eff_min = max(2, int(row["min_teams"] or 2))
            reason_code = (
                "MINIMUM_PARTICIPATION_NOT_MET"
                if teams_cnt < eff_min
                else "COMPETITION_NOT_STARTED"
            )
            bind.execute(
                sa.text(
                    "UPDATE leagues SET status = 'NOT_CONDUCTED', result_status = 'not_available', "
                    "outcome_reason = :reason, champion_team_id = NULL, "
                    "winner_summary = NULL, runner_up_summary = NULL, finalized_at = NULL WHERE id = :lid"
                ),
                {"lid": lid, "reason": reason_code},
            )
            if has_audit_tbl:
                bind.execute(
                    sa.text(
                        "INSERT INTO platform_audit_logs "
                        "(id, created_at, actor_email, actor_name, action, entity_type, entity_id, entity_name, outcome, reason, details) "
                        "VALUES (:id, :ts, 'system@migration.local', 'Migration Audit', "
                        "'league.historical_audit_reclassified', 'league', :eid, :ename, 'success', :reason, :details)"
                    ),
                    {
                        "id": str(uuid.uuid4()) if dialect_name != "postgresql" else uuid.uuid4(),
                        "ts": now_utc,
                        "eid": str(lid),
                        "ename": row["name"],
                        "reason": f"Reclassified false completed league with 0 completed matches to not_conducted ({reason_code})",
                        "details": json.dumps({
                            "previous_status": "completed",
                            "new_status": "not_conducted",
                            "reason_code": reason_code,
                            "teams_count": teams_cnt,
                            "min_teams": eff_min,
                        }),
                    },
                )
        elif unfinished_matches > 0:
            bind.execute(
                sa.text(
                    "UPDATE leagues SET status = 'RESULTS_PENDING', result_status = 'pending', "
                    "outcome_reason = 'RESULTS_NOT_FINALIZED', champion_team_id = NULL, "
                    "winner_summary = NULL, runner_up_summary = NULL WHERE id = :lid"
                ),
                {"lid": lid},
            )
        else:
            bind.execute(
                sa.text(
                    "UPDATE leagues SET result_status = 'finalized', outcome_reason = 'ALL_MATCHES_FINALIZED', "
                    "finalized_at = COALESCE(finalized_at, updated_at) WHERE id = :lid"
                ),
                {"lid": lid},
            )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    for tbl in ("tournaments", "leagues"):
        idxs = {idx["name"] for idx in inspector.get_indexes(tbl)}
        for idx_name in (f"ix_{tbl}_outcome_reason", f"ix_{tbl}_result_status"):
            if idx_name in idxs:
                op.drop_index(idx_name, table_name=tbl)

        cols = {c["name"] for c in inspector.get_columns(tbl)}
        drop_list = [
            "minimum_override_at",
            "minimum_override_by_user_id",
            "minimum_override_reason",
            "minimum_override",
            "original_end_date",
            "original_start_date",
            "cancellation_reason",
            "cancelled_at",
            "cancelled_by_user_id",
            "finalized_by_user_id",
            "finalized_at",
            "runner_up_summary",
            "winner_summary",
            "result_status",
            "outcome_reason_message",
            "outcome_reason",
        ]
        if tbl == "leagues":
            drop_list.append("min_teams")
        for col_name in drop_list:
            if col_name in cols:
                op.drop_column(tbl, col_name)
