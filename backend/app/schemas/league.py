"""
Aught2 Pickleball — League Schemas (Phase 9)

Pydantic schemas for League domain API requests and responses.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.models.competition import MatchStage, MatchStatus
from app.models.league import LeagueStatus, LeagueWeekStatus, LeagueWeekType


# ─── League CRUD Schemas ──────────────────────────────────────────────────────

class LeagueCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=255, description="League display name")
    description: str | None = Field(None, max_length=2000)
    banner_image_url: str | None = Field(None, max_length=1000)
    number_of_weeks: int = Field(4, ge=2, le=52, description="Total duration (Weeks 1..N-1 Regular Season, Week N Playoffs)")
    team_size: int = Field(2, ge=1, le=4, description="Default 2 for doubles, 1 for singles")
    playoff_team_count: int = Field(4, ge=0, le=32, description="Number of teams qualifying for playoffs")
    max_teams: int | None = Field(None, ge=2, le=64, description="Configured team capacity")
    min_teams: int | None = Field(2, ge=2, le=64, description="Minimum confirmed teams required to run league")
    start_date: datetime | None = None
    end_date: datetime | None = None
    registration_open_at: datetime | None = None
    registration_close_at: datetime | None = None
    registration_fee: float | None = Field(None, ge=0)
    scoring_rules: dict[str, Any] | None = None
    skill_level_mode: str | None = Field(None, max_length=20)
    skill_level: str | None = Field(None, max_length=40)
    min_skill_level: str | float | None = None
    max_skill_level: str | float | None = None


class LeagueUpdateRequest(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=255)
    description: str | None = Field(None, max_length=2000)
    banner_image_url: str | None = Field(None, max_length=1000)
    number_of_weeks: int | None = Field(None, ge=2, le=52)
    team_size: int | None = Field(None, ge=1, le=4)
    playoff_team_count: int | None = Field(None, ge=0, le=32)
    max_teams: int | None = Field(None, ge=2, le=64)
    min_teams: int | None = Field(None, ge=2, le=64)
    start_date: datetime | None = None
    end_date: datetime | None = None
    registration_open_at: datetime | None = None
    registration_close_at: datetime | None = None
    registration_fee: float | None = Field(None, ge=0)
    scoring_rules: dict[str, Any] | None = None
    skill_level_mode: str | None = Field(None, max_length=20)
    skill_level: str | None = Field(None, max_length=40)
    min_skill_level: str | float | None = None
    max_skill_level: str | float | None = None


class LeagueStatusUpdateRequest(BaseModel):
    status: LeagueStatus


class LeaguePostponeRequest(BaseModel):
    start_date: datetime
    end_date: datetime | None = None
    registration_open_at: datetime | None = None
    registration_close_at: datetime | None = None
    reason: str | None = Field(default=None, max_length=1000)
    reopen_registration: bool = False


class LeagueScheduleGenerateRequest(BaseModel):
    force: bool = False


class LeagueResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    club_id: uuid.UUID
    club_name: str | None = None
    club_slug: str | None = None
    name: str
    description: str | None
    banner_image_url: str | None = None
    resolved_banner_url: str | None = None
    status: LeagueStatus
    status_display: str | None = None
    competition_status: str = "upcoming"
    competition_status_label: str = "Upcoming"
    registration_status: str = "not_open"
    registration_status_label: str = "Registration Not Open"
    is_registration_open: bool = False
    is_postponed: bool = False
    postponed_reason: str | None = None
    can_register: bool = False
    can_close_registration: bool = False
    can_reopen_registration: bool = False
    can_start: bool = False
    can_view_results: bool = False
    result_status: str = "not_available"
    result_status_label: str = "Not Available"
    outcome_reason: str | None = None
    outcome_reason_label: str | None = None
    outcome_reason_description: str | None = None
    official_winner: dict | None = None
    official_runner_up: dict | None = None
    recorded_matches_count: int = 0
    min_teams: int | None = 2
    minimum_teams_required: int = 2
    is_minimum_participation_met: bool = False
    minimum_override: bool = False
    minimum_override_reason: str | None = None
    original_start_date: datetime | None = None
    original_end_date: datetime | None = None
    cancellation_reason: str | None = None
    is_finalized: bool = False
    has_unfinished_matches: bool = False
    club_timezone: str = "UTC"
    number_of_weeks: int
    current_week: int
    team_size: int
    playoff_team_count: int
    max_teams: int | None = None
    registration_fee: float | None = None
    registration_open_at: datetime | None = None
    registration_close_at: datetime | None = None
    scoring_rules: dict[str, Any] | None
    skill_level_mode: str | None = None
    skill_level: str | None = None
    min_skill_level: str | None = None
    max_skill_level: str | None = None
    start_date: datetime | None
    end_date: datetime | None = None
    champion_team_id: uuid.UUID | None = None
    champion_team: dict[str, Any] | None = None
    teams_count: int = 0
    weeks_count: int = 0
    total_matches_count: int = 0
    completed_matches_count: int = 0
    is_registered: bool = False
    my_team_id: uuid.UUID | None = None
    my_team_name: str | None = None
    created_at: datetime
    updated_at: datetime


class PlayerLeagueRegisterRequest(BaseModel):
    team_name: str | None = Field(None, max_length=255, description="Team name (required for doubles)")
    partner_membership_id: uuid.UUID | None = Field(None, description="Active club player membership ID if selected from club")
    partner_name: str | None = Field(None, max_length=255, description="Manual doubles partner full name")
    partner_first_name: str | None = Field(None, max_length=100)
    partner_last_name: str | None = Field(None, max_length=100)
    partner_email: str | None = Field(None, max_length=255)
    partner_phone_country_code: str | None = Field(None, max_length=16)
    partner_phone: str | None = Field(None, max_length=32)
    partner_gender: str | None = Field(None, max_length=20)
    partner_date_of_birth: date | None = None
    partner_age: int | None = Field(None, ge=1, le=120)
    partner_skill_rating: float | None = Field(None, ge=1.0, le=5.0, description="Partner individual skill rating (max 5.0)")
    partner_rating_source: str | None = Field(None, max_length=64, description="Source of partner rating (verified_profile | entered_during_registration)")
    skill_rating: float | None = Field(None, ge=1.0, le=5.0, description="Submitted or confirmed individual skill rating (max 5.0)")
    phone_country_code: str | None = Field(None, max_length=16)
    phone: str | None = Field(None, max_length=32)
    gender: str | None = Field(None, max_length=20)
    date_of_birth: date | None = None
    age: int | None = Field(None, ge=1, le=120)
    notes: str | None = Field(None, max_length=1000)
    payment_collected: bool | None = Field(None, description="False when confirmed via standardized checkout without an active gateway")
    accepted_policy_version_ids: list[uuid.UUID] | None = Field(None, description="Published club policy version IDs accepted for this league registration")


class LeagueEligiblePartnerResponse(BaseModel):
    membership_id: uuid.UUID
    user_id: uuid.UUID
    full_name: str
    first_name: str | None = None
    last_name: str | None = None
    display_name: str | None = None
    email: str
    phone_country_code: str | None = None
    phone: str | None = None
    membership_number: str | None = None
    gender: str | None = None
    age: int | None = None
    profile_image_url: str | None = None
    skill_rating: float | None = None


class LeagueRegistrationStatusResponse(BaseModel):
    is_registered: bool
    team: LeagueTeamResponse | None = None


# ─── League Team Schemas ──────────────────────────────────────────────────────

class LeagueTeamMemberResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    player_membership_id: uuid.UUID | None = None
    user_id: uuid.UUID | None = None
    display_name: str | None = None
    full_name: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    email: str | None = None
    phone: str | None = None
    gender: str | None = None
    age: int | None = None
    date_of_birth: str | None = None
    is_guest: bool = False
    skill_rating: float | None = None
    skill_rating_source: str | None = None


class LeagueTeamResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    league_id: uuid.UUID | None
    name: str
    seed: int | None
    avg_skill_level: float | None = None
    members: list[LeagueTeamMemberResponse] = []
    created_at: datetime


class LeagueGuestMemberInput(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=255)
    email: str | None = Field(default=None, max_length=255)
    phone_country_code: str | None = Field(default=None, max_length=16)
    phone: str | None = Field(default=None, max_length=50)
    gender: str | None = Field(default=None, max_length=20)
    skill_rating: float | None = Field(default=None, ge=1.0, le=5.0)


class LeagueTeamCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    member_player_membership_ids: list[uuid.UUID] = Field(
        default_factory=list, max_length=4, description="Player membership IDs"
    )
    guest_members: list[LeagueGuestMemberInput] | None = None
    seed: int | None = None


class LeagueTeamUpdateRequest(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=255)
    seed: int | None = None
    member_player_membership_ids: list[uuid.UUID] | None = Field(default=None, max_length=4)
    guest_members: list[LeagueGuestMemberInput] | None = None


# ─── Match & Week Schemas ─────────────────────────────────────────────────────

class LeagueMatchResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    league_id: uuid.UUID
    league_week_id: uuid.UUID | None
    week_number: int | None = None
    round_number: int | None
    match_number: int | None
    stage: MatchStage | None
    bracket_round: int | None = None
    bracket_position: int | None = None
    team_a_id: uuid.UUID | None
    team_b_id: uuid.UUID | None
    team_a_name: str | None = None
    team_b_name: str | None = None
    score_a: int | None
    score_b: int | None
    status: MatchStatus
    winner_team_id: uuid.UUID | None
    winner_team_name: str | None = None
    completed_at: datetime | None
    is_bye: bool = False
    team_a_members: list[str] = []
    team_b_members: list[str] = []
    court_id: uuid.UUID | None = None
    court_number: int | None = None
    court_name: str | None = None
    scheduled_start_at: datetime | None = None
    scheduled_end_at: datetime | None = None


class LeagueWeekUpdateRequest(BaseModel):
    start_date: datetime | None = None
    end_date: datetime | None = None


class LeagueWeekResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    league_id: uuid.UUID
    week_number: int
    week_type: LeagueWeekType
    status: LeagueWeekStatus
    start_date: datetime | None = None
    end_date: datetime | None = None
    matches: list[LeagueMatchResponse] = []


# ─── Standings & Snapshot Schemas ─────────────────────────────────────────────

class LeagueStandingRowResponse(BaseModel):
    team_id: uuid.UUID
    team_name: str
    rank: int
    members: list[str] = []
    matches_played: int
    wins: int
    losses: int
    points_scored: int
    points_allowed: int
    points_differential: int


class LeagueStandingsResponse(BaseModel):
    league_id: uuid.UUID
    current_week: int
    is_playoffs_started: bool
    result_status: str = "not_available"
    results_available: bool = False
    recorded_matches_count: int = 0
    total_matches_count: int = 0
    official_winner: dict | None = None
    official_runner_up: dict | None = None
    standings: list[LeagueStandingRowResponse]


class LeagueSnapshotResponse(BaseModel):
    league_id: uuid.UUID
    week_number: int
    standings: list[LeagueStandingRowResponse]


# ─── Playoff Schemas ──────────────────────────────────────────────────────────

class PlayoffSummaryResponse(BaseModel):
    league_id: uuid.UUID
    playoff_week_number: int
    total_playoff_teams: int
    bracket_size: int
    total_rounds: int
    byes_count: int
    matches: list[LeagueMatchResponse]
    champion_team_id: uuid.UUID | None = None
    champion_team_name: str | None = None
