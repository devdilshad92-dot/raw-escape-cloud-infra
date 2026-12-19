import asyncio
import uuid

from fastapi import UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AppError, ForbiddenError
from app.core.permissions import has_capability
from app.integrations.s3.client import S3Presigner
from app.models import AdminRoleSlug, AdminUser, AuditLog, StaffCapability
from app.schemas.media import (
    CarouselImageUploadResponse,
    PresignedUploadRequest,
    PresignedUploadResponse,
    UploadCategory,
)
from app.services.image_processing import process_carousel_image
from app.services.media_library import record_public_image_asset
from app.services.media_storage import MediaStorage

_PUBLIC_CATEGORIES = {
    UploadCategory.SITE_LOGO,
    UploadCategory.HERO_BANNER,
    UploadCategory.TRIP_COVER,
    UploadCategory.TRIP_GALLERY,
    UploadCategory.SOCIAL_MOMENT,
}

_FINANCE_PRIVATE_CATEGORIES = {
    UploadCategory.EXPENSE_RECEIPT,
    UploadCategory.INVOICE,
}

_OPS_PRIVATE_CATEGORIES = {
    UploadCategory.CUSTOMER_DOCUMENT,
}

_MIME_TO_EXTENSION: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
}


PAYMENT_PROOF_MAX_BYTES = 5 * 1024 * 1024


def _authorize_upload_category(admin: AdminUser, category: UploadCategory) -> None:
    role_slug = admin.role.slug
    if role_slug == AdminRoleSlug.SUPER_ADMIN.value:
        return
    if category == UploadCategory.PAYMENT_PROOF:
        if role_slug not in {
            AdminRoleSlug.OPERATIONS_MANAGER.value,
            AdminRoleSlug.FINANCE_MANAGER.value,
            AdminRoleSlug.TREK_LEADER.value,
        }:
            raise ForbiddenError("Your role does not permit uploading payment proofs.")
        return
    if category == UploadCategory.EXPENSE_RECEIPT:
        if not has_capability(
            admin,
            StaffCapability.MANAGE_EXPENSES,
            {AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER},
        ):
            raise ForbiddenError(
                "Only staff permitted to manage expenses may upload expense receipts."
            )
        return
    if category in _FINANCE_PRIVATE_CATEGORIES:
        if role_slug != AdminRoleSlug.FINANCE_MANAGER.value:
            raise ForbiddenError(
                "Only Finance Manager or Super Admin may upload finance documents."
            )
        return
    if category in _OPS_PRIVATE_CATEGORIES:
        if role_slug != AdminRoleSlug.OPERATIONS_MANAGER.value:
            raise ForbiddenError(
                "Only Operations Manager or Super Admin may upload customer documents."
            )
        return
    if role_slug not in {
        AdminRoleSlug.CONTENT_MANAGER.value,
        AdminRoleSlug.OPERATIONS_MANAGER.value,
    }:
        raise ForbiddenError("Your role does not permit uploading public CMS media.")


