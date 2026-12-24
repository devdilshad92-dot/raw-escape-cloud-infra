from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from prometheus_fastapi_instrumentator import Instrumentator

from app.api.router import api_router
from app.api.routes.seo import seo_router
from app.api.routes.system import health_router
from app.core.config import get_settings
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging
from app.services.media_storage import LOCAL_MEDIA_URL_PREFIX


def include_dev_routes(application: FastAPI) -> None:
    """Mount local-only dev routes when explicitly enabled outside staging/production."""
    settings = get_settings()
    if not settings.payment_simulator_enabled or settings.app_env in {"staging", "production"}:
        return
    if getattr(application.state, "dev_routes_mounted", False):
        return
    from app.api.routes.dev_payments import dev_payments_router

    application.include_router(dev_payments_router)
    application.state.dev_routes_mounted = True


def create_app() -> FastAPI:
    """Construct and configure the Raw Escape FastAPI application."""
    settings = get_settings()
    configure_logging(settings.log_level)

    application = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        docs_url="/docs" if settings.app_env != "production" else None,
        redoc_url="/redoc" if settings.app_env != "production" else None,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "Idempotency-Key",
            "X-Booking-Email",
            "X-Booking-Token",
        ],
    )

    register_exception_handlers(application)

    application.include_router(health_router)
    application.include_router(seo_router)
    application.include_router(api_router)
    include_dev_routes(application)

    if settings.uses_local_media:
        # Local development only: staging/production store uploads in S3.
        media_root = Path(settings.local_media_dir)
        media_root.mkdir(parents=True, exist_ok=True)
        application.mount(
            LOCAL_MEDIA_URL_PREFIX, StaticFiles(directory=media_root), name="local-media"
        )

    # /metrics should be network-restricted at reverse proxy / security group in production.
    Instrumentator().instrument(application).expose(
        application,
        endpoint="/metrics",
        include_in_schema=False,
    )

    return application


app = create_app()
