from typing import Annotated

from fastapi import APIRouter, Depends, File, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin
from app.core.database import get_db
from app.integrations.s3.client import S3Presigner, get_s3_presigner
from app.models import AdminUser
from app.schemas.media import (
    CarouselImageUploadResponse,
    PresignedUploadRequest,
    PresignedUploadResponse,
)
from app.services.media import issue_presigned_upload_url, store_carousel_image
from app.services.media_storage import MediaStorage, get_media_storage

media_router = APIRouter(prefix="/admin", tags=["admin-media"])


@media_router.post("/upload-url", response_model=PresignedUploadResponse)
async def create_presigned_upload_url(
    payload: PresignedUploadRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
    presigner: Annotated[S3Presigner, Depends(get_s3_presigner)],
) -> PresignedUploadResponse:
    """Issue a short-lived presigned PUT URL for authorized admin media/document uploads."""
    return await issue_presigned_upload_url(
        db,
        payload=payload,
        admin=admin,
        presigner=presigner,
    )


@media_router.post(
    "/uploads/carousel-image",
    response_model=CarouselImageUploadResponse,
    status_code=201,
)
async def upload_carousel_image(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
    storage: Annotated[MediaStorage, Depends(get_media_storage)],
    file: Annotated[UploadFile, File(description="JPEG, PNG, WebP or AVIF, up to 10 MB")],
) -> CarouselImageUploadResponse:
    """Upload a hero, trip-gallery or social photo through the backend.

    The photo is checked by its bytes, stripped of EXIF/GPS, auto-rotated, shrunk to at most
    1920px wide and stored as WebP (S3, or local /media in development).
    """
    return await store_carousel_image(db, upload=file, admin=admin, storage=storage)