async def issue_presigned_upload_url(
    db: AsyncSession,
    *,
    payload: PresignedUploadRequest,
    admin: AdminUser,
    presigner: S3Presigner,
) -> PresignedUploadResponse:
    """Validate upload metadata, generate a unique server-controlled key, and issue PUT URL."""
    settings = get_settings()
    _authorize_upload_category(admin, payload.category)

    max_bytes = (
        PAYMENT_PROOF_MAX_BYTES
        if payload.category == UploadCategory.PAYMENT_PROOF
        else settings.s3_max_upload_bytes
    )
    if payload.file_size > max_bytes:
        raise AppError(
            f"File exceeds maximum allowed size of {max_bytes} bytes.",
            status_code=413,
            code="file_too_large",
        )

    is_public = payload.category in _PUBLIC_CATEGORIES
    normalized_mime = payload.content_type.strip().lower()
    allowed_mimes = (
        {"image/jpeg", "image/png", "image/webp"}
        if is_public
        else {"image/jpeg", "image/png", "image/webp", "application/pdf"}
    )
    if normalized_mime not in allowed_mimes:
        raise AppError(
            f"Unsupported contentType '{normalized_mime}' for {payload.category.value}.",
            status_code=400,
            code="unsupported_media_type",
        )

    bucket = settings.s3_public_bucket if is_public else settings.s3_private_bucket
    if not bucket:
        raise AppError(
            "Target S3 storage bucket is not configured.",
            status_code=503,
            code="storage_unconfigured",
        )

    ext = _MIME_TO_EXTENSION[normalized_mime]
    prefix = "public" if is_public else "private"
    object_key = f"{prefix}/{payload.category.value}/{uuid.uuid4().hex}{ext}"

    upload_url = presigner.generate_presigned_put_url(
        bucket=bucket,
        object_key=object_key,
        content_type=normalized_mime,
        content_length=payload.file_size,
        expires_in=settings.s3_presigned_expire_seconds,
    )

    public_url: str | None = None
    if is_public:
        if settings.s3_public_cdn_base_url:
            base = settings.s3_public_cdn_base_url.rstrip("/")
            public_url = f"{base}/{object_key}"
        else:
            public_url = f"https://{bucket}.s3.{settings.aws_region}.amazonaws.com/{object_key}"
        if normalized_mime.startswith("image/"):
            await record_public_image_asset(
                db,
                object_key=object_key,
                url=public_url,
                content_type=normalized_mime,
                size=payload.file_size,
                uploaded_by=admin.id,
            )

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="media.upload_url_issued",
            resource_type="s3_object",
            resource_id=object_key,
            details={
                "category": payload.category.value,
                "visibility": "public" if is_public else "private",
                "content_type": normalized_mime,
                "file_size": payload.file_size,
            },
        )
    )
    await db.commit()

    return PresignedUploadResponse(
        upload_url=upload_url,
        object_key=object_key,
        expires_in_seconds=settings.s3_presigned_expire_seconds,
        visibility="public" if is_public else "private",
        public_url=public_url,
    )


CAROUSEL_UPLOAD_CATEGORY = UploadCategory.HERO_BANNER


async def store_carousel_image(
    db: AsyncSession,
    *,
    upload: UploadFile,
    admin: AdminUser,
    storage: MediaStorage,
) -> CarouselImageUploadResponse:
    """Validate, normalise and store one public carousel photo; returns its public URL."""
    # Same role rule as other public CMS media (content, operations, super admin).
    _authorize_upload_category(admin, CAROUSEL_UPLOAD_CATEGORY)
    max_bytes = get_settings().s3_max_upload_bytes
    data = await upload.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise AppError(
            f"Photos must be {max_bytes // (1024 * 1024)} MB or smaller.",
            status_code=413,
            code="file_too_large",
        )
    if not data:
        raise AppError("The uploaded file is empty.", status_code=400, code="empty_upload")

    processed = await asyncio.to_thread(process_carousel_image, data, upload.content_type)
    key = f"public/carousel/{uuid.uuid4().hex}.webp"
    url = await storage.save(key, processed.data, "image/webp")

    await record_public_image_asset(
        db,
        object_key=key,
        url=url,
        content_type="image/webp",
        size=len(processed.data),
        width=processed.width,
        height=processed.height,
        uploaded_by=admin.id,
    )

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="media.carousel_image_uploaded",
            resource_type="media_object",
            resource_id=key,
            details={
                "source_content_type": upload.content_type,
                "source_bytes": len(data),
                "stored_bytes": len(processed.data),
                "width": processed.width,
                "height": processed.height,
            },
        )
    )
    await db.commit()
    return CarouselImageUploadResponse(
        url=url,
        width=processed.width,
        height=processed.height,
        size_bytes=len(processed.data),
    )
