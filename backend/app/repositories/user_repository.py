"""User repository — database query layer for User model."""
from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User


class UserRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get_by_id(self, user_id: UUID) -> User | None:
        result = await self.db.execute(select(User).where(User.id == user_id))
        return result.scalar_one_or_none()

    async def get_by_email(
        self, email: str, *, exclude_user_id: UUID | None = None
    ) -> User | None:
        normalized = (email or "").strip().lower()
        if not normalized:
            return None
        stmt = select(User).where(func.lower(func.trim(User.email)) == normalized)
        if exclude_user_id is not None:
            stmt = stmt.where(User.id != exclude_user_id)
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def get_by_phone_e164(
        self, phone_e164: str | None, *, exclude_user_id: UUID | None = None
    ) -> User | None:
        cleaned = (phone_e164 or "").strip()
        if not cleaned:
            return None
        stmt = select(User).where(User.phone_e164 == cleaned)
        if exclude_user_id is not None:
            stmt = stmt.where(User.id != exclude_user_id)
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def create(
        self,
        email: str,
        hashed_password: str,
        full_name: str | None = None,
        *,
        phone_e164: str | None = None,
        phone_country_code: str | None = None,
        phone_subscriber_number: str | None = None,
        email_verified: bool = False,
        phone_verified: bool = False,
        is_verified: bool | None = None,
        is_registered_account: bool = True,
        registration_source: str | None = None,
    ) -> User:
        resolved_verified = (
            is_verified if is_verified is not None else (email_verified or phone_verified)
        )
        user = User(
            email=email.strip().lower(),
            hashed_password=hashed_password,
            full_name=full_name,
            phone_e164=phone_e164,
            phone_country_code=phone_country_code,
            phone_subscriber_number=phone_subscriber_number,
            email_verified=email_verified,
            phone_verified=phone_verified,
            is_verified=resolved_verified,
            is_registered_account=is_registered_account,
            registration_source=registration_source,
        )
        self.db.add(user)
        await self.db.flush()  # Get ID without full commit
        await self.db.refresh(user)
        return user

    async def get_all(self) -> list[User]:
        result = await self.db.execute(select(User).order_by(User.created_at))
        return list(result.scalars().all())
