"""Issue quotations: freeze the customer-facing content and its exact PDF."""

import hashlib
import logging
import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import AppError, NotFoundError
from app.models import Batch, Quotation, QuotationVersion, SiteSettings, Trip
from app.schemas.brochure import public_hotel_rows, resolve_brochure_copy
from app.schemas.quotation_document import (
    DocumentCompany,
    DocumentDay,
    DocumentInstalment,
    DocumentItem,
    DocumentOption,
    DocumentPickup,
    DocumentPolicy,
    DocumentStay,
    QuotationDocument,
)
from app.services.brochure.context import brochure_cancellation, brochure_phones
from app.services.brochure.service import quotation_pdf
from app.services.private_storage import PrivateStorage, get_private_storage

logger = logging.getLogger(__name__)

NOT_KEPT_LABEL = (
    "Reprinted from current details. The copy originally sent was not kept, so it may differ."
)


def split_amount(total_inr: int, percents: list[int]) -> list[int]:
    """Share a total by percentage in whole rupees; the last part takes the rounding."""
    parts = [total_inr * percent // 100 for percent in percents]
    if parts:
        parts[-1] += total_inr - sum(parts)
    return parts


def _schedule(total_inr: int, raw: list[dict[str, Any]]) -> list[DocumentInstalment]:
    amounts = split_amount(total_inr, [int(part["percent"]) for part in raw])
    return [
        DocumentInstalment(
            label=part["label"],
            percent=part["percent"],
            amount_inr=amount,
            due_date=part.get("dueDate"),
        )
        for part, amount in zip(raw, amounts, strict=True)
    ]


def _option(raw: dict[str, Any], schedule: list[dict[str, Any]]) -> DocumentOption:
    items = [
        DocumentItem(
            label=str(i["label"]),
            quantity=int(i["quantity"]),
            unit_amount_inr=int(i["unitAmountInr"]),
            amount_inr=int(i["quantity"]) * int(i["unitAmountInr"]),
        )
        for i in raw["items"]
    ]
    return DocumentOption(
        key=raw["key"],
        name=raw.get("name", ""),
        description=raw.get("description", ""),
        recommended=bool(raw.get("recommended")),
        items=items,
        subtotal_inr=sum(i.amount_inr for i in items),
        discount_inr=int(raw["discountInr"]),
        total_inr=int(raw["totalInr"]),
        schedule=_schedule(int(raw["totalInr"]), schedule),
    )


def _text(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def build_document(
    quotation: Quotation,
    *,
    trip: Trip,
    batch: Batch | None,
    site: SiteSettings | None,
    issued_on: date,
) -> QuotationDocument:
    """Collect what the customer may see. Stays go through the disclosure rules."""
    options = quotation.options or [
        {
            "key": "A",
            "recommended": True,
            "items": quotation.items or [],
            "discountInr": quotation.discount_inr,
            "totalInr": quotation.total_inr,
        }
    ]
    stays = [
        DocumentStay(
            city=row["city"],
            nights=row["nights"],
            name=row["name"],
            category=row["category"],
            similar=row["indicative"],
        )
        for row in public_hotel_rows(trip.hotel_details)
    ]
    policy = brochure_cancellation(trip, site)
    return QuotationDocument(
        reference=quotation.reference,
        revision=quotation.revision,
        customer_name=quotation.customer_name,
        issued_on=issued_on,
        valid_until=quotation.valid_until,
        design=quotation.design,
        trip_title=trip.title,
        trip_location=trip.location_summary or "",
        trip_duration=trip.duration_label or "",
        trip_summary=trip.short_description or "",
        cover_image_url=trip.cover_image_url,
        start_date=batch.start_date if batch else None,
        end_date=batch.end_date if batch else None,
        seat_count=quotation.seat_count,
        complimentary_seats=quotation.complimentary_seats or 0,
        options=[_option(o, quotation.payment_schedule or []) for o in options],
        note=quotation.note or "",
        itinerary=sorted(
            (
                DocumentDay(
                    day=int(d.get("day") or 0),
                    title=_text(d.get("title")),
                    description=_text(d.get("description")),
                )
                for d in (trip.itinerary or [])
                if isinstance(d, dict)
            ),
            key=lambda d: d.day,
        ),
        stays=stays,
        similar_property_note=resolve_brochure_copy(
            site.brochure_copy if site else None
        ).similar_property_note
        if any(s.similar for s in stays)
        else "",
        inclusions=[i for i in (trip.inclusions or []) if isinstance(i, str) and i],
        exclusions=[e for e in (trip.exclusions or []) if isinstance(e, str) and e],
        pickup_points=[
            DocumentPickup(
                name=_text(p.get("name")),
                time=_text(p.get("time")),
                location=_text(p.get("location")) or None,
            )
            for p in (trip.pickup_points or [])
            if isinstance(p, dict)
        ],
        terms=[
            t
            for t in ((site.brochure_terms_and_conditions if site else None) or [])
            if isinstance(t, str) and t
        ],
        cancellation=DocumentPolicy(**policy) if policy else None,
        company=DocumentCompany(
            name=(site.site_title if site else None) or "Raw Escape",
            email=((site.brochure_email or site.contact_email) if site else None) or None,
            phones=brochure_phones(site),
            whatsapp_url=(site.whatsapp_url if site else None) or None,
        ),
    )


async def load_site(db: AsyncSession) -> SiteSettings | None:
    return await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))


