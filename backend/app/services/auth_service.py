"""
Authentication service — business logic for login and token operations.
Separates auth logic from HTTP concerns.
"""
from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.identity import (
    DUPLICATE_EMAIL_MESSAGE,
    DUPLICATE_PHONE_MESSAGE,
    normalize_email_address,
    raise_friendly_identity_conflict,
)
from app.core.phone import parse_phone_components
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_refresh_token_claims,
    hash_opaque_token,
    hash_password,
    is_token_version_valid,
    verify_password,
)
from app.models.auth_session import ConsumedRefreshToken, UserSession, WebSocketTicket
from app.models.club_membership import ClubMembership, ClubRole
from app.models.user import User
from app.repositories.club_membership_repository import ClubMembershipRepository
from app.repositories.player_profile_repository import PlayerProfileRepository
from app.repositories.user_repository import UserRepository
from app.schemas.auth import AuthResponse, TokenRefreshResponse
from app.schemas.club_membership import MembershipInfo
from app.schemas.user import UserResponse


def _build_membership_info(membership: ClubMembership) -> MembershipInfo:
    custom_role_id = membership.custom_role_id
    custom_role_name = None
    perms: list[str] = []
    role_label = membership.role.display_label

    if getattr(membership, "custom_role", None):
        custom_role_name = membership.custom_role.name
        role_label = membership.custom_role.name
        perms = list(membership.custom_role.permissions or [])
    elif membership.role == ClubRole.CLUB_OWNER:
        from app.permissions import Permission
        perms = [p.value for p in Permission]
    elif membership.role == ClubRole.STAFF_MEMBER:
        role_label = "Staff Member (Legacy)"
        perms = []
    else:
        from app.permissions import get_permissions
        perms = [p.value for p in get_permissions(membership.role)]

    return MembershipInfo(
        membership_id=membership.id,
        club_id=membership.club_id,
        club_name=membership.club.name,
        club_slug=membership.club.slug,
        role=membership.role,
        role_label=role_label,
        custom_role_id=custom_role_id,
        custom_role_name=custom_role_name,
        permissions=perms,
        is_active=membership.is_active,
    )


