import uuid

from sqlalchemy import Boolean, Integer, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class SocialGalleryItem(TimestampMixin, Base):
    """CMS-managed photo shown in the landing page Instagram/social gallery.

    Section-level copy (heading, subtitle, CTA) lives in `SiteSettings.social_gallery`;
    each photo is a row here so administrators can add, reorder, and hide them individually.
    """

    __tablename__ = "social_gallery_items"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    image_url: Mapped[str] = mapped_column(String(500), nullable=False)
    image_alt: Mapped[str] = mapped_column(String(300), nullable=False)
    caption: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    post_url: Mapped[str] = mapped_column(String(500), nullable=False)
    display_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
