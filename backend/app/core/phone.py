"""
Aught2 Pickleball — Phone Number Normalization and Validation Utilities
Strict international E.164 validation using Google's libphonenumber.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

import phonenumbers
from phonenumbers import PhoneNumberFormat

_NON_DIGIT_RE = re.compile(r"\D+")


@dataclass(frozen=True)
class NormalizedPhone:
    """Canonical phone breakdown stored globally on User and synced to profiles."""

    e164: str
    country_code: str
    subscriber_number: str


def _clean_calling_code(cc: str | None) -> str | None:
    if not cc or not isinstance(cc, str):
        return None
    digits = _NON_DIGIT_RE.sub("", cc.strip())
    return f"+{digits}" if digits else None


def _is_valid_number_allowing_nanp_test(parsed: phonenumbers.PhoneNumber) -> bool:
    """
    Validate parsed number using libphonenumber's strict number-type/prefix check.
    Permits standard NANP 10-digit 555-xxxx fictional/demo numbers alongside real carrier numbers.
    """
    if phonenumbers.is_valid_number(parsed):
        return True
    if parsed.country_code == 1:
        nat = str(parsed.national_number)
        if len(nat) == 10 and nat[3:6] == "555" and phonenumbers.is_possible_number(parsed):
            return True
    return False


def parse_phone_components(
    raw_phone: str | None,
    *,
    country_code: str | None = None,
    default_region: str | None = None,
) -> NormalizedPhone | None:
    """
    Validate and decompose a phone number into (e164, +calling_code, subscriber_number).

    Rules:
    - Empty / None input returns None.
    - Numbers with leading '+' are parsed internationally. If an explicit calling
      country_code is also provided and disagrees with the '+' prefix, raise ValueError
      instead of silently overriding.
    - Numbers without '+' require either an explicit country_code or default_region;
      incomplete/invalid national or international numbers always raise ValueError.
    """
    if raw_phone is None:
        return None
    if not isinstance(raw_phone, str):
        raise ValueError("Please enter a valid mobile number.")

    cleaned = raw_phone.strip()
    if not cleaned:
        return None

    clean_cc = _clean_calling_code(country_code)

    try:
        if cleaned.startswith("+"):
            parsed = phonenumbers.parse(cleaned, None)
            if clean_cc and f"+{parsed.country_code}" != clean_cc:
                raise ValueError(
                    "Mobile number country code does not match the selected country code."
                )
        elif cleaned.startswith("00"):
            raise ValueError(
                "Please enter your international mobile number starting with '+' and country code."
            )
        elif clean_cc:
            raw_digits = _NON_DIGIT_RE.sub("", cleaned)
            if not raw_digits:
                raise ValueError("Please enter a valid mobile number.")
            cc_digits = clean_cc.lstrip("+")
            if raw_digits.startswith(cc_digits) and len(raw_digits) > 10:
                candidate = f"+{raw_digits}"
            else:
                candidate = f"{clean_cc}{raw_digits}"
            parsed = phonenumbers.parse(candidate, None)
        elif default_region:
            parsed = phonenumbers.parse(cleaned, default_region)
        else:
            raise ValueError(
                "Please enter a valid mobile number including country code (e.g. +14155550132)."
            )
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Please enter a valid mobile number.") from exc

    if not _is_valid_number_allowing_nanp_test(parsed):
        raise ValueError("Please enter a valid mobile number.")

    e164 = phonenumbers.format_number(parsed, PhoneNumberFormat.E164)
    return NormalizedPhone(
        e164=e164,
        country_code=f"+{parsed.country_code}",
        subscriber_number=str(parsed.national_number),
    )


def normalize_phone_number(
    v: str | None,
    default_region: str = "US",
    raise_on_invalid: bool = True,
    *,
    country_code: str | None = None,
) -> str | None:
    """
    Normalize a phone number to canonical E.164 format (e.g. +14155550132, +919876543210).

    - If empty/None, returns None.
    - Uses strict libphonenumber validation (`is_valid_number`).
    - When `country_code` is provided (e.g. "+91"), validates against that country code.
    - Rejects invalid or mismatched numbers with ValueError when `raise_on_invalid=True`.
    """
    if v is None:
        return None
    if isinstance(v, str) and not v.strip():
        return None
    try:
        res = parse_phone_components(
            v,
            country_code=country_code,
            default_region=default_region,
        )
        return res.e164 if res else None
    except ValueError:
        if raise_on_invalid:
            raise
        return str(v).strip()[:50]


def is_valid_phone_number(
    v: str | None,
    default_region: str | None = None,
    *,
    country_code: str | None = None,
) -> bool:
    """Return True only if the given value parses as a strictly valid phone number."""
    if not v or not str(v).strip():
        return False
    try:
        return (
            parse_phone_components(
                str(v),
                country_code=country_code,
                default_region=default_region,
            )
            is not None
        )
    except Exception:
        return False