class AuthService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.user_repo = UserRepository(db)
        self.membership_repo = ClubMembershipRepository(db)
        self.player_profile_repo = PlayerProfileRepository(db)

    async def _issue_session_tokens(self, user: User) -> tuple[str, str]:
        """Create a persistent per-device session and return bound (access_token, refresh_token)."""
        now = datetime.now(timezone.utc)
        settings = get_settings()
        tver = int(getattr(user, "token_version", 0) or 0)
        sid = uuid.uuid4()
        jti = uuid.uuid4().hex
        session_row = UserSession(
            id=sid,
            user_id=user.id,
            current_jti_hash=hash_opaque_token(jti),
            token_version=tver,
            expires_at=now + timedelta(days=settings.JWT_REFRESH_TOKEN_EXPIRE_DAYS),
            created_at=now,
        )
        self.db.add(session_row)
        await self.db.commit()

        user_id_str = str(user.id)
        access_tok = create_access_token(user_id_str, token_version=tver, session_id=str(sid))
        refresh_tok = create_refresh_token(
            user_id_str,
            token_version=tver,
            session_id=str(sid),
            jti=jti,
        )
        return access_tok, refresh_tok

    async def login_club(self, email: str, password: str) -> AuthResponse:
        """
        Authenticate a club staff user by email and password.
        Role is strictly determined by backend ClubMembership.
        Rejects non-staff users with 403 'You don't have access to Club Management.'
        Rejects disabled accounts with 403 'Your account has been disabled. Please contact the Club Owner.'
        """
        user = await self.user_repo.get_by_email(email)
        if not user or not verify_password(password, user.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        if not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account has been disabled. Please contact the Club Owner.",
            )

        all_memberships = await self.membership_repo.get_user_memberships(
            user.id, include_inactive=True
        )
        if not all_memberships:
            # Check if user has a pending or rejected club application
            from sqlalchemy import select
            from app.models.club_application import ClubApplication, ClubApplicationStatus

            app_result = await self.db.execute(
                select(ClubApplication)
                .where(
                    (ClubApplication.user_id == user.id)
                    | (ClubApplication.applicant_email == user.email.lower().strip())
                )
                .order_by(ClubApplication.created_at.desc())
            )
            latest_app = app_result.scalars().first()
            if latest_app:
                if latest_app.status == ClubApplicationStatus.PENDING:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail=(
                            f"Your club registration application for '{latest_app.club_name}' "
                            f"(Ref: {latest_app.reference_number}) is awaiting review by the platform team."
                        ),
                    )
                elif latest_app.status == ClubApplicationStatus.REJECTED:
                    reason_part = f" Reason: {latest_app.rejection_reason}" if latest_app.rejection_reason else ""
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail=(
                            f"Your club registration application for '{latest_app.club_name}' was not approved.{reason_part}"
                        ),
                    )

            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You don't have access to Club Management.",
            )

        active_memberships = [m for m in all_memberships if m.is_active]
        if not active_memberships:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account has been disabled. Please contact the Club Owner.",
            )

        user_resp = UserResponse.model_validate(user)
        membership_infos = [_build_membership_info(m) for m in active_memberships]
        access_tok, refresh_tok = await self._issue_session_tokens(user)
        return AuthResponse(
            access_token=access_tok,
            refresh_token=refresh_tok,
            token_type="bearer",
            user=user_resp,
            memberships=membership_infos,
        )

    async def login_player(self, email: str, password: str) -> AuthResponse:
        """
        Authenticate a player account by email and password.
        Player accounts enter the player portal and never get club management access.
        """
        user = await self.user_repo.get_by_email(email)
        if not user or not verify_password(password, user.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        if not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account has been disabled. Please contact the Club Owner.",
            )

        # Authoritative backend identity: Preserve active club memberships if user is a club owner or staff member
        memberships = await self.membership_repo.get_user_memberships(user.id)
        active_memberships = [m for m in memberships if m.is_active]
        user_resp = UserResponse.model_validate(user)
        membership_infos = [_build_membership_info(m) for m in active_memberships]
        access_tok, refresh_tok = await self._issue_session_tokens(user)

        return AuthResponse(
            access_token=access_tok,
            refresh_token=refresh_tok,
            token_type="bearer",
            user=user_resp,
            memberships=membership_infos,
        )

    async def login_platform(self, email: str, password: str) -> AuthResponse:
        """
        Authenticate a platform owner by email and password.
        Rejects any account whose email is not in PLATFORM_OWNER_EMAILS with 403.
        Platform owners operate platform-wide, not scoped to individual clubs.
        """
        user = await self.user_repo.get_by_email(email)
        if not user or not verify_password(password, user.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        if not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account has been disabled.",
            )

        settings = get_settings()
        platform_owners = [e.lower() for e in settings.PLATFORM_OWNER_EMAILS]
        if user.email.lower() not in platform_owners:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied. Your account is not authorized for platform administration.",
            )

        user_resp = UserResponse.model_validate(user)
        access_tok, refresh_tok = await self._issue_session_tokens(user)
        return AuthResponse(
            access_token=access_tok,
            refresh_token=refresh_tok,
            token_type="bearer",
            user=user_resp,
            memberships=[],  # Platform owner operates platform-wide, not tenant-scoped
        )

    async def register_player(
        self,
        email: str,
        password: str,
        full_name: str,
        *,
        first_name: str | None = None,
        last_name: str | None = None,
        display_name: str | None = None,
        phone_country_code: str | None = None,
        phone: str | None = None,
        gender: str | None = None,
        date_of_birth: Any = None,
        bio: str | None = None,
        play_style: str | None = None,
        preferred_format: str | None = None,
        dominant_hand: str | None = None,
        skill_rating: float | None = None,
    ) -> AuthResponse:
        """
        Self-register a new player account.
        Creates User + PlayerProfile with distinct identity fields and playing details.
        Enforces global email and E.164 mobile uniqueness across all accounts.
        """
        try:
            norm_email = normalize_email_address(email)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        assert norm_email is not None

        parsed_phone = None
        if phone and str(phone).strip():
            try:
                parsed_phone = parse_phone_components(
                    phone,
                    country_code=phone_country_code,
                    default_region=None,
                )
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=str(exc),
                ) from exc

        existing = await self.user_repo.get_by_email(norm_email)
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=DUPLICATE_EMAIL_MESSAGE,
            )

        if parsed_phone:
            existing_phone = await self.user_repo.get_by_phone_e164(parsed_phone.e164)
            if existing_phone:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=DUPLICATE_PHONE_MESSAGE,
                )

        clean_first = first_name.strip() if first_name and first_name.strip() else None
        clean_last = last_name.strip() if last_name and last_name.strip() else None
        resolved_full = (full_name or "").strip() or " ".join([p for p in (clean_first, clean_last) if p]).strip()

        hashed = hash_password(password)
        try:
            user = await self.user_repo.create(
                email=norm_email,
                hashed_password=hashed,
                full_name=resolved_full,
                phone_e164=parsed_phone.e164 if parsed_phone else None,
                phone_country_code=parsed_phone.country_code if parsed_phone else None,
                phone_subscriber_number=parsed_phone.subscriber_number if parsed_phone else None,
                email_verified=False,
                phone_verified=False,
                is_verified=False,
                is_registered_account=True,
                registration_source="player_registration",
            )
            await self.player_profile_repo.create(
                user_id=user.id,
                display_name=display_name.strip() if display_name and display_name.strip() else None,
                first_name=clean_first,
                last_name=clean_last,
                phone_country_code=parsed_phone.country_code if parsed_phone else phone_country_code,
                phone=parsed_phone.e164 if parsed_phone else None,
                date_of_birth=date_of_birth,
                gender=gender,
                bio=bio,
                play_style=play_style,
                preferred_format=preferred_format,
                dominant_hand=dominant_hand,
                skill_rating=skill_rating,
            )
            await self.db.commit()
            await self.db.refresh(user)
        except IntegrityError as exc:
            await self.db.rollback()
            raise_friendly_identity_conflict(exc)

        # Record initial legal document acceptances for registered player
        try:
            from app.schemas.legal_and_help import LegalAcceptanceCreateRequest
            from app.services.legal_and_help_service import LegalAndHelpService
            legal_svc = LegalAndHelpService(self.db)
            await legal_svc.record_acceptance(
                user=user,
                payload=LegalAcceptanceCreateRequest(
                    document_type="player_terms",
                    source="player_registration",
                ),
                auto_seed=False,
            )
            await legal_svc.record_acceptance(
                user=user,
                payload=LegalAcceptanceCreateRequest(
                    document_type="privacy_policy",
                    source="player_registration",
                ),
                auto_seed=False,
            )
        except Exception as exc:
            import logging
            logging.getLogger(__name__).warning("Could not auto-record player registration legal acceptances: %s", exc)

        try:
            from app.core.events import EventType, dispatch_event_background
            dispatch_event_background(
                event_type=EventType.USER_REGISTERED,
                data={"user_id": user.id, "registration_source": "player_registration"},
                user_id=user.id,
            )
        except Exception:
            pass

        user_resp = UserResponse.model_validate(user)
        access_tok, refresh_tok = await self._issue_session_tokens(user)
        return AuthResponse(
            access_token=access_tok,
            refresh_token=refresh_tok,
            token_type="bearer",
            user=user_resp,
            memberships=[],
        )

    async def login(self, email: str, password: str) -> AuthResponse:
        """
        Authenticate a user by email and password.
        Returns tokens + user info + club memberships.
        The client NEVER provides a role — backend is authoritative.
        """
        user = await self.user_repo.get_by_email(email)
        if not user or not verify_password(password, user.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password",
                headers={"WWW-Authenticate": "Bearer"},
            )

        if not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Account is disabled",
            )

        memberships = await self.membership_repo.get_user_memberships(user.id)
        user_resp = UserResponse.model_validate(user)
        membership_infos = [_build_membership_info(m) for m in memberships]
        access_tok, refresh_tok = await self._issue_session_tokens(user)

        return AuthResponse(
            access_token=access_tok,
            refresh_token=refresh_tok,
            token_type="bearer",
            user=user_resp,
            memberships=membership_infos,
        )

    async def refresh_access_token(self, refresh_token: str) -> TokenRefreshResponse:
        """
        Atomically rotate a single-use refresh token and issue a fresh access/refresh pair.
        Prevents concurrent or replay reuse of previous refresh tokens via conditional DB update.
        """
        from jose import JWTError
        try:
            user_id, token_ver, sid, old_jti = decode_refresh_token_claims(refresh_token)
        except JWTError:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired refresh token",
                headers={"WWW-Authenticate": "Bearer"},
            )

        user_uuid = uuid.UUID(user_id)
        user = await self.user_repo.get_by_id(user_uuid)
        if not user or not user.is_active or not is_token_version_valid(user, token_ver):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="User not found, inactive, or session revoked",
                headers={"WWW-Authenticate": "Bearer"},
            )

        now = datetime.now(timezone.utc)
        settings = get_settings()
        tver = int(getattr(user, "token_version", 0) or 0)
        new_exp = now + timedelta(days=settings.JWT_REFRESH_TOKEN_EXPIRE_DAYS)
        new_jti = uuid.uuid4().hex
        new_jti_hash = hash_opaque_token(new_jti)

        if sid:
            if not old_jti:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid session refresh token",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            try:
                sid_uuid = uuid.UUID(sid)
            except Exception:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid session identifier",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            old_jti_hash = hash_opaque_token(old_jti)
            upd = (
                update(UserSession)
                .where(
                    UserSession.id == sid_uuid,
                    UserSession.user_id == user_uuid,
                    UserSession.current_jti_hash == old_jti_hash,
                    UserSession.revoked_at.is_(None),
                    UserSession.expires_at > now,
                )
                .values(
                    current_jti_hash=new_jti_hash,
                    token_version=tver,
                    last_refreshed_at=now,
                    expires_at=new_exp,
                )
            )
            res = await self.db.execute(upd)
            if int(res.rowcount or 0) != 1:
                await self.db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Refresh token has expired, been rotated, or was revoked",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            await self.db.commit()
            target_sid_str = str(sid_uuid)
        else:
            # Legacy or direct-helper refresh token without session ID: enforce one-time JTI use
            jti_key = old_jti or refresh_token
            consumed = ConsumedRefreshToken(
                jti_hash=hash_opaque_token(jti_key),
                user_id=user_uuid,
                expires_at=new_exp,
                consumed_at=now,
            )
            try:
                self.db.add(consumed)
                await self.db.flush()
            except IntegrityError:
                await self.db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Refresh token has already been used",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            new_sid = uuid.uuid4()
            self.db.add(
                UserSession(
                    id=new_sid,
                    user_id=user_uuid,
                    current_jti_hash=new_jti_hash,
                    token_version=tver,
                    expires_at=new_exp,
                    last_refreshed_at=now,
                    created_at=now,
                )
            )
            await self.db.commit()
            target_sid_str = str(new_sid)

        return TokenRefreshResponse(
            access_token=create_access_token(user_id, token_version=tver, session_id=target_sid_str),
            refresh_token=create_refresh_token(
                user_id, token_version=tver, session_id=target_sid_str, jti=new_jti
            ),
            token_type="bearer",
        )

    async def get_current_user_profile(self, user_id: str) -> AuthResponse:
        """Return current user's full profile with memberships."""
        from uuid import UUID
        user = await self.user_repo.get_by_id(UUID(user_id))
        if not user:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="User not found",
            )
        memberships = await self.membership_repo.get_user_memberships(user.id)
        return AuthResponse(
            access_token="",  # Not returned in profile — only on login/refresh
            refresh_token="",
            token_type="bearer",
            user=UserResponse.model_validate(user),
            memberships=[_build_membership_info(m) for m in memberships],
        )

    async def change_password(
        self, user_id: str, current_password: str, new_password: str
    ) -> None:
        """Update authenticated user's password after verifying existing password."""
        from uuid import UUID
        user = await self.user_repo.get_by_id(UUID(user_id))
        if not user:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="User not found",
            )
        if not verify_password(current_password, user.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Current password does not match our records.",
            )
        user.hashed_password = hash_password(new_password)
        user.token_version = int(getattr(user, "token_version", 0) or 0) + 1
        now = datetime.now(timezone.utc)
        await self.db.execute(
            update(UserSession)
            .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await self.db.commit()

    async def logout(
        self,
        user_id: str,
        *,
        session_id: str | None = None,
        refresh_token: str | None = None,
    ) -> None:
        """
        Revoke only the current session so other active devices stay signed in.
        If the caller authenticated with a legacy stateless token lacking a session ID,
        revokes all tokens safely via token_version increment.
        """
        user_uuid = uuid.UUID(user_id)
        now = datetime.now(timezone.utc)
        target_sid = session_id

        if not target_sid and refresh_token:
            try:
                rt_uid, _, rt_sid, rt_jti = decode_refresh_token_claims(refresh_token)
                if rt_uid == user_id:
                    if rt_sid:
                        target_sid = rt_sid
                    elif rt_jti:
                        self.db.add(
                            ConsumedRefreshToken(
                                jti_hash=hash_opaque_token(rt_jti),
                                user_id=user_uuid,
                                expires_at=now + timedelta(days=30),
                                consumed_at=now,
                            )
                        )
            except Exception:
                pass

        if target_sid:
            try:
                sid_uuid = uuid.UUID(target_sid)
                await self.db.execute(
                    update(UserSession)
                    .where(
                        UserSession.id == sid_uuid,
                        UserSession.user_id == user_uuid,
                        UserSession.revoked_at.is_(None),
                    )
                    .values(revoked_at=now)
                )
                await self.db.commit()
                return
            except Exception:
                await self.db.rollback()

        user = await self.user_repo.get_by_id(user_uuid)
        if user:
            user.token_version = int(getattr(user, "token_version", 0) or 0) + 1
            await self.db.commit()

    async def logout_all_sessions(self, user_id: str) -> None:
        """Invalidate EVERY active session and access/refresh token across all devices."""
        user_uuid = uuid.UUID(user_id)
        user = await self.user_repo.get_by_id(user_uuid)
        if not user:
            return
        now = datetime.now(timezone.utc)
        user.token_version = int(getattr(user, "token_version", 0) or 0) + 1
        await self.db.execute(
            update(UserSession)
            .where(UserSession.user_id == user_uuid, UserSession.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await self.db.commit()

    async def create_ws_ticket(self, user: User, *, ttl_seconds: int = 45) -> dict[str, Any]:
        """Issue a cryptographically random, single-use WebSocket ticket bound to user & session."""
        now = datetime.now(timezone.utc)
        raw_ticket = secrets.token_urlsafe(32)
        raw_sid = getattr(user, "_current_session_id", None)
        sid_uuid: uuid.UUID | None = None
        if raw_sid:
            try:
                sid_uuid = uuid.UUID(str(raw_sid))
            except Exception:
                sid_uuid = None

        row = WebSocketTicket(
            ticket_hash=hash_opaque_token(raw_ticket),
            user_id=user.id,
            session_id=sid_uuid,
            token_version=int(getattr(user, "token_version", 0) or 0),
            expires_at=now + timedelta(seconds=ttl_seconds),
            created_at=now,
        )
        self.db.add(row)
        await self.db.commit()
        return {"ticket": raw_ticket, "expires_in_seconds": ttl_seconds}
