"""
FastAPI dependencies for authentication and authorization.

NEVER trust the frontend for role or permission info.
All authorization decisions are made here against the database.

Usage in routes:
    @router.get("/tournaments")
    async def list_tournaments(
        current_user: User = Depends(get_current_user),
        _: None = Depends(require_permission(Permission.MANAGE_TOURNAMENTS)),
        db: AsyncSession = Depends(get_db),
    ):
        ...
"""
from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import decode_access_token_claims, is_token_version_valid
from app.models.auth_session import UserSession
from app.models.club_membership import ClubMembership, ClubRole
from app.models.user import User
from app.permissions import Permission, has_permission, membership_has_permission
from app.repositories.club_membership_repository import ClubMembershipRepository
from app.repositories.club_repository import ClubRepository
from app.repositories.user_repository import UserRepository

_bearer_scheme = HTTPBearer(auto_error=False)

_UNAUTHORIZED = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Not authenticated",
    headers={"WWW-Authenticate": "Bearer"},
)
_FORBIDDEN = HTTPException(
    status_code=status.HTTP_403_FORBIDDEN,
    detail="Insufficient permissions",
)


async def _validate_session_if_present(
    db: AsyncSession,
    user_id: UUID,
    session_id: str | None,
) -> bool:
    if not session_id:
        return True
    try:
        sid_uuid = UUID(session_id)
    except Exception:
        return False
    now = datetime.now(timezone.utc)
    sess_row = (
        await db.execute(
            select(UserSession.id).where(
                UserSession.id == sid_uuid,
                UserSession.user_id == user_id,
                UserSession.revoked_at.is_(None),
                UserSession.expires_at > now,
            )
        )
    ).scalar_one_or_none()
    return sess_row is not None


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    """
    Dependency: extract and validate the access token from the Authorization header.
    Returns the authenticated User or raises 401.
    """
    if not credentials:
        raise _UNAUTHORIZED

    try:
        user_id, token_ver, session_id = decode_access_token_claims(credentials.credentials)
    except JWTError:
        raise _UNAUTHORIZED

    user = await UserRepository(db).get_by_id(UUID(user_id))
    if not user or not user.is_active or not is_token_version_valid(user, token_ver):
        raise _UNAUTHORIZED

    if not await _validate_session_if_present(db, user.id, session_id):
        raise _UNAUTHORIZED

    setattr(user, "_current_session_id", session_id)
    return user


async def get_optional_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User | None:
    """
    Dependency: optionally extract and validate user if Authorization header is present.
    Returns None if missing or invalid, never raises 401.
    """
    if not credentials:
        return None
    try:
        user_id, token_ver, session_id = decode_access_token_claims(credentials.credentials)
    except Exception:
        return None
    try:
        user = await UserRepository(db).get_by_id(UUID(user_id))
        if not user or not user.is_active or not is_token_version_valid(user, token_ver):
            return None
        if not await _validate_session_if_present(db, user.id, session_id):
            return None
        setattr(user, "_current_session_id", session_id)
        return user
    except Exception:
        return None


async def get_current_active_user(
    current_user: User = Depends(get_current_user),
) -> User:
    """Dependency: require an active authenticated user."""
    if not current_user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled",
        )
    return current_user


async def get_club_membership(
    club_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ClubMembership:
    """
    Dependency: verify that the current user has an active membership in the given club.
    Returns the ClubMembership or raises 404 (club not found) or 403 (forbidden/inactive).
    """
    club = await ClubRepository(db).get_by_id(club_id)
    if not club:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Club not found",
        )

    membership = await ClubMembershipRepository(db).get_by_user_and_club(
        user_id=current_user.id,
        club_id=club_id,
        include_inactive=True,
    )
    if not membership:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not a member of this club",
        )
    if not membership.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your membership in this club is inactive",
        )
    return membership



def require_permission(permission: Permission):
    """
    Factory dependency: requires the current user's club membership to have a specific permission.

    Usage:
        Depends(require_permission(Permission.MANAGE_TOURNAMENTS))

    The club_id must be passed as a query parameter or path parameter.
    """
    async def _check(
        membership: ClubMembership = Depends(get_club_membership),
    ) -> ClubMembership:
        if not membership_has_permission(membership, permission):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permission denied: {permission.value} required",
            )
        return membership

    return _check


def require_any_permission(*permissions: Permission):
    """
    Factory dependency: requires the current user's active membership in the target
    club to possess at least one of the listed permissions.
    """
    async def _check(
        membership: ClubMembership = Depends(get_club_membership),
    ) -> ClubMembership:
        if not any(membership_has_permission(membership, p) for p in permissions):
            names = ", ".join(p.value for p in permissions)
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permission denied: one of [{names}] required",
            )
        return membership

    return _check


async def get_current_platform_owner(
    current_user: User = Depends(get_current_active_user),
) -> User:
    """
    Dependency: requires the current authenticated user to be an authorized platform owner.
    Platform owners are explicitly configured in settings.PLATFORM_OWNER_EMAILS.
    Does NOT use or modify ClubRole (preserves exactly the 3 club staff roles).
    Fails closed with 403 Forbidden if not authorized.
    """
    from app.core.config import get_settings

    settings = get_settings()
    allowed = {e.lower().strip() for e in settings.PLATFORM_OWNER_EMAILS}
    if not current_user.email or current_user.email.lower().strip() not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Platform owner authorization required.",
        )
    return current_user


_LEGAL_COMPLIANCE_SAFE_PREFIXES = (
    "/api/v1/auth",
    "/api/v1/legal",
    "/api/v1/help",
    "/api/v1/platform",
    "/api/v1/notifications",
    "/api/v1/ws",
    "/api/v1/club-applications",
    "/api/v1/payments/webhook",
    "/api/v1/player/payments/webhook",
)


async def require_legal_compliance(
    request: Request,
    current_user: User | None = Depends(get_optional_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    """
    Operational guard: prevents authenticated users from bypassing mandatory legal
    acceptance by calling protected operational endpoints directly, while never
    blocking auth, legal reading/accepting, help, webhooks, or platform admin ops.
    """
    if current_user is None:
        return
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return

    path = request.url.path or ""
    if any(path.startswith(prefix) for prefix in _LEGAL_COMPLIANCE_SAFE_PREFIXES):
        return

    raw_club_id = request.path_params.get("club_id") or request.query_params.get("club_id")
    parsed_club_id: UUID | None = None
    if raw_club_id:
        try:
            parsed_club_id = UUID(str(raw_club_id))
        except ValueError:
            parsed_club_id = None

    from app.services.legal_and_help_service import LegalAndHelpService

    pending = await LegalAndHelpService(db).list_pending_acceptances(
        user=current_user,
        club_id=parsed_club_id,
        auto_seed=False,
    )
    if pending.has_pending:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "legal_acceptance_required",
                "message": "Acceptance of required legal documents is pending.",
                "resolved_role": pending.resolved_role,
                "pending_documents": [
                    item.model_dump(mode="json") for item in pending.pending_documents
                ],
            },
        )
