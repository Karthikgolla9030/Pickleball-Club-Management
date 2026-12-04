"""
Club Policy Service — Tenant-isolated business logic for club policy authoring,
immutable versioning, archiving, player visibility, re-acceptance detection,
and auditable transactional acceptance enforcement.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Iterable
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import EventType, dispatch_event_background
from app.models.club import Club
from app.models.club_policy import (
    ClubPolicy,
    ClubPolicyAcceptance,
    ClubPolicyVersion,
    ClubPolicyVersionStatus,
)
from app.schemas.club_policy import (
    ClubPolicyAcceptBatchRequest,
    ClubPolicyAcceptItemRequest,
    ClubPolicyAcceptanceResponse,
    ClubPolicyCreateRequest,
    ClubPolicyDetailResponse,
    ClubPolicyListResponse,
    ClubPolicyPublishRequest,
    ClubPolicyResponse,
    ClubPolicyUpdateRequest,
    ClubPolicyVersionResponse,
    PlayerClubPolicyItem,
    PlayerClubPolicyListResponse,
    get_category_label,
)

logger = logging.getLogger(__name__)


def _to_version_response(v: ClubPolicyVersion) -> ClubPolicyVersionResponse:
    return ClubPolicyVersionResponse(
        id=v.id,
        policy_id=v.policy_id,
        club_id=v.club_id,
        version_number=v.version_number,
        version_label=v.version_label,
        category=v.category,
        category_label=get_category_label(v.category, v.custom_category_name),
        custom_category_name=v.custom_category_name,
        title=v.title,
        short_description=v.short_description,
        content=v.content,
        applicable_activities=list(v.applicable_activities or []),
        show_on_club_profile=v.show_on_club_profile,
        is_mandatory=v.is_mandatory,
        requires_renewed_acceptance=v.requires_renewed_acceptance,
        change_summary=v.change_summary,
        effective_date=v.effective_date,
        status=v.status,
        published_at=v.published_at,
        archived_at=v.archived_at,
        created_by_user_id=v.created_by_user_id,
        published_by_user_id=v.published_by_user_id,
        created_at=v.created_at,
        updated_at=v.updated_at,
    )


def _compute_policy_status(
    policy: ClubPolicy,
    versions: list[ClubPolicyVersion],
) -> tuple[
    str,
    ClubPolicyVersion | None,
    ClubPolicyVersion | None,
    ClubPolicyVersion | None,
]:
    if policy.is_archived:
        latest = versions[0] if versions else None
        return ClubPolicyVersionStatus.ARCHIVED.value, None, None, latest

    published_ver: ClubPolicyVersion | None = None
    draft_ver: ClubPolicyVersion | None = None
    for v in versions:
        if v.id == policy.current_published_version_id and v.status == ClubPolicyVersionStatus.PUBLISHED.value:
            published_ver = v
        elif v.status == ClubPolicyVersionStatus.DRAFT.value and draft_ver is None:
            draft_ver = v

    if not published_ver:
        for v in versions:
            if v.status == ClubPolicyVersionStatus.PUBLISHED.value:
                published_ver = v
                break

    latest_ver = versions[0] if versions else None
    if published_ver:
        return ClubPolicyVersionStatus.PUBLISHED.value, published_ver, draft_ver, latest_ver
    return ClubPolicyVersionStatus.DRAFT.value, None, draft_ver, latest_ver


def _to_policy_response(
    policy: ClubPolicy,
    versions: list[ClubPolicyVersion],
    acceptance_count: int = 0,
) -> ClubPolicyResponse:
    computed_status, published_ver, draft_ver, latest_ver = _compute_policy_status(policy, versions)
    return ClubPolicyResponse(
        id=policy.id,
        club_id=policy.club_id,
        category=policy.category,
        category_label=get_category_label(policy.category, policy.custom_category_name),
        custom_category_name=policy.custom_category_name,
        title=policy.title,
        short_description=policy.short_description,
        applicable_activities=list(policy.applicable_activities or []),
        show_on_club_profile=policy.show_on_club_profile,
        is_mandatory=policy.is_mandatory,
        status=computed_status,
        has_unpublished_draft=draft_ver is not None,
        current_published_version_id=published_ver.id if published_ver else policy.current_published_version_id,
        current_published_version=_to_version_response(published_ver) if published_ver else None,
        latest_draft_version=_to_version_response(draft_ver) if draft_ver else None,
        latest_version=_to_version_response(latest_ver) if latest_ver else None,
        version_count=len(versions),
        acceptance_count=acceptance_count,
        is_archived=policy.is_archived,
        archived_at=policy.archived_at,
        created_at=policy.created_at,
        updated_at=policy.updated_at,
    )


class ClubPolicyService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def _require_club(self, club_id: UUID) -> Club:
        res = await self.db.execute(select(Club).where(Club.id == club_id))
        club = res.scalar_one_or_none()
        if not club:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )
        return club

    async def _get_policy_for_club(self, club_id: UUID, policy_id: UUID) -> ClubPolicy:
        res = await self.db.execute(
            select(ClubPolicy).where(
                ClubPolicy.id == policy_id,
                ClubPolicy.club_id == club_id,
            )
        )
        policy = res.scalar_one_or_none()
        if not policy:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club policy not found",
            )
        return policy

    async def _get_versions_map(
        self, policy_ids: list[UUID]
    ) -> dict[UUID, list[ClubPolicyVersion]]:
        if not policy_ids:
            return {}
        res = await self.db.execute(
            select(ClubPolicyVersion)
            .where(ClubPolicyVersion.policy_id.in_(policy_ids))
            .order_by(ClubPolicyVersion.version_number.desc())
        )
        mapping: dict[UUID, list[ClubPolicyVersion]] = {pid: [] for pid in policy_ids}
        for v in res.scalars().all():
            mapping.setdefault(v.policy_id, []).append(v)
        return mapping

    async def _get_acceptance_counts(self, policy_ids: list[UUID]) -> dict[UUID, int]:
        if not policy_ids:
            return {}
        res = await self.db.execute(
            select(ClubPolicyAcceptance.policy_id, func.count(ClubPolicyAcceptance.id))
            .where(ClubPolicyAcceptance.policy_id.in_(policy_ids))
            .group_by(ClubPolicyAcceptance.policy_id)
        )
        return {row[0]: int(row[1]) for row in res.all()}

    async def list_club_policies(
        self,
        club_id: UUID,
        status_filter: str | None = None,
        category: str | None = None,
        search: str | None = None,
    ) -> ClubPolicyListResponse:
        await self._require_club(club_id)
        stmt = select(ClubPolicy).where(ClubPolicy.club_id == club_id)
        if category and category.strip().lower() != "all":
            stmt = stmt.where(ClubPolicy.category == category.strip().lower())
        stmt = stmt.order_by(ClubPolicy.updated_at.desc())

        res = await self.db.execute(stmt)
        policies = list(res.scalars().all())
        policy_ids = [p.id for p in policies]
        versions_map = await self._get_versions_map(policy_ids)
        counts_map = await self._get_acceptance_counts(policy_ids)

        q = (search or "").strip().lower()
        normalized_status = (status_filter or "").strip().lower()

        items: list[ClubPolicyResponse] = []
        for p in policies:
            vers = versions_map.get(p.id, [])
            dto = _to_policy_response(p, vers, counts_map.get(p.id, 0))
            if normalized_status and normalized_status != "all":
                if dto.status != normalized_status:
                    continue
            if q:
                haystack = " ".join(
                    [
                        dto.title or "",
                        dto.short_description or "",
                        dto.category_label or "",
                        dto.latest_version.content if dto.latest_version else "",
                    ]
                ).lower()
                if q not in haystack:
                    continue
            items.append(dto)

        return ClubPolicyListResponse(items=items, total=len(items))

    async def get_club_policy_detail(
        self, club_id: UUID, policy_id: UUID
    ) -> ClubPolicyDetailResponse:
        policy = await self._get_policy_for_club(club_id, policy_id)
        versions_map = await self._get_versions_map([policy.id])
        counts_map = await self._get_acceptance_counts([policy.id])
        versions = versions_map.get(policy.id, [])
        base = _to_policy_response(policy, versions, counts_map.get(policy.id, 0))
        return ClubPolicyDetailResponse(
            **base.model_dump(),
            versions=[_to_version_response(v) for v in versions],
        )

    async def create_policy(
        self, club_id: UUID, user_id: UUID, payload: ClubPolicyCreateRequest
    ) -> ClubPolicyDetailResponse:
        await self._require_club(club_id)
        now = datetime.now(timezone.utc)

        policy = ClubPolicy(
            club_id=club_id,
            category=payload.category,
            custom_category_name=payload.custom_category_name,
            title=payload.title,
            short_description=payload.short_description,
            applicable_activities=list(payload.applicable_activities),
            show_on_club_profile=payload.show_on_club_profile,
            is_mandatory=payload.is_mandatory,
            is_archived=False,
            created_by_user_id=user_id,
            updated_by_user_id=user_id,
            created_at=now,
            updated_at=now,
        )
        self.db.add(policy)
        await self.db.flush()

        ver_status = (
            ClubPolicyVersionStatus.PUBLISHED.value
            if payload.publish_immediately
            else ClubPolicyVersionStatus.DRAFT.value
        )
        version = ClubPolicyVersion(
            policy_id=policy.id,
            club_id=club_id,
            version_number=1,
            version_label=payload.version_label or "1.0",
            category=payload.category,
            custom_category_name=payload.custom_category_name,
            title=payload.title,
            short_description=payload.short_description,
            content=payload.content,
            applicable_activities=list(payload.applicable_activities),
            show_on_club_profile=payload.show_on_club_profile,
            is_mandatory=payload.is_mandatory,
            requires_renewed_acceptance=payload.requires_renewed_acceptance,
            change_summary=payload.change_summary or "Initial policy version",
            effective_date=payload.effective_date or (now if payload.publish_immediately else None),
            status=ver_status,
            published_at=now if payload.publish_immediately else None,
            published_by_user_id=user_id if payload.publish_immediately else None,
            created_by_user_id=user_id,
            created_at=now,
            updated_at=now,
        )
        self.db.add(version)
        await self.db.flush()

        if payload.publish_immediately:
            policy.current_published_version_id = version.id

        await self.db.commit()
        if payload.publish_immediately:
            dispatch_event_background(
                EventType.CLUB_POLICY_PUBLISHED,
                {"club_id": str(club_id), "policy_id": str(policy.id), "version_id": str(version.id)},
                club_id=club_id,
            )
        return await self.get_club_policy_detail(club_id, policy.id)

    async def update_policy(
        self,
        club_id: UUID,
        policy_id: UUID,
        user_id: UUID,
        payload: ClubPolicyUpdateRequest,
    ) -> ClubPolicyDetailResponse:
        policy = await self._get_policy_for_club(club_id, policy_id)
        if policy.is_archived:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Archived policies cannot be edited. Restore the policy to create a new draft.",
            )

        versions_map = await self._get_versions_map([policy.id])
        versions = versions_map.get(policy.id, [])
        draft_ver = next(
            (v for v in versions if v.status == ClubPolicyVersionStatus.DRAFT.value),
            None,
        )
        published_ver = next(
            (v for v in versions if v.status == ClubPolicyVersionStatus.PUBLISHED.value),
            None,
        )
        base_ver = draft_ver or published_ver or (versions[0] if versions else None)
        if not base_ver:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Policy has no existing version to update",
            )

        now = datetime.now(timezone.utc)
        new_category = payload.category if payload.category is not None else base_ver.category
        new_custom_cat = (
            payload.custom_category_name
            if payload.custom_category_name is not None
            else base_ver.custom_category_name
        )
        if new_category != "custom":
            new_custom_cat = None

        new_title = payload.title if payload.title is not None else base_ver.title
        new_short_desc = (
            payload.short_description
            if payload.short_description is not None
            else base_ver.short_description
        )
        new_content = payload.content if payload.content is not None else base_ver.content
        new_activities = (
            list(payload.applicable_activities)
            if payload.applicable_activities is not None
            else list(base_ver.applicable_activities or [])
        )
        new_show_profile = (
            payload.show_on_club_profile
            if payload.show_on_club_profile is not None
            else base_ver.show_on_club_profile
        )
        new_is_mandatory = (
            payload.is_mandatory
            if payload.is_mandatory is not None
            else base_ver.is_mandatory
        )
        if not new_activities and not new_show_profile:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Policy must apply to at least one activity or be visible on the club profile.",
            )

        new_requires_renewed = (
            payload.requires_renewed_acceptance
            if payload.requires_renewed_acceptance is not None
            else base_ver.requires_renewed_acceptance
        )
        new_effective_date = (
            payload.effective_date
            if payload.effective_date is not None
            else base_ver.effective_date
        )
        new_change_summary = (
            payload.change_summary
            if payload.change_summary is not None
            else base_ver.change_summary
        )

        if draft_ver is not None:
            # Update existing mutable draft version
            draft_ver.category = new_category
            draft_ver.custom_category_name = new_custom_cat
            draft_ver.title = new_title
            draft_ver.short_description = new_short_desc
            draft_ver.content = new_content
            draft_ver.applicable_activities = new_activities
            draft_ver.show_on_club_profile = new_show_profile
            draft_ver.is_mandatory = new_is_mandatory
            draft_ver.requires_renewed_acceptance = new_requires_renewed
            draft_ver.effective_date = new_effective_date
            draft_ver.change_summary = new_change_summary
            if payload.version_label:
                draft_ver.version_label = payload.version_label
            draft_ver.updated_at = now
        else:
            # Never mutate published versions! Create a new draft version cleanly.
            next_num = (max((v.version_number for v in versions), default=0)) + 1
            draft_ver = ClubPolicyVersion(
                policy_id=policy.id,
                club_id=club_id,
                version_number=next_num,
                version_label=payload.version_label or f"{next_num}.0",
                category=new_category,
                custom_category_name=new_custom_cat,
                title=new_title,
                short_description=new_short_desc,
                content=new_content,
                applicable_activities=new_activities,
                show_on_club_profile=new_show_profile,
                is_mandatory=new_is_mandatory,
                requires_renewed_acceptance=new_requires_renewed,
                effective_date=new_effective_date,
                change_summary=payload.change_summary or f"Updated version {next_num}.0",
                status=ClubPolicyVersionStatus.DRAFT.value,
                created_by_user_id=user_id,
                created_at=now,
                updated_at=now,
            )
            self.db.add(draft_ver)

        # Keep container header synced ONLY when there is no published version yet;
        # published policies retain published metadata until the new draft is published.
        if published_ver is None:
            policy.category = new_category
            policy.custom_category_name = new_custom_cat
            policy.title = new_title
            policy.short_description = new_short_desc
            policy.applicable_activities = new_activities
            policy.show_on_club_profile = new_show_profile
            policy.is_mandatory = new_is_mandatory

        policy.updated_by_user_id = user_id
        policy.updated_at = now
        await self.db.commit()

        dispatch_event_background(
            EventType.CLUB_POLICY_UPDATED,
            {"club_id": str(club_id), "policy_id": str(policy.id)},
            club_id=club_id,
        )
        return await self.get_club_policy_detail(club_id, policy.id)

    async def publish_policy(
        self,
        club_id: UUID,
        policy_id: UUID,
        user_id: UUID,
        payload: ClubPolicyPublishRequest | None = None,
    ) -> ClubPolicyDetailResponse:
        policy = await self._get_policy_for_club(club_id, policy_id)
        if policy.is_archived:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot publish an archived policy. Restore it first.",
            )

        versions_map = await self._get_versions_map([policy.id])
        versions = versions_map.get(policy.id, [])
        if not versions:
            raise HTTPException(status_code=400, detail="Policy has no versions to publish")

        target: ClubPolicyVersion | None = None
        if payload and payload.version_id:
            target = next((v for v in versions if v.id == payload.version_id), None)
            if not target:
                raise HTTPException(status_code=404, detail="Policy version not found")
        else:
            target = next(
                (v for v in versions if v.status == ClubPolicyVersionStatus.DRAFT.value),
                None,
            )

        if target is None:
            # Already published with no draft pending
            published_existing = next(
                (v for v in versions if v.status == ClubPolicyVersionStatus.PUBLISHED.value),
                None,
            )
            if published_existing:
                if policy.current_published_version_id != published_existing.id:
                    policy.category = published_existing.category
                    policy.custom_category_name = published_existing.custom_category_name
                    policy.title = published_existing.title
                    policy.short_description = published_existing.short_description
                    policy.applicable_activities = list(published_existing.applicable_activities or [])
                    policy.show_on_club_profile = published_existing.show_on_club_profile
                    policy.is_mandatory = published_existing.is_mandatory
                    policy.current_published_version_id = published_existing.id
                    await self.db.commit()
                return await self.get_club_policy_detail(club_id, policy.id)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No draft version available to publish",
            )

        now = datetime.now(timezone.utc)
        for v in versions:
            if v.id != target.id and v.status == ClubPolicyVersionStatus.PUBLISHED.value:
                v.status = ClubPolicyVersionStatus.ARCHIVED.value
                v.archived_at = now
                v.updated_at = now

        if payload:
            if payload.effective_date is not None:
                target.effective_date = payload.effective_date
            if payload.requires_renewed_acceptance is not None:
                target.requires_renewed_acceptance = payload.requires_renewed_acceptance
            if payload.change_summary is not None:
                target.change_summary = payload.change_summary.strip() or target.change_summary

        target.status = ClubPolicyVersionStatus.PUBLISHED.value
        target.published_at = now
        target.published_by_user_id = user_id
        if target.effective_date is None:
            target.effective_date = now
        target.updated_at = now

        policy.category = target.category
        policy.custom_category_name = target.custom_category_name
        policy.title = target.title
        policy.short_description = target.short_description
        policy.applicable_activities = list(target.applicable_activities or [])
        policy.show_on_club_profile = target.show_on_club_profile
        policy.is_mandatory = target.is_mandatory
        policy.current_published_version_id = target.id
        policy.updated_by_user_id = user_id
        policy.updated_at = now

        await self.db.commit()
        dispatch_event_background(
            EventType.CLUB_POLICY_PUBLISHED,
            {
                "club_id": str(club_id),
                "policy_id": str(policy.id),
                "version_id": str(target.id),
            },
            club_id=club_id,
        )
        return await self.get_club_policy_detail(club_id, policy.id)

    async def archive_policy(
        self, club_id: UUID, policy_id: UUID, user_id: UUID
    ) -> ClubPolicyDetailResponse:
        policy = await self._get_policy_for_club(club_id, policy_id)
        if policy.is_archived:
            return await self.get_club_policy_detail(club_id, policy.id)

        now = datetime.now(timezone.utc)
        versions_map = await self._get_versions_map([policy.id])
        for v in versions_map.get(policy.id, []):
            if v.status != ClubPolicyVersionStatus.ARCHIVED.value:
                v.status = ClubPolicyVersionStatus.ARCHIVED.value
                v.archived_at = now
                v.updated_at = now

        policy.is_archived = True
        policy.archived_at = now
        policy.archived_by_user_id = user_id
        policy.current_published_version_id = None
        policy.updated_by_user_id = user_id
        policy.updated_at = now

        await self.db.commit()
        dispatch_event_background(
            EventType.CLUB_POLICY_ARCHIVED,
            {"club_id": str(club_id), "policy_id": str(policy.id)},
            club_id=club_id,
        )
        return await self.get_club_policy_detail(club_id, policy.id)

    async def restore_policy(
        self, club_id: UUID, policy_id: UUID, user_id: UUID
    ) -> ClubPolicyDetailResponse:
        """Restores an archived policy into Draft status by creating a new editable draft."""
        policy = await self._get_policy_for_club(club_id, policy_id)
        if not policy.is_archived:
            return await self.get_club_policy_detail(club_id, policy.id)

        versions_map = await self._get_versions_map([policy.id])
        versions = versions_map.get(policy.id, [])
        latest = versions[0] if versions else None
        if not latest:
            raise HTTPException(status_code=400, detail="Cannot restore policy with no versions")

        now = datetime.now(timezone.utc)
        next_num = max((v.version_number for v in versions), default=0) + 1
        draft = ClubPolicyVersion(
            policy_id=policy.id,
            club_id=club_id,
            version_number=next_num,
            version_label=f"{next_num}.0",
            category=latest.category,
            custom_category_name=latest.custom_category_name,
            title=latest.title,
            short_description=latest.short_description,
            content=latest.content,
            applicable_activities=list(latest.applicable_activities or []),
            show_on_club_profile=latest.show_on_club_profile,
            is_mandatory=latest.is_mandatory,
            requires_renewed_acceptance=latest.requires_renewed_acceptance,
            change_summary="Restored from archive as draft",
            effective_date=None,
            status=ClubPolicyVersionStatus.DRAFT.value,
            created_by_user_id=user_id,
            created_at=now,
            updated_at=now,
        )
        self.db.add(draft)

        policy.is_archived = False
        policy.archived_at = None
        policy.archived_by_user_id = None
        policy.current_published_version_id = None
        policy.updated_by_user_id = user_id
        policy.updated_at = now

        await self.db.commit()
        dispatch_event_background(
            EventType.CLUB_POLICY_UPDATED,
            {"club_id": str(club_id), "policy_id": str(policy.id)},
            club_id=club_id,
        )
        return await self.get_club_policy_detail(club_id, policy.id)

    async def discard_draft(
        self, club_id: UUID, policy_id: UUID
    ) -> dict[str, str]:
        """Discards only an unpublished draft version (or deletes never-published policy)."""
        policy = await self._get_policy_for_club(club_id, policy_id)
        versions_map = await self._get_versions_map([policy.id])
        versions = versions_map.get(policy.id, [])
        draft = next(
            (v for v in versions if v.status == ClubPolicyVersionStatus.DRAFT.value),
            None,
        )
        if not draft:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No draft version exists on this policy",
            )
        if len(versions) == 1:
            await self.db.delete(policy)
            await self.db.commit()
            return {"status": "deleted_policy"}

        await self.db.delete(draft)
        policy.updated_at = datetime.now(timezone.utc)
        await self.db.commit()
        return {"status": "discarded_draft"}

    async def list_player_club_policies(
        self,
        club_id: UUID,
        user_id: UUID | None = None,
        activity: str | None = None,
        profile_only: bool = False,
    ) -> PlayerClubPolicyListResponse:
        await self._require_club(club_id)
        res = await self.db.execute(
            select(ClubPolicy, ClubPolicyVersion)
            .join(
                ClubPolicyVersion,
                ClubPolicy.current_published_version_id == ClubPolicyVersion.id,
            )
            .where(
                ClubPolicy.club_id == club_id,
                ClubPolicy.is_archived.is_(False),
                ClubPolicyVersion.club_id == club_id,
                ClubPolicyVersion.status == ClubPolicyVersionStatus.PUBLISHED.value,
            )
            .order_by(ClubPolicyVersion.is_mandatory.desc(), ClubPolicy.created_at.asc())
        )
        rows = list(res.all())

        normalized_activity = activity.strip().lower() if activity else None
        filtered: list[tuple[ClubPolicy, ClubPolicyVersion]] = []
        for pol, ver in rows:
            activities = [
                str(a).strip().lower()
                for a in (ver.applicable_activities or [])
                if str(a).strip()
            ]
            if profile_only and not ver.show_on_club_profile:
                continue
            if normalized_activity and normalized_activity not in activities:
                continue
            filtered.append((pol, ver))

        acceptances_by_policy: dict[UUID, list[ClubPolicyAcceptance]] = {}
        if user_id and filtered:
            policy_ids = [pol.id for pol, _ in filtered]
            acc_res = await self.db.execute(
                select(ClubPolicyAcceptance)
                .where(
                    ClubPolicyAcceptance.club_id == club_id,
                    ClubPolicyAcceptance.user_id == user_id,
                    ClubPolicyAcceptance.policy_id.in_(policy_ids),
                )
                .order_by(ClubPolicyAcceptance.accepted_at.desc())
            )
            for acc in acc_res.scalars().all():
                acceptances_by_policy.setdefault(acc.policy_id, []).append(acc)

        items: list[PlayerClubPolicyItem] = []
        mandatory_pending_count = 0

        for pol, ver in filtered:
            accs = acceptances_by_policy.get(pol.id, [])
            accepted_current = any(a.policy_version_id == ver.id for a in accs)
            latest_acc = accs[0] if accs else None
            accepted_any = latest_acc is not None
            has_unaccepted_update = accepted_any and not accepted_current

            if not ver.is_mandatory:
                requires_now = False
            elif accepted_current:
                requires_now = False
            elif accepted_any and not ver.requires_renewed_acceptance:
                requires_now = False
            else:
                requires_now = True

            if requires_now:
                mandatory_pending_count += 1

            items.append(
                PlayerClubPolicyItem(
                    policy_id=pol.id,
                    version_id=ver.id,
                    club_id=pol.club_id,
                    category=ver.category,
                    category_label=get_category_label(ver.category, ver.custom_category_name),
                    custom_category_name=ver.custom_category_name,
                    title=ver.title,
                    short_description=ver.short_description,
                    content=ver.content,
                    version_number=ver.version_number,
                    version_label=ver.version_label,
                    applicable_activities=list(ver.applicable_activities or []),
                    show_on_club_profile=ver.show_on_club_profile,
                    is_mandatory=ver.is_mandatory,
                    requires_renewed_acceptance=ver.requires_renewed_acceptance,
                    change_summary=ver.change_summary,
                    effective_date=ver.effective_date,
                    published_at=ver.published_at,
                    player_has_accepted_current_version=accepted_current,
                    player_has_accepted_any_version=accepted_any,
                    player_last_accepted_version_id=latest_acc.policy_version_id if latest_acc else None,
                    player_last_accepted_version_label=latest_acc.version_label_snapshot if latest_acc else None,
                    player_last_accepted_at=latest_acc.accepted_at if latest_acc else None,
                    requires_player_acceptance_now=requires_now,
                    has_unaccepted_update=has_unaccepted_update,
                )
            )

        return PlayerClubPolicyListResponse(
            items=items,
            total=len(items),
            mandatory_pending_count=mandatory_pending_count,
        )

    async def record_acceptances(
        self,
        club_id: UUID,
        user_id: UUID,
        payload: ClubPolicyAcceptBatchRequest,
        ip_address: str | None = None,
        user_agent: str | None = None,
        commit: bool = True,
    ) -> list[ClubPolicyAcceptanceResponse]:
        await self._require_club(club_id)
        requested_version_ids = [item.policy_version_id for item in payload.acceptances]
        if not requested_version_ids:
            return []

        res = await self.db.execute(
            select(ClubPolicyVersion, ClubPolicy)
            .join(ClubPolicy, ClubPolicyVersion.policy_id == ClubPolicy.id)
            .where(
                ClubPolicyVersion.id.in_(requested_version_ids),
                ClubPolicyVersion.club_id == club_id,
                ClubPolicy.club_id == club_id,
            )
        )
        rows = {ver.id: (ver, pol) for ver, pol in res.all()}

        now = datetime.now(timezone.utc)
        created: list[ClubPolicyAcceptance] = []
        seen_versions: set[UUID] = set()
        for item in payload.acceptances:
            vid = item.policy_version_id
            if vid in seen_versions:
                continue
            seen_versions.add(vid)
            pair = rows.get(vid)
            if not pair:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Club policy version {vid} was not found for this club",
                )
            ver, pol = pair
            if pol.is_archived or ver.status != ClubPolicyVersionStatus.PUBLISHED.value:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Policy '{ver.title}' version {ver.version_label} is not currently published",
                )
            if item.policy_id and item.policy_id != pol.id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Policy version does not belong to the specified policy",
                )

            acc = ClubPolicyAcceptance(
                club_id=club_id,
                policy_id=pol.id,
                policy_version_id=ver.id,
                user_id=user_id,
                transaction_type=payload.transaction_type,
                transaction_id=payload.transaction_id,
                transaction_reference=payload.transaction_reference,
                policy_title_snapshot=ver.title,
                version_label_snapshot=ver.version_label,
                accepted_at=now,
                ip_address=ip_address,
                user_agent=user_agent[:512] if user_agent else None,
            )
            self.db.add(acc)
            created.append(acc)

        if commit:
            await self.db.commit()
            for acc in created:
                await self.db.refresh(acc)
        else:
            await self.db.flush()

        return [
            ClubPolicyAcceptanceResponse(
                id=a.id,
                club_id=a.club_id,
                policy_id=a.policy_id,
                policy_version_id=a.policy_version_id,
                user_id=a.user_id,
                transaction_type=a.transaction_type,
                transaction_id=a.transaction_id,
                transaction_reference=a.transaction_reference,
                policy_title_snapshot=a.policy_title_snapshot,
                version_label_snapshot=a.version_label_snapshot,
                accepted_at=a.accepted_at,
            )
            for a in created
        ]

    async def verify_mandatory_policies_accepted(
        self,
        club_id: UUID,
        user_id: UUID,
        activity: str,
        accepted_policy_version_ids: Iterable[UUID] | None = None,
    ) -> list[PlayerClubPolicyItem]:
        """
        Validates that every mandatory published policy applicable to `activity`
        for `club_id` either does not require fresh acceptance OR has its current
        published version ID included in `accepted_policy_version_ids`.

        Returns the list of published policies satisfied via `accepted_policy_version_ids`
        (plus any informational ones if explicitly included) so caller can persist them.
        """
        policies_resp = await self.list_player_club_policies(
            club_id=club_id,
            user_id=user_id,
            activity=activity,
            profile_only=False,
        )
        provided_ids = {
            UUID(str(v)) for v in (accepted_policy_version_ids or []) if v is not None
        }

        valid_by_version_id = {item.version_id: item for item in policies_resp.items}
        extra_ids = provided_ids - set(valid_by_version_id.keys())
        if extra_ids:
            extra_res = await self.db.execute(
                select(ClubPolicyVersion, ClubPolicy)
                .join(ClubPolicy, ClubPolicyVersion.policy_id == ClubPolicy.id)
                .where(
                    ClubPolicyVersion.id.in_(list(extra_ids)),
                    ClubPolicyVersion.club_id == club_id,
                    ClubPolicy.club_id == club_id,
                )
            )
            found_rows = {ver.id: (ver, pol) for ver, pol in extra_res.all()}
            normalized_activity = activity.strip().lower()
            for eid in extra_ids:
                pair = found_rows.get(eid)
                if not pair:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail=f"Club policy version {eid} was not found for this club",
                    )
                ver, pol = pair
                activities = [str(a).strip().lower() for a in (ver.applicable_activities or []) if str(a).strip()]
                if normalized_activity not in activities:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Policy '{ver.title}' does not apply to '{normalized_activity}'",
                    )
                # Superseded version of a currently published policy (e.g. player checked out
                # right before a newer version published): let re-acceptance check (422) below handle it.
                is_superseded_of_live_policy = (
                    not pol.is_archived
                    and pol.current_published_version_id is not None
                    and pol.current_published_version_id != ver.id
                    and ver.status == ClubPolicyVersionStatus.ARCHIVED.value
                )
                if not is_superseded_of_live_policy and (
                    pol.is_archived
                    or ver.status != ClubPolicyVersionStatus.PUBLISHED.value
                    or pol.current_published_version_id != ver.id
                ):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Policy '{ver.title}' version {ver.version_label} is not currently published",
                    )

        missing_titles: list[str] = []
        to_record: list[PlayerClubPolicyItem] = []

        for item in policies_resp.items:
            if item.version_id in provided_ids:
                to_record.append(item)
            elif item.requires_player_acceptance_now:
                missing_titles.append(f"{item.title} (v{item.version_label})")

        if missing_titles:
            joined = ", ".join(missing_titles)
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Please review and accept the required club policies before continuing: {joined}",
            )
        return to_record

    async def enforce_and_record_transaction_acceptances(
        self,
        club_id: UUID,
        user_id: UUID,
        activity: str,
        accepted_policy_version_ids: Iterable[UUID] | None,
        transaction_type: str,
        transaction_id: UUID | None = None,
        transaction_reference: str | None = None,
        ip_address: str | None = None,
        user_agent: str | None = None,
        commit: bool = False,
    ) -> list[ClubPolicyAcceptanceResponse]:
        to_record = await self.verify_mandatory_policies_accepted(
            club_id=club_id,
            user_id=user_id,
            activity=activity,
            accepted_policy_version_ids=accepted_policy_version_ids,
        )
        if not to_record:
            return []

        batch = ClubPolicyAcceptBatchRequest(
            transaction_type=transaction_type,
            transaction_id=transaction_id,
            transaction_reference=transaction_reference,
            acceptances=[
                ClubPolicyAcceptItemRequest(
                    policy_id=item.policy_id,
                    policy_version_id=item.version_id,
                )
                for item in to_record
            ],
        )
        return await self.record_acceptances(
            club_id=club_id,
            user_id=user_id,
            payload=batch,
            ip_address=ip_address,
            user_agent=user_agent,
            commit=commit,
        )

    async def list_player_acceptances(
        self, club_id: UUID, user_id: UUID
    ) -> list[ClubPolicyAcceptanceResponse]:
        await self._require_club(club_id)
        res = await self.db.execute(
            select(ClubPolicyAcceptance)
            .where(
                ClubPolicyAcceptance.club_id == club_id,
                ClubPolicyAcceptance.user_id == user_id,
            )
            .order_by(ClubPolicyAcceptance.accepted_at.desc())
        )
        return [
            ClubPolicyAcceptanceResponse(
                id=a.id,
                club_id=a.club_id,
                policy_id=a.policy_id,
                policy_version_id=a.policy_version_id,
                user_id=a.user_id,
                transaction_type=a.transaction_type,
                transaction_id=a.transaction_id,
                transaction_reference=a.transaction_reference,
                policy_title_snapshot=a.policy_title_snapshot,
                version_label_snapshot=a.version_label_snapshot,
                accepted_at=a.accepted_at,
            )
            for a in res.scalars().all()
        ]
