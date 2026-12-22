"""
Aught2 Pickleball — Legal Documents and Help & Support Service

Business logic for:
- Retrieving published legal documents and tracking user acceptances
- Providing dynamic, role-filtered Help Categories, FAQs, and Articles
- Administrative authoring, versioning, preview, and publishing of legal documents and help content
- Automatic initial database seeding with comprehensive content
"""
from __future__ import annotations

import json
import logging
import re
import uuid
from datetime import datetime, timezone
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import desc, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.branding import normalize_product_name
from app.core.config import get_settings
from app.core.events import EventType, dispatch_event
from app.core.legal_and_help_defaults import (
    DEFAULT_FAQS,
    DEFAULT_HELP_ARTICLES,
    DEFAULT_HELP_CATEGORIES,
    DEFAULT_LEGAL_DOCUMENTS,
)
from app.models.club import Club
from app.models.club_application import ClubApplication
from app.models.club_membership import ClubMembership, ClubRole
from app.models.club_player_membership import ClubPlayerMembership, PlayerMembershipStatus
from app.models.legal_and_help import (
    ALL_LEGAL_ROLES,
    ContentAudience,
    DEFAULT_APPLICABLE_ROLES_BY_TYPE,
    DEFAULT_CLUB_SCOPE_BY_TYPE,
    DEFAULT_MANDATORY_BY_TYPE,
    DocumentVersionStatus,
    FAQ,
    HelpArticle,
    HelpCategory,
    LegalAcceptance,
    LegalAudienceRole,
    LegalDocument,
    LegalDocumentType,
    LegalDocumentVersion,
)
from app.models.user import User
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
    LegalAcceptanceCreateRequest,
    LegalAcceptanceResponse,
    LegalDocumentCreateRequest,
    LegalDocumentDetailResponse,
    LegalDocumentMetadataUpdateRequest,
    LegalDocumentPublishRequest,
    LegalDocumentResponse,
    LegalDocumentVersionCreateRequest,
    LegalDocumentVersionResponse,
    LegalDocumentVersionUpdateRequest,
    PendingAcceptanceItem,
    PendingAcceptancesResponse,
)

logger = logging.getLogger(__name__)


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _normalize_roles_list(roles: list[str] | str | None, fallback: list[str] | None = None) -> list[str]:
    valid_set = set(ALL_LEGAL_ROLES)
    parsed: list[str] = []
    if isinstance(roles, str):
        raw = roles.strip()
        if raw:
            try:
                loaded = json.loads(raw)
                if isinstance(loaded, list):
                    parsed = [str(r).strip().lower() for r in loaded if str(r).strip()]
            except Exception:
                parsed = [part.strip().lower() for part in raw.split(",") if part.strip()]
    elif isinstance(roles, list):
        parsed = [str(r).strip().lower() for r in roles if str(r).strip()]

    # Preserve order, deduplicate, and accept only valid canonical roles when matching defaults
    cleaned: list[str] = []
    for r in parsed:
        if r in valid_set and r not in cleaned:
            cleaned.append(r)

    if cleaned:
        return cleaned
    return list(fallback or [])


def _parse_doc_roles(doc: LegalDocument) -> list[str]:
    default_roles = DEFAULT_APPLICABLE_ROLES_BY_TYPE.get(
        doc.document_type,
        [LegalAudienceRole.PLAYER.value],
    )
    return _normalize_roles_list(getattr(doc, "applicable_roles", None), fallback=default_roles)


def _is_version_effective(ver: LegalDocumentVersion, now: datetime) -> bool:
    if ver.status != DocumentVersionStatus.PUBLISHED.value:
        return False
    eff = _as_utc(ver.effective_date)
    if eff is not None and eff > now:
        return False
    return True


def _slugify(text: str) -> str:
    s = text.strip().lower()
    s = re.sub(r"[^\w\s-]", "", s)
    return re.sub(r"[-\s]+", "-", s).strip("-")


def _to_version_response(ver: LegalDocumentVersion) -> LegalDocumentVersionResponse:
    """Serialize a legal document version with canonical product branding."""
    resp = LegalDocumentVersionResponse.model_validate(ver)
    resp.title = normalize_product_name(resp.title)
    resp.content = normalize_product_name(resp.content)
    if resp.change_summary:
        resp.change_summary = normalize_product_name(resp.change_summary)
    return resp


def _to_article_response(article: HelpArticle) -> HelpArticleResponse:
    """Serialize a help article with canonical product branding."""
    resp = HelpArticleResponse.model_validate(article)
    resp.title = normalize_product_name(resp.title)
    resp.content = normalize_product_name(resp.content)
    resp.category_name = article.category.name if article.category else None
    return resp


def _to_faq_response(faq: FAQ) -> FAQResponse:
    """Serialize a help FAQ item with canonical product branding."""
    resp = FAQResponse.model_validate(faq)
    resp.question = normalize_product_name(resp.question)
    resp.answer = normalize_product_name(resp.answer)
    resp.category_name = faq.category.name if faq.category else None
    return resp


