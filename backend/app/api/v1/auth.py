"""Authentication API routes — Phase 1 foundation."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_active_user, get_current_user
from app.core.database import get_db
from app.core.rate_limit import extract_client_ip, rate_limiter
from app.models.user import User
from app.schemas.auth import (
    AuthResponse,
    ChangePasswordRequest,
    ClubLoginRequest,
    LoginRequest,
    LogoutRequest,
    PlatformLoginRequest,
    PlayerLoginRequest,
    PlayerRegisterRequest,
    TokenRefreshRequest,
    TokenRefreshResponse,
)
from app.schemas.verification import (
    ConfirmEmailChangeRequest,
    ConfirmPhoneChangeRequest,
    ForgotPasswordRequest,
    RequestEmailChangeRequest,
    RequestPhoneChangeRequest,
    ResetPasswordRequest,
    SendVerificationRequest,
    VerificationActionResponse,
    VerifyCodeRequest,
)
from app.services.auth_service import AuthService
from app.services.verification_service import VerificationService

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _enforce_login_rate_limits(
    http_request: Request, email: str, *, pair_limit: int = 20
) -> None:
    """Apply per-(IP, email), global per-IP, and per-account login rate limits."""
    ip = extract_client_ip(http_request)
    norm_email = email.strip().lower()
    rate_limiter.check_and_record(
        scope="login_global_ip", key=ip, limit=40, window_seconds=60
    )
    rate_limiter.check_and_record(
        scope="login_ip", key=f"{ip}:{norm_email}", limit=pair_limit, window_seconds=60
    )
    rate_limiter.check_and_record(
        scope="login_account", key=norm_email, limit=25, window_seconds=60
    )


@router.post("/club/login", response_model=AuthResponse)
async def club_login(
    http_request: Request,
    request: ClubLoginRequest,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    """
    Authenticate a club staff user by email and password.
    Determines role from backend ClubMembership.
    Rejects non-staff users or disabled accounts with 403.
    """
    _enforce_login_rate_limits(http_request, request.email, pair_limit=20)
    service = AuthService(db)
    return await service.login_club(email=request.email, password=request.password)


@router.post("/player/login", response_model=AuthResponse)
async def player_login(
    http_request: Request,
    request: PlayerLoginRequest,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    """
    Authenticate a player account by email and password.
    Routes to the Player experience only.
    """
    _enforce_login_rate_limits(http_request, request.email, pair_limit=20)
    service = AuthService(db)
    return await service.login_player(email=request.email, password=request.password)


@router.post("/platform/login", response_model=AuthResponse)
async def platform_login(
    http_request: Request,
    request: PlatformLoginRequest,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    """
    Authenticate a platform owner by email and password.
    Dedicated administrative authentication entry point.
    Rejects non-platform owners with 403.
    """
    _enforce_login_rate_limits(http_request, request.email, pair_limit=15)
    service = AuthService(db)
    return await service.login_platform(email=request.email, password=request.password)


@router.post(
    "/player/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
)
async def player_register(
    http_request: Request,
    request: PlayerRegisterRequest,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    """
    Self-register a player account.
    Creates User and PlayerProfile. Grants no club staff permissions.
    """
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(
        scope="player_register",
        key=ip,
        limit=30,
        window_seconds=60,
        detail="Too many registration attempts. Please try again later.",
    )
    from app.services.platform_settings_service import PlatformSettingsService
    if not await PlatformSettingsService.is_user_registration_allowed(db):
        from fastapi import HTTPException
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Public player registrations are temporarily paused by platform administration.",
        )

    service = AuthService(db)
    return await service.register_player(
        email=request.email,
        password=request.password,
        full_name=request.full_name or "",
        first_name=request.first_name,
        last_name=request.last_name,
        display_name=request.display_name,
        phone_country_code=request.phone_country_code,
        phone=request.phone,
        gender=request.gender,
        date_of_birth=request.date_of_birth,
        bio=request.bio,
        play_style=request.play_style,
        preferred_format=request.preferred_format,
        dominant_hand=request.dominant_hand,
        skill_rating=request.skill_rating,
    )


@router.post("/login", response_model=AuthResponse)
async def login(
    http_request: Request,
    request: LoginRequest,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    """
    Authenticate with email and password (backward-compatible).
    Returns access token, refresh token, user info, and club memberships.
    The client never provides a role — backend determines it from ClubMembership.
    """
    _enforce_login_rate_limits(http_request, request.email, pair_limit=20)
    service = AuthService(db)
    return await service.login(email=request.email, password=request.password)


@router.post("/refresh", response_model=TokenRefreshResponse)
async def refresh_token(
    http_request: Request,
    request: TokenRefreshRequest,
    db: AsyncSession = Depends(get_db),
) -> TokenRefreshResponse:
    """Exchange a valid refresh token for a new short-lived access token."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(scope="token_refresh", key=ip, limit=60, window_seconds=60)
    service = AuthService(db)
    return await service.refresh_access_token(request.refresh_token)


