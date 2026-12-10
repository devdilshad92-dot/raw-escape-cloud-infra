from typing import Protocol

import boto3

from app.core.config import get_settings


class S3Presigner(Protocol):
    """Protocol for issuing short-lived presigned PUT URLs for direct browser-to-S3 uploads."""

    def generate_presigned_put_url(
        self,
        *,
        bucket: str,
        object_key: str,
        content_type: str,
        content_length: int,
        expires_in: int,
    ) -> str: ...

    def generate_presigned_get_url(
        self, *, bucket: str, object_key: str, expires_in: int
    ) -> str: ...


class Boto3S3Presigner:
    """AWS S3 presigner backed by boto3 using standard IAM role / environment credentials."""

    def __init__(self, region_name: str) -> None:
        self._client = boto3.client("s3", region_name=region_name)

    def generate_presigned_put_url(
        self,
        *,
        bucket: str,
        object_key: str,
        content_type: str,
        content_length: int,
        expires_in: int,
    ) -> str:
        return str(
            self._client.generate_presigned_url(
                ClientMethod="put_object",
                Params={
                    "Bucket": bucket,
                    "Key": object_key,
                    "ContentType": content_type,
                    "ContentLength": content_length,
                },
                ExpiresIn=expires_in,
                HttpMethod="PUT",
            )
        )

    def generate_presigned_get_url(self, *, bucket: str, object_key: str, expires_in: int) -> str:
        return str(
            self._client.generate_presigned_url(
                ClientMethod="get_object",
                Params={"Bucket": bucket, "Key": object_key},
                ExpiresIn=expires_in,
                HttpMethod="GET",
            )
        )


def get_s3_presigner() -> S3Presigner:
    """FastAPI dependency returning the configured S3 presigner."""
    settings = get_settings()
    return Boto3S3Presigner(region_name=settings.aws_region)

