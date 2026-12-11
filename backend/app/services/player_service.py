"""
Player service — business logic for player profile and club player memberships.
Ensures tenant isolation, validation, and complete separation from staff roles.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal
import logging
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from sqlalchemy import and_, func, or_, select

from app.core.identity import DUPLICATE_PHONE_MESSAGE, raise_friendly_identity_conflict
from app.core.phone import parse_phone_components
from sqlalchemy.orm import selectinload

from app.models.club import Club

from app.models.booking import Booking, BookingStatus, BookingType
from app.models.club_membership import ClubMembership
from app.models.club_player_membership import (
    ClubPlayerMembership,
    PlayerMembershipStatus,
)
from app.models.membership import MemberSubscription, SubscriptionStatus
from app.models.payment import Payment, PaymentStatus
from app.models.user import User
from app.models.event import Event, EventRegistration, EventRegistrationStatus, EventStatus, EventVisibility
from app.models.player_profile import PlayerProfile
from app.models.tournament import Tournament, TournamentFormat, TournamentStatus, TournamentVisibility
from app.models.tournament_registration import RegistrationStatus, TournamentRegistration
from app.models.league import League, LeagueStatus
from app.models.competition import Team, TeamMember
from app.models.lesson import (
    Lesson,
    LessonRegistration,
    LessonRegistrationStatus,
    LessonStatus,
    LessonType,
)
from app.repositories.club_player_membership_repository import (
    ClubPlayerMembershipRepository,
)
from app.repositories.club_repository import ClubRepository
from app.repositories.player_profile_repository import PlayerProfileRepository
from app.repositories.user_repository import UserRepository
from app.schemas.club_player_membership import (
    ClubPlayerMembershipResponse,
    CreateClubPlayerMembershipRequest,
    PlayerClubMembershipDetailResponse,
    PlayerClubResponse,
    UpdateClubPlayerMembershipRequest,
)
from app.models.booking import Booking, BookingStatus
from app.models.court import Court
from app.schemas.player_activity import (
    PlayerActivityItem,
    PlayerBookingItem,
    PlayerBookingsResponse,
    UpcomingActivitiesResponse,
    UpcomingActivityItem,
)
from app.schemas.player_profile import (
    PlayerProfileCreate,
    PlayerProfileResponse,
    PlayerProfileUpdate,
    calculate_age_from_dob,
)
from app.core.events import EventType, dispatch_event
from app.services.notification_service import NotificationService


def _build_club_player_response(
    m: ClubPlayerMembership,
    sub: MemberSubscription | None = None,
) -> ClubPlayerMembershipResponse:
    profile_img: str | None = None
    if m.user and getattr(m.user, "player_profile", None):
        profile_img = m.user.player_profile.profile_image_url

    is_sub = False
    is_paid = False
    sub_status: str | None = None
    sub_id: UUID | None = None
    plan_name: str | None = None
    plan_price: Decimal | None = None

    if sub:
        eff_status = (
            sub.effective_status.value
            if hasattr(sub.effective_status, "value")
            else str(sub.effective_status)
        )
        is_sub = eff_status in ("active", "scheduled")
        sub_status = eff_status
        sub_id = sub.id
        if getattr(sub, "plan", None):
            plan_name = sub.plan.name
            if sub.plan.price is not None:
                plan_price = Decimal(str(sub.plan.price))
        # Paid membership requires an active/scheduled subscription to a paid plan (price > 0)
        is_paid = is_sub and (plan_price is None or plan_price > Decimal("0.00"))

    eff_status_enum = m.status
    if is_sub and eff_status_enum == PlayerMembershipStatus.INACTIVE:
        eff_status_enum = PlayerMembershipStatus.ACTIVE

    return ClubPlayerMembershipResponse(
        id=m.id,
        user_id=m.user_id,
        club_id=m.club_id,
        user_email=m.user.email if m.user else "",
        user_full_name=m.user.full_name if m.user else None,
        profile_image_url=profile_img,
        membership_number=m.membership_number,
        status=eff_status_enum,
        status_label=eff_status_enum.display_label,
        joined_at=m.joined_at,
        expires_at=m.expires_at,
        created_at=m.created_at,
        updated_at=m.updated_at,
        is_subscriber=is_sub,
        is_paid_member=is_paid,
        subscription_status=sub_status,
        subscription_id=sub_id,
        plan_name=plan_name,
        plan_price=plan_price,
    )


def _build_player_club_response(m: ClubPlayerMembership, club: Club) -> PlayerClubResponse:
    return PlayerClubResponse(
        club_id=club.id,
        club_name=club.name,
        club_slug=club.slug,
        logo_url=club.logo_url,
        short_description=club.short_description,
        description=club.description,
        address_line1=club.address_line1,
        address_line2=club.address_line2,
        city=club.city,
        state=club.state,
        postal_code=club.postal_code,
        country=club.country,
        contact_email=club.contact_email,
        contact_phone=club.contact_phone,
        website=club.website,
        operating_days=club.operating_days,
        opening_time=club.opening_time,
        closing_time=club.closing_time,
        timezone=club.timezone,
        facilities_summary=club.facilities_summary,
        established_year=club.established_year,
        membership_id=m.id,
        membership_number=m.membership_number,
        status=m.status,
        joined_at=m.joined_at,
        expires_at=m.expires_at,
    )


class PlayerService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.profile_repo = PlayerProfileRepository(db)
        self.player_membership_repo = ClubPlayerMembershipRepository(db)
        self.club_repo = ClubRepository(db)
        self.user_repo = UserRepository(db)

    @staticmethod
    def _build_profile_response(profile: PlayerProfile, user: User | None) -> PlayerProfileResponse:
        full_name = (
            user.full_name.strip()
            if user and user.full_name and user.full_name.strip()
            else (
                " ".join([p for p in (profile.first_name, profile.last_name) if p]).strip() or None
            )
        )
        dob = profile.date_of_birth
        has_personal = bool(
            profile.display_name
            and profile.first_name
            and profile.last_name
            and full_name
            and profile.phone
            and profile.gender
            and dob is not None
        )
        has_playing = bool(
            profile.play_style
            and profile.preferred_format
            and profile.dominant_hand
            and profile.skill_rating is not None
        )
        return PlayerProfileResponse(
            id=profile.id,
            user_id=profile.user_id,
            display_name=profile.display_name,
            first_name=profile.first_name,
            last_name=profile.last_name,
            full_name=full_name,
            email=user.email if user else None,
            phone_country_code=profile.phone_country_code,
            phone=profile.phone,
            date_of_birth=dob,
            age=calculate_age_from_dob(dob),
            gender=profile.gender,
            profile_image_url=profile.profile_image_url,
            bio=profile.bio,
            play_style=profile.play_style,
            preferred_format=profile.preferred_format,
            dominant_hand=profile.dominant_hand,
            skill_rating=float(profile.skill_rating) if profile.skill_rating is not None else None,
            personal_info_saved=has_personal,
            playing_details_saved=has_playing,
            created_at=profile.created_at,
            updated_at=profile.updated_at,
        )

    # ─── Player Profile ──────────────────────────────────────────────────────────

    async def get_profile(self, user_id: UUID) -> PlayerProfileResponse:
        """
        Return the authenticated user's profile.
        If no PlayerProfile row exists yet for a user who submitted a club application
        (e.g. a club owner whose personal details were captured during club registration),
        create and return the hydrated PlayerProfile without duplicating owner records.
        """
        profile = await self.profile_repo.get_by_user_id(user_id)
        user = await self.user_repo.get_by_id(user_id)
        if not profile:
            from app.repositories.club_application_repository import ClubApplicationRepository

            app_repo = ClubApplicationRepository(self.db)
            apps = await app_repo.get_by_user_id(user_id)
            if not apps and user and user.email:
                apps = await app_repo.get_by_email(user.email)

            if apps:
                app = apps[0]
                clean_name = (
                    app.applicant_name
                    or (user.full_name if user else None)
                    or ""
                ).strip()
                parts = clean_name.split(None, 1) if clean_name else []
                first_name = parts[0] if parts else None
                last_name = parts[1].strip() if len(parts) > 1 and parts[1].strip() else None
                profile = await self.profile_repo.create(
                    user_id=user_id,
                    display_name=clean_name or "Club Owner",
                    first_name=first_name,
                    last_name=last_name,
                    phone=app.applicant_phone,
                    gender=getattr(app, "applicant_gender", None),
                )
                await self.db.commit()
                await self.db.refresh(profile)
            else:
                from app.models.club_membership import ClubMembership

                staff_stmt = select(ClubMembership).where(
                    ClubMembership.user_id == user_id,
                    ClubMembership.is_active == True,
                )
                staff_mem = (await self.db.execute(staff_stmt)).scalars().first()
                if staff_mem and user:
                    clean_name = (user.full_name or "").strip()
                    parts = clean_name.split(None, 1) if clean_name else []
                    first_name = parts[0] if parts else None
                    last_name = parts[1].strip() if len(parts) > 1 and parts[1].strip() else None
                    profile = await self.profile_repo.create(
                        user_id=user_id,
                        display_name=clean_name or "Club Staff",
                        first_name=first_name,
                        last_name=last_name,
                    )
                    await self.db.commit()
                    await self.db.refresh(profile)
                else:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Player profile not found",
                    )
        return self._build_profile_response(profile, user)

    async def create_profile(
        self, user_id: UUID, payload: PlayerProfileCreate
    ) -> PlayerProfileResponse:
        """Create player profile for the authenticated user."""
        existing = await self.profile_repo.get_by_user_id(user_id)
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Player profile already exists for this user",
            )

        user = await self.user_repo.get_by_id(user_id)
        parsed_phone = None
        if payload.phone and payload.phone.strip():
            parsed_phone = parse_phone_components(
                payload.phone,
                country_code=payload.phone_country_code,
                default_region="US" if (not payload.phone_country_code and payload.phone.strip().startswith("(")) else None,
            )
            if parsed_phone:
                owner = await self.user_repo.get_by_phone_e164(
                    parsed_phone.e164, exclude_user_id=user_id
                )
                if owner:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=DUPLICATE_PHONE_MESSAGE,
                    )

        if user and (payload.full_name or payload.first_name or payload.last_name):
            name_parts = [p for p in (payload.first_name, payload.last_name) if p]
            if payload.full_name:
                user.full_name = payload.full_name.strip()
            elif name_parts:
                user.full_name = " ".join(name_parts)

        if user and parsed_phone:
            if user.phone_e164 != parsed_phone.e164:
                user.phone_e164 = parsed_phone.e164
                user.phone_country_code = parsed_phone.country_code
                user.phone_subscriber_number = parsed_phone.subscriber_number
                user.phone_verified = False
                user.phone_verified_at = None

        try:
            profile = await self.profile_repo.create(
                user_id=user_id,
                display_name=payload.display_name,
                first_name=payload.first_name,
                last_name=payload.last_name,
                phone_country_code=parsed_phone.country_code if parsed_phone else payload.phone_country_code,
                phone=parsed_phone.e164 if parsed_phone else payload.phone,
                date_of_birth=payload.date_of_birth,
                gender=payload.gender,
                profile_image_url=payload.profile_image_url,
                bio=payload.bio,
                play_style=payload.play_style,
                preferred_format=payload.preferred_format,
                dominant_hand=payload.dominant_hand,
                skill_rating=payload.skill_rating,
            )
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise_friendly_identity_conflict(exc)
        if user:
            await self.db.refresh(user)
        return self._build_profile_response(profile, user)

    async def update_profile(
        self, user_id: UUID, payload: PlayerProfileUpdate
    ) -> PlayerProfileResponse:
        """Update authenticated user's player profile with authoritative persistence."""
        profile = await self.profile_repo.get_by_user_id(user_id)
        user = await self.user_repo.get_by_id(user_id)
        fields_set = payload.model_fields_set
        clear_fields: set[str] = set()
        for f in (
            "display_name",
            "first_name",
            "last_name",
            "phone_country_code",
            "phone",
            "date_of_birth",
            "gender",
            "profile_image_url",
            "bio",
            "play_style",
            "preferred_format",
            "dominant_hand",
            "skill_rating",
        ):
            if f in fields_set and getattr(payload, f) is None:
                clear_fields.add(f)

        parsed_phone = None
        if payload.phone and payload.phone.strip():
            parsed_phone = parse_phone_components(
                payload.phone,
                country_code=payload.phone_country_code,
                default_region="US" if (not payload.phone_country_code and payload.phone.strip().startswith("(")) else None,
            )
            if parsed_phone:
                owner = await self.user_repo.get_by_phone_e164(
                    parsed_phone.e164, exclude_user_id=user_id
                )
                if owner:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=DUPLICATE_PHONE_MESSAGE,
                    )

        if user:
            if "phone" in clear_fields:
                user.phone_e164 = None
                user.phone_country_code = None
                user.phone_subscriber_number = None
                user.phone_verified = False
                user.phone_verified_at = None
                user.is_verified = bool(user.email_verified)
            elif parsed_phone and user.phone_e164 != parsed_phone.e164:
                user.phone_e164 = parsed_phone.e164
                user.phone_country_code = parsed_phone.country_code
                user.phone_subscriber_number = parsed_phone.subscriber_number
                user.phone_verified = False
                user.phone_verified_at = None
                user.is_verified = bool(user.email_verified)

        try:
            if not profile:
                profile = await self.profile_repo.create(
                    user_id=user_id,
                    display_name=payload.display_name,
                    first_name=payload.first_name,
                    last_name=payload.last_name,
                    phone_country_code=parsed_phone.country_code if parsed_phone else payload.phone_country_code,
                    phone=parsed_phone.e164 if parsed_phone else payload.phone,
                    date_of_birth=payload.date_of_birth,
                    gender=payload.gender,
                    profile_image_url=payload.profile_image_url,
                    bio=payload.bio,
                    play_style=payload.play_style,
                    preferred_format=payload.preferred_format,
                    dominant_hand=payload.dominant_hand,
                    skill_rating=payload.skill_rating,
                )
                await self.db.commit()
                await self.db.refresh(profile)
                updated = profile
            else:
                updated = await self.profile_repo.update(
                    profile=profile,
                    display_name=payload.display_name,
                    first_name=payload.first_name,
                    last_name=payload.last_name,
                    phone_country_code=parsed_phone.country_code if parsed_phone else payload.phone_country_code,
                    phone=parsed_phone.e164 if parsed_phone else payload.phone,
                    date_of_birth=payload.date_of_birth,
                    gender=payload.gender,
                    profile_image_url=payload.profile_image_url,
                    bio=payload.bio,
                    play_style=payload.play_style,
                    preferred_format=payload.preferred_format,
                    dominant_hand=payload.dominant_hand,
                    skill_rating=payload.skill_rating,
                    clear_fields=clear_fields,
                )
                await self.db.commit()
                await self.db.refresh(updated)
        except IntegrityError as exc:
            await self.db.rollback()
            raise_friendly_identity_conflict(exc)

        # Synchronize User.full_name ONLY when full_name/first_name/last_name changed (NEVER overwrite full_name with display_name!)
        if user and (fields_set & {"full_name", "first_name", "last_name"}):
            try:
                if "full_name" in fields_set and payload.full_name:
                    user.full_name = payload.full_name.strip()
                else:
                    name_parts = [p for p in (updated.first_name, updated.last_name) if p]
                    if name_parts:
                        user.full_name = " ".join(name_parts)
                await self.db.commit()
                await self.db.refresh(user)
                await self.db.refresh(updated)
            except Exception as exc:
                logging.getLogger(__name__).warning("Upcoming activities reconciliation skipped: %s", exc)
                try:
                    await self.db.rollback()
                except Exception:
                    pass

        resp = self._build_profile_response(updated, user)

        # Dispatch real-time profile update to user and all associated clubs (staff & player)
        try:
            from app.repositories.club_membership_repository import ClubMembershipRepository

            player_memberships = await self.player_membership_repo.get_user_player_memberships(user_id)
            staff_memberships = await ClubMembershipRepository(self.db).get_user_memberships(user_id)
            club_ids = {m.club_id for m in player_memberships} | {m.club_id for m in staff_memberships}

            profile_data = {
                "user_id": str(user_id),
                "display_name": updated.display_name,
                "first_name": updated.first_name,
                "last_name": updated.last_name,
                "full_name": resp.full_name,
                "profile_image_url": updated.profile_image_url,
                "phone_country_code": updated.phone_country_code,
                "phone": updated.phone,
                "date_of_birth": updated.date_of_birth.isoformat() if updated.date_of_birth else None,
                "age": resp.age,
                "gender": updated.gender,
                "play_style": updated.play_style,
                "preferred_format": updated.preferred_format,
                "dominant_hand": updated.dominant_hand,
                "skill_rating": resp.skill_rating,
            }
            await dispatch_event(
                event_type=EventType.PLAYER_PROFILE_UPDATED,
                data=profile_data,
                user_id=user_id,
            )
            for cid in club_ids:
                await dispatch_event(
                    event_type=EventType.PLAYER_PROFILE_UPDATED,
                    data=profile_data,
                    club_id=cid,
                )
        except Exception:
            pass

        return resp

    # ─── Player's Own Club Memberships ──────────────────────────────────────────

    async def list_player_clubs(self, user_id: UUID) -> list[PlayerClubResponse]:
        """Return clubs where the authenticated user has a player membership."""
        memberships = await self.player_membership_repo.get_user_player_memberships(
            user_id
        )
        return [
            PlayerClubResponse(
                club_id=m.club.id,
                club_name=m.club.name,
                club_slug=m.club.slug,
                logo_url=m.club.logo_url,
                short_description=m.club.short_description,
                description=m.club.description,
                address_line1=m.club.address_line1,
                address_line2=m.club.address_line2,
                city=m.club.city,
                state=m.club.state,
                postal_code=m.club.postal_code,
                country=m.club.country,
                contact_email=m.club.contact_email,
                contact_phone=m.club.contact_phone,
                website=m.club.website,
                operating_days=m.club.operating_days,
                opening_time=m.club.opening_time,
                closing_time=m.club.closing_time,
                timezone=m.club.timezone,
                facilities_summary=m.club.facilities_summary,
                established_year=m.club.established_year,
                membership_id=m.id,
                membership_number=m.membership_number,
                status=m.status,
                joined_at=m.joined_at,
                expires_at=m.expires_at,
            )
            for m in memberships
        ]

    async def get_player_club_membership(
        self, user_id: UUID, club_id: UUID
    ) -> PlayerClubMembershipDetailResponse:
        """Return the authenticated user's player membership in a specific club."""
        membership = await self.player_membership_repo.get_by_user_and_club(
            user_id=user_id, club_id=club_id
        )
        if not membership:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Player membership not found in this club",
            )

        return PlayerClubMembershipDetailResponse(
            id=membership.id,
            user_id=membership.user_id,
            club_id=membership.club_id,
            club_name=membership.club.name,
            logo_url=membership.club.logo_url,
            short_description=membership.club.short_description,
            description=membership.club.description,
            address_line1=membership.club.address_line1,
            address_line2=membership.club.address_line2,
            city=membership.club.city,
            state=membership.club.state,
            postal_code=membership.club.postal_code,
            country=membership.club.country,
            contact_email=membership.club.contact_email,
            contact_phone=membership.club.contact_phone,
            website=membership.club.website,
            operating_days=membership.club.operating_days,
            opening_time=membership.club.opening_time,
            closing_time=membership.club.closing_time,
            timezone=membership.club.timezone,
            facilities_summary=membership.club.facilities_summary,
            established_year=membership.club.established_year,
            membership_number=membership.membership_number,
            status=membership.status,
            joined_at=membership.joined_at,
            expires_at=membership.expires_at,
            created_at=membership.created_at,
            updated_at=membership.updated_at,
        )

    async def join_club(
        self,
        user_id: UUID,
        club_id: UUID,
        accepted_policy_version_ids: list[UUID] | None = None,
    ) -> PlayerClubResponse:
        """
        Player joins a club directly.
        Automatically activates ordinary player club membership without manual staff approval.
        """
        club = await self.club_repo.get_by_id(club_id)
        if not club or not club.is_active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found or inactive",
            )

        if not getattr(club, "allows_free_join", True):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This club does not permit free joining. Please choose a membership plan.",
            )

        from app.services.club_policy_service import ClubPolicyService
        await ClubPolicyService(self.db).verify_mandatory_policies_accepted(
            club_id=club_id,
            user_id=user_id,
            activity="membership",
            accepted_policy_version_ids=accepted_policy_version_ids,
        )

        now = datetime.now(timezone.utc)
        existing = await self.player_membership_repo.get_by_user_and_club(user_id, club_id)
        if existing:
            if existing.status == PlayerMembershipStatus.SUSPENDED:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Your membership at this club is suspended. Please contact club staff.",
                )
            existing_exp = (
                existing.expires_at.replace(tzinfo=timezone.utc)
                if (existing.expires_at and existing.expires_at.tzinfo is None)
                else existing.expires_at
            )
            is_existing_expired = existing_exp is not None and existing_exp < now
            if existing.status == PlayerMembershipStatus.ACTIVE and not is_existing_expired:
                return _build_player_club_response(existing, club)
            # Reactivate membership if it was inactive or expired
            updated = await self.player_membership_repo.update(
                existing,
                status=PlayerMembershipStatus.ACTIVE,
                joined_at=now,
                clear_expires_at=True,
            )
            membership = updated
        else:
            membership = await self.player_membership_repo.create(
                user_id=user_id,
                club_id=club_id,
                status=PlayerMembershipStatus.ACTIVE,
                joined_at=now,
            )

        # If any pending membership request exists for this user and club, mark it approved
        from app.models.club_membership_request import ClubMembershipRequest, MembershipRequestStatus
        stmt = select(ClubMembershipRequest).where(
            ClubMembershipRequest.club_id == club_id,
            ClubMembershipRequest.user_id == user_id,
            ClubMembershipRequest.status == MembershipRequestStatus.PENDING,
        )
        pending_reqs = (await self.db.execute(stmt)).scalars().all()
        for pr in pending_reqs:
            pr.status = MembershipRequestStatus.APPROVED
            pr.reviewed_at = now
            pr.updated_at = now

        if accepted_policy_version_ids:
            from app.services.club_policy_service import ClubPolicyService
            await ClubPolicyService(self.db).enforce_and_record_transaction_acceptances(
                club_id=club_id,
                user_id=user_id,
                activity="membership",
                accepted_policy_version_ids=accepted_policy_version_ids,
                transaction_type="club_join",
                transaction_id=membership.id,
                transaction_reference=club.name,
                commit=False,
            )

        await self.db.commit()

        try:
            await dispatch_event(
                event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                data={
                    "membership_id": str(membership.id),
                    "club_id": str(club_id),
                    "user_id": str(user_id),
                    "status": membership.status.value,
                },
                club_id=club_id,
                user_id=user_id,
            )
            notif_svc = NotificationService(self.db)
            await notif_svc.create_notification(
                user_id=user_id,
                club_id=club_id,
                category="membership",
                title=f"Welcome to {club.name}!",
                message=f"You have joined {club.name}. Your player membership is now active.",
                data={"club_id": str(club_id), "membership_id": str(membership.id)},
            )
            user_obj = await self.user_repo.get_by_id(user_id)
            user_name = user_obj.full_name or user_obj.email if user_obj else "A new player"
            await notif_svc.notify_club_staff(
                club_id=club_id,
                category="membership",
                title="New Club Member",
                message=f"{user_name} joined {club.name}.",
                data={"club_id": str(club_id), "user_id": str(user_id)},
            )
            await self.db.commit()
        except Exception:
            pass

        return _build_player_club_response(membership, club)

    # ─── Club-Side Player Administration ────────────────────────────────────────

    async def list_club_player_memberships(
        self, club_id: UUID, membership_type: str | None = None
    ) -> list[ClubPlayerMembershipResponse]:
        """List all player memberships for a club, strictly excluding club staff and unconfirmed checkouts."""
        memberships = await self.player_membership_repo.get_club_player_memberships(
            club_id
        )
        # Fetch staff user IDs for this club to enforce strict separation
        staff_stmt = select(ClubMembership.user_id).where(ClubMembership.club_id == club_id)
        staff_res = await self.db.execute(staff_stmt)
        staff_user_ids = set(staff_res.scalars().all())

        # Reconcile any due verified scheduled subscriptions & expired ones first
        from app.services.member_subscription_service import MemberSubscriptionService
        await MemberSubscriptionService(self.db).reconcile_due_and_expired_subscriptions(
            club_id=club_id, commit=True
        )

        # Fetch active and scheduled subscriptions for this club to identify subscribers
        sub_stmt = (
            select(MemberSubscription)
            .options(
                selectinload(MemberSubscription.plan),
                selectinload(MemberSubscription.payments),
                selectinload(MemberSubscription.player_membership)
                .selectinload(ClubPlayerMembership.user)
                .selectinload(User.player_profile),
            )
            .where(
                MemberSubscription.club_id == club_id,
                MemberSubscription.status.in_([
                    SubscriptionStatus.ACTIVE,
                    SubscriptionStatus.SCHEDULED,
                ]),
            )
        )
        sub_res = await self.db.execute(sub_stmt)
        active_subs = list(sub_res.scalars().all())

        # Determine valid active or scheduled subscriptions using effective_status,
        # excluding subscriptions whose checkout payment is still pending/failed/cancelled.
        valid_subs: list[MemberSubscription] = []
        for s in active_subs:
            eff_s = s.effective_status if hasattr(s, "effective_status") else s.status
            if eff_s not in (SubscriptionStatus.ACTIVE, SubscriptionStatus.SCHEDULED):
                continue
            pmts = list(getattr(s, "payments", None) or [])
            has_succeeded_pmt = any(
                p.status in (PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED)
                for p in pmts
            )
            has_unpaid_pmt = any(
                p.status in (
                    PaymentStatus.PENDING,
                    PaymentStatus.PROCESSING,
                    PaymentStatus.FAILED,
                    PaymentStatus.CANCELLED,
                )
                for p in pmts
            )
            if has_unpaid_pmt and not has_succeeded_pmt:
                continue
            valid_subs.append(s)

        # Sort so paid (>0) and active subscriptions take precedence if multiple exist
        def _sub_priority(s: MemberSubscription) -> tuple[int, int]:
            p_price = Decimal(str(s.plan.price)) if (getattr(s, "plan", None) and s.plan.price is not None) else Decimal("0.00")
            eff_s = s.effective_status if hasattr(s, "effective_status") else s.status
            return (1 if p_price > Decimal("0.00") else 0, 1 if eff_s == SubscriptionStatus.ACTIVE else 0)

        valid_subs.sort(key=_sub_priority)

        sub_by_pm_id: dict[UUID, MemberSubscription] = {}
        sub_by_user_id: dict[UUID, MemberSubscription] = {}
        for s in valid_subs:
            if s.player_membership_id:
                sub_by_pm_id[s.player_membership_id] = s
            if s.player_membership and s.player_membership.user_id:
                sub_by_user_id[s.player_membership.user_id] = s

        # Include all legitimate club player memberships:
        # Exclude staff accounts, inactive/expired memberships, and unconfirmed paid checkouts
        # EXCEPT if they have a qualifying verified (active or scheduled) subscription.
        now = datetime.now(timezone.utc)
        filtered: list[ClubPlayerMembership] = []
        seen_pm_ids = set()

        for m in memberships:
            if not m.user or not m.user.is_active or m.club_id != club_id:
                continue
            if m.user_id in staff_user_ids:
                continue
            has_sub = (m.id in sub_by_pm_id) or (m.user_id in sub_by_user_id)
            exp = (
                m.expires_at.replace(tzinfo=timezone.utc)
                if (m.expires_at and m.expires_at.tzinfo is None)
                else m.expires_at
            )
            is_expired = exp is not None and exp < now
            if m.status in (PlayerMembershipStatus.INACTIVE, PlayerMembershipStatus.EXPIRED) and not has_sub:
                continue
            if is_expired and not has_sub:
                continue
            filtered.append(m)
            seen_pm_ids.add(m.id)

        # Ensure any qualifying subscriber belonging to this club whose PM was not in memberships is included
        for s in valid_subs:
            if s.player_membership and s.player_membership.id not in seen_pm_ids:
                pm = s.player_membership
                if (
                    pm.club_id == club_id
                    and pm.user
                    and pm.user.is_active
                    and pm.user_id not in staff_user_ids
                ):
                    filtered.append(pm)
                    seen_pm_ids.add(pm.id)

        responses = [
            _build_club_player_response(
                m,
                sub=sub_by_pm_id.get(m.id) or sub_by_user_id.get(m.user_id),
            )
            for m in filtered
        ]

        if membership_type == "paid":
            return [r for r in responses if r.is_paid_member]
        if membership_type == "free":
            return [r for r in responses if not r.is_paid_member]
        return responses

    async def add_club_player_membership(
        self, club_id: UUID, payload: CreateClubPlayerMembershipRequest
    ) -> ClubPlayerMembershipResponse:
        """Disabled: Staff cannot manually enroll players directly. Players must join via player self-service or approved request."""
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Manual player enrollment is disabled. Players must join the club via player self-service or through membership request approval.",
        )

    async def update_club_player_membership(
        self,
        club_id: UUID,
        membership_id: UUID,
        payload: UpdateClubPlayerMembershipRequest,
    ) -> ClubPlayerMembershipResponse:
        """Update a club player membership status or expiry."""
        target = await self.player_membership_repo.get_by_id(membership_id)
        if not target or target.club_id != club_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Player membership not found in this club",
            )

        if payload.expires_at and payload.expires_at < target.joined_at:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="expires_at cannot be before joined_at",
            )

        updated = await self.player_membership_repo.update(
            target,
            status=payload.status,
            membership_number=payload.membership_number,
            expires_at=payload.expires_at,
        )
        await self.db.commit()
        resp = _build_club_player_response(updated)

        try:
            event_payload = {
                "user_id": str(target.user_id),
                "club_id": str(club_id),
                "membership_id": str(target.id),
                "status": payload.status.value,
                "membership_number": payload.membership_number,
            }
            await dispatch_event(
                event_type=EventType.PLAYER_MEMBERSHIP_UPDATED,
                data=event_payload,
                club_id=club_id,
                user_id=target.user_id,
            )
            if payload.status == PlayerMembershipStatus.ACTIVE:
                await dispatch_event(
                    event_type=EventType.MEMBERSHIP_APPROVED,
                    data=event_payload,
                    club_id=club_id,
                    user_id=target.user_id,
                )
            elif payload.status in (
                PlayerMembershipStatus.SUSPENDED,
                PlayerMembershipStatus.EXPIRED,
                PlayerMembershipStatus.INACTIVE,
            ):
                await dispatch_event(
                    event_type=EventType.MEMBERSHIP_REVOKED,
                    data=event_payload,
                    club_id=club_id,
                    user_id=target.user_id,
                )
            await NotificationService(self.db).create_notification(
                user_id=target.user_id,
                club_id=club_id,
                category="membership",
                title="Club Membership Updated",
                message=f"Your club membership status is now {payload.status.value.capitalize()}.",
                data={"club_id": str(club_id)},
            )
            await self.db.commit()
        except Exception:
            pass

        return resp

    async def get_recent_activity(self, user_id: UUID) -> list[PlayerActivityItem]:
        """
        Retrieve recent chronological activity for authenticated player.
        Includes bookings, tournament registrations, and event registrations.
        """
        items: list[PlayerActivityItem] = []

        # 1. Bookings for this player
        stmt_b = (
            select(Booking)
            .options(selectinload(Booking.court), selectinload(Booking.club))
            .where(or_(Booking.player_id == user_id, Booking.booked_by_user_id == user_id))
            .order_by(Booking.created_at.desc())
            .limit(10)
        )
        res_b = await self.db.execute(stmt_b)
        for b in res_b.scalars().all():
            court_name = b.court.name if b.court else "Court"
            club_name = b.club.name if b.club else "Club"
            start_str = b.start_at.strftime("%I:%M %p")
            end_str = b.end_at.strftime("%I:%M %p")
            date_str = b.start_at.strftime("%b %d")
            time_desc = f"{court_name} • {club_name} • {date_str}, {start_str} – {end_str}"

            if b.status == BookingStatus.CONFIRMED:
                items.append(
                    PlayerActivityItem(
                        id=f"booking-{b.id}",
                        activity_type="booking_confirmed",
                        title="Court Booking",
                        description=time_desc,
                        timestamp=b.created_at,
                        entity_type="booking",
                        entity_id=str(b.id),
                    )
                )
            elif b.status == BookingStatus.CANCELLED:
                items.append(
                    PlayerActivityItem(
                        id=f"booking-cancelled-{b.id}",
                        activity_type="booking_cancelled",
                        title="Court Booking Cancelled",
                        description=time_desc,
                        timestamp=b.cancelled_at or b.updated_at or b.created_at,
                        entity_type="booking",
                        entity_id=str(b.id),
                    )
                )

        # 2. Tournament registrations
        stmt_tr = (
            select(TournamentRegistration)
            .join(ClubPlayerMembership, TournamentRegistration.player_membership_id == ClubPlayerMembership.id)
            .options(selectinload(TournamentRegistration.tournament))
            .where(ClubPlayerMembership.user_id == user_id)
            .order_by(TournamentRegistration.registered_at.desc())
            .limit(10)
        )
        res_tr = await self.db.execute(stmt_tr)
        for tr in res_tr.scalars().all():
            tourney_name = tr.tournament.name if tr.tournament else "Tournament"
            items.append(
                PlayerActivityItem(
                    id=f"tourney-{tr.id}",
                    activity_type="tournament_registration",
                    title="Tournament Registration",
                    description=f"You registered for {tourney_name}",
                    timestamp=tr.registered_at or tr.created_at,
                    entity_type="tournament",
                    entity_id=str(tr.tournament_id),
                )
            )

        # 3. Event registrations
        stmt_er = (
            select(EventRegistration)
            .options(selectinload(EventRegistration.event))
            .where(EventRegistration.user_id == user_id)
            .order_by(EventRegistration.registered_at.desc())
            .limit(10)
        )
        res_er = await self.db.execute(stmt_er)
        for er in res_er.scalars().all():
            event_title = er.event.title if er.event else "Club Event"
            items.append(
                PlayerActivityItem(
                    id=f"event-{er.id}",
                    activity_type="event_registration",
                    title="Event Registration",
                    description=f"You registered for {event_title}",
                    timestamp=er.registered_at or er.created_at,
                    entity_type="event",
                    entity_id=str(er.event_id),
                )
            )

        # 4. League registrations
        stmt_lr = (
            select(TeamMember, Team, League)
            .join(Team, TeamMember.team_id == Team.id)
            .join(League, Team.league_id == League.id)
            .join(ClubPlayerMembership, TeamMember.player_membership_id == ClubPlayerMembership.id)
            .where(ClubPlayerMembership.user_id == user_id)
            .order_by(TeamMember.created_at.desc())
            .limit(10)
        )
        res_lr = await self.db.execute(stmt_lr)
        for tm, team, league in res_lr.all():
            items.append(
                PlayerActivityItem(
                    id=f"league-{tm.id}",
                    activity_type="league_registration",
                    title="League Registration",
                    description=f"You registered for {league.name} ({team.name})",
                    timestamp=tm.created_at,
                    entity_type="league",
                    entity_id=str(league.id),
                )
            )

        # 5. Lesson bookings
        stmt_lsr = (
            select(LessonRegistration)
            .options(selectinload(LessonRegistration.lesson))
            .where(LessonRegistration.user_id == user_id)
            .order_by(LessonRegistration.created_at.desc())
            .limit(10)
        )
        res_lsr = await self.db.execute(stmt_lsr)
        for lsr in res_lsr.scalars().all():
            lesson_title = lsr.lesson.title if lsr.lesson else "Coaching Lesson"
            items.append(
                PlayerActivityItem(
                    id=f"lesson-{lsr.id}",
                    activity_type="lesson_registration",
                    title="Lesson Booking",
                    description=f"You booked {lesson_title}",
                    timestamp=lsr.created_at,
                    entity_type="lesson",
                    entity_id=str(lsr.lesson_id),
                )
            )

        def _get_sort_time(act: PlayerActivityItem) -> datetime:
            ts = act.timestamp
            if ts is None:
                return datetime.min.replace(tzinfo=timezone.utc)
            if ts.tzinfo is None:
                return ts.replace(tzinfo=timezone.utc)
            return ts.astimezone(timezone.utc)

        # Sort all activities by timestamp descending and take up to 10
        items.sort(key=_get_sort_time, reverse=True)
        return items[:10]

    async def get_upcoming_activities(
        self,
        user_id: UUID | None = None,
        activity_type: str | None = None,
        club_id: UUID | None = None,
        include_public: bool = False,
        limit: int = 20,
        offset: int = 0,
    ) -> UpcomingActivitiesResponse:
        """
        Unified multi-club activity discovery for players.
        Aggregates persisted upcoming tournaments, leagues, events, and lessons.
        When `include_public` is False (default), enforces active club membership
        isolation. When `include_public` is True, also includes publicly discoverable
        activities from active clubs the player has not yet joined while still
        excluding private/members-only/draft/cancelled/expired activities.
        """
        now = datetime.now(timezone.utc)
        all_activities: list[UpcomingActivityItem] = []

        def to_utc(dt: datetime | None) -> datetime:
            if dt is None:
                return now
            if dt.tzinfo is None:
                return dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc)

        def format_club_loc(club_obj: Club) -> str | None:
            parts = [p.strip() for p in (getattr(club_obj, "city", None), getattr(club_obj, "state", None)) if p and p.strip()]
            return ", ".join(parts) if parts else None

        # 1. Fetch user's registered activity IDs & active memberships (if authenticated)
        user_tourney_ids: set[UUID] = set()
        user_league_ids: set[UUID] = set()
        user_event_ids: set[UUID] = set()
        user_lesson_ids: set[UUID] = set()
        user_club_ids: set[UUID] = set()

        if user_id is not None:
            tr_stmt = (
                select(TournamentRegistration.tournament_id)
                .join(
                    ClubPlayerMembership,
                    TournamentRegistration.player_membership_id == ClubPlayerMembership.id,
                )
                .where(
                    ClubPlayerMembership.user_id == user_id,
                    TournamentRegistration.status.in_([
                        RegistrationStatus.CONFIRMED,
                        RegistrationStatus.PENDING,
                        RegistrationStatus.WAITLISTED,
                    ]),
                )
            )
            tr_res = await self.db.execute(tr_stmt)
            user_tourney_ids = set(tr_res.scalars().all())

            lr_stmt = (
                select(Team.league_id)
                .join(TeamMember, Team.id == TeamMember.team_id)
                .join(
                    ClubPlayerMembership,
                    TeamMember.player_membership_id == ClubPlayerMembership.id,
                )
                .where(
                    ClubPlayerMembership.user_id == user_id,
                    Team.league_id.isnot(None),
                )
            )
            lr_res = await self.db.execute(lr_stmt)
            user_league_ids = set(lr_res.scalars().all())

            er_stmt = select(EventRegistration.event_id).where(
                EventRegistration.user_id == user_id,
                EventRegistration.status == EventRegistrationStatus.REGISTERED,
            )
            er_res = await self.db.execute(er_stmt)
            user_event_ids = set(er_res.scalars().all())

            ls_stmt = select(LessonRegistration.lesson_id).where(
                LessonRegistration.user_id == user_id,
                LessonRegistration.status == LessonRegistrationStatus.REGISTERED,
            )
            ls_res = await self.db.execute(ls_stmt)
            user_lesson_ids = set(ls_res.scalars().all())

            # Caller's active, non-expired club memberships at active clubs
            c_stmt = (
                select(ClubPlayerMembership.club_id)
                .join(Club, Club.id == ClubPlayerMembership.club_id)
                .where(
                    ClubPlayerMembership.user_id == user_id,
                    ClubPlayerMembership.status == PlayerMembershipStatus.ACTIVE,
                    Club.is_active == True,
                    or_(
                        ClubPlayerMembership.expires_at.is_(None),
                        ClubPlayerMembership.expires_at >= now,
                    ),
                )
            )
            c_res = await self.db.execute(c_stmt)
            user_club_ids = set(c_res.scalars().all())

            # Also include active staff club memberships at active clubs
            from app.models.club_membership import ClubMembership
            sm_stmt = (
                select(ClubMembership.club_id)
                .join(Club, Club.id == ClubMembership.club_id)
                .where(
                    ClubMembership.user_id == user_id,
                    ClubMembership.is_active == True,
                    Club.is_active == True,
                )
            )
            sm_res = await self.db.execute(sm_stmt)
            for cid in sm_res.scalars().all():
                user_club_ids.add(cid)

        # Default mode preserves strict club-member isolation when include_public is False
        if not include_public and (user_id is None or not user_club_ids):
            return UpcomingActivitiesResponse(items=[], total=0, has_more=False)

        norm_type = activity_type.lower().strip() if activity_type else "all"

        # Reconcile overdue competition transitions before building Upcoming Activities
        if norm_type in ("all", "tournament", "tournaments", "league", "leagues"):
            try:
                from app.services.competition_lifecycle import (
                    reconcile_due_leagues,
                    reconcile_due_tournaments,
                )
                if norm_type in ("all", "tournament", "tournaments"):
                    await reconcile_due_tournaments(self.db, club_id=club_id, emit_events=True)
                if norm_type in ("all", "league", "leagues"):
                    await reconcile_due_leagues(self.db, club_id=club_id, emit_events=True)
            except Exception as exc:
                logging.getLogger(__name__).warning("Upcoming activities reconciliation skipped: %s", exc)
                try:
                    await self.db.rollback()
                except Exception:
                    pass

        # ─── 2. TOURNAMENTS ──────────────────────────────────────────────────
        if norm_type in ("all", "tournament", "tournaments"):
            if include_public or user_club_ids:
                from datetime import timedelta
                from app.services.competition_lifecycle import compute_tournament_lifecycle

                tz_window_start = now - timedelta(hours=26)
                t_query = (
                    select(Tournament, Club)
                    .join(Club, Tournament.club_id == Club.id)
                    .where(
                        Club.is_active == True,
                        Tournament.status.in_([
                            TournamentStatus.REGISTRATION_OPEN,
                            TournamentStatus.REGISTRATION_CLOSED,
                            TournamentStatus.IN_PROGRESS,
                        ]),
                        Tournament.end_date >= tz_window_start,
                    )
                )
                if include_public:
                    if user_club_ids:
                        t_query = t_query.where(
                            or_(
                                Tournament.visibility == TournamentVisibility.PUBLIC,
                                Tournament.club_id.in_(user_club_ids),
                            )
                        )
                    else:
                        t_query = t_query.where(Tournament.visibility == TournamentVisibility.PUBLIC)
                else:
                    t_query = t_query.where(Tournament.club_id.in_(user_club_ids))

                if club_id:
                    t_query = t_query.where(Tournament.club_id == club_id)
                t_res = await self.db.execute(t_query)
                tourney_rows = t_res.all()
                from app.core.competition_outcomes import get_outcome_reason_description, get_outcome_reason_label
                from app.services.tournament_counting import compute_tournaments_counts
                from app.services.tournament_workflow import compute_tournaments_workflow_meta
                tourney_objs = [tourney for tourney, _ in tourney_rows]
                counts_map = await compute_tournaments_counts(self.db, tourney_objs)
                wf_map = await compute_tournaments_workflow_meta(self.db, tourney_objs, counts_map)
                for tourney, club in tourney_rows:
                    if (
                        getattr(tourney, "visibility", TournamentVisibility.PUBLIC) == TournamentVisibility.PRIVATE
                        and tourney.id not in user_tourney_ids
                    ):
                        continue
                    t_counts = counts_map.get(tourney.id)
                    wf_meta = wf_map.get(tourney.id)
                    p_cnt = t_counts.participant_count if t_counts is not None else 0
                    comp_cnt = wf_meta.completed_matches_count if wf_meta else 0
                    tot_cnt = wf_meta.matches_count if wf_meta else 0
                    lc = compute_tournament_lifecycle(
                        tourney,
                        participant_count=p_cnt,
                        completed_matches=comp_cnt,
                        total_matches=tot_cnt,
                        club_timezone=club.timezone,
                        now=now,
                    )
                    if lc.competition_status in ("completed", "not_conducted", "results_pending", "cancelled", "draft"):
                        continue

                    avail_spots = (
                        max(0, tourney.max_participants - p_cnt)
                        if (tourney.max_participants is not None and t_counts is not None)
                        else None
                    )
                    reg_open = lc.is_registration_open
                    if lc.competition_status == "in_progress":
                        st_label = "In Progress"
                    elif lc.competition_status == "postponed":
                        st_label = "Postponed"
                    else:
                        st_label = lc.registration_status_label

                    fee = float((tourney.format_configuration or {}).get("registration_fee", 0) or 0)
                    fmt_lbl = (
                        tourney.format.display_label
                        if hasattr(tourney.format, "display_label")
                        else str(tourney.format).replace("_", " ").title()
                    )
                    img = tourney.banner_image_url or club.default_tournament_banner_url or club.cover_image_url

                    all_activities.append(
                        UpcomingActivityItem(
                            id=tourney.id,
                            activity_type="tournament",
                            title=tourney.name,
                            description=tourney.description,
                            club_id=club.id,
                            club_name=club.name,
                            club_location=format_club_loc(club),
                            is_member=(club.id in user_club_ids),
                            start_date=tourney.start_date,
                            end_date=tourney.end_date,
                            image_url=img,
                            location=tourney.location_name or format_club_loc(club) or club.name,
                            price=fee if fee > 0 else 0.0,
                            currency="USD",
                            status=lc.persisted_status,
                            status_label=st_label,
                            competition_status=lc.competition_status,
                            competition_status_label=lc.competition_status_label,
                            registration_status=lc.registration_status,
                            registration_status_label=lc.registration_status_label,
                            result_status=lc.result_status,
                            outcome_reason=lc.outcome_reason,
                            outcome_reason_label=get_outcome_reason_label(lc.outcome_reason),
                            outcome_reason_description=get_outcome_reason_description(lc.outcome_reason),
                            format_label=fmt_lbl,
                            is_registration_open=reg_open,
                            is_registered=tourney.id in user_tourney_ids,
                            available_spots=avail_spots,
                            max_participants=tourney.max_participants,
                        )
                    )

        # ─── 3. LEAGUES ──────────────────────────────────────────────────────
        if norm_type in ("all", "league", "leagues"):
            if include_public or user_club_ids:
                l_query = (
                    select(League, Club)
                    .join(Club, League.club_id == Club.id)
                    .where(
                        Club.is_active == True,
                        League.status.in_([
                            LeagueStatus.REGISTRATION_OPEN,
                            LeagueStatus.REGISTRATION_CLOSED,
                            LeagueStatus.IN_PROGRESS,
                            LeagueStatus.PLAYOFFS,
                        ]),
                    )
                )
                if not include_public:
                    l_query = l_query.where(League.club_id.in_(user_club_ids))
                if club_id:
                    l_query = l_query.where(League.club_id == club_id)
                l_res = await self.db.execute(l_query)
                league_rows = l_res.all()
                league_ids = [lg.id for lg, _ in league_rows]
                league_team_counts: dict[UUID, int] = {}
                if league_ids:
                    lt_stmt = (
                        select(Team.league_id, func.count(Team.id))
                        .where(Team.league_id.in_(league_ids))
                        .group_by(Team.league_id)
                    )
                    lt_res = await self.db.execute(lt_stmt)
                    league_team_counts = {lid: int(cnt) for lid, cnt in lt_res.all() if lid is not None}

                from app.core.competition_outcomes import get_outcome_reason_description, get_outcome_reason_label
                from app.repositories.league_repository import LeagueRepository
                from app.services.competition_lifecycle import compute_league_lifecycle

                m_counts_map: dict[UUID, dict[str, int]] = {}
                if league_ids:
                    m_counts_map = await LeagueRepository(self.db).get_match_counts_for_leagues(league_ids)

                for lg, club in league_rows:
                    team_size = lg.team_size or 1
                    used_teams = league_team_counts.get(lg.id, 0)
                    mc = m_counts_map.get(lg.id, {})
                    playoffs_pending = bool(
                        (lg.playoff_team_count or 0) > 0
                        and mc.get("reg_total", 0) > 0
                        and mc.get("playoff_total", 0) == 0
                    )
                    lc = compute_league_lifecycle(
                        lg,
                        teams_count=used_teams,
                        total_matches=mc.get("total", 0),
                        completed_matches=mc.get("completed", 0),
                        unfinished_matches=mc.get("unfinished", 0),
                        playoffs_pending=playoffs_pending,
                        club_timezone=club.timezone,
                        now=now,
                    )
                    if lc.competition_status in ("completed", "not_conducted", "results_pending", "cancelled", "draft"):
                        continue

                    avail_spots = (
                        max(0, (lg.max_teams - used_teams) * team_size)
                        if lg.max_teams is not None
                        else None
                    )
                    reg_open = lc.is_registration_open
                    if lc.persisted_status == LeagueStatus.PLAYOFFS.value:
                        st_label = "Playoffs"
                    elif lc.competition_status == "in_progress":
                        st_label = "In Progress"
                    elif lc.competition_status == "postponed":
                        st_label = "Postponed"
                    else:
                        st_label = lc.registration_status_label

                    fee = float(lg.registration_fee or 0)
                    fmt_lbl = f"{lg.number_of_weeks} Weeks League"
                    img = lg.banner_image_url or club.default_league_banner_url or club.cover_image_url

                    all_activities.append(
                        UpcomingActivityItem(
                            id=lg.id,
                            activity_type="league",
                            title=lg.name,
                            description=lg.description,
                            club_id=club.id,
                            club_name=club.name,
                            club_location=format_club_loc(club),
                            is_member=(club.id in user_club_ids),
                            start_date=lg.start_date or lg.created_at,
                            end_date=lg.end_date,
                            image_url=img,
                            location=format_club_loc(club) or club.name,
                            price=fee if fee > 0 else 0.0,
                            currency="USD",
                            status=lc.persisted_status,
                            status_label=st_label,
                            competition_status=lc.competition_status,
                            competition_status_label=lc.competition_status_label,
                            registration_status=lc.registration_status,
                            registration_status_label=lc.registration_status_label,
                            result_status=lc.result_status,
                            outcome_reason=lc.outcome_reason,
                            outcome_reason_label=get_outcome_reason_label(lc.outcome_reason),
                            outcome_reason_description=get_outcome_reason_description(lc.outcome_reason),
                            format_label=fmt_lbl,
                            is_registration_open=reg_open,
                            is_registered=lg.id in user_league_ids,
                            available_spots=avail_spots,
                            max_participants=lg.max_teams * team_size if lg.max_teams else None,
                        )
                    )

        # ─── 4. EVENTS ───────────────────────────────────────────────────────
        if norm_type in ("all", "event", "events"):
            if include_public or user_club_ids:
                e_query = (
                    select(Event, Club)
                    .join(Club, Event.club_id == Club.id)
                    .where(
                        Club.is_active == True,
                        Event.status == EventStatus.PUBLISHED,
                        Event.end_at >= now,
                    )
                )
                if include_public:
                    if user_club_ids:
                        e_query = e_query.where(
                            or_(
                                Event.visibility == EventVisibility.PUBLIC,
                                Event.club_id.in_(user_club_ids),
                            )
                        )
                    else:
                        e_query = e_query.where(Event.visibility == EventVisibility.PUBLIC)
                else:
                    e_query = e_query.where(Event.club_id.in_(user_club_ids))

                if club_id:
                    e_query = e_query.where(Event.club_id == club_id)
                e_res = await self.db.execute(e_query)
                event_rows = e_res.all()
                event_ids = [ev.id for ev, _ in event_rows]
                event_reg_counts: dict[UUID, int] = {}
                if event_ids:
                    er_cnt_stmt = (
                        select(EventRegistration.event_id, func.count(EventRegistration.id))
                        .where(
                            EventRegistration.event_id.in_(event_ids),
                            EventRegistration.status == EventRegistrationStatus.REGISTERED,
                        )
                        .group_by(EventRegistration.event_id)
                    )
                    er_cnt_res = await self.db.execute(er_cnt_stmt)
                    event_reg_counts = {eid: int(cnt) for eid, cnt in er_cnt_res.all()}

                for ev, club in event_rows:
                    if ev.end_at and to_utc(ev.end_at) < now:
                        continue
                    # Private events visible only to registered players; Members-Only strictly to club members
                    if ev.visibility == EventVisibility.PRIVATE and ev.id not in user_event_ids:
                        continue
                    if ev.visibility == EventVisibility.MEMBERS_ONLY and club.id not in user_club_ids:
                        continue

                    e_open_at = to_utc(ev.registration_opens_at) if ev.registration_opens_at else None
                    e_close_at = to_utc(ev.registration_closes_at) if ev.registration_closes_at else None
                    used_ev = event_reg_counts.get(ev.id, 0)
                    avail_spots = (
                        max(0, ev.capacity - used_ev)
                        if ev.capacity is not None
                        else None
                    )
                    reg_open = (
                        (e_open_at is None or e_open_at <= now)
                        and (e_close_at is None or now <= e_close_at)
                        and (avail_spots is None or avail_spots > 0)
                    )
                    if avail_spots is not None and avail_spots == 0:
                        st_label = "Waitlist"
                    elif e_close_at is not None and now > e_close_at:
                        st_label = "Registration Closed"
                    elif reg_open:
                        st_label = "Registration Open"
                    else:
                        st_label = "Upcoming"
                    fee = float(ev.registration_fee or 0)
                    ev_type_val = (
                        ev.event_type.value
                        if hasattr(ev.event_type, "value")
                        else str(ev.event_type)
                    )
                    fmt_lbl = ev_type_val.replace("_", " ").title()
                    img = ev.cover_image_url or club.default_event_banner_url or club.cover_image_url

                    all_activities.append(
                        UpcomingActivityItem(
                            id=ev.id,
                            activity_type="event",
                            title=ev.title,
                            description=ev.description,
                            club_id=club.id,
                            club_name=club.name,
                            club_location=format_club_loc(club),
                            is_member=(club.id in user_club_ids),
                            start_date=ev.start_at,
                            end_date=ev.end_at,
                            image_url=img,
                            location=ev.location or format_club_loc(club) or club.name,
                            price=fee if fee > 0 else 0.0,
                            currency=ev.currency or "USD",
                            status=ev.status.value,
                            status_label=st_label,
                            format_label=fmt_lbl,
                            is_registration_open=reg_open,
                            is_registered=ev.id in user_event_ids,
                            available_spots=avail_spots,
                            max_participants=ev.capacity,
                        )
                    )

        # ─── 5. LESSONS ──────────────────────────────────────────────────────
        if norm_type in ("all", "lesson", "lessons"):
            if include_public or user_club_ids:
                ls_query = (
                    select(Lesson, Club, LessonType, Court)
                    .join(Club, Lesson.club_id == Club.id)
                    .join(LessonType, Lesson.lesson_type_id == LessonType.id)
                    .outerjoin(Court, Lesson.court_id == Court.id)
                    .where(
                        Club.is_active == True,
                        Lesson.status == LessonStatus.PUBLISHED,
                        LessonType.is_active == True,
                        Lesson.end_at >= now,
                    )
                )
                if include_public:
                    if user_club_ids:
                        ls_query = ls_query.where(
                            or_(
                                LessonType.is_private == False,
                                Lesson.club_id.in_(user_club_ids),
                            )
                        )
                    else:
                        ls_query = ls_query.where(LessonType.is_private == False)
                else:
                    ls_query = ls_query.where(Lesson.club_id.in_(user_club_ids))

                if club_id:
                    ls_query = ls_query.where(Lesson.club_id == club_id)
                ls_res = await self.db.execute(ls_query)
                lesson_rows = ls_res.all()
                lesson_ids = [ls.id for ls, _, _, _ in lesson_rows]
                lesson_reg_counts: dict[UUID, int] = {}
                if lesson_ids:
                    ls_cnt_stmt = (
                        select(LessonRegistration.lesson_id, func.count(LessonRegistration.id))
                        .where(
                            LessonRegistration.lesson_id.in_(lesson_ids),
                            LessonRegistration.status == LessonRegistrationStatus.REGISTERED,
                        )
                        .group_by(LessonRegistration.lesson_id)
                    )
                    ls_cnt_res = await self.db.execute(ls_cnt_stmt)
                    lesson_reg_counts = {lid: int(cnt) for lid, cnt in ls_cnt_res.all()}

                for ls, club, lt, court_obj in lesson_rows:
                    if ls.end_at and to_utc(ls.end_at) < now:
                        continue
                    ls_open_at = to_utc(ls.registration_opens_at) if ls.registration_opens_at else None
                    ls_close_at = to_utc(ls.registration_closes_at) if ls.registration_closes_at else None
                    used_ls = lesson_reg_counts.get(ls.id, 0)
                    avail_spots = (
                        max(0, ls.capacity - used_ls)
                        if ls.capacity is not None
                        else None
                    )
                    reg_open = (
                        (ls_open_at is None or ls_open_at <= now)
                        and (ls_close_at is None or now <= ls_close_at)
                        and (avail_spots is None or avail_spots > 0)
                    )
                    if avail_spots is not None and avail_spots == 0:
                        st_label = "Full"
                    elif ls_close_at is not None and now > ls_close_at:
                        st_label = "Registration Closed"
                    elif include_public:
                        st_label = "Available" if reg_open else "Upcoming"
                    else:
                        st_label = "Registration Open" if reg_open else "Upcoming"

                    fee = float(ls.price or 0)
                    fmt_lbl = "Private Lesson" if lt.is_private else (lt.name or "Group Clinic")
                    img = ls.image_url or lt.image_url or club.default_lesson_banner_url or club.cover_image_url
                    court_label = (court_obj.display_name or court_obj.name) if court_obj is not None else None

                    all_activities.append(
                        UpcomingActivityItem(
                            id=ls.id,
                            activity_type="lesson",
                            title=ls.title,
                            description=ls.description or lt.description,
                            club_id=club.id,
                            club_name=club.name,
                            club_location=court_label or format_club_loc(club),
                            is_member=(club.id in user_club_ids),
                            start_date=ls.start_at,
                            end_date=ls.end_at,
                            image_url=img,
                            location=court_label or format_club_loc(club) or club.name,
                            price=fee if fee > 0 else 0.0,
                            currency=ls.currency or "USD",
                            status=ls.status.value,
                            status_label=st_label,
                            format_label=fmt_lbl,
                            is_registration_open=reg_open,
                            is_registered=ls.id in user_lesson_ids,
                            available_spots=avail_spots,
                            max_participants=ls.capacity,
                        )
                    )

        # ─── 6. DEDUPLICATE & SORT DETERMINISTICALLY ──────────────────────────
        seen = set()
        unique_activities: list[UpcomingActivityItem] = []
        for item in all_activities:
            item_key = (item.activity_type, str(item.id))
            if item_key not in seen:
                seen.add(item_key)
                unique_activities.append(item)

        def discovery_sort_key(item: UpcomingActivityItem):
            dt = to_utc(item.start_date)
            if not include_public:
                return (0, dt)
            if item.activity_type in ("tournament", "league") and item.is_registration_open:
                tier = 0
            elif item.activity_type == "event" and (item.available_spots is None or item.available_spots > 0):
                tier = 1
            elif item.activity_type == "lesson" and (item.available_spots is None or item.available_spots > 0):
                tier = 2
            else:
                tier = 3
            return (tier, dt)

        unique_activities.sort(key=discovery_sort_key)

        total = len(unique_activities)
        paginated = unique_activities[offset : offset + limit]
        has_more = (offset + limit) < total

        return UpcomingActivitiesResponse(
            items=paginated,
            total=total,
            has_more=has_more,
        )

    async def get_my_bookings(
        self,
        user_id: UUID,
        club_id: UUID | None = None,
        activity_type: str | None = None,
        status_filter: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> PlayerBookingsResponse:
        """
        Aggregated personal bookings & registrations for the authenticated player.
        Covers:
          - Court Bookings (Court reservations)
          - Tournament Registrations
          - League Registrations
          - Event Registrations
          - Lesson Registrations
        """
        now = datetime.now(timezone.utc)
        items: list[PlayerBookingItem] = []
        norm_type = activity_type.lower().strip() if activity_type else "all"

        def to_utc(dt: datetime | None) -> datetime:
            if dt is None:
                return datetime.now(timezone.utc)
            if dt.tzinfo is None:
                return dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc)

        # Pre-load caller's payments to enrich each booking/registration with authoritative financial status
        pay_stmt = (
            select(Payment)
            .where(Payment.player_id == user_id)
            .order_by(Payment.created_at.desc())
        )
        user_payments = list((await self.db.execute(pay_stmt)).scalars().all())
        pay_by_booking: dict[UUID, Payment] = {}
        pay_by_tourney: dict[UUID, Payment] = {}
        pay_by_league: dict[UUID, Payment] = {}
        pay_by_event: dict[UUID, Payment] = {}
        pay_by_lesson: dict[UUID, Payment] = {}
        for p in user_payments:
            if p.booking_id and p.booking_id not in pay_by_booking:
                pay_by_booking[p.booking_id] = p
            if p.tournament_id and p.tournament_id not in pay_by_tourney:
                pay_by_tourney[p.tournament_id] = p
            if p.league_id and p.league_id not in pay_by_league:
                pay_by_league[p.league_id] = p
            if p.event_id and p.event_id not in pay_by_event:
                pay_by_event[p.event_id] = p
            if p.lesson_id and p.lesson_id not in pay_by_lesson:
                pay_by_lesson[p.lesson_id] = p

        def payment_meta(pmt: Payment | None) -> dict:
            if not pmt:
                return {}
            st = pmt.status.value if hasattr(pmt.status, "value") else str(pmt.status)
            is_free_pmt = st == "succeeded" and float(pmt.amount or 0) == 0.0
            lbl = "Free" if is_free_pmt else (
                pmt.status.display_label if hasattr(pmt.status, "display_label") else st.replace("_", " ").title()
            )
            return {
                "payment_id": str(pmt.id),
                "payment_reference": pmt.reference,
                "payment_status": st,
                "payment_status_label": lbl,
                "payment_amount": float(pmt.amount or 0),
            }

        # ─── 1. COURT BOOKINGS ────────────────────────────────────────────────
        if norm_type in ("all", "court", "courts"):
            b_query = (
                select(Booking, Court, Club)
                .join(Court, Booking.court_id == Court.id)
                .join(Club, Booking.club_id == Club.id)
                .where(
                    Booking.booking_type.in_([BookingType.PLAYER, BookingType.STAFF]),
                    or_(
                        Booking.player_id == user_id,
                        and_(
                            Booking.player_id.is_(None),
                            Booking.booked_by_user_id == user_id,
                        ),
                    ),
                )
            )
            if club_id:
                b_query = b_query.where(Booking.club_id == club_id)
            b_res = await self.db.execute(b_query)
            for b, court, club in b_res.all():
                st_val = b.status.value if hasattr(b.status, "value") else str(b.status)
                pmt = pay_by_booking.get(b.id)
                dur_mins = max(
                    15,
                    int((to_utc(b.end_at) - to_utc(b.start_at)).total_seconds() // 60),
                )
                court_env = (
                    court.indoor_outdoor.value
                    if hasattr(court, "indoor_outdoor") and court.indoor_outdoor
                    else getattr(court, "court_type", "indoor")
                )
                items.append(
                    PlayerBookingItem(
                        id=f"court_{b.id}",
                        activity_type="court",
                        record_id=b.id,
                        activity_id=court.id,
                        title=f"{court.name} Reservation",
                        description=f"Court booking at {club.name}",
                        club_id=club.id,
                        club_name=club.name,
                        status=st_val,
                        status_label=st_val.title(),
                        start_at=b.start_at,
                        end_at=b.end_at,
                        location=court.name,
                        price=float(pmt.amount) if pmt is not None else float(b.total_price or 0.0),
                        currency=(pmt.currency if pmt else None) or getattr(b, "currency", "USD") or "USD",
                        image_url=court.photo_url or club.cover_image_url,
                        details={
                            "court_name": court.name,
                            "court_type": court_env,
                            "booking_type": b.booking_type.value if hasattr(b.booking_type, "value") else str(b.booking_type),
                            "duration_minutes": dur_mins,
                            "notes": b.notes,
                            "player_count": b.player_count,
                            **payment_meta(pmt),
                        },
                        created_at=b.created_at,
                    )
                )

        # ─── 2. TOURNAMENT REGISTRATIONS ───────────────────────────────────────
        if norm_type in ("all", "tournament", "tournaments"):
            t_query = (
                select(TournamentRegistration, Tournament, Club)
                .join(Tournament, TournamentRegistration.tournament_id == Tournament.id)
                .join(Club, Tournament.club_id == Club.id)
                .join(ClubPlayerMembership, TournamentRegistration.player_membership_id == ClubPlayerMembership.id)
                .where(ClubPlayerMembership.user_id == user_id)
            )
            if club_id:
                t_query = t_query.where(Tournament.club_id == club_id)
            t_res = await self.db.execute(t_query)
            for reg, t, club in t_res.all():
                from app.core.competition_outcomes import get_outcome_reason_label
                st_val = reg.status.value if hasattr(reg.status, "value") else str(reg.status)
                st_label = reg.status.display_label if hasattr(reg.status, "display_label") else st_val.title()
                if t.status == TournamentStatus.CANCELLED:
                    st_val = "cancelled"
                    st_label = "Cancelled"
                elif t.status == TournamentStatus.NOT_CONDUCTED:
                    st_val = "not_conducted"
                    st_label = "Not Conducted"
                elif t.status == TournamentStatus.RESULTS_PENDING:
                    st_val = "results_pending"
                    st_label = "Results Pending"
                cfg = t.format_configuration or {}
                fee = float(cfg.get("entry_fee", cfg.get("registration_fee", 0.0)) or 0.0)
                pmt = pay_by_tourney.get(t.id)
                img = t.banner_image_url or club.default_tournament_banner_url or club.cover_image_url
                t_out_reason = getattr(t, "outcome_reason", None)
                items.append(
                    PlayerBookingItem(
                        id=f"tournament_{reg.id}",
                        activity_type="tournament",
                        record_id=reg.id,
                        activity_id=t.id,
                        title=t.name,
                        description=t.description,
                        club_id=club.id,
                        club_name=club.name,
                        status=st_val,
                        status_label=st_label,
                        start_at=t.start_date,
                        end_at=t.end_date,
                        location=t.location_name or club.name,
                        price=float(pmt.amount) if pmt is not None else fee,
                        currency=(pmt.currency if pmt else None) or "USD",
                        image_url=img,
                        details={
                            "format": t.format.value if hasattr(t.format, "value") else str(t.format),
                            "format_label": t.format.display_label if hasattr(t.format, "display_label") else str(t.format),
                            "category": cfg.get("category"),
                            "seed": reg.seed,
                            "notes": reg.notes,
                            "tournament_status": t.status.value,
                            "result_status": getattr(t, "result_status", None),
                            "outcome_reason": t_out_reason,
                            "outcome_reason_label": get_outcome_reason_label(t_out_reason),
                            **payment_meta(pmt),
                        },
                        created_at=reg.created_at or reg.registered_at,
                    )
                )

        # ─── 3. LEAGUE REGISTRATIONS ───────────────────────────────────────────
        if norm_type in ("all", "league", "leagues"):
            l_query = (
                select(TeamMember, Team, League, Club)
                .join(Team, TeamMember.team_id == Team.id)
                .join(League, Team.league_id == League.id)
                .join(Club, League.club_id == Club.id)
                .join(ClubPlayerMembership, TeamMember.player_membership_id == ClubPlayerMembership.id)
                .where(ClubPlayerMembership.user_id == user_id)
            )
            if club_id:
                l_query = l_query.where(League.club_id == club_id)
            l_res = await self.db.execute(l_query)
            for tm, team, lg, club in l_res.all():
                from app.core.competition_outcomes import get_outcome_reason_label
                raw_lg_status = lg.status.value if hasattr(lg.status, "value") else str(lg.status)
                if lg.status == LeagueStatus.CANCELLED:
                    st_val = "cancelled"
                    st_label = "Cancelled"
                elif lg.status == LeagueStatus.NOT_CONDUCTED:
                    st_val = "not_conducted"
                    st_label = "Not Conducted"
                elif lg.status == LeagueStatus.RESULTS_PENDING:
                    st_val = "results_pending"
                    st_label = "Results Pending"
                else:
                    st_val = "confirmed"
                    st_label = "Confirmed"
                fee = float(lg.registration_fee or 0.0)
                pmt = pay_by_league.get(lg.id)
                img = lg.banner_image_url or club.default_league_banner_url or club.cover_image_url
                l_out_reason = getattr(lg, "outcome_reason", None)
                items.append(
                    PlayerBookingItem(
                        id=f"league_{tm.id}",
                        activity_type="league",
                        record_id=tm.id,
                        activity_id=lg.id,
                        title=lg.name,
                        description=lg.description,
                        club_id=club.id,
                        club_name=club.name,
                        status=st_val,
                        status_label=st_label,
                        start_at=lg.start_date or tm.created_at,
                        end_at=lg.end_date,
                        location=club.name,
                        price=float(pmt.amount) if pmt is not None else fee,
                        currency=(pmt.currency if pmt else None) or "USD",
                        image_url=img,
                        details={
                            "team_name": team.name,
                            "team_id": str(team.id),
                            "number_of_weeks": lg.number_of_weeks,
                            "league_status": raw_lg_status,
                            "result_status": getattr(lg, "result_status", None),
                            "outcome_reason": l_out_reason,
                            "outcome_reason_label": get_outcome_reason_label(l_out_reason),
                            **payment_meta(pmt),
                        },
                        created_at=tm.created_at,
                    )
                )

        # ─── 4. EVENT REGISTRATIONS ────────────────────────────────────────────
        if norm_type in ("all", "event", "events"):
            e_query = (
                select(EventRegistration, Event, Club)
                .join(Event, EventRegistration.event_id == Event.id)
                .join(Club, Event.club_id == Club.id)
                .where(EventRegistration.user_id == user_id)
            )
            if club_id:
                e_query = e_query.where(Event.club_id == club_id)
            e_res = await self.db.execute(e_query)
            for reg, ev, club in e_res.all():
                st_val = reg.status.value if hasattr(reg.status, "value") else str(reg.status)
                st_label = st_val.replace("_", " ").title()
                if ev.status == EventStatus.CANCELLED:
                    st_val = "cancelled"
                    st_label = "Cancelled"
                elif st_val == "registered":
                    st_label = "Confirmed"
                fee = float(ev.registration_fee or 0.0)
                pmt = pay_by_event.get(ev.id)
                img = ev.cover_image_url or club.default_event_banner_url or club.cover_image_url
                items.append(
                    PlayerBookingItem(
                        id=f"event_{reg.id}",
                        activity_type="event",
                        record_id=reg.id,
                        activity_id=ev.id,
                        title=ev.title,
                        description=ev.description,
                        club_id=club.id,
                        club_name=club.name,
                        status=st_val,
                        status_label=st_label,
                        start_at=ev.start_at,
                        end_at=ev.end_at,
                        location=ev.location or club.name,
                        price=float(pmt.amount) if pmt is not None else fee,
                        currency=(pmt.currency if pmt else None) or ev.currency or "USD",
                        image_url=img,
                        details={
                            "event_type": ev.event_type.value if hasattr(ev.event_type, "value") else str(ev.event_type),
                            **payment_meta(pmt),
                        },
                        created_at=reg.created_at or reg.registered_at,
                    )
                )

        # ─── 5. LESSON REGISTRATIONS ───────────────────────────────────────────
        if norm_type in ("all", "lesson", "lessons"):
            ls_query = (
                select(LessonRegistration, Lesson, Club, LessonType)
                .join(Lesson, LessonRegistration.lesson_id == Lesson.id)
                .join(Club, Lesson.club_id == Club.id)
                .join(LessonType, Lesson.lesson_type_id == LessonType.id)
                .where(LessonRegistration.user_id == user_id)
            )
            if club_id:
                ls_query = ls_query.where(Lesson.club_id == club_id)
            ls_res = await self.db.execute(ls_query)
            for reg, ls, club, lt in ls_res.all():
                st_val = reg.status.value if hasattr(reg.status, "value") else str(reg.status)
                st_label = st_val.replace("_", " ").title()
                if ls.status == LessonStatus.CANCELLED:
                    st_val = "cancelled"
                    st_label = "Cancelled"
                elif st_val == "registered":
                    st_label = "Confirmed"
                fee = float(ls.price or 0.0)
                pmt = pay_by_lesson.get(ls.id)
                img = ls.image_url or lt.image_url or club.default_lesson_banner_url or club.cover_image_url
                items.append(
                    PlayerBookingItem(
                        id=f"lesson_{reg.id}",
                        activity_type="lesson",
                        record_id=reg.id,
                        activity_id=ls.id,
                        title=ls.title,
                        description=ls.description or lt.description,
                        club_id=club.id,
                        club_name=club.name,
                        status=st_val,
                        status_label=st_label,
                        start_at=ls.start_at,
                        end_at=ls.end_at,
                        location=club.name,
                        price=float(pmt.amount) if pmt is not None else fee,
                        currency=(pmt.currency if pmt else None) or ls.currency or "USD",
                        image_url=img,
                        details={
                            "lesson_type": lt.name,
                            "is_private": lt.is_private,
                            **payment_meta(pmt),
                        },
                        created_at=reg.created_at or reg.registered_at,
                    )
                )

        # ─── 6. STATUS FILTERING & DEDUPLICATION ──────────────────────────────
        seen = set()
        unique_items: list[PlayerBookingItem] = []
        for it in items:
            key = (it.activity_type, str(it.record_id))
            if key in seen:
                continue
            seen.add(key)

            it_end = to_utc(it.end_at or it.start_at)

            norm_status = (status_filter or "").lower().strip()
            if norm_status == "cancelled":
                if it.status.lower() in ("cancelled", "canceled", "rejected", "withdrawn"):
                    unique_items.append(it)
            elif norm_status == "past":
                if it.status.lower() not in ("cancelled", "canceled", "rejected", "withdrawn") and it_end < now:
                    unique_items.append(it)
            elif norm_status == "upcoming":
                if it.status.lower() not in ("cancelled", "canceled", "rejected", "withdrawn") and it_end >= now:
                    unique_items.append(it)
            else:
                unique_items.append(it)

        # Sort order: for upcoming sort by start_at ascending, otherwise created_at/start_at descending
        if (status_filter or "").lower() == "upcoming":
            unique_items.sort(key=lambda x: to_utc(x.start_at))
        else:
            unique_items.sort(key=lambda x: to_utc(x.created_at or x.start_at), reverse=True)

        total = len(unique_items)
        paginated = unique_items[offset : offset + limit]
        has_more = (offset + limit) < total

        return PlayerBookingsResponse(
            items=paginated,
            total=total,
            has_more=has_more,
        )

