"""Admin carousel photo uploads: byte sniffing, EXIF stripping, orientation, resize, WebP."""

import io
from collections.abc import Iterator

import pytest
from httpx import AsyncClient
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncSession

from app.main import app
from app.models import AdminRoleSlug
from app.services.media_storage import LocalMediaStorage, get_media_storage
from tests.test_promo_codes import _auth_headers

URL = "/api/admin/uploads/carousel-image"


class MemoryStorage:
    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}

    async def save(self, key: str, data: bytes, content_type: str) -> str:
        self.objects[key] = (data, content_type)
        return f"https://cdn.example.com/{key}"


@pytest.fixture
def storage() -> Iterator[MemoryStorage]:
    store = MemoryStorage()
    app.dependency_overrides[get_media_storage] = lambda: store
    yield store
    app.dependency_overrides.pop(get_media_storage, None)


def _image_bytes(fmt: str, size: tuple[int, int], **save: object) -> bytes:
    buffer = io.BytesIO()
    mode = "RGBA" if fmt == "PNG" else "RGB"
    Image.new(mode, size, (20, 80, 50, 128) if mode == "RGBA" else (20, 80, 50)).save(
        buffer, format=fmt, **save
    )
    return buffer.getvalue()


def _jpeg_rotated_with_gps() -> bytes:
    """A 400x200 JPEG tagged 'rotate 90' with a GPS block, like a phone photo."""
    exif = Image.Exif()
    exif[0x0112] = 6  # Orientation: rotate 90° CW to display
    exif[0x010F] = "PhoneMaker"
    exif[0x8825] = {1: "N", 2: (12.0, 58.0, 0.0)}  # GPSInfo
    return _image_bytes("JPEG", (400, 200), exif=exif.tobytes())


@pytest.mark.asyncio
async def test_phone_photo_is_rotated_stripped_and_converted_to_webp(
    client: AsyncClient, db_session: AsyncSession, storage: MemoryStorage
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.post(
        URL,
        files={"file": ("IMG_0001.jpg", _jpeg_rotated_with_gps(), "image/jpeg")},
        headers=headers,
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert (body["width"], body["height"]) == (200, 400)
    assert body["url"].startswith("https://cdn.example.com/public/carousel/")
    assert body["url"].endswith(".webp")

    [(data, content_type)] = storage.objects.values()
    assert content_type == "image/webp"
    assert body["sizeBytes"] == len(data)
    stored = Image.open(io.BytesIO(data))
    assert stored.format == "WEBP"
    assert stored.size == (200, 400)
    assert not stored.getexif()
    assert b"PhoneMaker" not in data


@pytest.mark.asyncio
async def test_wide_photos_are_resized_to_1920px_and_alpha_is_kept(
    client: AsyncClient, db_session: AsyncSession, storage: MemoryStorage
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    res = await client.post(
        URL,
        files={"file": ("wide.png", _image_bytes("PNG", (3840, 1000)), "image/png")},
        headers=headers,
    )
    assert res.status_code == 201, res.text
    assert (res.json()["width"], res.json()["height"]) == (1920, 500)
    [(data, _)] = storage.objects.values()
    assert Image.open(io.BytesIO(data)).mode == "RGBA"


@pytest.mark.asyncio
@pytest.mark.parametrize(("fmt", "content_type"), [("WEBP", "image/webp"), ("AVIF", "image/avif")])
async def test_webp_and_avif_are_accepted(
    client: AsyncClient,
    db_session: AsyncSession,
    storage: MemoryStorage,
    fmt: str,
    content_type: str,
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.post(
        URL, files={"file": ("p", _image_bytes(fmt, (64, 48)), content_type)}, headers=headers
    )
    assert res.status_code == 201, res.text


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("data", "content_type", "status"),
    [
        (b"GIF89a" + b"\x00" * 64, "image/gif", 415),
        (b"<svg xmlns='http://www.w3.org/2000/svg'/>", "image/svg+xml", 415),
        # PNG bytes declared as JPEG, and a script renamed to .jpg.
        (_image_bytes("PNG", (10, 10)), "image/jpeg", 415),
        (b"#!/bin/sh\necho hi\n", "image/jpeg", 415),
        # Right magic bytes, broken body.
        (b"\xff\xd8\xff\xe0" + b"\x00" * 64, "image/jpeg", 415),
        (b"", "image/jpeg", 400),
        (b"\xff\xd8\xff" + b"\x00" * (10 * 1024 * 1024), "image/jpeg", 413),
    ],
)
async def test_bad_files_are_refused_and_nothing_is_stored(
    client: AsyncClient,
    db_session: AsyncSession,
    storage: MemoryStorage,
    data: bytes,
    content_type: str,
    status: int,
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.post(URL, files={"file": ("x.jpg", data, content_type)}, headers=headers)
    assert res.status_code == status, res.text
    assert storage.objects == {}


@pytest.mark.asyncio
async def test_upload_needs_a_cms_role(
    client: AsyncClient, db_session: AsyncSession, storage: MemoryStorage
) -> None:
    files = {"file": ("p.png", _image_bytes("PNG", (10, 10)), "image/png")}
    assert (await client.post(URL, files=files)).status_code == 401
    finance = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    assert (await client.post(URL, files=files, headers=finance)).status_code == 403
    assert storage.objects == {}


@pytest.mark.asyncio
async def test_local_storage_stays_inside_its_folder(tmp_path: object) -> None:
    from pathlib import Path

    from app.core.exceptions import AppError

    root = Path(str(tmp_path))
    local = LocalMediaStorage(str(root))
    url = await local.save("public/carousel/a.webp", b"x", "image/webp")
    assert url == "/media/public/carousel/a.webp"
    assert (root / "public/carousel/a.webp").read_bytes() == b"x"
    with pytest.raises(AppError):
        await local.save("../escape.webp", b"x", "image/webp")
