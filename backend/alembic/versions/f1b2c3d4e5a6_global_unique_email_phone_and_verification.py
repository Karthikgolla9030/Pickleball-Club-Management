"""global unique email and mobile number constraints plus verification tables

Revision ID: f1b2c3d4e5a6
Revises: e5f6a7b8c9d2
Create Date: 2026-11-28 23:15:00.000000

"""
from __future__ import annotations

import json
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from app.core.phone import parse_phone_components

revision: str = "f1b2c3d4e5a6"
down_revision: Union[str, None] = "e5f6a7b8c9d2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _uuid_type(dialect_name: str):
    return postgresql.UUID(as_uuid=True) if dialect_name == "postgresql" else sa.String(36)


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
    dialect = bind.dialect.name
    tables = set(insp.get_table_names())
    uuid_col_type = _uuid_type(dialect)

    # 1. Verification challenges table
    if "verification_challenges" not in tables:
        op.create_table(
            "verification_challenges",
            sa.Column("id", uuid_col_type, primary_key=True, nullable=False),
            sa.Column("user_id", uuid_col_type, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
            sa.Column("purpose", sa.String(40), nullable=False),
            sa.Column("channel", sa.String(16), nullable=False),
            sa.Column("target", sa.String(255), nullable=False),
            sa.Column("code_hash", sa.String(128), nullable=False),
            sa.Column("attempts_used", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="5"),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("resend_available_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("payload_json", sa.JSON(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_verification_challenges_user_id", "verification_challenges", ["user_id"])
        op.create_index("ix_verification_challenges_purpose", "verification_challenges", ["purpose"])
        op.create_index("ix_verification_challenges_target", "verification_challenges", ["target"])

    # 2. Identity audit conflicts table
    if "identity_audit_conflicts" not in tables:
        op.create_table(
            "identity_audit_conflicts",
            sa.Column("id", uuid_col_type, primary_key=True, nullable=False),
            sa.Column("conflict_type", sa.String(50), nullable=False),
            sa.Column("normalized_value", sa.String(255), nullable=True),
            sa.Column("raw_value", sa.String(255), nullable=True),
            sa.Column("user_id", uuid_col_type, nullable=True),
            sa.Column("related_user_ids", sa.JSON(), nullable=True),
            sa.Column("resolution_status", sa.String(40), nullable=False, server_default="pending_reconciliation"),
            sa.Column("notes", sa.String(1000), nullable=True),
            sa.Column("detected_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_identity_audit_conflicts_conflict_type", "identity_audit_conflicts", ["conflict_type"])

    if "users" not in tables:
        return

    # 3. Add global phone & granular verification columns on users
    _add_col_if_missing("users", "phone_e164", sa.Column("phone_e164", sa.String(32), nullable=True))
    _add_col_if_missing("users", "phone_country_code", sa.Column("phone_country_code", sa.String(16), nullable=True))
    _add_col_if_missing("users", "phone_subscriber_number", sa.Column("phone_subscriber_number", sa.String(32), nullable=True))
    _add_col_if_missing("users", "email_verified", sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    _add_col_if_missing("users", "phone_verified", sa.Column("phone_verified", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    _add_col_if_missing("users", "email_verified_at", sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True))
    _add_col_if_missing("users", "phone_verified_at", sa.Column("phone_verified_at", sa.DateTime(timezone=True), nullable=True))

    # Preserve email_verified for already-verified legacy accounts
    bind.execute(
        sa.text(
            "UPDATE users SET email_verified = true WHERE is_verified = true AND email_verified = false"
        )
    )

    now = datetime.now(timezone.utc)

    # 4. Non-destructive Email Audit & Normalization
    user_rows = bind.execute(sa.text("SELECT id, email FROM users")).mappings().all()
    email_buckets: dict[str, list[tuple[object, str]]] = defaultdict(list)
    for row in user_rows:
        norm = (row["email"] or "").strip().lower()
        email_buckets[norm].append((row["id"], row["email"]))

    dup_emails = {k: v for k, v in email_buckets.items() if len(v) > 1}
    for norm_email, entries in dup_emails.items():
        related = [str(uid) for uid, _ in entries]
        for uid, raw_email in entries:
            bind.execute(
                sa.text(
                    "INSERT INTO identity_audit_conflicts "
                    "(id, conflict_type, normalized_value, raw_value, user_id, related_user_ids, resolution_status, notes, detected_at) "
                    "VALUES (:id, :ctype, :norm, :raw, :uid, :related, :status, :notes, :now)"
                ),
                {
                    "id": uuid.uuid4() if dialect == "postgresql" else str(uuid.uuid4()),
                    "ctype": "duplicate_email",
                    "norm": norm_email,
                    "raw": raw_email,
                    "uid": uid,
                    "related": json.dumps(related),
                    "status": "requires_manual_reconciliation",
                    "notes": f"Multiple user accounts share normalized email '{norm_email}'. Preserved intact for manual reconciliation.",
                    "now": now,
                },
            )
    if dup_emails:
        raise RuntimeError(
            f"Cannot enforce uq_users_email_lower cleanly: found duplicate normalized emails {list(dup_emails.keys())}. "
            "Conflicts logged to identity_audit_conflicts without modifying or deleting any accounts."
        )

    for norm_email, entries in email_buckets.items():
        uid, raw_email = entries[0]
        if raw_email != norm_email:
            bind.execute(
                sa.text("UPDATE users SET email = :norm WHERE id = :uid"),
                {"norm": norm_email, "uid": uid},
            )

    # 5. Non-destructive Phone Audit & Unambiguous E.164 Backfill
    phone_candidates: dict[object, tuple[str | None, str | None]] = {}
    if "player_profiles" in tables:
        profs = bind.execute(
            sa.text("SELECT user_id, phone_country_code, phone FROM player_profiles")
        ).mappings().all()
        for p in profs:
            if p["phone"] and str(p["phone"]).strip():
                phone_candidates[p["user_id"]] = (p["phone"], p["phone_country_code"])

    if "club_applications" in tables:
        apps = bind.execute(
            sa.text("SELECT user_id, applicant_phone FROM club_applications WHERE user_id IS NOT NULL ORDER BY created_at DESC")
        ).mappings().all()
        for a in apps:
            if a["user_id"] not in phone_candidates and a["applicant_phone"] and str(a["applicant_phone"]).strip():
                phone_candidates[a["user_id"]] = (a["applicant_phone"], None)

    e164_to_users: dict[str, list[tuple[object, object]]] = defaultdict(list)
    for uid, (raw_phone, cc) in phone_candidates.items():
        try:
            parsed = parse_phone_components(
                raw_phone,
                country_code=cc,
                default_region="US",
            )
            if parsed is None:
                continue
            e164_to_users[parsed.e164].append((uid, parsed))
        except Exception as exc:
            bind.execute(
                sa.text(
                    "INSERT INTO identity_audit_conflicts "
                    "(id, conflict_type, normalized_value, raw_value, user_id, related_user_ids, resolution_status, notes, detected_at) "
                    "VALUES (:id, :ctype, NULL, :raw, :uid, NULL, :status, :notes, :now)"
                ),
                {
                    "id": uuid.uuid4() if dialect == "postgresql" else str(uuid.uuid4()),
                    "ctype": "invalid_phone",
                    "raw": str(raw_phone)[:255],
                    "uid": uid,
                    "status": "pending_user_update",
                    "notes": f"Historical phone failed strict validation during migration: {exc}",
                    "now": now,
                },
            )

    for e164, items in e164_to_users.items():
        if len(items) == 1:
            uid, parsed = items[0]
            bind.execute(
                sa.text(
                    "UPDATE users SET phone_e164 = :e164, phone_country_code = :cc, phone_subscriber_number = :sub WHERE id = :uid"
                ),
                {
                    "e164": parsed.e164,
                    "cc": parsed.country_code,
                    "sub": parsed.subscriber_number,
                    "uid": uid,
                },
            )
            if "player_profiles" in tables:
                bind.execute(
                    sa.text(
                        "UPDATE player_profiles SET phone = :e164, phone_country_code = :cc WHERE user_id = :uid"
                    ),
                    {"e164": parsed.e164, "cc": parsed.country_code, "uid": uid},
                )
        else:
            related = [str(uid) for uid, _ in items]
            for uid, parsed in items:
                bind.execute(
                    sa.text(
                        "INSERT INTO identity_audit_conflicts "
                        "(id, conflict_type, normalized_value, raw_value, user_id, related_user_ids, resolution_status, notes, detected_at) "
                        "VALUES (:id, :ctype, :norm, :raw, :uid, :related, :status, :notes, :now)"
                    ),
                    {
                        "id": uuid.uuid4() if dialect == "postgresql" else str(uuid.uuid4()),
                        "ctype": "duplicate_phone",
                        "norm": e164,
                        "raw": e164,
                        "uid": uid,
                        "related": json.dumps(related),
                        "status": "requires_manual_reconciliation",
                        "notes": f"Multiple accounts share mobile {e164}. Left users.phone_e164 unset on conflicted rows without deleting/merging accounts.",
                        "now": now,
                    },
                )

    # 6. Create DB-level unique indexes
    existing_indexes = {idx["name"] for idx in insp.get_indexes("users")}
    if "uq_users_phone_e164" not in existing_indexes:
        op.create_index("uq_users_phone_e164", "users", ["phone_e164"], unique=True)
    if "uq_users_email_lower" not in existing_indexes:
        bind.execute(
            sa.text("CREATE UNIQUE INDEX uq_users_email_lower ON users (LOWER(TRIM(email)))")
        )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())

    if "users" in tables:
        existing_indexes = {idx["name"] for idx in insp.get_indexes("users")}
        if "uq_users_email_lower" in existing_indexes:
            op.drop_index("uq_users_email_lower", table_name="users")
        if "uq_users_phone_e164" in existing_indexes:
            op.drop_index("uq_users_phone_e164", table_name="users")

        _drop_col_if_exists("users", "phone_verified_at")
        _drop_col_if_exists("users", "email_verified_at")
        _drop_col_if_exists("users", "phone_verified")
        _drop_col_if_exists("users", "email_verified")
        _drop_col_if_exists("users", "phone_subscriber_number")
        _drop_col_if_exists("users", "phone_country_code")
        _drop_col_if_exists("users", "phone_e164")

    if "identity_audit_conflicts" in tables:
        op.drop_table("identity_audit_conflicts")
    if "verification_challenges" in tables:
        op.drop_table("verification_challenges")
