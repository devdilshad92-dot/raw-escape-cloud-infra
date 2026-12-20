"""Private documents written by the server: the private S3 bucket, or a local folder in dev.

Nothing stored here has a public URL. Callers read it back and serve it after their own checks.
"""

import asyncio
from pathlib import Path
from typing import Protocol

import boto3
from botocore.config import Config

from app.core.config import get_settings
from app.core.exceptions import AppError


class PrivateStorage(Protocol):
    async def save(self, key: str, data: bytes, content_type: str) -> None: ...

    async def read(self, key: str) -> bytes: ...

    async def delete(self, key: str) -> None: ...


class S3PrivateStorage:
    def __init__(self, *, bucket: str, region: str) -> None:
        self._client = boto3.client(
            "s3",
            region_name=region,
            config=Config(connect_timeout=5, read_timeout=15, retries={"max_attempts": 2}),
        )
        self._bucket = bucket

    async def save(self, key: str, data: bytes, content_type: str) -> None:
        await asyncio.to_thread(
            self._client.put_object,
            Bucket=self._bucket,
            Key=key,
            Body=data,
            ContentType=content_type,
            ServerSideEncryption="AES256",
        )

    async def read(self, key: str) -> bytes:
        def load() -> bytes:
            return bytes(self._client.get_object(Bucket=self._bucket, Key=key)["Body"].read())

        return await asyncio.to_thread(load)

    async def delete(self, key: str) -> None:
        await asyncio.to_thread(self._client.delete_object, Bucket=self._bucket, Key=key)


class LocalPrivateStorage:
    """Local development only; this folder is never served."""

    def __init__(self, root: str) -> None:
        self._root = Path(root).resolve()

    def _path(self, key: str) -> Path:
        target = (self._root / key).resolve()
        if self._root not in target.parents:
            raise AppError("Invalid storage key.", status_code=400, code="invalid_key")
        return target

    async def save(self, key: str, data: bytes, content_type: str) -> None:
        target = self._path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        await asyncio.to_thread(target.write_bytes, data)

    async def read(self, key: str) -> bytes:
        return await asyncio.to_thread(self._path(key).read_bytes)

    async def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)


def get_private_storage() -> PrivateStorage:
    settings = get_settings()
    if settings.s3_private_bucket:
        return S3PrivateStorage(bucket=settings.s3_private_bucket, region=settings.aws_region)
    if settings.app_env not in {"staging", "production"}:
        return LocalPrivateStorage(settings.local_private_dir)
    raise AppError(
        "Private document storage is not configured.",
        status_code=503,
        code="storage_unconfigured",
    )
