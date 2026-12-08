from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin
from app.core.database import get_db
from app.integrations.s3.client import S3Presigner, get_s3_presigner
from app.models import AdminUser
from app.schemas.media import PresignedUploadRequest, PresignedUploadResponse
from app.services.media import issue_presigned_upload_url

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

