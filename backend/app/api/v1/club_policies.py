"""
Club Policies API Endpoints

- Club Side (authenticated + scoped to club_id + Permission.MANAGE_POLICIES):
  - GET    /clubs/{club_id}/policies
  - POST   /clubs/{club_id}/policies
  - GET    /clubs/{club_id}/policies/{policy_id}
  - PUT    /clubs/{club_id}/policies/{policy_id}
  - POST   /clubs/{club_id}/policies/{policy_id}/publish
  - POST   /clubs/{club_id}/policies/{policy_id}/archive
  - POST   /clubs/{club_id}/policies/{policy_id}/restore
  - DELETE /clubs/{club_id}/policies/{policy_id}/draft

- Player Side (authenticated or public read of active published policies; self-only acceptance):
  - GET    /clubs/{club_id}/policies/public
  - POST   /clubs/{club_id}/policies/accept
  - GET    /clubs/{club_id}/policies/my-acceptances
"""
from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db, require_permission
from app.models.club_membership import ClubMembership
from app.models.user import User
from app.permissions import Permission
from app.services.club_policy_service import ClubPolicyService
from app.schemas.club_policy import (
    ClubPolicyAcceptBatchRequest,
    ClubPolicyAcceptanceResponse,
    ClubPolicyCreateRequest,
    ClubPolicyDetailResponse,
    ClubPolicyListResponse,
    ClubPolicyPublishRequest,
    ClubPolicyUpdateRequest,
    PlayerClubPolicyListResponse,
)

router = APIRouter(tags=["Club Policies"])


# ─── Player-Facing Read & Acceptance Endpoints ────────────────────────────────
# Declared before `/{policy_id}` routes so static segments match cleanly.

