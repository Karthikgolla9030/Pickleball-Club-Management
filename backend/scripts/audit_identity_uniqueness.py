"""
Read-only Database Audit Script: Email & Mobile Uniqueness Inspection
Identifies duplicate normalized emails, duplicate normalized E.164 mobile numbers,
invalid/missing contact details, and produces a non-destructive conflict report.
"""
from __future__ import annotations

import asyncio
import json
from collections import defaultdict

from sqlalchemy import text

from app.core.database import AsyncSessionLocal
from app.core.identity import normalize_email_address
from app.core.phone import parse_phone_components


async def generate_identity_audit_report() -> dict:
    async with AsyncSessionLocal() as db:
        users = (
            await db.execute(
                text(
                    "SELECT id, email, phone_e164, full_name, is_active, is_verified, created_at "
                    "FROM users ORDER BY created_at"
                )
            )
        ).mappings().all()
        profiles = (
            await db.execute(
                text("SELECT id, user_id, phone_country_code, phone FROM player_profiles")
            )
        ).mappings().all()
        apps = (
            await db.execute(
                text("SELECT id, user_id, applicant_email, applicant_phone, status FROM club_applications")
            )
        ).mappings().all()

    email_map: dict[str, list[dict]] = defaultdict(list)
    non_normalized_emails: list[dict] = []
    invalid_emails: list[dict] = []

    for u in users:
        raw_email = u["email"] or ""
        try:
            norm = normalize_email_address(raw_email) or ""
        except ValueError as exc:
            invalid_emails.append({"user_id": str(u["id"]), "email": raw_email, "error": str(exc)})
            norm = raw_email.strip().lower()
        if raw_email != norm:
            non_normalized_emails.append({"user_id": str(u["id"]), "raw": raw_email, "normalized": norm})
        email_map[norm].append({"user_id": str(u["id"]), "email": raw_email, "full_name": u["full_name"]})

    prof_by_uid = {p["user_id"]: p for p in profiles}
    app_phone_by_uid = {a["user_id"]: a["applicant_phone"] for a in apps if a["user_id"] and a["applicant_phone"]}

    phone_map: dict[str, list[dict]] = defaultdict(list)
    invalid_phones: list[dict] = []
    missing_phones: list[dict] = []

    for u in users:
        p = prof_by_uid.get(u["id"])
        raw_phone = u["phone_e164"] or (p["phone"] if p else None) or app_phone_by_uid.get(u["id"])
        cc = p["phone_country_code"] if p else None
        if not raw_phone or not str(raw_phone).strip():
            missing_phones.append({"user_id": str(u["id"]), "email": u["email"]})
            continue
        try:
            parsed = parse_phone_components(str(raw_phone), country_code=cc, default_region="US")
            if parsed:
                phone_map[parsed.e164].append(
                    {"user_id": str(u["id"]), "email": u["email"], "raw_phone": raw_phone, "e164": parsed.e164}
                )
        except ValueError as exc:
            invalid_phones.append(
                {"user_id": str(u["id"]), "email": u["email"], "raw_phone": raw_phone, "error": str(exc)}
            )

    return {
        "total_users": len(users),
        "total_profiles": len(profiles),
        "total_club_applications": len(apps),
        "non_normalized_emails": non_normalized_emails,
        "invalid_emails": invalid_emails,
        "duplicate_emails": {k: v for k, v in email_map.items() if len(v) > 1},
        "duplicate_phones": {k: v for k, v in phone_map.items() if len(v) > 1},
        "invalid_phones": invalid_phones,
        "missing_phones_count": len(missing_phones),
    }


if __name__ == "__main__":
    report = asyncio.run(generate_identity_audit_report())
    print(json.dumps(report, indent=2, default=str))
