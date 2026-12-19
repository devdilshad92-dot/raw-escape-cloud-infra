"""Where server-processed public images are stored: S3, or a local folder in dev."""

import asyncio
from pathlib import Path
from typing import Protocol

import boto3

from app.core.config import get_settings
from app.core.exceptions import AppError

LOCAL_MEDIA_URL_PREFIX = "/media"


class MediaStorage(Protocol):
    async def save(self, key: str, data: bytes, content_type: str) -> str:
        """Store the object and return its public URL."""
        ...

    async def delete(self, key: str) -> None:
        """Delete an object by key."""
        ...


class S3MediaStorage:
    def __init__(self, *, bucket: str, region: str, public_base_url: str) -> None:
        self._client = boto3.client("s3", region_name=region)
        self._bucket = bucket
        self._base = public_base_url.rstrip("/") or f"https://{bucket}.s3.{region}.amazonaws.com"

    async def save(self, key: str, data: bytes, content_type: str) -> str:
        await asyncio.to_thread(
            self._client.put_object,
            Bucket=self._bucket,
            Key=key,
            Body=data,
            ContentType=content_type,
            # Keys are random and never rewritten, so browsers and CDNs may cache forever.
            CacheControl="public, max-age=31536000, immutable",
        )
        return f"{self._base}/{key}"

    async def delete(self, key: str) -> None:
        await asyncio.to_thread(
            self._client.delete_object,
            Bucket=self._bucket,
            Key=key,
        )


class LocalMediaStorage:
    """Local development only (S3_PUBLIC_BUCKET unset); the backend serves it at /media."""

    def __init__(self, root: str) -> None:
        self._root = Path(root).resolve()

    async def save(self, key: str, data: bytes, content_type: str) -> str:
        target = (self._root / key).resolve()
        if self._root not in target.parents:
            raise AppError("Invalid storage key.", status_code=400, code="invalid_key")
        target.parent.mkdir(parents=True, exist_ok=True)
        await asyncio.to_thread(target.write_bytes, data)
        return f"{LOCAL_MEDIA_URL_PREFIX}/{key}"

    async def delete(self, key: str) -> None:
        target = (self._root / key).resolve()
        if self._root not in target.parents:
            raise AppError("Invalid storage key.", status_code=400, code="invalid_key")
        if target.exists():
            await asyncio.to_thread(target.unlink)


def get_media_storage() -> MediaStorage:
    """FastAPI dependency: S3 when a public bucket is configured, else local dev storage."""
    settings = get_settings()
    if settings.s3_public_bucket:
        return S3MediaStorage(
            bucket=settings.s3_public_bucket,
            region=settings.aws_region,
            public_base_url=settings.s3_public_cdn_base_url,
        )
    if settings.uses_local_media:
        return LocalMediaStorage(settings.local_media_dir)
    raise AppError(
        "Public media storage is not configured.", status_code=503, code="storage_unconfigured"
    )
