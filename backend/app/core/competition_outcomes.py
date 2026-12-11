"""
Aught2 Pickleball — Competition Outcome Reasons & Result Validation Constants

Shared authoritative definitions for:
  - ResultStatus: not_available | pending | finalized
  - OutcomeReason: structured business codes explaining competition outcomes
  - User-friendly labels & explanations shared across API responses & audit logs
"""
from __future__ import annotations

import enum


class ResultStatus(str, enum.Enum):
    NOT_AVAILABLE = "not_available"
    PENDING = "pending"
    FINALIZED = "finalized"

    @property
    def display_label(self) -> str:
        labels = {
            ResultStatus.NOT_AVAILABLE: "Not Available",
            ResultStatus.PENDING: "Results Pending",
            ResultStatus.FINALIZED: "Finalized",
        }
        return labels[self]


class OutcomeReason(str, enum.Enum):
    MINIMUM_PARTICIPATION_NOT_MET = "MINIMUM_PARTICIPATION_NOT_MET"
    COMPETITION_NOT_STARTED = "COMPETITION_NOT_STARTED"
    ORGANIZER_CANCELLED = "ORGANIZER_CANCELLED"
    ORGANIZER_POSTPONED = "ORGANIZER_POSTPONED"
    RESULTS_NOT_FINALIZED = "RESULTS_NOT_FINALIZED"
    ALL_MATCHES_FINALIZED = "ALL_MATCHES_FINALIZED"


OUTCOME_REASON_LABELS: dict[str, str] = {
    OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value: "Minimum participation not met",
    OutcomeReason.COMPETITION_NOT_STARTED.value: "Competition not started",
    OutcomeReason.ORGANIZER_CANCELLED.value: "Organizer cancelled",
    OutcomeReason.ORGANIZER_POSTPONED.value: "Organizer postponed",
    OutcomeReason.RESULTS_NOT_FINALIZED.value: "Results not finalized",
    OutcomeReason.ALL_MATCHES_FINALIZED.value: "All matches finalized",
}

OUTCOME_REASON_DESCRIPTIONS: dict[str, str] = {
    OutcomeReason.MINIMUM_PARTICIPATION_NOT_MET.value: (
        "The minimum number of eligible participants was not reached. "
        "This competition did not take place."
    ),
    OutcomeReason.COMPETITION_NOT_STARTED.value: (
        "The required participation was reached, but the competition did not start "
        "during its scheduled period."
    ),
    OutcomeReason.ORGANIZER_CANCELLED.value: (
        "This competition was cancelled by the organizer."
    ),
    OutcomeReason.ORGANIZER_POSTPONED.value: (
        "This competition has been postponed. Check the revised schedule."
    ),
    OutcomeReason.RESULTS_NOT_FINALIZED.value: (
        "The competition has been conducted. Final results are awaiting verification."
    ),
    OutcomeReason.ALL_MATCHES_FINALIZED.value: (
        "The competition has been completed and official results are available."
    ),
}


def get_outcome_reason_label(code: str | None) -> str | None:
    if not code:
        return None
    return OUTCOME_REASON_LABELS.get(str(code))


def get_outcome_reason_description(code: str | None, override_msg: str | None = None) -> str | None:
    if override_msg and str(override_msg).strip():
        return str(override_msg).strip()
    if not code:
        return None
    return OUTCOME_REASON_DESCRIPTIONS.get(str(code))
