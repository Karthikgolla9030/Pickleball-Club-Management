"""
Aught2 Pickleball — Platform Owner Management API Endpoints

Privileged platform owner review workflows:
- List pending, approved, and rejected club registration applications
- Inspect complete application details
- Transactionally approve application (creates Club & initial club_owner membership)
- Transactionally reject application (records reason, no club created)

Security:
- All endpoints strictly require platform owner authorization via get_current_platform_owner.
- Club staff roles (club_owner, club_manager, tournament_director) cannot access platform endpoints.
"""
from __future__ import annotations

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_platform_owner
from app.core.database import get_db
from app.core.rate_limit import extract_client_ip
from app.models.club_application import ClubApplicationStatus
from app.models.platform_audit_log import PlatformAuditLog
from app.models.user import User
from app.schemas.platform_banner import (
    PlatformBannerResponse,
    PlatformBannerUpdateRequest,
)
from app.services.platform_banner_service import PlatformBannerService
from app.schemas.club_asset import (
    PlatformPromotionalAdCreateRequest,
    PlatformPromotionalAdResponse,
    PlatformPromotionalAdUpdateRequest,
)
from app.services.club_asset_service import ClubAssetService
from app.schemas.club_application import (
    ClubApplicationRejectRequest,
    ClubApplicationResponse,
)
from app.schemas.platform import (
    PlatformAuditActionOption,
    PlatformAuditActorOption,
    PlatformAuditLogItem,
    PlatformAuditLogsListResponse,
    PlatformClubStatusUpdateRequest,
    PlatformClubStatusUpdateResponse,
    PlatformOverviewApplications,
    PlatformOverviewClubs,
    PlatformOverviewResponse,
    PlatformOverviewTickets,
    PlatformOverviewUsers,
    PlatformPlayerProfile,
    PlatformUserClubApplication,
    PlatformUserItem,
    PlatformUserPlayerMembership,
    PlatformUserSessionRevokeRequest,
    PlatformUserSessionRevokeResponse,
    PlatformUsersListResponse,
    PlatformUsersSummary,
    PlatformUserStaffMembership,
    PlatformUserStatusUpdateRequest,
    PlatformUserStatusUpdateResponse,
)
from app.services.club_application_service import ClubApplicationService
from app.services.platform_audit_service import (
    get_action_label,
    record_platform_audit_event,
)
from app.schemas.support_ticket import (
    SupportTicketDetailResponse,
    SupportTicketItem,
    SupportTicketMessageCreateRequest,
    SupportTicketUpdateRequest,
    SupportTicketsListResponse,
)
from app.schemas.platform_setting import (
    PlatformPublicBrandingResponse,
    PlatformSettingsResponse,
    PlatformSettingsUpdateRequest,
)
from app.services.platform_settings_service import PlatformSettingsService
from app.services.support_ticket_service import SupportTicketService
from app.schemas.legal_and_help import (
    FAQCreateRequest,
    FAQResponse,
    FAQsListResponse,
    FAQUpdateRequest,
    HelpArticleCreateRequest,
    HelpArticleResponse,
    HelpArticlesListResponse,
    HelpArticleUpdateRequest,
    HelpCategoryCreateRequest,
    HelpCategoryResponse,
    HelpCategoryUpdateRequest,
    LegalAcceptanceResponse,
    LegalDocumentCreateRequest,
    LegalDocumentDetailResponse,
    LegalDocumentMetadataUpdateRequest,
    LegalDocumentPublishRequest,
    LegalDocumentResponse,
    LegalDocumentVersionCreateRequest,
    LegalDocumentVersionResponse,
    LegalDocumentVersionUpdateRequest,
)
from app.services.legal_and_help_service import LegalAndHelpService

router = APIRouter(prefix="/platform", tags=["Platform Administration"])


