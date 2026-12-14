"""
Pickleball Multi-Club Platform — Platform Admin Schemas

Data transfer models for platform-level administration:
- Platform-wide user directory with cross-club staff & player memberships
- Platform club suspension and reactivation
"""
from __future__ import annotations

from decimal import Decimal
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class PlatformUserStaffMembership(BaseModel):
    """Staff role held by a user at a specific club."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    club_id: UUID
    club_name: str
    club_slug: str
    role: str
    role_label: str
    is_active: bool
    created_at: datetime


class PlatformUserPlayerMembership(BaseModel):
    """Player membership held by a user at a specific club."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    club_id: UUID
    club_name: str
    club_slug: str
    status: str
    status_label: str
    membership_number: str | None = None
    joined_at: datetime


class PlatformPlayerProfile(BaseModel):
    """Player skill rating and display info."""
    model_config = ConfigDict(from_attributes=True)

    display_name: str | None = None
    skill_rating: float | None = None


class PlatformUserClubApplication(BaseModel):
    """Club registration application submitted by a user."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    reference_number: str
    club_name: str
    slug: str
    status: str
    status_label: str
    rejection_reason: str | None = None
    club_id: UUID | None = None
    created_at: datetime
    reviewed_at: datetime | None = None


class PlatformUsersSummary(BaseModel):
    """Aggregate summary counts matching the active Users directory filter scope."""
    total: int = 0
    active: int = 0
    inactive: int = 0
    registered_players: int = 0
    club_staff: int = 0
    platform_admins: int = 0
    club_applicants: int = 0
    pending_club_applicants: int = 0
    rejected_club_applicants: int = 0
    filtered_role: str | None = None


class PlatformUserItem(BaseModel):
    """Administrative user record with cross-club relationships. Excludes all sensitive credentials."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: str
    full_name: str | None = None
    is_active: bool
    account_status: str = "active"
    account_category: str = "active"
    is_verified: bool
    is_platform_admin: bool = False
    platform_role: str = "player"
    platform_role_label: str = "Player"
    registration_source: str | None = None
    created_at: datetime
    player_profile: PlatformPlayerProfile | None = None
    club_memberships: list[PlatformUserStaffMembership] = Field(default_factory=list)
    club_player_memberships: list[PlatformUserPlayerMembership] = Field(default_factory=list)
    club_applications: list[PlatformUserClubApplication] = Field(default_factory=list)
    latest_club_application_status: str | None = None
    latest_club_application_status_label: str | None = None
    total_memberships_count: int = 0


class PlatformUsersListResponse(BaseModel):
    """Paginated platform users response."""
    items: list[PlatformUserItem]
    total: int
    page: int
    page_size: int
    summary: PlatformUsersSummary | None = None


class PlatformClubStatusUpdateRequest(BaseModel):
    """Payload to administratively suspend or reactivate a club facility."""
    model_config = ConfigDict(str_strip_whitespace=True)

    is_active: bool = Field(..., description="Target active status for the club")
    reason: str = Field(
        ...,
        min_length=5,
        max_length=500,
        description="Mandatory administrative reason for the suspension or reactivation",
    )


class PlatformClubStatusUpdateResponse(BaseModel):
    """Confirmation response after updating club platform status."""
    id: str
    name: str
    slug: str
    is_active: bool
    reason: str
    updated_at: str


class PlatformAuditLogItem(BaseModel):
    """Read-only audit log entry for platform administration."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    created_at: datetime
    actor_id: UUID | None = None
    actor_email: str | None = None
    actor_name: str | None = None
    action: str
    action_label: str
    entity_type: str
    entity_id: str
    entity_name: str | None = None
    outcome: str
    reason: str | None = None
    details: dict | None = None
    ip_address: str | None = None


class PlatformAuditActorOption(BaseModel):
    """Distinct administrator/actor option present in platform audit logs."""
    actor_email: str
    actor_name: str | None = None


class PlatformAuditActionOption(BaseModel):
    """Supported or recorded audit event action option."""
    action: str
    label: str


class PlatformAuditLogsListResponse(BaseModel):
    """Paginated list of platform audit log records with scoped category & action breakdown."""
    items: list[PlatformAuditLogItem]
    total: int
    page: int
    page_size: int
    action_counts: dict[str, int] = Field(default_factory=dict)
    category_counts: dict[str, int] = Field(default_factory=dict)
    actors: list[PlatformAuditActorOption] = Field(default_factory=list)
    available_actions: list[PlatformAuditActionOption] = Field(default_factory=list)


class PlatformOverviewApplications(BaseModel):
    pending: int = 0
    approved: int = 0
    rejected: int = 0
    total: int = 0


class PlatformOverviewClubs(BaseModel):
    total: int = 0
    active: int = 0
    suspended: int = 0
    active_player_memberships: int = 0


class PlatformOverviewUsers(BaseModel):
    total: int = 0
    active: int = 0
    inactive: int = 0
    registered_players: int = 0
    club_staff: int = 0
    platform_admins: int = 0
    club_applicants: int = 0
    pending_club_applicants: int = 0
    rejected_club_applicants: int = 0


class PlatformOverviewTickets(BaseModel):
    open: int = 0
    in_progress: int = 0
    waiting_for_requester: int = 0
    resolved: int = 0
    closed: int = 0
    total: int = 0


class PlatformOverviewResponse(BaseModel):
    """Consolidated real-time platform overview dashboard metrics."""
    applications: PlatformOverviewApplications
    clubs: PlatformOverviewClubs
    users: PlatformOverviewUsers
    tickets: PlatformOverviewTickets
    system_status: str = "operational"


class PlatformUserStatusUpdateRequest(BaseModel):
    """Request body for suspending or reactivating a user account."""
    is_active: bool
    reason: str = Field(..., min_length=5, max_length=500, description="Mandatory administrative reason")


class PlatformUserStatusUpdateResponse(BaseModel):
    """Response after platform administrative user status update."""
    id: str
    email: str
    full_name: str
    is_active: bool
    token_version: int
    revoked_sessions: int = 0
    reason: str
    updated_at: str


class PlatformUserSessionRevokeRequest(BaseModel):
    """Request body for revoking all active sessions and tokens for a user."""
    reason: str = Field(..., min_length=5, max_length=500, description="Mandatory security or administrative reason")


class PlatformUserSessionRevokeResponse(BaseModel):
    """Response after force-revoking all sessions and JWTs for a user."""
    user_id: str
    email: str
    token_version: int
    revoked_sessions: int
    reason: str
    revoked_at: str


