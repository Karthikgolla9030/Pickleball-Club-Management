"""
SQLAlchemy Models for Club-Specific Policies, Immutable Versions, and Player Acceptances.

Completely separate from Platform Admin global legal documents (`legal_documents`).
Each policy belongs strictly to one `club_id` (multi-tenant isolation).
"""
from __future__ import annotations

import enum
import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class ClubPolicyCategory(str, enum.Enum):
    COURT_BOOKING_CANCELLATION = "court_booking_cancellation"
    REFUND = "refund"
    MEMBERSHIP_TERMS = "membership_terms"
    TOURNAMENT_RULES = "tournament_rules"
    LEAGUE_RULES = "league_rules"
    EVENT_SAFETY = "event_safety"
    LESSON_COACHING = "lesson_coaching"
    CUSTOM = "custom"


class ClubPolicyActivity(str, enum.Enum):
    COURT_BOOKING = "court_booking"
    MEMBERSHIP = "membership"
    TOURNAMENT = "tournament"
    LEAGUE = "league"
    EVENT = "event"
    LESSON = "lesson"


class ClubPolicyVersionStatus(str, enum.Enum):
    DRAFT = "draft"
    PUBLISHED = "published"
    ARCHIVED = "archived"


CLUB_POLICY_CATEGORY_LABELS: dict[str, str] = {
    ClubPolicyCategory.COURT_BOOKING_CANCELLATION.value: "Court Booking & Cancellation Policy",
    ClubPolicyCategory.REFUND.value: "Refund Policy",
    ClubPolicyCategory.MEMBERSHIP_TERMS.value: "Membership Terms & Conditions",
    ClubPolicyCategory.TOURNAMENT_RULES.value: "Tournament Rules & Waiver",
    ClubPolicyCategory.LEAGUE_RULES.value: "League Rules & Code of Conduct",
    ClubPolicyCategory.EVENT_SAFETY.value: "Event Participation & Safety Policy",
    ClubPolicyCategory.LESSON_COACHING.value: "Lesson & Coaching Policy",
    ClubPolicyCategory.CUSTOM.value: "Custom Policy",
}


class ClubPolicy(Base):
    """Club-owned policy container with tenant isolation via `club_id`."""

    __tablename__ = "club_policies"
    __table_args__ = (
        Index("ix_club_policies_club_archived", "club_id", "is_archived"),
        Index("ix_club_policies_club_category", "club_id", "category"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True
    )
    club_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("clubs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    category: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        default=ClubPolicyCategory.CUSTOM.value,
    )
    custom_category_name: Mapped[str | None] = mapped_column(
        String(120), nullable=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    short_description: Mapped[str | None] = mapped_column(String(500), nullable=True)
    applicable_activities: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list
    )
    show_on_club_profile: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    is_mandatory: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    # Tracks currently published version without circular creation blockers
    current_published_version_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True, index=True
    )
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True
    )
    archived_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    archived_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    versions: Mapped[list[ClubPolicyVersion]] = relationship(
        "ClubPolicyVersion",
        back_populates="policy",
        cascade="all, delete-orphan",
        order_by="ClubPolicyVersion.version_number.desc()",
    )
    acceptances: Mapped[list[ClubPolicyAcceptance]] = relationship(
        "ClubPolicyAcceptance",
        back_populates="policy",
        cascade="all, delete-orphan",
    )


class ClubPolicyVersion(Base):
    """
    Immutable once published (`status == 'published'`).
    Drafts may be edited; publishing freezes the snapshot and archives prior published versions.
    """

    __tablename__ = "club_policy_versions"
    __table_args__ = (
        UniqueConstraint(
            "policy_id",
            "version_number",
            name="uq_club_policy_versions_policy_version_num",
        ),
        Index("ix_club_policy_versions_policy_status", "policy_id", "status"),
        Index("ix_club_policy_versions_club_status", "club_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True
    )
    policy_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("club_policies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    club_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("clubs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    version_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    version_label: Mapped[str] = mapped_column(String(32), nullable=False, default="1.0")
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    custom_category_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    short_description: Mapped[str | None] = mapped_column(String(500), nullable=True)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    applicable_activities: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list
    )
    show_on_club_profile: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    is_mandatory: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    requires_renewed_acceptance: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    change_summary: Mapped[str | None] = mapped_column(String(500), nullable=True)
    effective_date: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=ClubPolicyVersionStatus.DRAFT.value,
        index=True,
    )
    published_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    archived_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    published_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    policy: Mapped[ClubPolicy] = relationship("ClubPolicy", back_populates="versions")
    acceptances: Mapped[list[ClubPolicyAcceptance]] = relationship(
        "ClubPolicyAcceptance",
        back_populates="policy_version",
    )


class ClubPolicyAcceptance(Base):
    """
    Auditable acceptance record linking player, club, exact policy version, timestamp,
    and transaction context (court_booking, membership, tournament, league, event, lesson).
    """

    __tablename__ = "club_policy_acceptances"
    __table_args__ = (
        Index("ix_club_policy_acc_user_policy", "user_id", "policy_id"),
        Index("ix_club_policy_acc_user_version", "user_id", "policy_version_id"),
        Index("ix_club_policy_acc_club_tx", "club_id", "transaction_type", "transaction_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True
    )
    club_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("clubs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    policy_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("club_policies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    policy_version_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("club_policy_versions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    transaction_type: Mapped[str] = mapped_column(
        String(64), nullable=False, default="general"
    )
    transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True, index=True
    )
    transaction_reference: Mapped[str | None] = mapped_column(
        String(128), nullable=True
    )
    policy_title_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    version_label_snapshot: Mapped[str] = mapped_column(String(32), nullable=False)
    accepted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(512), nullable=True)

    policy: Mapped[ClubPolicy] = relationship("ClubPolicy", back_populates="acceptances")
    policy_version: Mapped[ClubPolicyVersion] = relationship(
        "ClubPolicyVersion", back_populates="acceptances"
    )