@router.get("/me", response_model=AuthResponse)
async def get_me(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    """
    Return current authenticated user's profile and club memberships.
    Used to restore session state after app launch.
    """
    service = AuthService(db)
    return await service.get_current_user_profile(str(current_user.id))


@router.post("/change-password", status_code=status.HTTP_200_OK)
async def change_password(
    http_request: Request,
    request: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """
    Change password for authenticated user.
    Requires current password verification.
    """
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(
        scope="change_password",
        key=f"{ip}:{current_user.id}",
        limit=10,
        window_seconds=300,
    )
    service = AuthService(db)
    await service.change_password(
        user_id=str(current_user.id),
        current_password=request.current_password,
        new_password=request.new_password,
    )
    return {"status": "ok", "message": "Password changed successfully"}


@router.post("/logout", status_code=status.HTTP_200_OK)
async def logout(
    payload: LogoutRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Revoke the current device session without invalidating other active devices."""
    service = AuthService(db)
    await service.logout(
        str(current_user.id),
        session_id=getattr(current_user, "_current_session_id", None),
        refresh_token=payload.refresh_token if payload else None,
    )
    return {"status": "ok", "message": "Logged out successfully"}


@router.post("/logout-all", status_code=status.HTTP_200_OK)
async def logout_all_sessions(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Revoke all active sessions, access tokens, and refresh tokens across every device."""
    service = AuthService(db)
    await service.logout_all_sessions(str(current_user.id))
    return {"status": "ok", "message": "All sessions logged out successfully"}


@router.post("/ws-ticket", status_code=status.HTTP_200_OK)
async def create_websocket_ticket(
    http_request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str | int]:
    """Issue a short-lived, single-use ticket for authenticated WebSocket connections."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(
        scope="ws_ticket",
        key=f"{ip}:{current_user.id}",
        limit=60,
        window_seconds=60,
    )
    service = AuthService(db)
    return await service.create_ws_ticket(current_user)


@router.post("/verification/send", response_model=VerificationActionResponse)
async def send_verification_code(
    http_request: Request,
    payload: SendVerificationRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
) -> VerificationActionResponse:
    """Send a single-use OTP to the authenticated user's registered email or mobile number."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(
        scope="otp_send",
        key=f"{ip}:{current_user.id}:{payload.channel}",
        limit=10,
        window_seconds=60,
    )
    res = await VerificationService(db).send_current_contact_verification(
        current_user, channel=payload.channel
    )
    return VerificationActionResponse(**res)


@router.post("/verification/verify", response_model=VerificationActionResponse)
async def verify_contact_code(
    http_request: Request,
    payload: VerifyCodeRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
) -> VerificationActionResponse:
    """Verify the authenticated user's current email or mobile number using their OTP."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(
        scope="otp_verify",
        key=f"{ip}:{current_user.id}",
        limit=15,
        window_seconds=60,
    )
    res = await VerificationService(db).confirm_current_contact_verification(
        current_user, channel=payload.channel, code=payload.code
    )
    return VerificationActionResponse(**res)


@router.post("/verification/request-email-change", response_model=VerificationActionResponse)
async def request_email_change(
    http_request: Request,
    payload: RequestEmailChangeRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
) -> VerificationActionResponse:
    """Request a staged email change; preserves old email until new address is OTP-verified."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(scope="otp_send", key=f"{ip}:{current_user.id}:email_chg", limit=10, window_seconds=60)
    res = await VerificationService(db).request_email_change(current_user, new_email=payload.new_email)
    return VerificationActionResponse(**res)


@router.post("/verification/confirm-email-change", response_model=VerificationActionResponse)
async def confirm_email_change(
    http_request: Request,
    payload: ConfirmEmailChangeRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
) -> VerificationActionResponse:
    """Confirm email change after validating OTP; atomically switches email on User."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(scope="otp_verify", key=f"{ip}:{current_user.id}", limit=15, window_seconds=60)
    res = await VerificationService(db).confirm_email_change(
        current_user, new_email=payload.new_email, code=payload.code
    )
    return VerificationActionResponse(**res)


@router.post("/verification/request-phone-change", response_model=VerificationActionResponse)
async def request_phone_change(
    http_request: Request,
    payload: RequestPhoneChangeRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
) -> VerificationActionResponse:
    """Request a staged mobile change; checks global uniqueness and sends OTP before updating."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(scope="otp_send", key=f"{ip}:{current_user.id}:phone_chg", limit=10, window_seconds=60)
    res = await VerificationService(db).request_phone_change(
        current_user,
        new_phone=payload.new_phone,
        country_code=payload.phone_country_code,
    )
    return VerificationActionResponse(**res)


@router.post("/verification/confirm-phone-change", response_model=VerificationActionResponse)
async def confirm_phone_change(
    http_request: Request,
    payload: ConfirmPhoneChangeRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
) -> VerificationActionResponse:
    """Confirm mobile change after validating OTP; updates User & PlayerProfile atomically."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(scope="otp_verify", key=f"{ip}:{current_user.id}", limit=15, window_seconds=60)
    res = await VerificationService(db).confirm_phone_change(
        current_user,
        new_phone=payload.new_phone,
        country_code=payload.phone_country_code,
        code=payload.code,
    )
    return VerificationActionResponse(**res)


@router.post("/forgot-password", response_model=VerificationActionResponse)
async def forgot_password(
    http_request: Request,
    payload: ForgotPasswordRequest,
    db: AsyncSession = Depends(get_db),
) -> VerificationActionResponse:
    """Enumeration-safe password reset OTP request (accepts email or E.164 mobile number)."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(
        scope="forgot_pwd",
        key=ip,
        limit=10,
        window_seconds=60,
        detail="Too many password reset requests. Please try again shortly.",
    )
    res = await VerificationService(db).request_password_reset(identifier=payload.identifier)
    return VerificationActionResponse(**res)


@router.post("/reset-password", response_model=VerificationActionResponse)
async def reset_password(
    http_request: Request,
    payload: ResetPasswordRequest,
    db: AsyncSession = Depends(get_db),
) -> VerificationActionResponse:
    """Complete password reset using a valid single-use OTP."""
    ip = extract_client_ip(http_request)
    rate_limiter.check_and_record(
        scope="reset_pwd",
        key=ip,
        limit=15,
        window_seconds=60,
        detail="Too many reset attempts. Please try again later.",
    )
    res = await VerificationService(db).confirm_password_reset(
        identifier=payload.identifier,
        code=payload.code,
        new_password=payload.new_password,
    )
    return VerificationActionResponse(**res)