async def issue_version(
    db: AsyncSession,
    quotation: Quotation,
    *,
    trip: Trip,
    batch: Batch | None,
    admin_id: uuid.UUID,
) -> tuple[QuotationVersion, PrivateStorage]:
    """Render and store the PDF and build the version row, which the caller adds and commits.

    If the caller does not commit it must call `discard_pdf`, so no stray file is left behind.
    """
    storage = get_private_storage()
    document = build_document(
        quotation, trip=trip, batch=batch, site=await load_site(db), issued_on=today_ist()
    )
    pdf = await quotation_pdf(db, trip.id, document)
    key = f"quotations/{quotation.id}/r{quotation.revision}-{uuid.uuid4().hex}.pdf"
    try:
        await storage.save(key, pdf, "application/pdf")
    except AppError:
        raise
    except Exception as exc:
        logger.error("Quotation PDF was not stored (%s)", type(exc).__name__)
        raise AppError(
            "The quotation could not be saved to private storage. It was not sent; try again.",
            status_code=503,
            code="storage_unavailable",
        ) from exc
    version = QuotationVersion(
        quotation_id=quotation.id,
        revision=quotation.revision,
        document=document.to_json(),
        total_inr=quotation.total_inr,
        valid_until=quotation.valid_until,
        pdf_object_key=key,
        pdf_sha256=hashlib.sha256(pdf).hexdigest(),
        pdf_size_bytes=len(pdf),
        issued_at=datetime.now(UTC),
        issued_by_admin_id=admin_id,
    )
    return version, storage


async def discard_pdf(storage: PrivateStorage, key: str) -> None:
    try:
        await storage.delete(key)
    except Exception as exc:  # noqa: BLE001 - the original error matters more than this file
        logger.warning("An unused quotation PDF was not removed (%s)", type(exc).__name__)


async def get_version(
    db: AsyncSession, quotation_id: uuid.UUID, revision: int | None = None
) -> QuotationVersion | None:
    """One issued copy; the latest when no revision is given."""
    stmt = select(QuotationVersion).where(QuotationVersion.quotation_id == quotation_id)
    if revision is not None:
        stmt = stmt.where(QuotationVersion.revision == revision)
    return await db.scalar(stmt.order_by(QuotationVersion.revision.desc()).limit(1))


async def read_issued_pdf(version: QuotationVersion) -> bytes:
    """The stored file, checked against the fingerprint taken when it was issued."""
    try:
        pdf = await get_private_storage().read(version.pdf_object_key)
    except AppError:
        raise
    except Exception as exc:
        logger.error("Stored quotation %s could not be read (%s)", version.id, type(exc).__name__)
        raise AppError(
            "The issued PDF could not be read from storage.",
            status_code=503,
            code="storage_unavailable",
        ) from exc
    if hashlib.sha256(pdf).hexdigest() != version.pdf_sha256:
        logger.error("Stored quotation %s does not match its fingerprint", version.id)
        raise AppError(
            "The stored PDF does not match the issued quotation.",
            status_code=500,
            code="document_mismatch",
        )
    return pdf


async def quotation_pdf_for(
    db: AsyncSession, quotation_id: uuid.UUID, revision: int | None = None
) -> tuple[bytes, str, int]:
    """(pdf, reference, revision). Issued copies come from storage; drafts are rendered."""
    row = (
        await db.execute(
            select(Quotation, Trip, Batch)
            .join(Trip, Trip.id == Quotation.trip_id)
            .outerjoin(Batch, Batch.id == Quotation.batch_id)
            .where(Quotation.id == quotation_id)
        )
    ).first()
    if row is None:
        raise NotFoundError("Quotation was not found.")
    quotation, trip, batch = row
    is_draft = quotation.status == "DRAFT"
    if revision is not None or not is_draft:
        version = await get_version(db, quotation_id, revision)
        if version is not None:
            return await read_issued_pdf(version), quotation.reference, version.revision
        if revision is not None:
            raise NotFoundError("No copy of this revision was kept.")

    document = build_document(
        quotation, trip=trip, batch=batch, site=await load_site(db), issued_on=today_ist()
    )
    pdf = await quotation_pdf(
        db,
        trip.id,
        document,
        state_mark="DRAFT" if is_draft else "REPRINT",
        state_label="Draft, not sent yet." if is_draft else NOT_KEPT_LABEL,
    )
    return pdf, quotation.reference, quotation.revision