@router.get(
    "/clubs/{club_id}/policies/public",
    response_model=PlayerClubPolicyListResponse,
    summary="List active published policies for a club (Player Side)",
)
async def list_public_club_policies(
    club_id: UUID,
    response: Response,
    activity: str | None = Query(
        None,
        description="Optional activity filter: court_booking, membership, tournament, league, event, lesson",
    ),
    profile_only: bool = Query(
        False,
        description="When true, return only policies marked visible on club profile",
    ),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> PlayerClubPolicyListResponse:
    response.headers["Cache-Control"] = "no-store"
    return await ClubPolicyService(db).list_player_club_policies(
        club_id=club_id,
        user_id=current_user.id,
        activity=activity,
        profile_only=profile_only,
    )


@router.post(
    "/clubs/{club_id}/policies/accept",
    response_model=list[ClubPolicyAcceptanceResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Record player acceptance of published club policy version(s)",
)
async def accept_club_policies(
    club_id: UUID,
    payload: ClubPolicyAcceptBatchRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ClubPolicyAcceptanceResponse]:
    client_host = request.client.host if request.client else None
    user_agent = request.headers.get("user-agent")
    return await ClubPolicyService(db).record_acceptances(
        club_id=club_id,
        user_id=current_user.id,
        payload=payload,
        ip_address=client_host,
        user_agent=user_agent,
        commit=True,
    )


@router.get(
    "/clubs/{club_id}/policies/my-acceptances",
    response_model=list[ClubPolicyAcceptanceResponse],
    summary="List current player's accepted club policy records",
)
async def list_my_club_policy_acceptances(
    club_id: UUID,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ClubPolicyAcceptanceResponse]:
    response.headers["Cache-Control"] = "no-store"
    return await ClubPolicyService(db).list_player_acceptances(
        club_id=club_id,
        user_id=current_user.id,
    )


# ─── Club Admin Policy Management Endpoints ───────────────────────────────────

@router.get(
    "/clubs/{club_id}/policies",
    response_model=ClubPolicyListResponse,
    summary="List all policies for a club (Draft, Published, Archived)",
)
async def list_club_policies(
    club_id: UUID,
    status_filter: str | None = Query(None, alias="status"),
    category: str | None = Query(None),
    search: str | None = Query(None),
    _membership: ClubMembership = Depends(require_permission(Permission.MANAGE_POLICIES)),
    db: AsyncSession = Depends(get_db),
) -> ClubPolicyListResponse:
    return await ClubPolicyService(db).list_club_policies(
        club_id=club_id,
        status_filter=status_filter,
        category=category,
        search=search,
    )


@router.post(
    "/clubs/{club_id}/policies",
    response_model=ClubPolicyDetailResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new club policy (Draft or immediate Publish)",
)
async def create_club_policy(
    club_id: UUID,
    payload: ClubPolicyCreateRequest,
    current_user: User = Depends(get_current_user),
    _membership: ClubMembership = Depends(require_permission(Permission.MANAGE_POLICIES)),
    db: AsyncSession = Depends(get_db),
) -> ClubPolicyDetailResponse:
    return await ClubPolicyService(db).create_policy(
        club_id=club_id,
        user_id=current_user.id,
        payload=payload,
    )


@router.get(
    "/clubs/{club_id}/policies/{policy_id}",
    response_model=ClubPolicyDetailResponse,
    summary="Get full club policy detail and immutable version history",
)
async def get_club_policy_detail(
    club_id: UUID,
    policy_id: UUID,
    _membership: ClubMembership = Depends(require_permission(Permission.MANAGE_POLICIES)),
    db: AsyncSession = Depends(get_db),
) -> ClubPolicyDetailResponse:
    return await ClubPolicyService(db).get_club_policy_detail(
        club_id=club_id,
        policy_id=policy_id,
    )


@router.put(
    "/clubs/{club_id}/policies/{policy_id}",
    response_model=ClubPolicyDetailResponse,
    summary="Update draft or create new draft version from published policy",
)
async def update_club_policy(
    club_id: UUID,
    policy_id: UUID,
    payload: ClubPolicyUpdateRequest,
    current_user: User = Depends(get_current_user),
    _membership: ClubMembership = Depends(require_permission(Permission.MANAGE_POLICIES)),
    db: AsyncSession = Depends(get_db),
) -> ClubPolicyDetailResponse:
    return await ClubPolicyService(db).update_policy(
        club_id=club_id,
        policy_id=policy_id,
        user_id=current_user.id,
        payload=payload,
    )


@router.post(
    "/clubs/{club_id}/policies/{policy_id}/publish",
    response_model=ClubPolicyDetailResponse,
    summary="Publish draft version of a club policy",
)
async def publish_club_policy(
    club_id: UUID,
    policy_id: UUID,
    payload: ClubPolicyPublishRequest | None = None,
    current_user: User = Depends(get_current_user),
    _membership: ClubMembership = Depends(require_permission(Permission.MANAGE_POLICIES)),
    db: AsyncSession = Depends(get_db),
) -> ClubPolicyDetailResponse:
    return await ClubPolicyService(db).publish_policy(
        club_id=club_id,
        policy_id=policy_id,
        user_id=current_user.id,
        payload=payload,
    )


@router.post(
    "/clubs/{club_id}/policies/{policy_id}/archive",
    response_model=ClubPolicyDetailResponse,
    summary="Archive a club policy (hides from active views while preserving acceptance history)",
)
async def archive_club_policy(
    club_id: UUID,
    policy_id: UUID,
    current_user: User = Depends(get_current_user),
    _membership: ClubMembership = Depends(require_permission(Permission.MANAGE_POLICIES)),
    db: AsyncSession = Depends(get_db),
) -> ClubPolicyDetailResponse:
    return await ClubPolicyService(db).archive_policy(
        club_id=club_id,
        policy_id=policy_id,
        user_id=current_user.id,
    )


@router.post(
    "/clubs/{club_id}/policies/{policy_id}/restore",
    response_model=ClubPolicyDetailResponse,
    summary="Restore an archived club policy as an editable draft",
)
async def restore_club_policy(
    club_id: UUID,
    policy_id: UUID,
    current_user: User = Depends(get_current_user),
    _membership: ClubMembership = Depends(require_permission(Permission.MANAGE_POLICIES)),
    db: AsyncSession = Depends(get_db),
) -> ClubPolicyDetailResponse:
    return await ClubPolicyService(db).restore_policy(
        club_id=club_id,
        policy_id=policy_id,
        user_id=current_user.id,
    )


@router.delete(
    "/clubs/{club_id}/policies/{policy_id}/draft",
    summary="Discard an unpublished draft version",
)
async def discard_club_policy_draft(
    club_id: UUID,
    policy_id: UUID,
    _membership: ClubMembership = Depends(require_permission(Permission.MANAGE_POLICIES)),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    return await ClubPolicyService(db).discard_draft(
        club_id=club_id,
        policy_id=policy_id,
    )