class LegalAndHelpService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def seed_defaults_if_empty(self) -> None:
        """Seed initial legal documents, help categories, and FAQs if tables are empty."""
        try:
            doc_count = await self.db.scalar(select(func.count(LegalDocument.id))) or 0
            if doc_count == 0:
                logger.info("Seeding initial default legal documents...")
                now = datetime.now(timezone.utc)
                for item in DEFAULT_LEGAL_DOCUMENTS:
                    doc_type = item["document_type"]
                    roles = item.get("applicable_roles") or DEFAULT_APPLICABLE_ROLES_BY_TYPE.get(
                        doc_type, [LegalAudienceRole.PLAYER.value]
                    )
                    doc = LegalDocument(
                        id=uuid.uuid4(),
                        document_type=doc_type,
                        title=item["title"],
                        target_audience=item["target_audience"],
                        applicable_roles=json.dumps(roles),
                        is_mandatory=bool(
                            item.get("is_mandatory", DEFAULT_MANDATORY_BY_TYPE.get(doc_type, True))
                        ),
                        requires_club_scope=bool(
                            item.get(
                                "requires_club_scope",
                                DEFAULT_CLUB_SCOPE_BY_TYPE.get(doc_type, False),
                            )
                        ),
                        created_at=now,
                        updated_at=now,
                    )
                    self.db.add(doc)
                    await self.db.flush()

                    ver = LegalDocumentVersion(
                        id=uuid.uuid4(),
                        document_id=doc.id,
                        version=item["version"],
                        title=item["title"],
                        content=item["content"].strip(),
                        status=DocumentVersionStatus.PUBLISHED.value,
                        effective_date=now,
                        published_at=now,
                        requires_renewed_acceptance=False,
                        change_summary=item.get("change_summary"),
                        created_at=now,
                        updated_at=now,
                    )
                    self.db.add(ver)
                await self.db.commit()
            else:
                await self._ensure_split_privacy_documents()

            cat_count = await self.db.scalar(select(func.count(HelpCategory.id))) or 0
            if cat_count == 0:
                logger.info("Seeding initial default help categories and FAQs...")
                now = datetime.now(timezone.utc)
                cats_by_slug = {}
                for item in DEFAULT_HELP_CATEGORIES:
                    cat = HelpCategory(
                        id=uuid.uuid4(),
                        name=item["name"],
                        slug=item["slug"],
                        description=item["description"],
                        target_audience=item["target_audience"],
                        display_order=item["display_order"],
                        is_published=True,
                        created_at=now,
                        updated_at=now,
                    )
                    self.db.add(cat)
                    cats_by_slug[item["slug"]] = cat
                await self.db.flush()

                for faq_item in DEFAULT_FAQS:
                    cat = cats_by_slug.get(faq_item.get("category_slug", ""))
                    faq = FAQ(
                        id=uuid.uuid4(),
                        category_id=cat.id if cat else None,
                        question=faq_item["question"],
                        answer=faq_item["answer"],
                        target_audience=faq_item["target_audience"],
                        display_order=faq_item["display_order"],
                        is_published=True,
                        created_at=now,
                        updated_at=now,
                    )
                    self.db.add(faq)

                for art_item in DEFAULT_HELP_ARTICLES:
                    cat = cats_by_slug.get(art_item.get("category_slug", ""))
                    art = HelpArticle(
                        id=uuid.uuid4(),
                        category_id=cat.id if cat else None,
                        title=art_item["title"],
                        slug=art_item["slug"],
                        content=art_item["content"],
                        target_audience=art_item["target_audience"],
                        display_order=art_item["display_order"],
                        is_published=True,
                        created_at=now,
                        updated_at=now,
                    )
                    self.db.add(art)
                await self.db.commit()
        except Exception as exc:
            logger.warning("Default seeding check encountered an issue: %s", exc)
            await self.db.rollback()

    # ─── Public & Portal Help Content ────────────────────────────────────────

    async def list_categories(
        self,
        target_audience: str | None = None,
    ) -> list[HelpCategoryResponse]:
        """List published help categories matching audience."""
        cat_count = await self.db.scalar(select(func.count(HelpCategory.id))) or 0
        if cat_count == 0:
            await self.seed_defaults_if_empty()

        stmt = (
            select(HelpCategory)
            .where(HelpCategory.is_published.is_(True))
            .order_by(HelpCategory.display_order.asc(), HelpCategory.name.asc())
        )
        if target_audience and target_audience != ContentAudience.ALL.value:
            stmt = stmt.where(
                HelpCategory.target_audience.in_([target_audience, ContentAudience.ALL.value])
            )
        res = await self.db.execute(stmt)
        return [HelpCategoryResponse.model_validate(c) for c in res.scalars().all()]

    async def list_faqs(
        self,
        target_audience: str | None = None,
        category_id: UUID | None = None,
        search: str | None = None,
    ) -> FAQsListResponse:
        """List published FAQs with optional category and search filtering."""
        stmt = (
            select(FAQ)
            .options(selectinload(FAQ.category))
            .where(FAQ.is_published.is_(True))
            .order_by(FAQ.display_order.asc(), FAQ.created_at.asc())
        )
        if target_audience and target_audience != ContentAudience.ALL.value:
            stmt = stmt.where(
                FAQ.target_audience.in_([target_audience, ContentAudience.ALL.value])
            )
        if category_id:
            stmt = stmt.where(FAQ.category_id == category_id)
        if search and search.strip():
            term = f"%{search.strip()}%"
            stmt = stmt.where(
                or_(
                    FAQ.question.ilike(term),
                    FAQ.answer.ilike(term),
                )
            )

        res = await self.db.execute(stmt)
        faqs = res.scalars().all()
        items = [_to_faq_response(f) for f in faqs]
        return FAQsListResponse(items=items, total=len(items))

    async def list_articles(
        self,
        target_audience: str | None = None,
        category_id: UUID | None = None,
        search: str | None = None,
    ) -> HelpArticlesListResponse:
        """List published help articles with optional category and search filtering."""
        stmt = (
            select(HelpArticle)
            .options(selectinload(HelpArticle.category))
            .where(HelpArticle.is_published.is_(True))
            .order_by(HelpArticle.display_order.asc(), HelpArticle.created_at.asc())
        )
        if target_audience and target_audience != ContentAudience.ALL.value:
            stmt = stmt.where(
                HelpArticle.target_audience.in_([target_audience, ContentAudience.ALL.value])
            )
        if category_id:
            stmt = stmt.where(HelpArticle.category_id == category_id)
        if search and search.strip():
            term = f"%{search.strip()}%"
            stmt = stmt.where(
                or_(
                    HelpArticle.title.ilike(term),
                    HelpArticle.content.ilike(term),
                )
            )

        res = await self.db.execute(stmt)
        articles = res.scalars().all()
        items = [_to_article_response(a) for a in articles]
        return HelpArticlesListResponse(items=items, total=len(items))

    async def get_article(self, slug_or_id: str) -> HelpArticleResponse:
        """Retrieve single published article by slug or UUID."""
        stmt = (
            select(HelpArticle)
            .options(selectinload(HelpArticle.category))
            .where(HelpArticle.is_published.is_(True))
        )
        try:
            val_uuid = UUID(slug_or_id)
            stmt = stmt.where(HelpArticle.id == val_uuid)
        except ValueError:
            stmt = stmt.where(HelpArticle.slug == slug_or_id)

        res = await self.db.execute(stmt)
        article = res.scalar_one_or_none()
        if not article:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Help article not found or unpublished.",
            )
        return _to_article_response(article)

    # ─── Public & Portal Legal Documents ─────────────────────────────────────

    async def _ensure_split_privacy_documents(self) -> None:
        """
        Ensure independent 'player_privacy' and 'club_privacy' legal documents exist.
        When an existing database only has legacy 'privacy_policy', migrate its version history
        non-destructively into both split records without losing published/draft/archived versions.
        """
        docs_res = await self.db.execute(
            select(LegalDocument).options(selectinload(LegalDocument.versions))
        )
        all_docs = {d.document_type: d for d in docs_res.scalars().all()}
        if (
            LegalDocumentType.PLAYER_PRIVACY.value in all_docs
            and LegalDocumentType.CLUB_PRIVACY.value in all_docs
        ):
            return

        defaults_by_type = {item["document_type"]: item for item in DEFAULT_LEGAL_DOCUMENTS}
        legacy_doc = all_docs.get(LegalDocumentType.PRIVACY_POLICY.value)
        now = datetime.now(timezone.utc)
        changed = False

        for split_type in (
            LegalDocumentType.PLAYER_PRIVACY.value,
            LegalDocumentType.CLUB_PRIVACY.value,
        ):
            if split_type in all_docs:
                continue
            default_item = defaults_by_type.get(split_type)
            if not default_item:
                continue
            roles = default_item.get("applicable_roles") or DEFAULT_APPLICABLE_ROLES_BY_TYPE.get(
                split_type, [LegalAudienceRole.PLAYER.value]
            )
            new_doc = LegalDocument(
                id=uuid.uuid4(),
                document_type=split_type,
                title=default_item["title"],
                target_audience=default_item["target_audience"],
                applicable_roles=json.dumps(roles),
                is_mandatory=True,
                requires_club_scope=False,
                created_at=now,
                updated_at=now,
            )
            self.db.add(new_doc)
            await self.db.flush()

            if legacy_doc and legacy_doc.versions:
                sorted_vers = sorted(
                    legacy_doc.versions,
                    key=lambda x: _as_utc(x.created_at) or now,
                )
                for src_ver in sorted_vers:
                    src_title = (src_ver.title or "").strip()
                    ver_title = (
                        default_item["title"]
                        if not src_title or src_title.lower() in ("privacy policy", "pickleball privacy policy")
                        else src_title
                    )
                    cloned_ver = LegalDocumentVersion(
                        id=uuid.uuid4(),
                        document_id=new_doc.id,
                        version=src_ver.version,
                        title=ver_title,
                        content=src_ver.content,
                        status=src_ver.status,
                        effective_date=src_ver.effective_date,
                        published_at=src_ver.published_at,
                        requires_renewed_acceptance=src_ver.requires_renewed_acceptance,
                        change_summary=src_ver.change_summary,
                        created_by_user_id=src_ver.created_by_user_id,
                        created_at=src_ver.created_at or now,
                        updated_at=src_ver.updated_at or now,
                    )
                    self.db.add(cloned_ver)
            else:
                new_ver = LegalDocumentVersion(
                    id=uuid.uuid4(),
                    document_id=new_doc.id,
                    version=default_item["version"],
                    title=default_item["title"],
                    content=default_item["content"].strip(),
                    status=DocumentVersionStatus.PUBLISHED.value,
                    effective_date=now,
                    published_at=now,
                    requires_renewed_acceptance=False,
                    change_summary=default_item.get("change_summary"),
                    created_at=now,
                    updated_at=now,
                )
                self.db.add(new_ver)
            changed = True

        if legacy_doc:
            legacy_roles = _parse_doc_roles(legacy_doc)
            if "player" in legacy_roles or "club_owner" in legacy_roles:
                legacy_doc.applicable_roles = json.dumps([LegalAudienceRole.PLATFORM_ADMIN.value])
                legacy_doc.updated_at = now
                self.db.add(legacy_doc)
                changed = True

        if changed:
            await self.db.commit()

    async def get_published_document(
        self,
        document_type: str,
        version: str | None = None,
        audience: str | None = None,
    ) -> LegalDocumentVersionResponse:
        """
        Retrieve current published version (or specific published version) of a legal document.
        Accessible publicly without authentication.
        """
        doc_count = await self.db.scalar(select(func.count(LegalDocument.id))) or 0
        if doc_count == 0:
            await self.seed_defaults_if_empty()
        else:
            await self._ensure_split_privacy_documents()

        clean_req_type = (document_type or "").strip().lower()
        clean_audience = (audience or "").strip().lower()

        aliases = {
            "terms": LegalDocumentType.PLAYER_TERMS.value,
            "player_terms": LegalDocumentType.PLAYER_TERMS.value,
            "player-terms": LegalDocumentType.PLAYER_TERMS.value,
            "player_privacy": LegalDocumentType.PLAYER_PRIVACY.value,
            "player-privacy": LegalDocumentType.PLAYER_PRIVACY.value,
            "club_terms": LegalDocumentType.CLUB_TERMS.value,
            "club-terms": LegalDocumentType.CLUB_TERMS.value,
            "club_privacy": LegalDocumentType.CLUB_PRIVACY.value,
            "club-privacy": LegalDocumentType.CLUB_PRIVACY.value,
            "club_agreement": LegalDocumentType.CLUB_AGREEMENT.value,
            "club-agreement": LegalDocumentType.CLUB_AGREEMENT.value,
        }

        doc = None
        if clean_req_type in ("privacy", "privacy_policy", "privacy-policy"):
            candidate_types: list[str] = []
            if clean_audience == "club":
                candidate_types = [
                    LegalDocumentType.CLUB_PRIVACY.value,
                    LegalDocumentType.PRIVACY_POLICY.value,
                ]
            elif clean_audience == "player":
                candidate_types = [
                    LegalDocumentType.PLAYER_PRIVACY.value,
                    LegalDocumentType.PRIVACY_POLICY.value,
                ]
            else:
                candidate_types = [
                    LegalDocumentType.PLAYER_PRIVACY.value,
                    LegalDocumentType.PRIVACY_POLICY.value,
                ]
            for c_type in candidate_types:
                doc_res = await self.db.execute(
                    select(LegalDocument).where(LegalDocument.document_type == c_type)
                )
                doc = doc_res.scalar_one_or_none()
                if doc:
                    break
        else:
            resolved_type = aliases.get(clean_req_type, clean_req_type)
            doc_res = await self.db.execute(
                select(LegalDocument).where(LegalDocument.document_type == resolved_type)
            )
            doc = doc_res.scalar_one_or_none()

        if not doc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Legal document '{document_type}' not found.",
            )

        now = datetime.now(timezone.utc)
        ver_stmt = select(LegalDocumentVersion).where(
            LegalDocumentVersion.document_id == doc.id,
        )
        if version:
            ver_stmt = ver_stmt.where(
                LegalDocumentVersion.version == version,
                LegalDocumentVersion.status.in_([DocumentVersionStatus.PUBLISHED.value, DocumentVersionStatus.ARCHIVED.value]),
            )
            ver_res = await self.db.execute(ver_stmt)
            ver = ver_res.scalars().first()
        else:
            ver_stmt = ver_stmt.where(
                LegalDocumentVersion.status == DocumentVersionStatus.PUBLISHED.value
            ).order_by(desc(LegalDocumentVersion.published_at), desc(LegalDocumentVersion.created_at))
            ver_res = await self.db.execute(ver_stmt)
            candidates = ver_res.scalars().all()
            ver = next((v for v in candidates if _is_version_effective(v, now)), None)
            if not ver and candidates:
                # Fallback to most recent published only if all published have future effective dates
                ver = candidates[0]
        if not ver:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No published version found for document '{doc.title}'.",
            )
        return _to_version_response(ver)

    async def resolve_user_legal_contexts(
        self,
        user: User,
        club_id: UUID | None = None,
    ) -> list[tuple[UUID | None, str, str | None]]:
        """
        Authoritative backend role resolution for legal-document applicability.
        Returns ordered tuples of (club_id, legal_role, club_name).
        Never trusts frontend-supplied role labels.
        """
        settings = get_settings()
        owner_emails = {
            e.lower().strip()
            for e in (settings.PLATFORM_OWNER_EMAILS or [])
            if e and e.strip()
        }
        user_email = (user.email or "").lower().strip()
        if user_email and user_email in owner_emails:
            return [(None, LegalAudienceRole.PLATFORM_ADMIN.value, None)]

        staff_stmt = (
            select(ClubMembership, Club.name)
            .join(Club, Club.id == ClubMembership.club_id)
            .where(
                ClubMembership.user_id == user.id,
                ClubMembership.is_active.is_(True),
            )
            .order_by(ClubMembership.created_at.asc())
        )
        staff_rows = (await self.db.execute(staff_stmt)).all()

        if club_id is not None:
            for membership, c_name in staff_rows:
                if membership.club_id == club_id:
                    return [(membership.club_id, membership.role.value, c_name)]

            # Verify whether the user is actually a player at this club or globally
            player_at_club = await self.db.scalar(
                select(ClubPlayerMembership.id).where(
                    ClubPlayerMembership.user_id == user.id,
                    ClubPlayerMembership.club_id == club_id,
                    ClubPlayerMembership.status == PlayerMembershipStatus.ACTIVE,
                )
            )
            if player_at_club is not None or not staff_rows:
                return [(None, LegalAudienceRole.PLAYER.value, None)]

            # If user holds active staff roles elsewhere and passed a non-member club_id,
            # fail safe by still enforcing their real authoritative staff contexts.
            return [
                (membership.club_id, membership.role.value, c_name)
                for membership, c_name in staff_rows
            ]

        if staff_rows:
            contexts: list[tuple[UUID | None, str, str | None]] = [
                (membership.club_id, membership.role.value, c_name)
                for membership, c_name in staff_rows
            ]
            # Only also include Player context if user genuinely registered as a player
            # or holds active ClubPlayerMemberships (never because of internal owner PlayerProfile).
            has_player_club_membership = (
                await self.db.scalar(
                    select(ClubPlayerMembership.id).where(
                        ClubPlayerMembership.user_id == user.id,
                        ClubPlayerMembership.status == PlayerMembershipStatus.ACTIVE,
                    )
                )
                is not None
            )
            if (
                user.registration_source == "player_registration"
                or has_player_club_membership
            ):
                contexts.append((None, LegalAudienceRole.PLAYER.value, None))
            return contexts

        return [(None, LegalAudienceRole.PLAYER.value, None)]

    async def list_pending_acceptances(
        self,
        user: User,
        club_id: UUID | None = None,
        auto_seed: bool = True,
    ) -> PendingAcceptancesResponse:
        """
        Compute which published & effective legal documents currently require acceptance
        by the authenticated user, strictly filtered by authoritative backend role metadata
        and club scope.
        """
        if auto_seed:
            await self.seed_defaults_if_empty()

        contexts = await self.resolve_user_legal_contexts(user, club_id=club_id)
        resolved_roles: list[str] = []
        for _, r, _ in contexts:
            if r not in resolved_roles:
                resolved_roles.append(r)
        primary_role = resolved_roles[0] if resolved_roles else LegalAudienceRole.PLAYER.value

        docs_stmt = (
            select(LegalDocument)
            .options(
                selectinload(
                    LegalDocument.versions.and_(
                        LegalDocumentVersion.status == DocumentVersionStatus.PUBLISHED.value
                    )
                )
            )
            .order_by(LegalDocument.created_at.asc())
        )
        res = await self.db.execute(docs_stmt)
        documents = res.scalars().all()

        now = datetime.now(timezone.utc)
        pending_items: list[PendingAcceptanceItem] = []
        has_split_privacy = any(
            d.document_type == LegalDocumentType.PLAYER_PRIVACY.value for d in documents
        ) and any(d.document_type == LegalDocumentType.CLUB_PRIVACY.value for d in documents)

        for doc in documents:
            if not getattr(doc, "is_mandatory", True):
                continue
            if has_split_privacy and doc.document_type == LegalDocumentType.PRIVACY_POLICY.value:
                if LegalAudienceRole.PLATFORM_ADMIN.value not in resolved_roles:
                    continue

            doc_roles = _parse_doc_roles(doc)
            matching_contexts = [ctx for ctx in contexts if ctx[1] in doc_roles]
            if not matching_contexts:
                continue

            published_vers = [
                v for v in doc.versions if _is_version_effective(v, now)
            ]
            if not published_vers:
                continue
            published_vers.sort(
                key=lambda x: (_as_utc(x.published_at) or _as_utc(x.created_at) or now),
                reverse=True,
            )
            curr_ver = published_vers[0]

            requires_scope = bool(getattr(doc, "requires_club_scope", False))
            if requires_scope:
                seen_club_ids: set[UUID | None] = set()
                for ctx_club_id, ctx_role, ctx_club_name in matching_contexts:
                    if ctx_club_id in seen_club_ids:
                        continue
                    seen_club_ids.add(ctx_club_id)

                    acc_stmt = select(LegalAcceptance.id).where(
                        LegalAcceptance.user_id == user.id,
                        LegalAcceptance.document_id == doc.id,
                        LegalAcceptance.version_id == curr_ver.id,
                    )
                    ever_stmt = select(LegalAcceptance.id).where(
                        LegalAcceptance.user_id == user.id,
                        LegalAcceptance.document_id == doc.id,
                    )
                    if ctx_club_id is not None:
                        acc_stmt = acc_stmt.where(LegalAcceptance.club_id == ctx_club_id)
                        ever_stmt = ever_stmt.where(LegalAcceptance.club_id == ctx_club_id)
                    else:
                        acc_stmt = acc_stmt.where(LegalAcceptance.club_id.is_(None))
                        ever_stmt = ever_stmt.where(LegalAcceptance.club_id.is_(None))

                    accepted = await self.db.scalar(acc_stmt)
                    if not accepted:
                        ever_accepted = await self.db.scalar(ever_stmt)
                        if (not ever_accepted) or curr_ver.requires_renewed_acceptance:
                            pending_items.append(
                                PendingAcceptanceItem(
                                    document_type=doc.document_type,
                                    document_title=normalize_product_name(doc.title),
                                    document_id=doc.id,
                                    version_id=curr_ver.id,
                                    version=curr_ver.version,
                                    effective_date=curr_ver.effective_date,
                                    requires_renewed_acceptance=curr_ver.requires_renewed_acceptance,
                                    is_mandatory=bool(doc.is_mandatory),
                                    requires_club_scope=True,
                                    applicable_roles=doc_roles,
                                    required_for_role=ctx_role,
                                    club_id=ctx_club_id,
                                    club_name=ctx_club_name,
                                    content_summary=normalize_product_name(
                                        curr_ver.change_summary or doc.title
                                    ),
                                )
                            )
            else:
                accepted = await self.db.scalar(
                    select(LegalAcceptance.id).where(
                        LegalAcceptance.user_id == user.id,
                        LegalAcceptance.document_id == doc.id,
                        LegalAcceptance.version_id == curr_ver.id,
                    )
                )
                if not accepted:
                    ever_accepted = await self.db.scalar(
                        select(LegalAcceptance.id).where(
                            LegalAcceptance.user_id == user.id,
                            LegalAcceptance.document_id == doc.id,
                        )
                    )
                    if (not ever_accepted) or curr_ver.requires_renewed_acceptance:
                        pending_items.append(
                            PendingAcceptanceItem(
                                document_type=doc.document_type,
                                document_title=normalize_product_name(doc.title),
                                document_id=doc.id,
                                version_id=curr_ver.id,
                                version=curr_ver.version,
                                effective_date=curr_ver.effective_date,
                                requires_renewed_acceptance=curr_ver.requires_renewed_acceptance,
                                is_mandatory=bool(doc.is_mandatory),
                                requires_club_scope=False,
                                applicable_roles=doc_roles,
                                required_for_role=matching_contexts[0][1],
                                club_id=None,
                                club_name=None,
                                content_summary=normalize_product_name(
                                    curr_ver.change_summary or doc.title
                                ),
                            )
                        )

        return PendingAcceptancesResponse(
            pending_documents=pending_items,
            has_pending=len(pending_items) > 0,
            resolved_role=primary_role,
            resolved_roles=resolved_roles,
        )

    async def record_acceptance(
        self,
        user: User,
        payload: LegalAcceptanceCreateRequest,
        ip_address: str | None = None,
        user_agent: str | None = None,
        auto_seed: bool = True,
    ) -> LegalAcceptanceResponse:
        """
        Record user acceptance of an applicable, published legal document version.
        Validates role applicability & club scope from authoritative backend identity
        and preserves immutable version history with strict idempotency.
        """
        if auto_seed:
            await self.seed_defaults_if_empty()
        clean_type = payload.document_type.strip().lower()
        doc_stmt = select(LegalDocument).where(LegalDocument.document_type == clean_type)
        doc = (await self.db.execute(doc_stmt)).scalar_one_or_none()
        if not doc:
            if clean_type in (
                LegalDocumentType.PLAYER_PRIVACY.value,
                LegalDocumentType.CLUB_PRIVACY.value,
            ):
                fallback_stmt = select(LegalDocument).where(
                    LegalDocument.document_type == LegalDocumentType.PRIVACY_POLICY.value
                )
                doc = (await self.db.execute(fallback_stmt)).scalar_one_or_none()
            elif clean_type == LegalDocumentType.PRIVACY_POLICY.value:
                preferred_split = (
                    LegalDocumentType.CLUB_PRIVACY.value
                    if payload.source == "club_registration" or payload.club_id is not None
                    else LegalDocumentType.PLAYER_PRIVACY.value
                )
                fallback_stmt = select(LegalDocument).where(
                    LegalDocument.document_type == preferred_split
                )
                doc = (await self.db.execute(fallback_stmt)).scalar_one_or_none()
        if not doc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Legal document type '{payload.document_type}' not found.",
            )

        now = datetime.now(timezone.utc)
        if payload.version_id:
            ver = await self.db.get(LegalDocumentVersion, payload.version_id)
            if not ver or ver.document_id != doc.id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Specified document version not found.",
                )
            if not _is_version_effective(ver, now):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Only currently effective published document versions can be accepted.",
                )
        else:
            ver_stmt = (
                select(LegalDocumentVersion)
                .where(
                    LegalDocumentVersion.document_id == doc.id,
                    LegalDocumentVersion.status == DocumentVersionStatus.PUBLISHED.value,
                )
                .order_by(desc(LegalDocumentVersion.published_at), desc(LegalDocumentVersion.created_at))
            )
            candidates = (await self.db.execute(ver_stmt)).scalars().all()
            ver = next((v for v in candidates if _is_version_effective(v, now)), None)
            if not ver:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="No published version available for acceptance.",
                )

        # Authoritative backend role validation
        contexts = await self.resolve_user_legal_contexts(user, club_id=payload.club_id)
        doc_roles = _parse_doc_roles(doc)
        matching_contexts = [ctx for ctx in contexts if ctx[1] in doc_roles]

        if not matching_contexts and payload.source == "club_registration" and doc.document_type in (
            LegalDocumentType.CLUB_TERMS.value,
            LegalDocumentType.CLUB_PRIVACY.value,
            LegalDocumentType.PRIVACY_POLICY.value,
        ):
            has_app = await self.db.scalar(
                select(ClubApplication.id).where(ClubApplication.user_id == user.id)
            )
            if has_app is not None:
                matching_contexts = [(None, LegalAudienceRole.CLUB_OWNER.value, None)]

        if not matching_contexts:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Legal document '{doc.title}' does not apply to your account role.",
            )

        requires_scope = bool(getattr(doc, "requires_club_scope", False))
        target_club_id: UUID | None = None
        accepted_role = matching_contexts[0][1]
        club_name: str | None = None

        if requires_scope:
            if payload.club_id is not None:
                matched_for_club = next(
                    (ctx for ctx in matching_contexts if ctx[0] == payload.club_id),
                    None,
                )
                if not matched_for_club:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="You do not hold the required role for this club to accept this agreement.",
                    )
                target_club_id = matched_for_club[0]
                accepted_role = matched_for_club[1]
                club_name = matched_for_club[2]
            else:
                club_scoped_matches = [ctx for ctx in matching_contexts if ctx[0] is not None]
                if len(club_scoped_matches) == 1:
                    target_club_id = club_scoped_matches[0][0]
                    accepted_role = club_scoped_matches[0][1]
                    club_name = club_scoped_matches[0][2]
                elif len(club_scoped_matches) > 1:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"club_id is required when accepting '{doc.title}' for accounts with multiple clubs.",
                    )
                else:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"club_id is required when accepting '{doc.title}'.",
                    )

        # Idempotent check scoped accurately
        existing_stmt = select(LegalAcceptance).where(
            LegalAcceptance.user_id == user.id,
            LegalAcceptance.document_id == doc.id,
            LegalAcceptance.version_id == ver.id,
        )
        if requires_scope:
            existing_stmt = existing_stmt.where(LegalAcceptance.club_id == target_club_id)
        else:
            existing_stmt = existing_stmt.where(LegalAcceptance.club_id.is_(None))

        existing = (await self.db.execute(existing_stmt)).scalar_one_or_none()
        if existing:
            item = LegalAcceptanceResponse.model_validate(existing)
            item.document_title = normalize_product_name(doc.title)
            if club_name:
                item.club_name = club_name
            return item

        if target_club_id and not club_name:
            club = await self.db.get(Club, target_club_id)
            if club:
                club_name = club.name

        acceptance = LegalAcceptance(
            id=uuid.uuid4(),
            user_id=user.id,
            document_id=doc.id,
            version_id=ver.id,
            document_type=doc.document_type,
            document_version=ver.version,
            club_id=target_club_id,
            accepted_role=accepted_role,
            source=payload.source or "user_prompt",
            ip_address=ip_address,
            user_agent=user_agent,
            accepted_at=datetime.now(timezone.utc),
        )
        self.db.add(acceptance)
        try:
            await self.db.commit()
            await self.db.refresh(acceptance)
        except IntegrityError:
            await self.db.rollback()
            existing = (await self.db.execute(existing_stmt)).scalar_one()
            item = LegalAcceptanceResponse.model_validate(existing)
            item.document_title = normalize_product_name(doc.title)
            if club_name:
                item.club_name = club_name
            return item

        try:
            await dispatch_event(
                EventType.LEGAL_ACCEPTANCE_UPDATED,
                data={
                    "document_type": doc.document_type,
                    "document_id": str(doc.id),
                    "version_id": str(ver.id),
                    "version": ver.version,
                    "club_id": str(target_club_id) if target_club_id else None,
                    "accepted_role": accepted_role,
                },
                user_id=user.id,
            )
        except Exception as exc:
            logger.debug("WS dispatch failed for legal acceptance update: %s", exc)

        resp = LegalAcceptanceResponse.model_validate(acceptance)
        resp.document_title = normalize_product_name(doc.title)
        resp.club_name = club_name
        return resp

    async def list_user_acceptances(self, user: User) -> list[LegalAcceptanceResponse]:
        """List chronological acceptance history for authenticated user."""
        stmt = (
            select(LegalAcceptance)
            .options(selectinload(LegalAcceptance.document), selectinload(LegalAcceptance.club))
            .where(LegalAcceptance.user_id == user.id)
            .order_by(desc(LegalAcceptance.accepted_at))
        )
        res = await self.db.execute(stmt)
        records = res.scalars().all()
        out = []
        for r in records:
            item = LegalAcceptanceResponse.model_validate(r)
            item.document_title = r.document.title if r.document else r.document_type
            item.club_name = r.club.name if r.club else None
            out.append(item)
        return out

    # ─── Platform Admin Help Management ──────────────────────────────────────

    async def admin_list_categories(self) -> list[HelpCategoryResponse]:
        stmt = select(HelpCategory).order_by(HelpCategory.display_order.asc(), HelpCategory.name.asc())
        res = await self.db.execute(stmt)
        return [HelpCategoryResponse.model_validate(c) for c in res.scalars().all()]

    async def admin_create_category(self, payload: HelpCategoryCreateRequest) -> HelpCategoryResponse:
        slug = payload.slug or _slugify(payload.name)
        existing = await self.db.scalar(select(HelpCategory.id).where(HelpCategory.slug == slug))
        if existing:
            slug = f"{slug}-{uuid.uuid4().hex[:4]}"

        cat = HelpCategory(
            id=uuid.uuid4(),
            name=payload.name.strip(),
            slug=slug,
            description=payload.description.strip() if payload.description else None,
            target_audience=payload.target_audience or ContentAudience.ALL.value,
            display_order=payload.display_order,
            is_published=payload.is_published,
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        )
        self.db.add(cat)
        await self.db.commit()
        await self.db.refresh(cat)
        return HelpCategoryResponse.model_validate(cat)

    async def admin_update_category(self, category_id: UUID, payload: HelpCategoryUpdateRequest) -> HelpCategoryResponse:
        cat = await self.db.get(HelpCategory, category_id)
        if not cat:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found")

        if payload.name is not None:
            cat.name = payload.name.strip()
        if payload.slug is not None:
            cat.slug = _slugify(payload.slug)
        if payload.description is not None:
            cat.description = payload.description.strip() if payload.description else None
        if payload.target_audience is not None:
            cat.target_audience = payload.target_audience
        if payload.display_order is not None:
            cat.display_order = payload.display_order
        if payload.is_published is not None:
            cat.is_published = payload.is_published

        cat.updated_at = datetime.now(timezone.utc)
        self.db.add(cat)
        await self.db.commit()
        await self.db.refresh(cat)
        return HelpCategoryResponse.model_validate(cat)

    async def admin_delete_category(self, category_id: UUID) -> dict[str, str]:
        cat = await self.db.get(HelpCategory, category_id)
        if not cat:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found")
        await self.db.delete(cat)
        await self.db.commit()
        return {"message": "Category deleted successfully."}

    # FAQs
    async def admin_list_faqs(self) -> FAQsListResponse:
        stmt = select(FAQ).options(selectinload(FAQ.category)).order_by(FAQ.display_order.asc(), FAQ.created_at.asc())
        res = await self.db.execute(stmt)
        faqs = res.scalars().all()
        items = [_to_faq_response(f) for f in faqs]
        return FAQsListResponse(items=items, total=len(items))

    async def admin_create_faq(self, payload: FAQCreateRequest) -> FAQResponse:
        faq = FAQ(
            id=uuid.uuid4(),
            category_id=payload.category_id,
            question=payload.question.strip(),
            answer=payload.answer.strip(),
            target_audience=payload.target_audience or ContentAudience.ALL.value,
            is_published=payload.is_published,
            display_order=payload.display_order,
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        )
        self.db.add(faq)
        await self.db.commit()
        await self.db.refresh(faq)
        return FAQResponse.model_validate(faq)

    async def admin_update_faq(self, faq_id: UUID, payload: FAQUpdateRequest) -> FAQResponse:
        faq = await self.db.get(FAQ, faq_id)
        if not faq:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="FAQ not found")
        if payload.category_id is not None:
            faq.category_id = payload.category_id
        if payload.question is not None:
            faq.question = payload.question.strip()
        if payload.answer is not None:
            faq.answer = payload.answer.strip()
        if payload.target_audience is not None:
            faq.target_audience = payload.target_audience
        if payload.is_published is not None:
            faq.is_published = payload.is_published
        if payload.display_order is not None:
            faq.display_order = payload.display_order

        faq.updated_at = datetime.now(timezone.utc)
        self.db.add(faq)
        await self.db.commit()
        await self.db.refresh(faq)
        return FAQResponse.model_validate(faq)

    async def admin_delete_faq(self, faq_id: UUID) -> dict[str, str]:
        faq = await self.db.get(FAQ, faq_id)
        if not faq:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="FAQ not found")
        await self.db.delete(faq)
        await self.db.commit()
        return {"message": "FAQ deleted successfully."}

    # Articles
    async def admin_list_articles(self) -> HelpArticlesListResponse:
        stmt = (
            select(HelpArticle)
            .options(selectinload(HelpArticle.category))
            .order_by(HelpArticle.display_order.asc(), HelpArticle.created_at.asc())
        )
        res = await self.db.execute(stmt)
        articles = res.scalars().all()
        items = [_to_article_response(a) for a in articles]
        return HelpArticlesListResponse(items=items, total=len(items))

    async def admin_create_article(self, payload: HelpArticleCreateRequest) -> HelpArticleResponse:
        slug = payload.slug or _slugify(payload.title)
        existing = await self.db.scalar(select(HelpArticle.id).where(HelpArticle.slug == slug))
        if existing:
            slug = f"{slug}-{uuid.uuid4().hex[:4]}"

        article = HelpArticle(
            id=uuid.uuid4(),
            category_id=payload.category_id,
            title=payload.title.strip(),
            slug=slug,
            content=payload.content.strip(),
            target_audience=payload.target_audience or ContentAudience.ALL.value,
            is_published=payload.is_published,
            display_order=payload.display_order,
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        )
        self.db.add(article)
        await self.db.commit()
        await self.db.refresh(article)
        return HelpArticleResponse.model_validate(article)

    async def admin_update_article(self, article_id: UUID, payload: HelpArticleUpdateRequest) -> HelpArticleResponse:
        article = await self.db.get(HelpArticle, article_id)
        if not article:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Article not found")

        if payload.category_id is not None:
            article.category_id = payload.category_id
        if payload.title is not None:
            article.title = payload.title.strip()
        if payload.slug is not None:
            article.slug = _slugify(payload.slug)
        if payload.content is not None:
            article.content = payload.content.strip()
        if payload.target_audience is not None:
            article.target_audience = payload.target_audience
        if payload.is_published is not None:
            article.is_published = payload.is_published
        if payload.display_order is not None:
            article.display_order = payload.display_order

        article.updated_at = datetime.now(timezone.utc)
        self.db.add(article)
        await self.db.commit()
        await self.db.refresh(article)
        return HelpArticleResponse.model_validate(article)

    async def admin_delete_article(self, article_id: UUID) -> dict[str, str]:
        article = await self.db.get(HelpArticle, article_id)
        if not article:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Article not found")
        await self.db.delete(article)
        await self.db.commit()
        return {"message": "Article deleted successfully."}

    # ─── Platform Admin Legal Documents Management ───────────────────────────

    async def admin_list_documents(self) -> list[LegalDocumentResponse]:
        """List all managed legal documents with their current published version."""
        await self.seed_defaults_if_empty()
        stmt = (
            select(LegalDocument)
            .options(selectinload(LegalDocument.versions))
            .order_by(LegalDocument.created_at.asc())
        )
        res = await self.db.execute(stmt)
        docs = res.scalars().all()
        has_split_privacy = any(
            d.document_type == LegalDocumentType.PLAYER_PRIVACY.value for d in docs
        ) and any(d.document_type == LegalDocumentType.CLUB_PRIVACY.value for d in docs)

        canonical_order = {
            LegalDocumentType.PLAYER_TERMS.value: 1,
            LegalDocumentType.PLAYER_PRIVACY.value: 2,
            LegalDocumentType.CLUB_TERMS.value: 3,
            LegalDocumentType.CLUB_PRIVACY.value: 4,
            LegalDocumentType.CLUB_AGREEMENT.value: 5,
        }
        docs_sorted = sorted(
            docs,
            key=lambda d: (canonical_order.get(d.document_type, 99), str(d.created_at or "")),
        )

        out = []
        for d in docs_sorted:
            if has_split_privacy and d.document_type == LegalDocumentType.PRIVACY_POLICY.value:
                continue
            resp = LegalDocumentResponse.model_validate(d)
            published_vers = [v for v in d.versions if v.status == DocumentVersionStatus.PUBLISHED.value]
            if published_vers:
                published_vers.sort(key=lambda x: x.published_at or x.created_at, reverse=True)
                resp.current_version = _to_version_response(published_vers[0])
            out.append(resp)
        return out

    async def admin_get_document(self, document_id: UUID) -> LegalDocumentDetailResponse:
        """Get legal document details with complete version history."""
        stmt = (
            select(LegalDocument)
            .options(selectinload(LegalDocument.versions))
            .where(LegalDocument.id == document_id)
        )
        res = await self.db.execute(stmt)
        doc = res.scalar_one_or_none()
        if not doc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Legal document not found.")

        resp = LegalDocumentDetailResponse.model_validate(doc)
        published_vers = [v for v in doc.versions if v.status == DocumentVersionStatus.PUBLISHED.value]
        if published_vers:
            published_vers.sort(key=lambda x: x.published_at or x.created_at, reverse=True)
            resp.current_version = _to_version_response(published_vers[0])
        resp.versions = [_to_version_response(v) for v in doc.versions]
        resp.versions.sort(key=lambda x: x.created_at, reverse=True)
        return resp

    async def admin_get_document_by_type(self, document_type: str) -> LegalDocumentDetailResponse:
        """Get legal document details with complete version history by document type."""
        await self.seed_defaults_if_empty()
        clean_type = (document_type or "").strip().lower().replace("-", "_")
        stmt = (
            select(LegalDocument)
            .options(selectinload(LegalDocument.versions))
            .where(LegalDocument.document_type == clean_type)
        )
        res = await self.db.execute(stmt)
        doc = res.scalars().first()
        if not doc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Legal document of type '{document_type}' not found."
            )

        resp = LegalDocumentDetailResponse.model_validate(doc)
        published_vers = [v for v in doc.versions if v.status == DocumentVersionStatus.PUBLISHED.value]
        if published_vers:
            published_vers.sort(key=lambda x: x.published_at or x.created_at, reverse=True)
            resp.current_version = _to_version_response(published_vers[0])
        resp.versions = [_to_version_response(v) for v in doc.versions]
        resp.versions.sort(key=lambda x: x.created_at, reverse=True)
        return resp

    async def admin_create_version(
        self,
        document_id: UUID,
        payload: LegalDocumentVersionCreateRequest,
        admin_user: User,
    ) -> LegalDocumentVersionResponse:
        """Create a new draft version for a legal document."""
        doc = await self.db.get(LegalDocument, document_id)
        if not doc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Legal document not found.")

        # Check version duplicate
        dup = await self.db.scalar(
            select(LegalDocumentVersion.id).where(
                LegalDocumentVersion.document_id == document_id,
                LegalDocumentVersion.version == payload.version.strip(),
            )
        )
        if dup:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Version '{payload.version}' already exists for this document.",
            )

        ver = LegalDocumentVersion(
            id=uuid.uuid4(),
            document_id=doc.id,
            version=payload.version.strip(),
            title=payload.title.strip(),
            content=payload.content.strip(),
            status=DocumentVersionStatus.DRAFT.value,
            effective_date=payload.effective_date or datetime.now(timezone.utc),
            requires_renewed_acceptance=payload.requires_renewed_acceptance,
            change_summary=payload.change_summary.strip() if payload.change_summary else None,
            created_by_user_id=admin_user.id,
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        )
        self.db.add(ver)
        await self.db.commit()
        await self.db.refresh(ver)
        return LegalDocumentVersionResponse.model_validate(ver)

    async def admin_update_version(
        self,
        version_id: UUID,
        payload: LegalDocumentVersionUpdateRequest,
    ) -> LegalDocumentVersionResponse:
        """Update draft document version."""
        ver = await self.db.get(LegalDocumentVersion, version_id)
        if not ver:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Version not found.")

        if ver.status == DocumentVersionStatus.ARCHIVED.value:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Archived versions cannot be modified.",
            )

        if payload.title is not None:
            ver.title = payload.title.strip()
        if payload.content is not None:
            ver.content = payload.content.strip()
        if payload.requires_renewed_acceptance is not None:
            ver.requires_renewed_acceptance = payload.requires_renewed_acceptance
        if payload.change_summary is not None:
            ver.change_summary = payload.change_summary.strip() if payload.change_summary else None
        if payload.effective_date is not None:
            ver.effective_date = payload.effective_date

        ver.updated_at = datetime.now(timezone.utc)
        self.db.add(ver)
        await self.db.commit()
        await self.db.refresh(ver)

        doc = await self.db.get(LegalDocument, ver.document_id)
        if doc:
            try:
                await dispatch_event(
                    EventType.LEGAL_DOCUMENT_PUBLISHED,
                    data={
                        "document_id": str(doc.id),
                        "document_type": doc.document_type,
                        "document_title": normalize_product_name(doc.title),
                        "target_audience": doc.target_audience,
                        "applicable_roles": _parse_doc_roles(doc),
                        "is_mandatory": bool(doc.is_mandatory),
                        "requires_club_scope": bool(doc.requires_club_scope),
                        "version_id": str(ver.id),
                        "version": ver.version,
                        "requires_renewed_acceptance": bool(ver.requires_renewed_acceptance),
                        "effective_date": ver.effective_date.isoformat() if ver.effective_date else None,
                    },
                )
            except Exception as exc:
                logger.debug("WS dispatch failed for legal document publish: %s", exc)

        return LegalDocumentVersionResponse.model_validate(ver)

    async def admin_create_document(
        self,
        payload: LegalDocumentCreateRequest,
    ) -> LegalDocumentResponse:
        """Create a new configured legal document with explicit role applicability."""
        clean_type = _slugify(payload.document_type).replace("-", "_")
        if not clean_type:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid document_type identifier.",
            )
        existing = await self.db.scalar(
            select(LegalDocument.id).where(LegalDocument.document_type == clean_type)
        )
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Legal document type '{clean_type}' already exists.",
            )
        roles = _normalize_roles_list(payload.applicable_roles)
        if not roles:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="At least one valid applicable role must be specified.",
            )
        now = datetime.now(timezone.utc)
        doc = LegalDocument(
            id=uuid.uuid4(),
            document_type=clean_type,
            title=payload.title.strip(),
            target_audience=payload.target_audience.strip().lower(),
            applicable_roles=json.dumps(roles),
            is_mandatory=payload.is_mandatory,
            requires_club_scope=payload.requires_club_scope,
            created_at=now,
            updated_at=now,
        )
        self.db.add(doc)
        await self.db.commit()
        await self.db.refresh(doc)
        return LegalDocumentResponse.model_validate(doc)

    async def list_applicable_documents(
        self,
        user: User,
        club_id: UUID | None = None,
    ) -> list[LegalDocumentResponse]:
        """List published legal documents applicable to the authenticated user's authoritative role(s)."""
        await self.seed_defaults_if_empty()
        contexts = await self.resolve_user_legal_contexts(user, club_id=club_id)
        resolved_roles = {r for _, r, _ in contexts}

        stmt = (
            select(LegalDocument)
            .options(selectinload(LegalDocument.versions))
            .order_by(LegalDocument.created_at.asc())
        )
        docs = (await self.db.execute(stmt)).scalars().all()
        now = datetime.now(timezone.utc)
        has_split_privacy = any(
            d.document_type == LegalDocumentType.PLAYER_PRIVACY.value for d in docs
        ) and any(d.document_type == LegalDocumentType.CLUB_PRIVACY.value for d in docs)
        out: list[LegalDocumentResponse] = []
        for d in docs:
            if has_split_privacy and d.document_type == LegalDocumentType.PRIVACY_POLICY.value:
                if LegalAudienceRole.PLATFORM_ADMIN.value not in resolved_roles:
                    continue
            doc_roles = _parse_doc_roles(d)
            if not any(r in doc_roles for r in resolved_roles):
                continue
            published_vers = [v for v in d.versions if _is_version_effective(v, now)]
            if not published_vers:
                continue
            published_vers.sort(
                key=lambda x: (_as_utc(x.published_at) or _as_utc(x.created_at) or now),
                reverse=True,
            )
            resp = LegalDocumentResponse.model_validate(d)
            resp.current_version = _to_version_response(published_vers[0])
            out.append(resp)
        return out

    async def admin_update_document(
        self,
        document_id: UUID,
        payload: LegalDocumentMetadataUpdateRequest,
    ) -> LegalDocumentResponse:
        """Update legal document applicability metadata (roles, mandatory flag, scope)."""
        doc = await self.db.get(LegalDocument, document_id)
        if not doc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Legal document not found.")

        if payload.title is not None:
            doc.title = payload.title.strip()
        if payload.target_audience is not None:
            doc.target_audience = payload.target_audience.strip().lower()
        if payload.applicable_roles is not None:
            roles = _normalize_roles_list(payload.applicable_roles)
            if not roles:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="At least one valid applicable role must be specified.",
                )
            doc.applicable_roles = json.dumps(roles)
        if payload.is_mandatory is not None:
            doc.is_mandatory = payload.is_mandatory
        if payload.requires_club_scope is not None:
            doc.requires_club_scope = payload.requires_club_scope

        doc.updated_at = datetime.now(timezone.utc)
        self.db.add(doc)
        await self.db.commit()
        await self.db.refresh(doc)

        try:
            await dispatch_event(
                EventType.LEGAL_DOCUMENT_UPDATED,
                data={
                    "document_id": str(doc.id),
                    "document_type": doc.document_type,
                    "applicable_roles": _parse_doc_roles(doc),
                    "is_mandatory": bool(doc.is_mandatory),
                    "requires_club_scope": bool(doc.requires_club_scope),
                },
            )
        except Exception as exc:
            logger.debug("WS dispatch failed for legal document update: %s", exc)

        return LegalDocumentResponse.model_validate(doc)

    async def list_applicable_documents(
        self,
        user: User,
        club_id: UUID | None = None,
    ) -> list[LegalDocumentResponse]:
        """List published legal documents applicable to the authenticated user's authoritative role(s)."""
        await self.seed_defaults_if_empty()
        contexts = await self.resolve_user_legal_contexts(user, club_id=club_id)
        resolved_roles = {r for _, r, _ in contexts}

        stmt = (
            select(LegalDocument)
            .options(selectinload(LegalDocument.versions))
            .order_by(LegalDocument.created_at.asc())
        )
        docs = (await self.db.execute(stmt)).scalars().all()
        now = datetime.now(timezone.utc)
        has_split_privacy = any(
            d.document_type == LegalDocumentType.PLAYER_PRIVACY.value for d in docs
        ) and any(d.document_type == LegalDocumentType.CLUB_PRIVACY.value for d in docs)
        out: list[LegalDocumentResponse] = []
        for d in docs:
            if has_split_privacy and d.document_type == LegalDocumentType.PRIVACY_POLICY.value:
                if LegalAudienceRole.PLATFORM_ADMIN.value not in resolved_roles:
                    continue
            doc_roles = _parse_doc_roles(d)
            if not any(r in doc_roles for r in resolved_roles):
                continue
            published_vers = [v for v in d.versions if _is_version_effective(v, now)]
            if not published_vers:
                continue
            published_vers.sort(
                key=lambda x: (_as_utc(x.published_at) or _as_utc(x.created_at) or now),
                reverse=True,
            )
            resp = LegalDocumentResponse.model_validate(d)
            resp.current_version = _to_version_response(published_vers[0])
            out.append(resp)
        return out

    async def admin_publish_version(
        self,
        version_id: UUID,
        payload: LegalDocumentPublishRequest,
        admin_user: User,
    ) -> LegalDocumentVersionResponse:
        """
        Publish document version atomically.
        Archives any existing published version of the same document.
        """
        ver = await self.db.get(LegalDocumentVersion, version_id)
        if not ver:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Version not found.")

        # Archive other published versions of this document
        existing_published = (
            await self.db.execute(
                select(LegalDocumentVersion).where(
                    LegalDocumentVersion.document_id == ver.document_id,
                    LegalDocumentVersion.id != ver.id,
                    LegalDocumentVersion.status == DocumentVersionStatus.PUBLISHED.value,
                )
            )
        ).scalars().all()

        for ep in existing_published:
            ep.status = DocumentVersionStatus.ARCHIVED.value
            ep.updated_at = datetime.now(timezone.utc)
            self.db.add(ep)

        ver.status = DocumentVersionStatus.PUBLISHED.value
        ver.published_at = datetime.now(timezone.utc)
        if payload.effective_date:
            ver.effective_date = payload.effective_date
        elif not ver.effective_date:
            ver.effective_date = datetime.now(timezone.utc)

        ver.requires_renewed_acceptance = payload.requires_renewed_acceptance
        if payload.change_summary:
            ver.change_summary = payload.change_summary.strip()

        ver.updated_at = datetime.now(timezone.utc)
        self.db.add(ver)
        await self.db.commit()
        await self.db.refresh(ver)

        doc = await self.db.get(LegalDocument, ver.document_id)
        if doc:
            try:
                await dispatch_event(
                    EventType.LEGAL_DOCUMENT_PUBLISHED,
                    data={
                        "document_id": str(doc.id),
                        "document_type": doc.document_type,
                        "document_title": normalize_product_name(doc.title),
                        "target_audience": doc.target_audience,
                        "applicable_roles": _parse_doc_roles(doc),
                        "is_mandatory": bool(doc.is_mandatory),
                        "requires_club_scope": bool(doc.requires_club_scope),
                        "version_id": str(ver.id),
                        "version": ver.version,
                        "requires_renewed_acceptance": bool(ver.requires_renewed_acceptance),
                        "effective_date": ver.effective_date.isoformat() if ver.effective_date else None,
                    },
                )
            except Exception as exc:
                logger.debug("WS dispatch failed for legal document publish: %s", exc)

        return LegalDocumentVersionResponse.model_validate(ver)

    async def admin_create_document(
        self,
        payload: LegalDocumentCreateRequest,
    ) -> LegalDocumentResponse:
        """Create a new configured legal document with explicit role applicability."""
        clean_type = _slugify(payload.document_type).replace("-", "_")
        if not clean_type:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid document_type identifier.",
            )
        existing = await self.db.scalar(
            select(LegalDocument.id).where(LegalDocument.document_type == clean_type)
        )
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Legal document type '{clean_type}' already exists.",
            )
        roles = _normalize_roles_list(payload.applicable_roles)
        if not roles:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="At least one valid applicable role must be specified.",
            )
        now = datetime.now(timezone.utc)
        doc = LegalDocument(
            id=uuid.uuid4(),
            document_type=clean_type,
            title=payload.title.strip(),
            target_audience=payload.target_audience.strip().lower(),
            applicable_roles=json.dumps(roles),
            is_mandatory=payload.is_mandatory,
            requires_club_scope=payload.requires_club_scope,
            created_at=now,
            updated_at=now,
        )
        self.db.add(doc)
        await self.db.commit()
        await self.db.refresh(doc)
        return LegalDocumentResponse.model_validate(doc)

    async def list_applicable_documents(
        self,
        user: User,
        club_id: UUID | None = None,
    ) -> list[LegalDocumentResponse]:
        """List published legal documents applicable to the authenticated user's authoritative role(s)."""
        await self.seed_defaults_if_empty()
        contexts = await self.resolve_user_legal_contexts(user, club_id=club_id)
        resolved_roles = {r for _, r, _ in contexts}

        stmt = (
            select(LegalDocument)
            .options(selectinload(LegalDocument.versions))
            .order_by(LegalDocument.created_at.asc())
        )
        docs = (await self.db.execute(stmt)).scalars().all()
        now = datetime.now(timezone.utc)
        has_split_privacy = any(
            d.document_type == LegalDocumentType.PLAYER_PRIVACY.value for d in docs
        ) and any(d.document_type == LegalDocumentType.CLUB_PRIVACY.value for d in docs)
        out: list[LegalDocumentResponse] = []
        for d in docs:
            if has_split_privacy and d.document_type == LegalDocumentType.PRIVACY_POLICY.value:
                if LegalAudienceRole.PLATFORM_ADMIN.value not in resolved_roles:
                    continue
            doc_roles = _parse_doc_roles(d)
            if not any(r in doc_roles for r in resolved_roles):
                continue
            published_vers = [v for v in d.versions if _is_version_effective(v, now)]
            if not published_vers:
                continue
            published_vers.sort(
                key=lambda x: (_as_utc(x.published_at) or _as_utc(x.created_at) or now),
                reverse=True,
            )
            resp = LegalDocumentResponse.model_validate(d)
            resp.current_version = _to_version_response(published_vers[0])
            out.append(resp)
        return out

    async def admin_update_document(
        self,
        document_id: UUID,
        payload: LegalDocumentMetadataUpdateRequest,
    ) -> LegalDocumentResponse:
        """Update legal document applicability metadata (roles, mandatory flag, scope)."""
        doc = await self.db.get(LegalDocument, document_id)
        if not doc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Legal document not found.")

        if payload.title is not None:
            doc.title = payload.title.strip()
        if payload.target_audience is not None:
            doc.target_audience = payload.target_audience.strip().lower()
        if payload.applicable_roles is not None:
            roles = _normalize_roles_list(payload.applicable_roles)
            if not roles:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="At least one valid applicable role must be specified.",
                )
            doc.applicable_roles = json.dumps(roles)
        if payload.is_mandatory is not None:
            doc.is_mandatory = payload.is_mandatory
        if payload.requires_club_scope is not None:
            doc.requires_club_scope = payload.requires_club_scope

        doc.updated_at = datetime.now(timezone.utc)
        self.db.add(doc)
        await self.db.commit()
        await self.db.refresh(doc)

        try:
            await dispatch_event(
                EventType.LEGAL_DOCUMENT_UPDATED,
                data={
                    "document_id": str(doc.id),
                    "document_type": doc.document_type,
                    "applicable_roles": _parse_doc_roles(doc),
                    "is_mandatory": bool(doc.is_mandatory),
                    "requires_club_scope": bool(doc.requires_club_scope),
                },
            )
        except Exception as exc:
            logger.debug("WS dispatch failed for legal document update: %s", exc)

        return LegalDocumentResponse.model_validate(doc)

    async def list_applicable_documents(
        self,
        user: User,
        club_id: UUID | None = None,
    ) -> list[LegalDocumentResponse]:
        """List published legal documents applicable to the authenticated user's authoritative role(s)."""
        await self.seed_defaults_if_empty()
        contexts = await self.resolve_user_legal_contexts(user, club_id=club_id)
        resolved_roles = {r for _, r, _ in contexts}

        stmt = (
            select(LegalDocument)
            .options(selectinload(LegalDocument.versions))
            .order_by(LegalDocument.created_at.asc())
        )
        docs = (await self.db.execute(stmt)).scalars().all()
        now = datetime.now(timezone.utc)
        has_split_privacy = any(
            d.document_type == LegalDocumentType.PLAYER_PRIVACY.value for d in docs
        ) and any(d.document_type == LegalDocumentType.CLUB_PRIVACY.value for d in docs)
        out: list[LegalDocumentResponse] = []
        for d in docs:
            if has_split_privacy and d.document_type == LegalDocumentType.PRIVACY_POLICY.value:
                if LegalAudienceRole.PLATFORM_ADMIN.value not in resolved_roles:
                    continue
            doc_roles = _parse_doc_roles(d)
            if not any(r in doc_roles for r in resolved_roles):
                continue
            published_vers = [v for v in d.versions if _is_version_effective(v, now)]
            if not published_vers:
                continue
            published_vers.sort(
                key=lambda x: (_as_utc(x.published_at) or _as_utc(x.created_at) or now),
                reverse=True,
            )
            resp = LegalDocumentResponse.model_validate(d)
            resp.current_version = _to_version_response(published_vers[0])
            out.append(resp)
        return out

    async def admin_list_acceptances(
        self,
        document_id: UUID | None = None,
        version_id: UUID | None = None,
        page: int = 1,
        page_size: int = 50,
    ) -> list[LegalAcceptanceResponse]:
        """List user acceptance records for administrative compliance audits."""
        stmt = (
            select(LegalAcceptance)
            .options(selectinload(LegalAcceptance.document), selectinload(LegalAcceptance.club))
            .order_by(desc(LegalAcceptance.accepted_at))
        )
        if document_id:
            stmt = stmt.where(LegalAcceptance.document_id == document_id)
        if version_id:
            stmt = stmt.where(LegalAcceptance.version_id == version_id)

        stmt = stmt.offset((page - 1) * page_size).limit(page_size)
        res = await self.db.execute(stmt)
        records = res.scalars().all()
        out = []
        for r in records:
            item = LegalAcceptanceResponse.model_validate(r)
            item.document_title = r.document.title if r.document else r.document_type
            item.club_name = r.club.name if r.club else None
            out.append(item)
        return out
