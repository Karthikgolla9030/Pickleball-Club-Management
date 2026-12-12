"""
Models package — import all models here so Alembic can discover them
for autogenerate migrations.
"""
from app.models.club import Club
from app.models.club_asset import ClubCarouselSlide, ClubMediaAsset, PlatformPromotionalAd
from app.models.club_application import ClubApplication, ClubApplicationStatus
from app.models.membership import (
    MembershipPlan,
    MemberSubscription,
    PlanDurationUnit,
    PlanStatus,
    SubscriptionStatus,
)
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_custom_role import ClubCustomRole
from app.models.club_membership_request import (
    ClubMembershipRequest,
    MembershipRequestStatus,
)
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.club_policy import (
    CLUB_POLICY_CATEGORY_LABELS,
    ClubPolicy,
    ClubPolicyAcceptance,
    ClubPolicyActivity,
    ClubPolicyCategory,
    ClubPolicyVersion,
    ClubPolicyVersionStatus,
)
from app.models.competition import (
    Match,
    MatchParticipant,
    MatchStage,
    MatchStatus,
    Pool,
    PoolTeam,
    Team,
    TeamMember,
)
from app.models.league import (
    League,
    LeagueStatus,
    LeagueWeek,
    LeagueWeekStatus,
    LeagueWeekType,
    LeagueWeeklyStanding,
)
from app.models.court import Court, CourtEnvironment, CourtStatus
from app.models.booking import Booking, BookingStatus, BookingType
from app.models.player_profile import PlayerProfile
from app.models.payment import (
    Payment,
    PaymentAuditLog,
    PaymentMethod,
    PaymentPurpose,
    PaymentStatus,
    PaymentWebhookEvent,
)
from app.models.event import (
    Event,
    EventRegistration,
    EventRegistrationStatus,
    EventStatus,
    EventType,
    EventVisibility,
)
from app.models.lesson import (
    Coach,
    Lesson,
    LessonRegistration,
    LessonRegistrationStatus,
    LessonStatus,
    LessonType,
)
from app.models.tournament import (
    Tournament,
    TournamentFormat,
    TournamentStatus,
    TournamentVisibility,
)
from app.models.tournament_registration import (
    RegistrationStatus,
    TournamentRegistration,
)
from app.models.notification import Notification, NotificationPreference
from app.models.outbox_event import OutboxEvent, OutboxStatus
from app.models.platform_audit_log import PlatformAuditLog
from app.models.platform_banner import PlatformBanner
from app.models.platform_setting import PlatformSetting
from app.models.support_ticket import (
    SupportTicket,
    SupportTicketMessage,
    TicketCategory,
    TicketPriority,
    TicketStatus,
)
from app.models.legal_and_help import (
    ContentAudience,
    DocumentVersionStatus,
    FAQ,
    HelpArticle,
    HelpCategory,
    LegalAcceptance,
    LegalDocument,
    LegalDocumentType,
    LegalDocumentVersion,
)
from app.models.auth_session import ConsumedRefreshToken, UserSession, WebSocketTicket
from app.models.user import User
from app.models.verification import IdentityAuditConflict, VerificationChallenge

__all__ = [
    "Booking",
    "BookingStatus",
    "BookingType",
    "Club",
    "ClubApplication",
    "ClubApplicationStatus",
    "ClubCarouselSlide",
    "ContentAudience",
    "DocumentVersionStatus",
    "FAQ",
    "HelpArticle",
    "HelpCategory",
    "LegalAcceptance",
    "LegalDocument",
    "LegalDocumentType",
    "LegalDocumentVersion",
    "ClubMediaAsset",
    "PlatformAuditLog",
    "PlatformBanner",
    "PlatformPromotionalAd",
    "PlatformSetting",
    "SupportTicket",
    "SupportTicketMessage",
    "TicketCategory",
    "TicketPriority",
    "TicketStatus",
    "ClubMembership",
    "ClubCustomRole",
    "ClubMembershipRequest",
    "ClubPlayerMembership",
    "ClubPolicy",
    "ClubPolicyAcceptance",
    "ClubPolicyActivity",
    "ClubPolicyCategory",
    "ClubPolicyVersion",
    "ClubPolicyVersionStatus",
    "CLUB_POLICY_CATEGORY_LABELS",
    "ClubRole",
    "Coach",
    "Court",
    "CourtEnvironment",
    "CourtStatus",
    "Event",
    "EventRegistration",
    "EventRegistrationStatus",
    "EventStatus",
    "EventType",
    "EventVisibility",
    "League",
    "LeagueStatus",
    "LeagueWeek",
    "LeagueWeekStatus",
    "LeagueWeekType",
    "LeagueWeeklyStanding",
    "Lesson",
    "LessonRegistration",
    "LessonRegistrationStatus",
    "LessonStatus",
    "LessonType",
    "Match",
    "MatchParticipant",
    "MatchStage",
    "MatchStatus",
    "MembershipPlan",
    "MemberSubscription",
    "MembershipRequestStatus",
    "Notification",
    "NotificationPreference",
    "OutboxEvent",
    "OutboxStatus",
    "Payment",
    "PaymentAuditLog",
    "PaymentMethod",
    "PaymentPurpose",
    "PaymentStatus",
    "PaymentWebhookEvent",
    "PlanDurationUnit",
    "PlanStatus",
    "PlayerMembershipStatus",
    "PlayerProfile",
    "Pool",
    "PoolTeam",
    "RegistrationStatus",
    "SubscriptionStatus",
    "Team",
    "TeamMember",
    "Tournament",
    "TournamentFormat",
    "TournamentRegistration",
    "TournamentStatus",
    "TournamentVisibility",
    "ConsumedRefreshToken",
    "User",
    "UserSession",
    "VerificationChallenge",
    "WebSocketTicket",
    "IdentityAuditConflict",
]
