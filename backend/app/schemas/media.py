from enum import StrEnum
from typing import Literal

from pydantic import Field

from app.schemas.public import CamelModel


class UploadCategory(StrEnum):
    """Permitted S3 upload categories separating public media from private documents."""

    SITE_LOGO = "site_logo"
    HERO_BANNER = "hero_banner"
    TRIP_COVER = "trip_cover"
    TRIP_GALLERY = "trip_gallery"
    SOCIAL_MOMENT = "social_moment"
    EXPENSE_RECEIPT = "expense_receipt"
    PAYMENT_PROOF = "payment_proof"
    INVOICE = "invoice"
    CUSTOMER_DOCUMENT = "customer_document"


class PresignedUploadRequest(CamelModel):
    """Request metadata validated before issuing a short-lived S3 presigned PUT URL."""

    category: UploadCategory
    filename: str = Field(min_length=3, max_length=200)
    content_type: str = Field(min_length=3, max_length=100)
    file_size: int = Field(gt=0)


class PresignedUploadResponse(CamelModel):
    """Short-lived S3 upload URL; `publicUrl` is populated only for public media assets."""

    upload_url: str
    object_key: str
    expires_in_seconds: int
    visibility: Literal["public", "private"]
    public_url: str | None = None



class CarouselImageUploadResponse(CamelModel):
    """A processed (EXIF-free, oriented, <=1920px, WebP) public carousel photo."""

    url: str
    width: int
    height: int
    size_bytes: int


IdPhotoContentType = Literal["image/jpeg", "image/png", "image/webp"]


class IdPhotoUploadRequest(CamelModel):
    """Customer request for a presigned PUT URL for one traveller's ID photo."""

    content_type: IdPhotoContentType
    file_size: int = Field(gt=0)


class IdPhotoUploadUrlResponse(CamelModel):
    upload_url: str
    object_key: str
    expires_in_seconds: int


class IdPhotoConfirmRequest(CamelModel):
    """Sent after the browser PUT succeeds, so the key is saved on the traveller."""

    object_key: str = Field(min_length=1, max_length=300)


class IdPhotoViewUrlResponse(CamelModel):
    view_url: str
    expires_in_seconds: int
