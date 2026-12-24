from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.database import get_db, get_session_factory
from app.schemas.cancellation import RefundRulesSchema
from app.schemas.public import (
    AvailabilityVersionSchema,
    CategoryDetailSchema,
    LandingPageResponse,
    ReviewSchema,
    SiteSettingsSchema,
    SocialMomentSchema,
    TripBatchCardSchema,
    TripDetailSchema,
    TripSummarySchema,
    TripWeatherSchema,
)
from app.schemas.review_submission import ReviewSubmitRequest, ReviewSubmitResponse
from app.services.availability_watch import availability_watch, trip_version
from app.services.cancellation_policies import public_refund_rules
from app.services.public_catalog import (
    get_landing_page_data,
    get_public_settings,
    get_public_trip_by_slug,
    list_public_categories,
    list_public_reviews,
    list_public_social_moments,
    list_public_trips,
    list_upcoming_batches,
)
from app.services.review_submissions import submit_review
from app.services.weather import get_trip_weather

public_router = APIRouter(prefix="/public", tags=["public"])


@public_router.get("/landing", response_model=LandingPageResponse)
async def read_landing_page(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> LandingPageResponse:
    """Return all CMS-managed content and upcoming batches for `/`."""
    return await get_landing_page_data(db)


@public_router.get("/settings", response_model=SiteSettingsSchema)
async def read_site_settings(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> SiteSettingsSchema:
    """Return global CMS site settings."""
    return await get_public_settings(db)


@public_router.get("/categories", response_model=list[CategoryDetailSchema])
async def read_categories(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[CategoryDetailSchema]:
    """Return active trip categories ordered for display."""
    return await list_public_categories(db)


@public_router.get("/trips", response_model=list[TripSummarySchema])
async def read_trips(
    db: Annotated[AsyncSession, Depends(get_db)],
    category: Annotated[str | None, Query(max_length=80)] = None,
    difficulty: Annotated[str | None, Query(max_length=40)] = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
    min_price: Annotated[int | None, Query(ge=0)] = None,
    max_price: Annotated[int | None, Query(ge=0)] = None,
) -> list[TripSummarySchema]:
    """Return published trips with optional category, difficulty, search, and price filters."""
    return await list_public_trips(
        db,
        category_slug=category,
        difficulty=difficulty,
        search=search,
        min_price=min_price,
        max_price=max_price,
    )


@public_router.get("/trips/{slug}", response_model=TripDetailSchema)
async def read_trip_detail(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TripDetailSchema:
    """Return full trip itinerary, inclusions/exclusions, pickup points, and open batches."""
    # Read first: a change while the trek loads then costs one extra refresh, never a missed one.
    version = await trip_version(db, slug)
    trip = await get_public_trip_by_slug(db, slug)
    trip.availability_version = version
    return trip


@public_router.get("/trips/{slug}/availability", response_model=AvailabilityVersionSchema)
async def wait_for_availability(
    slug: str,
    response: Response,
    since: Annotated[str, Query(min_length=1, max_length=32)],
    sessions: Annotated[async_sessionmaker[AsyncSession], Depends(get_session_factory)],
) -> AvailabilityVersionSchema:
    """Answer when this trek's seats or prices differ from `since`, or after about 10 seconds."""
    response.headers["Cache-Control"] = "no-store"
    version = await availability_watch.wait_for_change(sessions, slug, since)
    return AvailabilityVersionSchema(version=version)


@public_router.get("/trips/{slug}/weather", response_model=TripWeatherSchema)
async def read_trip_weather(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TripWeatherSchema:
    """Cached base-camp forecast; `available: false` when off, unset or unreachable."""
    return await get_trip_weather(db, slug)


@public_router.get("/trips/{slug}/refund-rules", response_model=RefundRulesSchema | None)
async def read_refund_rules(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> RefundRulesSchema | None:
    """Refund rules in force for this trek; null while no policy is published."""
    return await public_refund_rules(db, slug)


@public_router.get("/batches", response_model=list[TripBatchCardSchema])
async def read_batches(
    db: Annotated[AsyncSession, Depends(get_db)],
    trip: Annotated[str | None, Query(max_length=120)] = None,
    category: Annotated[str | None, Query(max_length=80)] = None,
) -> list[TripBatchCardSchema]:
    """Return upcoming published batches with real-time seat availability."""
    return await list_upcoming_batches(db, trip_slug=trip, category_slug=category)



@public_router.get("/social-gallery", response_model=list[SocialMomentSchema])
async def read_social_gallery(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[SocialMomentSchema]:
    """Return active landing page social gallery photos in display order."""
    return await list_public_social_moments(db)


@public_router.post(
    "/reviews/submit",
    response_model=ReviewSubmitResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def submit_traveller_story(
    payload: ReviewSubmitRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ReviewSubmitResponse:
    """Accept a traveller story for moderation (rate-limited, honeypot-protected)."""
    return await submit_review(
        db, payload, client_ip=request.client.host if request.client else None
    )


@public_router.get("/reviews", response_model=list[ReviewSchema])
async def read_reviews(
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[ReviewSchema]:
    """Return active traveller reviews in admin-defined order."""
    return await list_public_reviews(db)