@router.get(
    "/club-applications",
    response_model=dict,
    summary="List club applications for platform review",
    description="Returns paginated club registration applications. Filter by status: pending, approved, rejected.",
    responses={
        403: {"description": "Platform owner authorization required"},
    },
)
async def list_club_applications(
    status_filter: ClubApplicationStatus | None = Query(default=None, alias="status", description="Filter by application status"),
    page: int = Query(default=1, ge=1, description="Page number"),
    page_size: int = Query(default=50, ge=1, le=100, description="Items per page"),
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """List club applications for platform owner review."""
    items, total = await ClubApplicationService(db).platform_list_applications(
        status_filter=status_filter,
        page=page,
        page_size=page_size,
    )

    from sqlalchemy import func, select
    from app.models.club_application import ClubApplication

    counts_result = await db.execute(
        select(ClubApplication.status, func.count(ClubApplication.id))
        .group_by(ClubApplication.status)
    )
    counts_map = dict(counts_result.all())
    pending_count = counts_map.get(ClubApplicationStatus.PENDING, counts_map.get("pending", 0))
    approved_count = counts_map.get(ClubApplicationStatus.APPROVED, counts_map.get("approved", 0))
    rejected_count = counts_map.get(ClubApplicationStatus.REJECTED, counts_map.get("rejected", 0))
    all_count = sum(counts_map.values())

    return {
        "items": [item.model_dump() for item in items],
        "total": total,
        "page": page,
        "page_size": page_size,
        "counts": {
            "pending": pending_count,
            "approved": approved_count,
            "rejected": rejected_count,
            "all": all_count,
        },
    }


@router.get(
    "/club-applications/{application_id}",
    response_model=ClubApplicationResponse,
    summary="Get club application details",
    description="Retrieve full details of a specific club registration application.",
    responses={
        403: {"description": "Platform owner authorization required"},
        404: {"description": "Application not found"},
    },
)
async def get_club_application(
    application_id: UUID,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> ClubApplicationResponse:
    """Retrieve application details for platform review."""
    return await ClubApplicationService(db).platform_get_application(application_id)


@router.post(
    "/club-applications/{application_id}/approve",
    response_model=ClubApplicationResponse,
    status_code=status.HTTP_200_OK,
    summary="Approve club application",
    description="Atomically creates the Club facility, grants initial club_owner membership to applicant, and marks application approved.",
    responses={
        400: {"description": "Application is not in pending state or duplicate slug"},
        403: {"description": "Platform owner authorization required"},
        404: {"description": "Application not found"},
    },
)
async def approve_club_application(
    application_id: UUID,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> ClubApplicationResponse:
    """Approve a pending club application."""
    return await ClubApplicationService(db).platform_approve_application(
        application_id=application_id,
        platform_owner_id=current_platform_owner.id,
    )


@router.post(
    "/club-applications/{application_id}/reject",
    response_model=ClubApplicationResponse,
    status_code=status.HTTP_200_OK,
    summary="Reject club application",
    description="Atomically rejects a pending club application with an optional reason. Never creates a club or owner membership.",
    responses={
        400: {"description": "Application is not in pending state"},
        403: {"description": "Platform owner authorization required"},
        404: {"description": "Application not found"},
    },
)
async def reject_club_application(
    application_id: UUID,
    payload: ClubApplicationRejectRequest = ClubApplicationRejectRequest(),
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> ClubApplicationResponse:
    """Reject a pending club application."""
    return await ClubApplicationService(db).platform_reject_application(
        application_id=application_id,
        platform_owner_id=current_platform_owner.id,
        rejection_reason=payload.rejection_reason,
    )


@router.get(
    "/me",
    summary="Get current platform owner profile",
    responses={
        403: {"description": "Platform owner authorization required"},
    },
)
async def get_platform_me(
    current_platform_owner: User = Depends(get_current_platform_owner),
) -> dict:
    """Verify that current session is an authorized platform owner."""
    return {
        "id": str(current_platform_owner.id),
        "email": current_platform_owner.email,
        "full_name": current_platform_owner.full_name,
        "is_platform_owner": True,
    }


def _get_platform_owner_emails() -> set[str]:
    from app.core.config import get_settings

    return {
        e.strip().lower()
        for e in (get_settings().PLATFORM_OWNER_EMAILS or [])
        if e and e.strip()
    }


def _platform_admin_sql_condition(owner_emails: set[str]):
    from sqlalchemy import func, or_

    src_expr = func.coalesce(User.registration_source, "")
    email_expr = func.lower(func.trim(func.coalesce(User.email, "")))
    if owner_emails:
        return or_(
            src_expr == "platform_admin",
            email_expr.in_(owner_emails),
        )
    return src_expr == "platform_admin"


def _player_sql_conditions(owner_emails: set[str]):
    from sqlalchemy import and_, exists, func, not_, or_, select
    from app.models.club_membership import ClubMembership
    from app.models.club_player_membership import ClubPlayerMembership

    src_expr = func.coalesce(User.registration_source, "")
    is_admin_cond = _platform_admin_sql_condition(owner_emails)
    has_staff_cond = exists(select(ClubMembership.id).where(ClubMembership.user_id == User.id))
    has_player_membership_cond = exists(
        select(ClubPlayerMembership.id).where(ClubPlayerMembership.user_id == User.id)
    )
    is_applicant_cond = and_(
        not_(is_admin_cond),
        not_(has_staff_cond),
        src_expr == "club_application",
        not_(has_player_membership_cond),
    )
    is_player_cond = and_(
        not_(is_admin_cond),
        not_(has_staff_cond),
        or_(
            src_expr != "club_application",
            has_player_membership_cond,
        ),
    )
    return is_admin_cond, has_staff_cond, is_applicant_cond, is_player_cond


def _approved_club_sql_condition():
    """
    A Club is operationally eligible only if it is NOT linked to a non-approved ClubApplication.
    Clubs created by platform approval have status='approved'; legacy/admin-created clubs have no application row.
    """
    from sqlalchemy import exists, not_, select
    from app.models.club import Club
    from app.models.club_application import ClubApplication

    return not_(
        exists(
            select(ClubApplication.id).where(
                ClubApplication.club_id == Club.id,
                ClubApplication.status != ClubApplicationStatus.APPROVED,
            )
        )
    )


def _latest_user_application_status_expr():
    """Correlated scalar subquery returning the user's most recent ClubApplication.status."""
    from sqlalchemy import and_, func, or_, select
    from app.models.club_application import ClubApplication

    return (
        select(ClubApplication.status)
        .where(
            or_(
                ClubApplication.user_id == User.id,
                and_(
                    ClubApplication.user_id.is_(None),
                    func.lower(func.trim(ClubApplication.applicant_email))
                    == func.lower(func.trim(User.email)),
                ),
            )
        )
        .order_by(ClubApplication.created_at.desc(), ClubApplication.id.desc())
        .limit(1)
        .correlate(User)
        .scalar_subquery()
    )


def _pending_approval_sql_condition(owner_emails: set[str]):
    """
    Mutually exclusive Pending Approval classification:
    non-admin, non-staff users with no player club memberships whose latest
    ClubApplication is awaiting approval (status == PENDING).
    """
    from sqlalchemy import and_, exists, not_, select
    from app.models.club_membership import ClubMembership
    from app.models.club_player_membership import ClubPlayerMembership

    is_admin_cond = _platform_admin_sql_condition(owner_emails)
    has_staff_cond = exists(select(ClubMembership.id).where(ClubMembership.user_id == User.id))
    has_player_membership_cond = exists(
        select(ClubPlayerMembership.id).where(ClubPlayerMembership.user_id == User.id)
    )
    latest_app_status = _latest_user_application_status_expr()
    return and_(
        not_(is_admin_cond),
        not_(has_staff_cond),
        not_(has_player_membership_cond),
        latest_app_status.is_not(None),
        latest_app_status == ClubApplicationStatus.PENDING,
    )


def _rejected_applicant_sql_condition(owner_emails: set[str]):
    """
    Mutually exclusive Rejected Club Applicant classification:
    non-admin, non-staff users with no player club memberships whose latest
    ClubApplication has status == REJECTED.
    """
    from sqlalchemy import and_, exists, not_, select
    from app.models.club_membership import ClubMembership
    from app.models.club_player_membership import ClubPlayerMembership

    is_admin_cond = _platform_admin_sql_condition(owner_emails)
    has_staff_cond = exists(select(ClubMembership.id).where(ClubMembership.user_id == User.id))
    has_player_membership_cond = exists(
        select(ClubPlayerMembership.id).where(ClubPlayerMembership.user_id == User.id)
    )
    latest_app_status = _latest_user_application_status_expr()
    return and_(
        not_(is_admin_cond),
        not_(has_staff_cond),
        not_(has_player_membership_cond),
        latest_app_status.is_not(None),
        latest_app_status == ClubApplicationStatus.REJECTED,
    )


def _approved_or_non_applicant_sql_condition(owner_emails: set[str]):
    """
    Exact SQL complement of (_pending_approval_sql_condition OR _rejected_applicant_sql_condition)
    with explicit NULL handling so users with zero ClubApplication rows are never dropped.
    """
    from sqlalchemy import and_, exists, or_, select
    from app.models.club_membership import ClubMembership
    from app.models.club_player_membership import ClubPlayerMembership

    is_admin_cond = _platform_admin_sql_condition(owner_emails)
    has_staff_cond = exists(select(ClubMembership.id).where(ClubMembership.user_id == User.id))
    has_player_membership_cond = exists(
        select(ClubPlayerMembership.id).where(ClubPlayerMembership.user_id == User.id)
    )
    latest_app_status = _latest_user_application_status_expr()
    return or_(
        is_admin_cond,
        has_staff_cond,
        has_player_membership_cond,
        latest_app_status.is_(None),
        and_(
            latest_app_status != ClubApplicationStatus.PENDING,
            latest_app_status != ClubApplicationStatus.REJECTED,
        ),
    )


async def _compute_platform_user_summary(
    db: AsyncSession,
    base_scope_query=None,
    filtered_role: str | None = None,
) -> PlatformUsersSummary:
    from sqlalchemy import and_, case, func, not_, select

    owner_emails = _get_platform_owner_emails()
    is_admin_cond, has_staff_cond, is_applicant_cond, is_player_cond = _player_sql_conditions(
        owner_emails
    )

    if base_scope_query is None:
        base_scope_query = select(User).where(User.is_registered_account.is_(True))

    scope_ids_subq = base_scope_query.with_only_columns(User.id).order_by(None).subquery()
    in_scope = User.id.in_(select(scope_ids_subq.c.id))

    pending_cond = _pending_approval_sql_condition(owner_emails)
    rejected_cond = _rejected_applicant_sql_condition(owner_emails)
    eligible_active_inactive_cond = _approved_or_non_applicant_sql_condition(owner_emails)

    # Single round-trip aggregate query for all mutually exclusive counts and role totals
    summary_stmt = select(
        func.count(func.distinct(case((pending_cond, User.id)))).label("pending_club_applicants"),
        func.count(func.distinct(case((rejected_cond, User.id)))).label("rejected_club_applicants"),
        func.count(
            func.distinct(case((and_(eligible_active_inactive_cond, User.is_active.is_(True)), User.id)))
        ).label("active"),
        func.count(
            func.distinct(case((and_(eligible_active_inactive_cond, User.is_active.is_(False)), User.id)))
        ).label("inactive"),
        func.count(func.distinct(case((is_admin_cond, User.id)))).label("platform_admins"),
        func.count(func.distinct(case((and_(not_(is_admin_cond), has_staff_cond), User.id)))).label(
            "club_staff"
        ),
        func.count(func.distinct(case((is_applicant_cond, User.id)))).label("club_applicants"),
        func.count(func.distinct(case((is_player_cond, User.id)))).label("registered_players"),
    ).where(in_scope)

    row = (await db.execute(summary_stmt)).one()
    pending_club_applicants = int(row.pending_club_applicants or 0)
    rejected_club_applicants = int(row.rejected_club_applicants or 0)
    active_users = int(row.active or 0)
    inactive_users = int(row.inactive or 0)
    total_users = (
        active_users + inactive_users + pending_club_applicants + rejected_club_applicants
    )

    return PlatformUsersSummary(
        total=total_users,
        active=active_users,
        inactive=inactive_users,
        registered_players=int(row.registered_players or 0),
        club_staff=int(row.club_staff or 0),
        platform_admins=int(row.platform_admins or 0),
        club_applicants=int(row.club_applicants or 0),
        pending_club_applicants=pending_club_applicants,
        rejected_club_applicants=rejected_club_applicants,
        filtered_role=filtered_role,
    )


async def _compute_club_member_counts(
    db: AsyncSession,
    club_id: UUID | None = None,
) -> tuple[dict[UUID, int], dict[UUID, int]]:
    """
    Return (active_player_memberships_by_club, active_staff_by_club).
    Active player count mirrors club-side membership rules: active, non-expired
    ClubPlayerMembership for an active registered User, excluding that club's staff.
    """
    from datetime import timezone
    from sqlalchemy import exists, func, or_, select
    from app.models.club_membership import ClubMembership
    from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus

    now_utc = datetime.now(timezone.utc)
    active_user_subq = select(User.id).where(
        User.is_registered_account.is_(True),
        User.is_active.is_(True),
    )

    player_stmt = select(
        ClubPlayerMembership.club_id,
        func.count(ClubPlayerMembership.id),
    ).where(
        ClubPlayerMembership.status == PlayerMembershipStatus.ACTIVE,
        or_(
            ClubPlayerMembership.expires_at.is_(None),
            ClubPlayerMembership.expires_at >= now_utc,
        ),
        ClubPlayerMembership.user_id.in_(active_user_subq),
        ~exists(
            select(ClubMembership.id).where(
                ClubMembership.club_id == ClubPlayerMembership.club_id,
                ClubMembership.user_id == ClubPlayerMembership.user_id,
            )
        ),
    )
    if club_id is not None:
        player_stmt = player_stmt.where(ClubPlayerMembership.club_id == club_id)
    player_stmt = player_stmt.group_by(ClubPlayerMembership.club_id)
    player_counts = dict((await db.execute(player_stmt)).all())

    staff_stmt = select(
        ClubMembership.club_id,
        func.count(ClubMembership.id),
    ).where(
        ClubMembership.is_active.is_(True),
        ClubMembership.user_id.in_(active_user_subq),
    )
    if club_id is not None:
        staff_stmt = staff_stmt.where(ClubMembership.club_id == club_id)
    staff_stmt = staff_stmt.group_by(ClubMembership.club_id)
    staff_counts = dict((await db.execute(staff_stmt)).all())

    return player_counts, staff_counts


@router.get(
    "/overview",
    response_model=PlatformOverviewResponse,
    summary="Consolidated platform overview metrics",
    description="Returns real-time aggregate counts for applications, clubs, users, and support tickets.",
    responses={
        403: {"description": "Platform owner authorization required"},
    },
)
async def get_platform_overview(
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformOverviewResponse:
    from sqlalchemy import func, select
    from app.models.club import Club
    from app.models.club_application import ClubApplication
    from app.models.support_ticket import SupportTicket, TicketStatus

    # Applications
    app_res = await db.execute(
        select(ClubApplication.status, func.count(ClubApplication.id)).group_by(ClubApplication.status)
    )
    app_counts = dict(app_res.all())
    pending_apps = app_counts.get(ClubApplicationStatus.PENDING, app_counts.get("pending", 0))
    approved_apps = app_counts.get(ClubApplicationStatus.APPROVED, app_counts.get("approved", 0))
    rejected_apps = app_counts.get(ClubApplicationStatus.REJECTED, app_counts.get("rejected", 0))
    total_apps = sum(app_counts.values())

    # Clubs (only approved operational clubs)
    approved_club_cond = _approved_club_sql_condition()
    club_res = await db.execute(
        select(Club.is_active, func.count(Club.id))
        .where(approved_club_cond)
        .group_by(Club.is_active)
    )
    club_counts = dict(club_res.all())
    active_clubs = club_counts.get(True, 0)
    suspended_clubs = club_counts.get(False, 0)
    total_clubs = active_clubs + suspended_clubs

    approved_club_ids_subq = select(Club.id).where(approved_club_cond)
    player_counts_by_club, _ = await _compute_club_member_counts(db)
    approved_club_ids = set((await db.execute(approved_club_ids_subq)).scalars().all())
    active_player_memberships = sum(
        cnt for cid, cnt in player_counts_by_club.items() if cid in approved_club_ids
    )

    # Users (authoritative genuine registered platform accounts)
    user_summary = await _compute_platform_user_summary(db)

    # Tickets
    ticket_res = await db.execute(
        select(SupportTicket.status, func.count(SupportTicket.id)).group_by(SupportTicket.status)
    )
    ticket_counts = dict(ticket_res.all())
    t_open = ticket_counts.get(TicketStatus.OPEN.value, 0)
    t_in_prog = ticket_counts.get(TicketStatus.IN_PROGRESS.value, 0)
    t_wait = ticket_counts.get(TicketStatus.WAITING_FOR_REQUESTER.value, 0)
    t_res = ticket_counts.get(TicketStatus.RESOLVED.value, 0)
    t_closed = ticket_counts.get(TicketStatus.CLOSED.value, 0)
    total_tickets = sum(ticket_counts.values())

    from app.services.platform_settings_service import PlatformSettingsService
    runtime_settings = await PlatformSettingsService(db).get_or_create_settings()
    system_status = "maintenance" if runtime_settings.maintenance_mode else "operational"

    return PlatformOverviewResponse(
        applications=PlatformOverviewApplications(
            pending=pending_apps,
            approved=approved_apps,
            rejected=rejected_apps,
            total=total_apps,
        ),
        clubs=PlatformOverviewClubs(
            total=total_clubs,
            active=active_clubs,
            suspended=suspended_clubs,
            active_player_memberships=active_player_memberships,
        ),
        users=PlatformOverviewUsers(
            total=user_summary.total,
            active=user_summary.active,
            inactive=user_summary.inactive,
            registered_players=user_summary.registered_players,
            club_staff=user_summary.club_staff,
            platform_admins=user_summary.platform_admins,
            club_applicants=user_summary.club_applicants,
            pending_club_applicants=user_summary.pending_club_applicants,
            rejected_club_applicants=user_summary.rejected_club_applicants,
        ),
        tickets=PlatformOverviewTickets(
            open=t_open,
            in_progress=t_in_prog,
            waiting_for_requester=t_wait,
            resolved=t_res,
            closed=t_closed,
            total=total_tickets,
        ),
        system_status=system_status,
    )


@router.get(
    "/clubs",
    summary="List all registered clubs on the platform",
    description="Returns platform-wide club directory with approval and status information for platform administration.",
    responses={
        403: {"description": "Platform owner authorization required"},
    },
)
async def list_platform_clubs(
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """List all registered clubs on the platform."""
    from sqlalchemy import select
    from app.models.club import Club

    result = await db.execute(
        select(Club)
        .where(_approved_club_sql_condition())
        .order_by(Club.created_at.desc())
    )
    clubs = result.scalars().all()
    approved_club_ids = {c.id for c in clubs}

    player_counts_map, staff_counts_map = await _compute_club_member_counts(db)
    user_summary = await _compute_platform_user_summary(db)

    items = []
    active_facilities = 0
    inactive_facilities = 0
    for c in clubs:
        if c.is_active:
            active_facilities += 1
        else:
            inactive_facilities += 1
        items.append({
            "id": str(c.id),
            "name": c.name,
            "slug": c.slug,
            "logo_url": c.logo_url,
            "cover_image_url": c.cover_image_url,
            "is_active": c.is_active,
            "short_description": c.short_description,
            "description": c.description,
            "city": c.city,
            "state": c.state,
            "country": c.country or "United States",
            "address_line1": c.address_line1,
            "address_line2": c.address_line2,
            "postal_code": c.postal_code,
            "contact_email": c.contact_email,
            "contact_phone": c.contact_phone,
            "website": c.website,
            "established_year": c.established_year,
            "operating_days": c.operating_days,
            "opening_time": str(c.opening_time) if c.opening_time else None,
            "closing_time": str(c.closing_time) if c.closing_time else None,
            "timezone": c.timezone,
            "created_at": c.created_at.isoformat() if c.created_at else None,
            "active_members_count": player_counts_map.get(c.id, 0),
            "staff_count": staff_counts_map.get(c.id, 0),
        })

    return {
        "items": items,
        "total": len(items),
        "summary": {
            "total_facilities": len(items),
            "active_facilities": active_facilities,
            "inactive_facilities": inactive_facilities,
            "registered_player_accounts": user_summary.registered_players,
            "active_club_memberships": sum(
                cnt for cid, cnt in player_counts_map.items() if cid in approved_club_ids
            ),
        },
    }


@router.get(
    "/clubs/{club_id}",
    summary="Get single platform club details for inspection",
    description="Returns complete administrative details for a specific club.",
    responses={
        403: {"description": "Platform owner authorization required"},
        404: {"description": "Club not found"},
    },
)
async def get_platform_club_details(
    club_id: UUID,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Retrieve full details of a specific club for administrative inspection."""
    from app.models.club import Club

    club = await db.get(Club, club_id)
    if not club:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Club facility not found",
        )

    from sqlalchemy import select
    from app.models.club_application import ClubApplication

    linked_app = (
        await db.execute(
            select(ClubApplication)
            .where(ClubApplication.club_id == club.id)
            .order_by(ClubApplication.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    is_approved_operational = (
        linked_app is None or linked_app.status == ClubApplicationStatus.APPROVED
    )

    player_counts_map, staff_counts_map = await _compute_club_member_counts(db, club_id=club.id)

    return {
        "id": str(club.id),
        "name": club.name,
        "slug": club.slug,
        "logo_url": club.logo_url,
        "cover_image_url": club.cover_image_url,
        "is_active": bool(club.is_active and is_approved_operational),
        "short_description": club.short_description,
        "description": club.description,
        "city": club.city,
        "state": club.state,
        "country": club.country or "United States",
        "address_line1": club.address_line1,
        "address_line2": club.address_line2,
        "postal_code": club.postal_code,
        "contact_email": club.contact_email,
        "contact_phone": club.contact_phone,
        "website": club.website,
        "established_year": club.established_year,
        "operating_days": club.operating_days,
        "opening_time": str(club.opening_time) if club.opening_time else None,
        "closing_time": str(club.closing_time) if club.closing_time else None,
        "timezone": club.timezone,
        "created_at": club.created_at.isoformat() if club.created_at else None,
        "active_members_count": player_counts_map.get(club.id, 0),
        "staff_count": staff_counts_map.get(club.id, 0),
    }


_STAFF_ROLE_PRIORITY: dict[str, tuple[int, str]] = {
    "club_owner": (0, "Club Owner"),
    "club_manager": (1, "Club Manager"),
    "tournament_director": (2, "Tournament Director"),
    "staff_member": (3, "Club Staff"),
}


def _resolve_user_platform_role(
    u: User,
    owner_emails: set[str],
) -> tuple[str, str, bool]:
    norm_email = (u.email or "").strip().lower()
    if norm_email in owner_emails or u.registration_source == "platform_admin":
        return ("platform_admin", "Platform Admin", True)

    memberships = list(u.club_memberships or [])
    if memberships:
        active_memberships = [m for m in memberships if m.is_active]
        candidates = active_memberships or memberships

        def _rank(m):
            val = m.role.value if hasattr(m.role, "value") else str(m.role)
            prio, default_label = _STAFF_ROLE_PRIORITY.get(
                val,
                (99, val.replace("_", " ").title()),
            )
            label = (
                m.role.display_label
                if hasattr(m.role, "display_label")
                else default_label
            )
            return (prio, val, label)

        _, best_val, best_label = min((_rank(m) for m in candidates), key=lambda x: x[0])
        return (best_val, best_label, False)

    if u.registration_source == "club_application" and not (u.club_player_memberships or []):
        return ("club_applicant", "Club Applicant", False)

    return ("player", "Player", False)


async def _load_user_club_applications_map(
    db: AsyncSession,
    users: list[User],
) -> dict[UUID, list[PlatformUserClubApplication]]:
    """Batch-load ClubApplication rows linked by user_id (or unlinked matching email)."""
    if not users:
        return {}

    from sqlalchemy import and_, func, or_, select
    from app.models.club_application import ClubApplication

    user_ids = [u.id for u in users]
    email_to_user_ids: dict[str, list[UUID]] = {}
    for u in users:
        norm_em = (u.email or "").strip().lower()
        if norm_em:
            email_to_user_ids.setdefault(norm_em, []).append(u.id)

    cond = ClubApplication.user_id.in_(user_ids)
    if email_to_user_ids:
        cond = or_(
            cond,
            and_(
                ClubApplication.user_id.is_(None),
                func.lower(func.trim(ClubApplication.applicant_email)).in_(
                    list(email_to_user_ids.keys())
                ),
            ),
        )

    stmt = (
        select(ClubApplication)
        .where(cond)
        .order_by(ClubApplication.created_at.desc(), ClubApplication.id.desc())
    )
    apps = (await db.execute(stmt)).scalars().all()

    by_user: dict[UUID, list[PlatformUserClubApplication]] = {}
    seen_pairs: set[tuple[UUID, UUID]] = set()
    for a in apps:
        status_val = a.status.value if hasattr(a.status, "value") else str(a.status)
        status_lbl = (
            a.status.display_label
            if hasattr(a.status, "display_label")
            else status_val.replace("_", " ").title()
        )
        dto = PlatformUserClubApplication(
            id=a.id,
            reference_number=a.reference_number,
            club_name=a.club_name,
            slug=a.slug,
            status=status_val,
            status_label=status_lbl,
            rejection_reason=a.rejection_reason,
            club_id=a.club_id,
            created_at=a.created_at,
            reviewed_at=a.reviewed_at,
        )
        target_ids: list[UUID] = []
        if a.user_id is not None and a.user_id in user_ids:
            target_ids = [a.user_id]
        elif a.user_id is None:
            norm_app_em = (a.applicant_email or "").strip().lower()
            target_ids = email_to_user_ids.get(norm_app_em, [])
        for uid in target_ids:
            pair = (uid, a.id)
            if pair not in seen_pairs:
                seen_pairs.add(pair)
                by_user.setdefault(uid, []).append(dto)

    return by_user


def _map_user_to_platform_item(
    u: User,
    owner_emails: set[str] | None = None,
    club_applications: list[PlatformUserClubApplication] | None = None,
) -> PlatformUserItem:
    resolved_owners = owner_emails if owner_emails is not None else _get_platform_owner_emails()
    staff_list = []
    for m in (u.club_memberships or []):
        if m.club:
            staff_list.append(PlatformUserStaffMembership(
                id=m.id,
                club_id=m.club_id,
                club_name=m.club.name,
                club_slug=m.club.slug,
                role=m.role.value if hasattr(m.role, "value") else str(m.role),
                role_label=m.role.display_label if hasattr(m.role, "display_label") else str(m.role).replace("_", " ").title(),
                is_active=m.is_active,
                created_at=m.created_at,
            ))

    player_list = []
    for pm in (u.club_player_memberships or []):
        if pm.club:
            player_list.append(PlatformUserPlayerMembership(
                id=pm.id,
                club_id=pm.club_id,
                club_name=pm.club.name,
                club_slug=pm.club.slug,
                status=pm.status.value if hasattr(pm.status, "value") else str(pm.status),
                status_label=pm.status.display_label if hasattr(pm.status, "display_label") else str(pm.status).title(),
                membership_number=pm.membership_number,
                joined_at=pm.joined_at,
            ))

    pp = None
    if u.player_profile:
        pp = PlatformPlayerProfile(
            display_name=u.player_profile.display_name,
            skill_rating=float(u.player_profile.skill_rating) if u.player_profile.skill_rating is not None else None,
        )

    platform_role, platform_role_label, is_platform_admin = _resolve_user_platform_role(
        u,
        resolved_owners,
    )

    apps_list = list(club_applications or [])
    latest_app = apps_list[0] if apps_list else None
    is_unapproved_applicant = (
        not is_platform_admin
        and len(staff_list) == 0
        and len(player_list) == 0
        and latest_app is not None
    )
    if is_unapproved_applicant and latest_app.status == "pending":
        account_category = "pending_approval"
    elif is_unapproved_applicant and latest_app.status == "rejected":
        account_category = "rejected"
    else:
        account_category = "active" if u.is_active else "inactive"

    return PlatformUserItem(
        id=u.id,
        email=u.email,
        full_name=u.full_name,
        is_active=u.is_active,
        account_status="active" if u.is_active else "inactive",
        account_category=account_category,
        is_verified=u.is_verified,
        is_platform_admin=is_platform_admin,
        platform_role=platform_role,
        platform_role_label=platform_role_label,
        registration_source=u.registration_source,
        created_at=u.created_at,
        player_profile=pp,
        club_memberships=staff_list,
        club_player_memberships=player_list,
        club_applications=apps_list,
        latest_club_application_status=latest_app.status if latest_app else None,
        latest_club_application_status_label=latest_app.status_label if latest_app else None,
        total_memberships_count=len(staff_list) + len(player_list),
    )


@router.get(
    "/users",
    response_model=PlatformUsersListResponse,
    summary="List platform users with cross-club roles",
    description="Returns paginated platform users with search, role, and club filters. Strictly excludes password hashes and credentials.",
    responses={
        403: {"description": "Platform owner authorization required"},
    },
)
async def list_platform_users(
    page: int = Query(default=1, ge=1, description="Page number"),
    page_size: int = Query(default=50, ge=1, le=100, description="Items per page"),
    search: str | None = Query(default=None, description="Search by name, email, or exact user ID"),
    is_active: bool | None = Query(default=None, description="Filter by active status"),
    is_verified: bool | None = Query(default=None, description="Filter by verification status"),
    club_id: UUID | None = Query(default=None, description="Filter users with memberships in club"),
    role: str | None = Query(default=None, description="Filter by platform role, staff role, 'staff', or 'player'"),
    application_status: str | None = Query(
        default=None,
        description="Filter by latest club application status: pending, approved, or rejected",
    ),
    category: str | None = Query(
        default=None,
        description="Mutually exclusive Users directory category: all, active, inactive, pending_approval, or rejected",
    ),
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformUsersListResponse:
    """Retrieve platform-wide user directory with memberships and scope-consistent summary counts."""
    from sqlalchemy import and_, exists, func, not_, or_, select
    from sqlalchemy.orm import selectinload
    from app.models.club_membership import ClubMembership
    from app.models.club_player_membership import ClubPlayerMembership

    owner_emails = _get_platform_owner_emails()
    is_admin_cond, has_staff_cond, is_applicant_cond, is_player_cond = _player_sql_conditions(
        owner_emails
    )

    scope_query = select(User).where(User.is_registered_account.is_(True))

    if club_id is not None:
        scope_query = scope_query.where(
            or_(
                exists(
                    select(ClubMembership.id).where(
                        ClubMembership.user_id == User.id,
                        ClubMembership.club_id == club_id,
                    )
                ),
                exists(
                    select(ClubPlayerMembership.id).where(
                        ClubPlayerMembership.user_id == User.id,
                        ClubPlayerMembership.club_id == club_id,
                    )
                ),
            )
        )

    normalized_role: str | None = None
    if role is not None and role.strip():
        clean_role = role.strip().lower()
        if clean_role != "all":
            normalized_role = clean_role
            if clean_role == "platform_admin":
                scope_query = scope_query.where(is_admin_cond)
            elif clean_role == "staff":
                scope_query = scope_query.where(and_(not_(is_admin_cond), has_staff_cond))
            elif clean_role == "club_applicant":
                scope_query = scope_query.where(is_applicant_cond)
            elif clean_role == "player":
                scope_query = scope_query.where(is_player_cond)
            else:
                scope_query = scope_query.where(
                    and_(
                        not_(is_admin_cond),
                        exists(
                            select(ClubMembership.id).where(
                                ClubMembership.user_id == User.id,
                                ClubMembership.role == clean_role,
                            )
                        ),
                    )
                )

    if is_verified is not None:
        scope_query = scope_query.where(User.is_verified == is_verified)

    if application_status is not None and application_status.strip():
        clean_app_status = application_status.strip().lower()
        if clean_app_status in ("pending", "approved", "rejected"):
            latest_app_status_subq = _latest_user_application_status_expr()
            scope_query = scope_query.where(
                latest_app_status_subq == ClubApplicationStatus(clean_app_status)
            )
            if clean_app_status in ("pending", "rejected"):
                scope_query = scope_query.where(not_(is_admin_cond), not_(has_staff_cond))

    if search and search.strip():
        term = search.strip()
        search_filter = or_(
            User.email.ilike(f"%{term}%"),
            User.full_name.ilike(f"%{term}%"),
        )
        try:
            val_uuid = UUID(term)
            search_filter = or_(search_filter, User.id == val_uuid)
        except (ValueError, TypeError):
            pass
        scope_query = scope_query.where(search_filter)

    user_summary = await _compute_platform_user_summary(
        db,
        base_scope_query=scope_query,
        filtered_role=normalized_role,
    )

    pending_cond = _pending_approval_sql_condition(owner_emails)
    rejected_cond = _rejected_applicant_sql_condition(owner_emails)
    eligible_active_inactive_cond = _approved_or_non_applicant_sql_condition(owner_emails)
    base_query = scope_query
    clean_category = category.strip().lower() if category and category.strip() else None
    if clean_category == "pending_approval":
        base_query = base_query.where(pending_cond)
        total = user_summary.pending_club_applicants
    elif clean_category == "rejected":
        base_query = base_query.where(rejected_cond)
        total = user_summary.rejected_club_applicants
    elif clean_category == "active":
        base_query = base_query.where(eligible_active_inactive_cond, User.is_active.is_(True))
        total = user_summary.active
    elif clean_category == "inactive":
        base_query = base_query.where(eligible_active_inactive_cond, User.is_active.is_(False))
        total = user_summary.inactive
    elif is_active is not None:
        base_query = base_query.where(eligible_active_inactive_cond, User.is_active == is_active)
        total = user_summary.active if is_active else user_summary.inactive
    else:
        total = user_summary.total

    paginated_query = (
        base_query
        .options(
            selectinload(User.club_memberships).selectinload(ClubMembership.club),
            selectinload(User.club_player_memberships).selectinload(ClubPlayerMembership.club),
            selectinload(User.player_profile),
        )
        .order_by(User.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    users_result = await db.execute(paginated_query)
    users = list(users_result.scalars().all())
    apps_by_user = await _load_user_club_applications_map(db, users)

    return PlatformUsersListResponse(
        items=[
            _map_user_to_platform_item(
                u,
                owner_emails=owner_emails,
                club_applications=apps_by_user.get(u.id, []),
            )
            for u in users
        ],
        total=total,
        page=page,
        page_size=page_size,
        summary=user_summary,
    )


@router.get(
    "/users/{user_id}",
    response_model=PlatformUserItem,
    summary="Get user account and cross-club membership details",
    description="Returns detailed platform user profile including all club staff roles and player memberships.",
    responses={
        403: {"description": "Platform owner authorization required"},
        404: {"description": "User not found"},
    },
)
async def get_platform_user_detail(
    user_id: UUID,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformUserItem:
    """Retrieve detailed user account and membership profile."""
    from sqlalchemy import select
    from sqlalchemy.orm import selectinload
    from app.models.club_membership import ClubMembership
    from app.models.club_player_membership import ClubPlayerMembership

    query = (
        select(User)
        .where(User.id == user_id, User.is_registered_account.is_(True))
        .options(
            selectinload(User.club_memberships).selectinload(ClubMembership.club),
            selectinload(User.club_player_memberships).selectinload(ClubPlayerMembership.club),
            selectinload(User.player_profile),
        )
    )
    result = await db.execute(query)
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        )
    apps_by_user = await _load_user_club_applications_map(db, [user])
    return _map_user_to_platform_item(
        user,
        club_applications=apps_by_user.get(user.id, []),
    )


@router.patch(
    "/users/{user_id}/status",
    response_model=PlatformUserStatusUpdateResponse,
    summary="Administratively suspend or reactivate a user account",
    description=(
        "Updates User.is_active status. When suspending, atomically increments token_version, "
        "revokes all active sessions, deletes unconsumed WebSocket tickets, records an audit log, "
        "and disconnects active WebSockets."
    ),
    responses={
        400: {"description": "Invalid transition or self-suspension attempt"},
        403: {"description": "Platform owner authorization required"},
        404: {"description": "User not found"},
    },
)
async def update_platform_user_status(
    user_id: UUID,
    payload: PlatformUserStatusUpdateRequest,
    http_request: Request,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformUserStatusUpdateResponse:
    """Suspend or reactivate a user account with immediate session revocation and audit trail."""
    from datetime import datetime, timezone
    from sqlalchemy import delete, update
    from app.models.auth_session import UserSession, WebSocketTicket

    if not payload.is_active and user_id == current_platform_owner.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot suspend your own active platform owner account.",
        )

    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        )

    if user.is_active == payload.is_active:
        state_label = "active" if user.is_active else "suspended"
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"User '{user.email}' is already {state_label}.",
        )

    now = datetime.now(timezone.utc)
    revoked_sessions = 0
    user.is_active = payload.is_active
    if not payload.is_active:
        user.token_version = int(getattr(user, "token_version", 0) or 0) + 1
        sess_res = await db.execute(
            update(UserSession)
            .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        revoked_sessions = int(sess_res.rowcount or 0)
        await db.execute(
            delete(WebSocketTicket).where(
                WebSocketTicket.user_id == user.id,
                WebSocketTicket.consumed_at.is_(None),
            )
        )
    db.add(user)

    action_type = "user.reactivated" if payload.is_active else "user.suspended"
    await record_platform_audit_event(
        db,
        actor=current_platform_owner,
        action=action_type,
        entity_type="user",
        entity_id=user.id,
        entity_name=user.email,
        outcome="success",
        reason=payload.reason,
        ip_address=extract_client_ip(http_request),
        details={
            "is_active_before": not payload.is_active,
            "is_active_after": payload.is_active,
            "token_version": int(getattr(user, "token_version", 0) or 0),
            "revoked_sessions": revoked_sessions,
        },
    )
    await db.commit()
    await db.refresh(user)

    try:
        from app.core.events import dispatch_event_background
        dispatch_event_background(
            event_type="user.status_updated",
            data={"user_id": user.id, "is_active": user.is_active},
            user_id=user.id,
        )
    except Exception:
        pass

    return PlatformUserStatusUpdateResponse(
        id=str(user.id),
        email=user.email,
        full_name=user.full_name,
        is_active=user.is_active,
        token_version=int(getattr(user, "token_version", 0) or 0),
        revoked_sessions=revoked_sessions,
        reason=payload.reason,
        updated_at=user.updated_at.isoformat() if getattr(user, "updated_at", None) else now.isoformat(),
    )


@router.post(
    "/users/{user_id}/revoke-sessions",
    response_model=PlatformUserSessionRevokeResponse,
    summary="Force-revoke all active sessions and JWTs for a user",
    description=(
        "Increments User.token_version, revokes all active sessions, deletes unconsumed "
        "WebSocket tickets, disconnects live sockets, and records an audit event."
    ),
    responses={
        403: {"description": "Platform owner authorization required"},
        404: {"description": "User not found"},
    },
)
async def revoke_platform_user_sessions(
    user_id: UUID,
    payload: PlatformUserSessionRevokeRequest,
    http_request: Request,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformUserSessionRevokeResponse:
    """Immediately revoke every access token, refresh token, and WebSocket session for a user."""
    from datetime import datetime, timezone
    from sqlalchemy import delete, update
    from app.models.auth_session import UserSession, WebSocketTicket

    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        )

    now = datetime.now(timezone.utc)
    user.token_version = int(getattr(user, "token_version", 0) or 0) + 1
    sess_res = await db.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    revoked_sessions = int(sess_res.rowcount or 0)
    await db.execute(
        delete(WebSocketTicket).where(
            WebSocketTicket.user_id == user.id,
            WebSocketTicket.consumed_at.is_(None),
        )
    )
    db.add(user)

    await record_platform_audit_event(
        db,
        actor=current_platform_owner,
        action="user.sessions_revoked",
        entity_type="user",
        entity_id=user.id,
        entity_name=user.email,
        outcome="success",
        reason=payload.reason,
        ip_address=extract_client_ip(http_request),
        details={
            "token_version": int(user.token_version),
            "revoked_sessions": revoked_sessions,
        },
    )
    await db.commit()

    try:
        from app.core.events import dispatch_event_background
        dispatch_event_background(
            event_type="user.sessions_revoked",
            data={"user_id": user.id},
            user_id=user.id,
        )
    except Exception:
        pass

    return PlatformUserSessionRevokeResponse(
        user_id=str(user.id),
        email=user.email,
        token_version=int(user.token_version),
        revoked_sessions=revoked_sessions,
        reason=payload.reason,
        revoked_at=now.isoformat(),
    )


@router.patch(
    "/clubs/{club_id}/status",
    response_model=PlatformClubStatusUpdateResponse,
    summary="Administratively suspend or reactivate a club facility",
    description="Updates club is_active status. Requires platform owner authorization and mandatory administrative reason.",
    responses={
        400: {"description": "Invalid transition (club already has requested status)"},
        403: {"description": "Platform owner authorization required"},
        404: {"description": "Club not found"},
        422: {"description": "Validation error (reason too short)"},
    },
)
async def update_platform_club_status(
    club_id: UUID,
    payload: PlatformClubStatusUpdateRequest,
    http_request: Request,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformClubStatusUpdateResponse:
    """Update active/suspended status of a club facility with mandatory reason."""
    import logging
    from datetime import datetime, timezone
    from app.models.club import Club

    club = await db.get(Club, club_id)
    if not club:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Club not found.",
        )

    if club.is_active == payload.is_active:
        current_state = "active" if club.is_active else "suspended"
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Club '{club.name}' is already {current_state}.",
        )

    club.is_active = payload.is_active
    db.add(club)

    # Record audit event atomically within the same transaction
    action_type = "club.reactivated" if payload.is_active else "club.suspended"
    await record_platform_audit_event(
        db,
        actor=current_platform_owner,
        action=action_type,
        entity_type="club",
        entity_id=club.id,
        entity_name=club.name,
        outcome="success",
        reason=payload.reason,
        ip_address=extract_client_ip(http_request),
        details={
            "slug": club.slug,
            "is_active_before": not payload.is_active,
            "is_active_after": payload.is_active,
        },
    )

    await db.commit()
    await db.refresh(club)

    try:
        from app.core.events import EventType, dispatch_event_background
        dispatch_event_background(
            event_type=EventType.CLUB_UPDATED,
            data={"club_id": club.id, "is_active": club.is_active},
            club_id=club.id,
        )
    except Exception:
        pass

    action_label = "reactivated" if payload.is_active else "suspended"
    logging.getLogger(__name__).info(
        "Platform owner %s %s club '%s' (ID: %s). Reason: %s",
        current_platform_owner.email,
        action_label,
        club.name,
        club.id,
        payload.reason,
    )

    return PlatformClubStatusUpdateResponse(
        id=str(club.id),
        name=club.name,
        slug=club.slug,
        is_active=club.is_active,
        reason=payload.reason,
        updated_at=club.updated_at.isoformat() if club.updated_at else datetime.now(timezone.utc).isoformat(),
    )


_PLATFORM_AUDIT_ENTITY_TYPES = (
    "club_application",
    "club",
    "user",
    "platform_settings",
    "support_ticket",
    "club_membership",
    "club_custom_role",
)
_EXCLUDED_AUDIT_ENTITY_TYPES = ("payment", "platform_payments", "tournament", "league")


def _platform_audit_scope_conditions():
    """Return SQLAlchemy filter clauses restricting PlatformAuditLog to platform governance events."""
    from sqlalchemy import func

    norm_et = func.lower(func.trim(PlatformAuditLog.entity_type))
    norm_act = func.lower(func.trim(PlatformAuditLog.action))
    return (
        norm_et.in_(_PLATFORM_AUDIT_ENTITY_TYPES),
        norm_et.notin_(_EXCLUDED_AUDIT_ENTITY_TYPES),
        ~norm_act.like("payment.%"),
        ~norm_act.like("tournament.%"),
        ~norm_act.like("league.%"),
    )


async def _live_entity_audit_integrity_clause(db: AsyncSession):
    """
    Ensure audit records reflect live/retained database relationships and exclude
    orphaned rows left behind when QA or cleaned-up clubs, applications, memberships,
    users, or support tickets were deleted directly from PostgreSQL.
    """
    from sqlalchemy import and_, func, or_, select
    from app.models.club import Club
    from app.models.club_application import ClubApplication
    from app.models.club_custom_role import ClubCustomRole
    from app.models.club_membership import ClubMembership
    from app.models.platform_setting import PlatformSetting
    from app.models.support_ticket import SupportTicket

    live_club_ids = {str(r[0]).lower() for r in (await db.execute(select(Club.id))).all()}
    live_app_ids = {str(r[0]).lower() for r in (await db.execute(select(ClubApplication.id))).all()}
    live_user_ids = {str(r[0]).lower() for r in (await db.execute(select(User.id))).all()}
    live_membership_ids = {str(r[0]).lower() for r in (await db.execute(select(ClubMembership.id))).all()}
    live_custom_role_ids = {str(r[0]).lower() for r in (await db.execute(select(ClubCustomRole.id))).all()}
    live_ticket_ids = {str(r[0]).lower() for r in (await db.execute(select(SupportTicket.id))).all()}
    live_settings_ids = {str(r[0]).lower() for r in (await db.execute(select(PlatformSetting.id))).all()}

    role_audit_rows = (
        await db.execute(
            select(
                PlatformAuditLog.id,
                PlatformAuditLog.entity_type,
                PlatformAuditLog.entity_id,
                PlatformAuditLog.details,
            ).where(
                func.lower(func.trim(PlatformAuditLog.entity_type)).in_(
                    ("club_membership", "club_custom_role")
                )
            )
        )
    ).all()

    valid_membership_audit_ids: list[UUID] = []
    valid_custom_role_audit_ids: list[UUID] = []
    for audit_id, raw_et, raw_eid, raw_det in role_audit_rows:
        et = (raw_et or "").strip().lower()
        eid_norm = (str(raw_eid or "").strip()).lower()
        det = raw_det if isinstance(raw_det, dict) else {}
        club_id_str = str(det.get("club_id")).strip().lower() if det.get("club_id") else None
        if et == "club_membership":
            if eid_norm in live_membership_ids and (
                club_id_str is None or club_id_str in live_club_ids
            ):
                valid_membership_audit_ids.append(audit_id)
        elif et == "club_custom_role":
            if club_id_str is not None:
                if club_id_str in live_club_ids:
                    valid_custom_role_audit_ids.append(audit_id)
            elif eid_norm in live_custom_role_ids:
                valid_custom_role_audit_ids.append(audit_id)

    norm_et = func.lower(func.trim(PlatformAuditLog.entity_type))
    norm_eid = func.lower(func.trim(PlatformAuditLog.entity_id))

    return or_(
        and_(norm_et == "club_application", norm_eid.in_(live_app_ids)),
        and_(norm_et == "club", norm_eid.in_(live_club_ids)),
        and_(norm_et == "user", norm_eid.in_(live_user_ids)),
        and_(norm_et == "club_membership", PlatformAuditLog.id.in_(valid_membership_audit_ids)),
        and_(norm_et == "club_custom_role", PlatformAuditLog.id.in_(valid_custom_role_audit_ids)),
        and_(norm_et == "support_ticket", norm_eid.in_(live_ticket_ids)),
        and_(
            norm_et == "platform_settings",
            or_(norm_eid == "global", norm_eid.in_(live_settings_ids)),
        ),
    )


async def _build_enriched_audit_items(
    db: AsyncSession,
    logs: list[PlatformAuditLog],
) -> list[PlatformAuditLogItem]:
    """
    Serialize immutable PlatformAuditLog records and non-destructively enrich
    missing actor_name (from User) and club_name inside details (from Club) for display.
    """
    from sqlalchemy import select
    from app.models.club import Club
    from app.services.platform_audit_service import get_action_label

    missing_actor_ids = {
        entry.actor_id
        for entry in logs
        if entry.actor_id is not None and not (entry.actor_name and entry.actor_name.strip())
    }
    actor_name_map: dict[UUID, str] = {}
    if missing_actor_ids:
        actor_rows = (
            await db.execute(select(User.id, User.full_name).where(User.id.in_(missing_actor_ids)))
        ).all()
        for uid, fname in actor_rows:
            if fname and fname.strip():
                actor_name_map[uid] = fname.strip()

    raw_club_ids: set[UUID] = set()
    for entry in logs:
        det = entry.details or {}
        if isinstance(det, dict) and det.get("club_id") and not det.get("club_name"):
            try:
                raw_club_ids.add(UUID(str(det["club_id"])))
            except Exception:
                pass
    club_name_map: dict[str, str] = {}
    if raw_club_ids:
        club_rows = (
            await db.execute(select(Club.id, Club.name).where(Club.id.in_(raw_club_ids)))
        ).all()
        for cid, cname in club_rows:
            if cname and cname.strip():
                club_name_map[str(cid)] = cname.strip()

    result_items: list[PlatformAuditLogItem] = []
    for entry in logs:
        resolved_actor_name = (
            entry.actor_name.strip()
            if entry.actor_name and entry.actor_name.strip()
            else actor_name_map.get(entry.actor_id) if entry.actor_id else None
        )
        details_out = dict(entry.details) if isinstance(entry.details, dict) else entry.details
        if isinstance(details_out, dict) and details_out.get("club_id") and not details_out.get("club_name"):
            cname = club_name_map.get(str(details_out["club_id"]))
            if cname:
                details_out["club_name"] = cname

        result_items.append(
            PlatformAuditLogItem(
                id=entry.id,
                created_at=entry.created_at,
                actor_id=entry.actor_id,
                actor_email=entry.actor_email,
                actor_name=resolved_actor_name,
                action=entry.action,
                action_label=get_action_label(entry.action),
                entity_type=entry.entity_type,
                entity_id=entry.entity_id,
                entity_name=entry.entity_name,
                outcome=entry.outcome,
                reason=entry.reason,
                details=details_out,
                ip_address=entry.ip_address,
            )
        )
    return result_items


@router.get(
    "/audit-logs",
    response_model=PlatformAuditLogsListResponse,
    status_code=status.HTTP_200_OK,
    summary="List platform audit logs",
    description="Platform-owner-only append-only audit trail with filtering and pagination.",
    responses={
        403: {"description": "Platform owner authorization required"},
    },
)
async def list_platform_audit_logs(
    page: int = Query(default=1, ge=1, description="Page number"),
    page_size: int = Query(default=50, ge=1, le=100, description="Items per page"),
    action: str | None = Query(default=None, description="Filter by exact action type"),
    entity_type: str | None = Query(default=None, description="Filter by entity type (club, club_application, user, or comma-separated)"),
    category: str | None = Query(default=None, description="Logical audit category: all, applications, club_status, user_access, settings_support, roles"),
    outcome: str | None = Query(default=None, description="Filter by execution outcome: success or failure"),
    actor: str | None = Query(default=None, description="Filter by administrator email or name"),
    entity_id: str | None = Query(default=None, description="Filter by affected entity ID"),
    search: str | None = Query(default=None, description="Search by entity name, actor, action, or reason"),
    from_date: datetime | None = Query(default=None, description="Filter from timestamp (ISO8601)"),
    to_date: datetime | None = Query(default=None, description="Filter to timestamp (ISO8601)"),
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformAuditLogsListResponse:
    """Retrieve platform-wide audit logs with server-side filtering and consistent scoped counts."""
    from sqlalchemy import func, or_, select

    live_integrity_clause = await _live_entity_audit_integrity_clause(db)
    base_platform_query = select(PlatformAuditLog).where(
        *_platform_audit_scope_conditions(),
        live_integrity_clause,
    )

    scoped_query = base_platform_query
    if action:
        scoped_query = scoped_query.where(PlatformAuditLog.action == action.strip().lower())
    if entity_id:
        scoped_query = scoped_query.where(PlatformAuditLog.entity_id == entity_id.strip())
    if outcome:
        norm_outcome = outcome.strip().lower()
        if norm_outcome in ("failure", "failed"):
            scoped_query = scoped_query.where(PlatformAuditLog.outcome.in_(["failure", "failed"]))
        else:
            scoped_query = scoped_query.where(PlatformAuditLog.outcome == norm_outcome)
    if actor and actor.strip():
        actor_term = actor.strip()
        if "@" in actor_term:
            scoped_query = scoped_query.where(
                func.lower(func.trim(PlatformAuditLog.actor_email)) == actor_term.lower()
            )
        else:
            scoped_query = scoped_query.where(
                or_(
                    PlatformAuditLog.actor_email.ilike(f"%{actor_term}%"),
                    PlatformAuditLog.actor_name.ilike(f"%{actor_term}%"),
                )
            )
    if from_date:
        scoped_query = scoped_query.where(PlatformAuditLog.created_at >= from_date)
    if to_date:
        scoped_query = scoped_query.where(PlatformAuditLog.created_at <= to_date)
    if search and search.strip():
        term = search.strip()
        scoped_query = scoped_query.where(
            or_(
                PlatformAuditLog.entity_name.ilike(f"%{term}%"),
                PlatformAuditLog.actor_email.ilike(f"%{term}%"),
                PlatformAuditLog.actor_name.ilike(f"%{term}%"),
                PlatformAuditLog.reason.ilike(f"%{term}%"),
                PlatformAuditLog.action.ilike(f"%{term}%"),
                PlatformAuditLog.entity_id.ilike(f"%{term}%"),
            )
        )

    # Scoped category and action counts BEFORE applying category/entity_type filter
    # so category counts always match the exact results returned by each category filter
    # within the current search / date / outcome / actor / action scope.
    scoped_subq = scoped_query.subquery()
    grouped_counts_query = select(
        scoped_subq.c.entity_type,
        scoped_subq.c.action,
        func.count(scoped_subq.c.id),
    ).group_by(scoped_subq.c.entity_type, scoped_subq.c.action)
    grouped_rows = (await db.execute(grouped_counts_query)).all()

    action_counts: dict[str, int] = {}
    category_counts: dict[str, int] = {
        "all": 0,
        "applications": 0,
        "club_status": 0,
        "user_access": 0,
        "settings_support": 0,
        "roles": 0,
    }
    for row_entity_type, row_action, row_count in grouped_rows:
        cnt = int(row_count or 0)
        action_counts[row_action] = action_counts.get(row_action, 0) + cnt
        category_counts["all"] += cnt
        et = (row_entity_type or "").lower()
        if et == "club_application":
            category_counts["applications"] += cnt
        elif et == "club":
            category_counts["club_status"] += cnt
        elif et == "user":
            category_counts["user_access"] += cnt
        elif et in ("platform_settings", "support_ticket"):
            category_counts["settings_support"] += cnt
        elif et in ("club_membership", "club_custom_role"):
            category_counts["roles"] += cnt

    filtered_query = scoped_query
    if category and category.strip().lower() != "all":
        norm_cat = category.strip().lower()
        if norm_cat == "applications":
            filtered_query = filtered_query.where(PlatformAuditLog.entity_type == "club_application")
        elif norm_cat == "club_status":
            filtered_query = filtered_query.where(PlatformAuditLog.entity_type == "club")
        elif norm_cat == "user_access":
            filtered_query = filtered_query.where(PlatformAuditLog.entity_type == "user")
        elif norm_cat == "settings_support":
            filtered_query = filtered_query.where(
                PlatformAuditLog.entity_type.in_(["platform_settings", "support_ticket"])
            )
        elif norm_cat == "roles":
            filtered_query = filtered_query.where(
                PlatformAuditLog.entity_type.in_(["club_membership", "club_custom_role"])
            )
    elif entity_type and entity_type.strip().lower() != "all":
        parts = [p.strip().lower() for p in entity_type.split(",") if p.strip()]
        if len(parts) == 1:
            filtered_query = filtered_query.where(PlatformAuditLog.entity_type == parts[0])
        elif len(parts) > 1:
            filtered_query = filtered_query.where(PlatformAuditLog.entity_type.in_(parts))

    # Total count for filtered query
    count_query = select(func.count()).select_from(filtered_query.subquery())
    total_result = await db.execute(count_query)
    total = total_result.scalar_one()

    # Paginated logs
    paginated_query = (
        filtered_query
        .order_by(PlatformAuditLog.created_at.desc(), PlatformAuditLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    result = await db.execute(paginated_query)
    logs = result.scalars().all()

    # Administrator filter options: strictly verified Platform Administrators ONLY.
    # Club owners / club staff who trigger club-scoped audit records (e.g. staff_role.assigned)
    # must NEVER appear as Platform Administrators.
    from sqlalchemy import and_, exists, not_
    from app.models.club_membership import ClubMembership

    owner_emails = _get_platform_owner_emails()
    has_staff_cond = exists(select(ClubMembership.id).where(ClubMembership.user_id == User.id))
    if owner_emails:
        is_verified_admin = or_(
            func.lower(func.trim(func.coalesce(User.email, ""))).in_(owner_emails),
            and_(
                func.coalesce(User.registration_source, "") == "platform_admin",
                not_(has_staff_cond),
            ),
        )
    else:
        is_verified_admin = and_(
            func.coalesce(User.registration_source, "") == "platform_admin",
            not_(has_staff_cond),
        )

    admin_users_res = await db.execute(
        select(User.email, User.full_name)
        .where(is_verified_admin)
        .order_by(User.email.asc())
        .limit(30)
    )
    admin_map: dict[str, str | None] = {}
    for u_email, u_name in admin_users_res.all():
        if u_email and u_email.strip():
            norm_email = u_email.strip().lower()
            admin_map[norm_email] = u_name.strip() if u_name and u_name.strip() else None

    if owner_emails:
        hist_admin_res = await db.execute(
            select(
                func.lower(func.trim(PlatformAuditLog.actor_email)),
                func.max(PlatformAuditLog.actor_name),
            )
            .where(
                *_platform_audit_scope_conditions(),
                live_integrity_clause,
                PlatformAuditLog.actor_email.isnot(None),
                func.lower(func.trim(PlatformAuditLog.actor_email)).in_(owner_emails),
            )
            .group_by(func.lower(func.trim(PlatformAuditLog.actor_email)))
        )
        for h_email, h_name in hist_admin_res.all():
            if h_email and h_email not in admin_map:
                admin_map[h_email] = h_name.strip() if h_name and h_name.strip() else None

    actors = [
        PlatformAuditActorOption(actor_email=email, actor_name=admin_map[email])
        for email in sorted(admin_map.keys())
    ]

    items = await _build_enriched_audit_items(db, list(logs))

    from app.services.platform_audit_service import ACTION_LABELS

    # Distinct platform-scoped actions recorded in DB + official platform audit action registry
    recorded_actions_res = await db.execute(
        select(PlatformAuditLog.action)
        .where(*_platform_audit_scope_conditions(), live_integrity_clause)
        .distinct()
    )
    all_action_keys = set(ACTION_LABELS.keys()) | {
        str(r[0]).strip().lower() for r in recorded_actions_res.all() if r[0]
    }
    available_actions = [
        PlatformAuditActionOption(action=act, label=get_action_label(act))
        for act in sorted(all_action_keys, key=lambda k: get_action_label(k).lower())
    ]

    return PlatformAuditLogsListResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        action_counts=action_counts,
        category_counts=category_counts,
        actors=actors,
        available_actions=available_actions,
    )


@router.get(
    "/audit-logs/{log_id}",
    response_model=PlatformAuditLogItem,
    status_code=status.HTTP_200_OK,
    summary="Retrieve single audit log entry",
    description="Retrieve details of a single audit log event.",
    responses={
        403: {"description": "Platform owner authorization required"},
        404: {"description": "Audit log entry not found"},
    },
)
async def get_platform_audit_log(
    log_id: UUID,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformAuditLogItem:
    """Retrieve detailed audit log entry."""
    from sqlalchemy import select

    live_integrity_clause = await _live_entity_audit_integrity_clause(db)
    entry = (
        await db.execute(
            select(PlatformAuditLog).where(
                PlatformAuditLog.id == log_id,
                *_platform_audit_scope_conditions(),
                live_integrity_clause,
            )
        )
    ).scalar_one_or_none()
    if not entry:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Audit log entry not found.",
        )

    enriched = await _build_enriched_audit_items(db, [entry])
    return enriched[0]


# ─── Platform Support Ticket Management ─────────────────────────────────────

@router.get(
    "/support/tickets",
    response_model=SupportTicketsListResponse,
    status_code=status.HTTP_200_OK,
    summary="List platform support tickets",
    description="Platform-owner queue for managing support tickets with search, status, category, and priority filters.",
    responses={
        403: {"description": "Platform owner authorization required"},
    },
)
@router.get(
    "/tickets",
    response_model=SupportTicketsListResponse,
    status_code=status.HTTP_200_OK,
    include_in_schema=False,
)
async def platform_list_support_tickets(
    page: int = Query(default=1, ge=1, description="Page number"),
    page_size: int = Query(default=50, ge=1, le=100, description="Items per page"),
    status: str | None = Query(default=None, description="Filter by status (open, in_progress, waiting_for_requester, resolved, closed)"),
    status_filter: str | None = Query(default=None, include_in_schema=False),
    category: str | None = Query(default=None, description="Filter by category"),
    category_filter: str | None = Query(default=None, include_in_schema=False),
    priority: str | None = Query(default=None, description="Filter by priority"),
    priority_filter: str | None = Query(default=None, include_in_schema=False),
    club_id: UUID | None = Query(default=None, description="Filter by club"),
    source: str | None = Query(default=None, description="Filter by origin: all, player, club"),
    search: str | None = Query(default=None, description="Search across ticket subject, description, or requester email"),
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> SupportTicketsListResponse:
    """Retrieve platform-wide support tickets."""
    return await SupportTicketService(db).platform_list_tickets(
        page=page,
        page_size=page_size,
        status_filter=status or status_filter,
        category_filter=category or category_filter,
        priority_filter=priority or priority_filter,
        club_id=club_id,
        search=search,
        source_filter=source,
    )


@router.get(
    "/support/tickets/{ticket_id}",
    response_model=SupportTicketDetailResponse,
    status_code=status.HTTP_200_OK,
    summary="Get support ticket details and conversation thread",
    description="Platform-owner view of ticket and all replies.",
    responses={
        403: {"description": "Platform owner authorization required"},
        404: {"description": "Ticket not found"},
    },
)
@router.get(
    "/tickets/{ticket_id}",
    response_model=SupportTicketDetailResponse,
    status_code=status.HTTP_200_OK,
    include_in_schema=False,
)
async def platform_get_support_ticket(
    ticket_id: UUID,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> SupportTicketDetailResponse:
    """Get complete support ticket thread."""
    return await SupportTicketService(db).platform_get_ticket(ticket_id)


@router.patch(
    "/support/tickets/{ticket_id}",
    response_model=SupportTicketDetailResponse,
    status_code=status.HTTP_200_OK,
    summary="Update support ticket status, priority, or assignment",
    description="Updates ticket metadata and records action in platform audit log.",
    responses={
        400: {"description": "Invalid status or priority transition"},
        403: {"description": "Platform owner authorization required"},
        404: {"description": "Ticket not found"},
    },
)
@router.patch(
    "/tickets/{ticket_id}",
    response_model=SupportTicketDetailResponse,
    status_code=status.HTTP_200_OK,
    include_in_schema=False,
)
async def platform_update_support_ticket(
    ticket_id: UUID,
    payload: SupportTicketUpdateRequest,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> SupportTicketDetailResponse:
    """Update support ticket status, priority, or assignment."""
    return await SupportTicketService(db).platform_update_ticket(
        ticket_id=ticket_id,
        admin_actor=current_platform_owner,
        payload=payload,
    )


@router.post(
    "/support/tickets/{ticket_id}/replies",
    response_model=SupportTicketDetailResponse,
    status_code=status.HTTP_200_OK,
    summary="Post platform admin reply to support ticket thread",
    description="Appends admin reply, sets status to waiting_for_requester, and logs audit trail.",
    responses={
        403: {"description": "Platform owner authorization required"},
        404: {"description": "Ticket not found"},
    },
)
@router.post(
    "/tickets/{ticket_id}/replies",
    response_model=SupportTicketDetailResponse,
    status_code=status.HTTP_200_OK,
    include_in_schema=False,
)
async def platform_reply_to_support_ticket(
    ticket_id: UUID,
    payload: SupportTicketMessageCreateRequest,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> SupportTicketDetailResponse:
    """Post platform admin reply to ticket."""
    return await SupportTicketService(db).platform_reply(
        ticket_id=ticket_id,
        admin_actor=current_platform_owner,
        payload=payload,
    )


# ─── Global Platform Settings Management ────────────────────────────────────

@router.get(
    "/settings",
    response_model=PlatformSettingsResponse,
    status_code=status.HTTP_200_OK,
    summary="Retrieve global platform settings and system configuration",
    description="Returns runtime-editable settings and sanitized read-only environment parameters. Prohibits secrets.",
    responses={
        403: {"description": "Platform owner authorization required"},
    },
)
async def get_platform_settings(
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformSettingsResponse:
    """Retrieve global platform configuration."""
    return await PlatformSettingsService(db).get_platform_settings()


@router.patch(
    "/settings",
    response_model=PlatformSettingsResponse,
    status_code=status.HTTP_200_OK,
    summary="Update global platform settings",
    description="Updates validated runtime platform settings with concurrency row lock and Platform Audit Log recording.",
    responses={
        400: {"description": "Invalid settings payload"},
        403: {"description": "Platform owner authorization required"},
        422: {"description": "Validation error or forbidden key"},
    },
)
async def update_platform_settings(
    payload: PlatformSettingsUpdateRequest,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformSettingsResponse:
    """Update global platform settings."""
    return await PlatformSettingsService(db).update_platform_settings(
        admin_actor=current_platform_owner,
        payload=payload,
    )


# ─── Global Platform Public Branding ─────────────────────────────────────────

@router.get(
    "/branding",
    response_model=PlatformPublicBrandingResponse,
    status_code=status.HTTP_200_OK,
    summary="Get global platform branding",
    description="Returns public platform branding parameters (platform_name, support_email) for all client apps.",
)
async def get_platform_branding(
    db: AsyncSession = Depends(get_db),
) -> PlatformPublicBrandingResponse:
    """Retrieve global platform display branding (platform_name, support email)."""
    setting = await PlatformSettingsService(db).get_or_create_settings()
    return PlatformPublicBrandingResponse(
        platform_name=setting.platform_name,
        platform_support_email=setting.platform_support_email,
        maintenance_mode=setting.maintenance_mode,
    )


# ─── Global Platform Home Banners ─────────────────────────────────────────────

@router.get(
    "/banners",
    response_model=dict[str, PlatformBannerResponse],
    summary="Get all global platform banners",
    description="Returns Home Navigation Banners (Player & Club Tournament/League) and platform category defaults. Accessible to all client apps.",
)
async def get_all_platform_banners(
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> dict[str, PlatformBannerResponse]:
    """Retrieve all global platform banners."""
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return await PlatformBannerService(db).get_all_banners()


@router.get(
    "/banners/{banner_type}",
    response_model=PlatformBannerResponse,
    summary="Get a global platform banner by type",
    description="Returns global platform banner config for specified banner_type.",
)
async def get_platform_banner(
    banner_type: str,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> PlatformBannerResponse:
    """Retrieve a single global platform banner."""
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return await PlatformBannerService(db).get_banner(banner_type=banner_type)


@router.put(
    "/banners/{banner_type}",
    response_model=PlatformBannerResponse,
    summary="Update a global platform banner",
    description="Updates title, subtitle, CTA text, CTA destination, or image URL. Requires Platform Owner authorization.",
    responses={
        400: {"description": "Invalid banner type"},
        403: {"description": "Platform owner authorization required"},
    },
)
async def update_platform_banner(
    banner_type: str,
    payload: PlatformBannerUpdateRequest,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformBannerResponse:
    """Update global home banner configuration."""
    return await PlatformBannerService(db).update_banner(
        banner_type=banner_type,
        payload=payload,
        admin_user_id=current_platform_owner.id,
    )


@router.post(
    "/banners/{banner_type}/upload",
    response_model=PlatformBannerResponse,
    summary="Upload image for a global platform banner",
    description="Uploads and saves custom banner image using MediaStorageService. Requires Platform Owner authorization.",
    responses={
        400: {"description": "Invalid banner type or file"},
        403: {"description": "Platform owner authorization required"},
    },
)
async def upload_platform_banner_image(
    banner_type: str,
    file: UploadFile = File(...),
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformBannerResponse:
    """Upload custom image for global home page banner."""
    return await PlatformBannerService(db).upload_banner_image(
        banner_type=banner_type,
        file=file,
        admin_user_id=current_platform_owner.id,
    )


@router.delete(
    "/banners/{banner_type}",
    response_model=PlatformBannerResponse,
    summary="Reset a global platform banner to built-in default",
    description="Removes custom banner image, restoring built-in platform fallback. Requires Platform Owner authorization.",
    responses={
        400: {"description": "Invalid banner type"},
        403: {"description": "Platform owner authorization required"},
    },
)
async def reset_platform_banner(
    banner_type: str,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformBannerResponse:
    """Reset global banner to platform default."""
    return await PlatformBannerService(db).reset_banner(
        banner_type=banner_type,
        admin_user_id=current_platform_owner.id,
    )


@router.post(
    "/reset-database",
    status_code=status.HTTP_200_OK,
    summary="Reset database to clean test state",
    description="Purges all demo/business records (clubs, tournaments, leagues, bookings, events, lessons, non-admin users) while preserving ONLY the single platform admin account.",
    responses={
        403: {"description": "Platform owner authorization required"},
    },
)
async def reset_database_endpoint(
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Purge all demo and business records, leaving ONLY the authenticated platform administrator."""
    from app.core.config import get_settings
    if get_settings().is_production:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Database reset is disabled in production environments.",
        )

    from sqlalchemy import MetaData, select, text

    preserved_email = (current_platform_owner.email or "").strip().lower()
    if not preserved_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Authenticated platform administrator email is required.",
        )

    current_platform_owner.is_active = True
    current_platform_owner.is_verified = True
    await db.commit()

    tables_to_clear = (
        "match_participants",
        "matches",
        "pool_teams",
        "pools",
        "team_members",
        "teams",
        "tournament_registrations",
        "tournament_favorites",
        "tournaments",
        "league_weekly_standings",
        "league_weeks",
        "leagues",
        "bookings",
        "lesson_registrations",
        "lessons",
        "lesson_types",
        "coaches",
        "event_registrations",
        "events",
        "courts",
        "member_subscriptions",
        "membership_plans",
        "club_player_memberships",
        "club_membership_requests",
        "club_memberships",
        "club_carousel_slides",
        "club_media_assets",
        "payments",
        "support_ticket_messages",
        "support_tickets",
        "notifications",
        "notification_preferences",
        "platform_audit_logs",
        "club_applications",
        "outbox_events",
        "verification_challenges",
        "clubs",
    )

    from app.core.database import Base
    purged_counts: dict[str, int] = {}
    for tbl_name in tables_to_clear:
        tbl_obj = Base.metadata.tables.get(tbl_name)
        if tbl_obj is None:
            continue
        try:
            del_res = await db.execute(tbl_obj.delete())
            purged_counts[tbl_name] = del_res.rowcount
        except Exception:
            await db.rollback()

    await db.commit()

    try:
        player_profiles_tbl = Base.metadata.tables.get("player_profiles")
        users_tbl = Base.metadata.tables.get("users")
        if player_profiles_tbl is not None:
            await db.execute(
                player_profiles_tbl.delete().where(
                    player_profiles_tbl.c.user_id != current_platform_owner.id
                )
            )
        if users_tbl is not None:
            del_users = await db.execute(
                users_tbl.delete().where(users_tbl.c.id != current_platform_owner.id)
            )
            purged_counts["users_deleted"] = del_users.rowcount
        await db.commit()
    except Exception:
        await db.rollback()

    return {
        "status": "success",
        "message": "Database purged and reset to clean test state.",
        "purged_tables": purged_counts,
        "platform_admins_preserved": [preserved_email],
    }


# ─── Platform Legal & Help Content Management ────────────────────────────────

@router.get(
    "/help/categories",
    response_model=list[HelpCategoryResponse],
    summary="List all help categories for platform administration",
)
async def platform_list_help_categories(
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> list[HelpCategoryResponse]:
    return await LegalAndHelpService(db).admin_list_categories()


@router.post(
    "/help/categories",
    response_model=HelpCategoryResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new help category",
)
async def platform_create_help_category(
    payload: HelpCategoryCreateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> HelpCategoryResponse:
    return await LegalAndHelpService(db).admin_create_category(payload=payload)


@router.patch(
    "/help/categories/{category_id}",
    response_model=HelpCategoryResponse,
    summary="Update a help category",
)
async def platform_update_help_category(
    category_id: UUID,
    payload: HelpCategoryUpdateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> HelpCategoryResponse:
    return await LegalAndHelpService(db).admin_update_category(category_id=category_id, payload=payload)


@router.delete(
    "/help/categories/{category_id}",
    summary="Delete a help category",
)
async def platform_delete_help_category(
    category_id: UUID,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    return await LegalAndHelpService(db).admin_delete_category(category_id=category_id)


# FAQs
@router.get(
    "/help/faqs",
    response_model=FAQsListResponse,
    summary="List all FAQs for platform administration",
)
async def platform_list_faqs(
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> FAQsListResponse:
    return await LegalAndHelpService(db).admin_list_faqs()


@router.post(
    "/help/faqs",
    response_model=FAQResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new FAQ",
)
async def platform_create_faq(
    payload: FAQCreateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> FAQResponse:
    return await LegalAndHelpService(db).admin_create_faq(payload=payload)


@router.patch(
    "/help/faqs/{faq_id}",
    response_model=FAQResponse,
    summary="Update an existing FAQ",
)
async def platform_update_faq(
    faq_id: UUID,
    payload: FAQUpdateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> FAQResponse:
    return await LegalAndHelpService(db).admin_update_faq(faq_id=faq_id, payload=payload)


@router.delete(
    "/help/faqs/{faq_id}",
    summary="Delete an FAQ",
)
async def platform_delete_faq(
    faq_id: UUID,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    return await LegalAndHelpService(db).admin_delete_faq(faq_id=faq_id)


# Articles
@router.get(
    "/help/articles",
    response_model=HelpArticlesListResponse,
    summary="List all help articles for platform administration",
)
async def platform_list_articles(
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> HelpArticlesListResponse:
    return await LegalAndHelpService(db).admin_list_articles()


@router.post(
    "/help/articles",
    response_model=HelpArticleResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new help article",
)
async def platform_create_article(
    payload: HelpArticleCreateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> HelpArticleResponse:
    return await LegalAndHelpService(db).admin_create_article(payload=payload)


@router.patch(
    "/help/articles/{article_id}",
    response_model=HelpArticleResponse,
    summary="Update a help article",
)
async def platform_update_article(
    article_id: UUID,
    payload: HelpArticleUpdateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> HelpArticleResponse:
    return await LegalAndHelpService(db).admin_update_article(article_id=article_id, payload=payload)


@router.delete(
    "/help/articles/{article_id}",
    summary="Delete a help article",
)
async def platform_delete_article(
    article_id: UUID,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    return await LegalAndHelpService(db).admin_delete_article(article_id=article_id)


# Legal Documents Management
@router.get(
    "/legal/documents",
    response_model=list[LegalDocumentResponse],
    summary="List all managed legal documents with published versions",
)
async def platform_list_legal_documents(
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> list[LegalDocumentResponse]:
    return await LegalAndHelpService(db).admin_list_documents()


@router.post(
    "/legal/documents",
    response_model=LegalDocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new configured legal document with explicit role applicability",
)
async def platform_create_legal_document(
    payload: LegalDocumentCreateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> LegalDocumentResponse:
    return await LegalAndHelpService(db).admin_create_document(payload=payload)


@router.patch(
    "/legal/documents/{document_id}",
    response_model=LegalDocumentResponse,
    summary="Update legal document metadata and role applicability",
)
async def platform_update_legal_document(
    document_id: UUID,
    payload: LegalDocumentMetadataUpdateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> LegalDocumentResponse:
    return await LegalAndHelpService(db).admin_update_document(
        document_id=document_id,
        payload=payload,
    )


@router.get(
    "/legal/documents/by-type/{document_type}",
    response_model=LegalDocumentDetailResponse,
    summary="Get document details with full version history by document type",
)
async def platform_get_legal_document_by_type(
    document_type: str,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> LegalDocumentDetailResponse:
    return await LegalAndHelpService(db).admin_get_document_by_type(document_type=document_type)


@router.get(
    "/legal/documents/{document_id}",
    response_model=LegalDocumentDetailResponse,
    summary="Get document details with full version history",
)
async def platform_get_legal_document(
    document_id: UUID,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> LegalDocumentDetailResponse:
    return await LegalAndHelpService(db).admin_get_document(document_id=document_id)


@router.post(
    "/legal/documents/{document_id}/versions",
    response_model=LegalDocumentVersionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new draft version for a legal document",
)
async def platform_create_document_version(
    document_id: UUID,
    payload: LegalDocumentVersionCreateRequest,
    current_admin: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> LegalDocumentVersionResponse:
    return await LegalAndHelpService(db).admin_create_version(
        document_id=document_id,
        payload=payload,
        admin_user=current_admin,
    )


@router.patch(
    "/legal/versions/{version_id}",
    response_model=LegalDocumentVersionResponse,
    summary="Update a draft document version",
)
async def platform_update_document_version(
    version_id: UUID,
    payload: LegalDocumentVersionUpdateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> LegalDocumentVersionResponse:
    return await LegalAndHelpService(db).admin_update_version(version_id=version_id, payload=payload)


@router.post(
    "/legal/versions/{version_id}/publish",
    response_model=LegalDocumentVersionResponse,
    summary="Publish document version and archive previous active version",
)
async def platform_publish_document_version(
    version_id: UUID,
    payload: LegalDocumentPublishRequest,
    current_admin: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> LegalDocumentVersionResponse:
    return await LegalAndHelpService(db).admin_publish_version(
        version_id=version_id,
        payload=payload,
        admin_user=current_admin,
    )


@router.get(
    "/legal/acceptances",
    response_model=list[LegalAcceptanceResponse],
    summary="List user acceptance records for compliance audit",
)
async def platform_list_legal_acceptances(
    document_id: UUID | None = Query(default=None),
    version_id: UUID | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=100),
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> list[LegalAcceptanceResponse]:
    return await LegalAndHelpService(db).admin_list_acceptances(
        document_id=document_id,
        version_id=version_id,
        page=page,
        page_size=page_size,
    )


# ═══════════════════════════════════════════════════════════════════════════════
# RETIRED PLATFORM PAYMENTS & LEDGER ENDPOINTS (SCENARIO A: FINANCIAL PRIVACY)
# ═══════════════════════════════════════════════════════════════════════════════

_PLATFORM_PAYMENTS_RESTRICTED_ERROR = HTTPException(
    status_code=status.HTTP_403_FORBIDDEN,
    detail=(
        "Financial transactions belong exclusively to individual clubs and players. "
        "Platform Administrator access to club or player payment records is disabled."
    ),
)


@router.get(
    "/payments/summary",
    include_in_schema=False,
)
async def platform_get_payments_summary(
    _: User = Depends(get_current_platform_owner),
) -> None:
    raise _PLATFORM_PAYMENTS_RESTRICTED_ERROR


@router.get(
    "/payments",
    include_in_schema=False,
)
async def platform_list_payments(
    _: User = Depends(get_current_platform_owner),
) -> None:
    raise _PLATFORM_PAYMENTS_RESTRICTED_ERROR


@router.post(
    "/payments/reconcile-pending",
    include_in_schema=False,
)
async def platform_reconcile_pending_payments(
    _: User = Depends(get_current_platform_owner),
) -> None:
    raise _PLATFORM_PAYMENTS_RESTRICTED_ERROR


@router.post(
    "/payments/{payment_id}/reconcile",
    include_in_schema=False,
)
async def platform_reconcile_payment(
    payment_id: UUID,
    _: User = Depends(get_current_platform_owner),
) -> None:
    raise _PLATFORM_PAYMENTS_RESTRICTED_ERROR


@router.get(
    "/payments/{payment_id}/audit-logs",
    include_in_schema=False,
)
async def platform_get_payment_audit_logs(
    payment_id: UUID,
    _: User = Depends(get_current_platform_owner),
) -> None:
    raise _PLATFORM_PAYMENTS_RESTRICTED_ERROR


# ─── Global Platform Promotional Ads Management ──────────────────────────────


@router.get(
    "/promotional-ads",
    response_model=list[PlatformPromotionalAdResponse],
    summary="List global platform promotional ads",
    description="Returns all global promotional ads managed by Platform Owners.",
)
async def list_platform_promotional_ads(
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> list[PlatformPromotionalAdResponse]:
    return await ClubAssetService(db).list_platform_promotional_ads()


@router.post(
    "/promotional-ads",
    response_model=PlatformPromotionalAdResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create global platform promotional ad",
    description="Creates a global promotional ad eligible for Player Home. Requires Platform Owner authorization.",
)
async def create_platform_promotional_ad(
    payload: PlatformPromotionalAdCreateRequest,
    current_platform_owner: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformPromotionalAdResponse:
    return await ClubAssetService(db).create_platform_promotional_ad(
        payload=payload,
        admin_user_id=current_platform_owner.id,
    )


@router.put(
    "/promotional-ads/{ad_id}",
    response_model=PlatformPromotionalAdResponse,
    summary="Update global platform promotional ad",
    description="Updates an existing global promotional ad. Requires Platform Owner authorization.",
)
async def update_platform_promotional_ad(
    ad_id: UUID,
    payload: PlatformPromotionalAdUpdateRequest,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> PlatformPromotionalAdResponse:
    return await ClubAssetService(db).update_platform_promotional_ad(
        ad_id=ad_id,
        payload=payload,
    )


@router.delete(
    "/promotional-ads/{ad_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete global platform promotional ad",
    description="Deletes an existing global promotional ad. Requires Platform Owner authorization.",
)
async def delete_platform_promotional_ad(
    ad_id: UUID,
    _: User = Depends(get_current_platform_owner),
    db: AsyncSession = Depends(get_db),
) -> None:
    await ClubAssetService(db).delete_platform_promotional_ad(ad_id=ad_id)







