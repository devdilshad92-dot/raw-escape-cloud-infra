from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEV_JWT_PLACEHOLDER = "dev-only-insecure-secret-change-in-production"
_BACKEND_DIR = Path(__file__).resolve().parents[2]
_REPO_ROOT = _BACKEND_DIR.parent


class Settings(BaseSettings):
    """Application settings loaded from environment variables with safe local defaults."""

    model_config = SettingsConfigDict(
        env_file=(_REPO_ROOT / ".env", _BACKEND_DIR / ".env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "Raw Escape API"
    app_env: Literal["local", "staging", "production", "test"] = "local"
    debug: bool = False
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    database_url: str = Field(
        default="postgresql+asyncpg://postgres:postgres@localhost:5432/raw_escape",
        description="Async SQLAlchemy database connection URI.",
    )
    db_echo: bool = False

    cors_origins: list[str] = Field(
        default=["http://localhost:3000", "http://127.0.0.1:3000"],
        description="Explicitly allowed frontend origins.",
    )

    jwt_secret_key: str = Field(
        default=_DEV_JWT_PLACEHOLDER,
        description="HS256 signing secret; must be overridden outside local/test.",
    )
    two_factor_key: str = Field(
        default="",
        description=(
            "Optional secret key for TOTP secret derivation and recovery-code hashing. "
            "When empty, a key is derived from JWT_SECRET_KEY with its own label. "
            "Changing this key invalidates enrolled authenticator codes until reset."
        ),
    )
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = Field(default=15, ge=1, le=60)
    refresh_token_expire_days: int = Field(default=7, ge=1, le=30)

    login_rate_limit_max_attempts: int = Field(default=5, ge=1)
    login_rate_limit_window_seconds: int = Field(default=60, ge=1)
    # Stops one address from trying a password against many staff emails.
    login_ip_rate_limit_max_attempts: int = Field(default=30, ge=1)
    login_ip_rate_limit_window_seconds: int = Field(default=300, ge=1)

    reservation_hold_minutes: int = Field(default=15, ge=1, le=60)
    booking_rate_limit_max_attempts: int = Field(default=10, ge=1)
    booking_rate_limit_window_seconds: int = Field(default=60, ge=1)
    # Unpaid seat holds one customer (email or phone) may keep open at the same time.
    max_open_holds_per_customer: int = Field(default=3, ge=1)

    booking_update_rate_limit_max_attempts: int = Field(
        default=10, ge=1, description="Booking-pass updates (emergency contacts) per client."
    )
    booking_update_rate_limit_window_seconds: int = Field(default=600, ge=1)

    pricing_quote_rate_limit_max_attempts: int = Field(
        default=30, ge=1, description="Checkout price quotes (incl. promo checks) per client."
    )
    pricing_quote_rate_limit_window_seconds: int = Field(default=60, ge=1)

    payment_rate_limit_max_attempts: int = Field(
        default=20,
        ge=1,
        description="Payment and gear add-on order/verify calls per client.",
    )
    payment_rate_limit_window_seconds: int = Field(default=600, ge=1)

    lead_submit_rate_limit_max_attempts: int = Field(
        default=5, ge=1, description="Enquiry/lead form submissions per client."
    )
    lead_submit_rate_limit_window_seconds: int = Field(default=3600, ge=1)

    waitlist_rate_limit_max_attempts: int = Field(
        default=5, ge=1, description="Sold-out waitlist sign-ups allowed per client per window."
    )
    waitlist_rate_limit_window_seconds: int = Field(default=600, ge=1)
    waitlist_offer_rate_limit_max_attempts: int = Field(
        default=60,
        ge=1,
        description=(
            "Offer-link opens, accepts and declines allowed per client per waitlist window. "
            "Looser than sign-ups: a whole college group may share one network address, and "
            "the 32-byte link tokens cannot be guessed."
        ),
    )
    certificate_verify_rate_limit_max_attempts: int = Field(
        default=30, ge=1, description="Public certificate verifications per client per window."
    )
    certificate_verify_rate_limit_window_seconds: int = Field(default=60, ge=1)
    document_open_rate_limit_max_attempts: int = Field(
        default=30, ge=1, description="Public shared billing document opens per client per window."
    )
    document_open_rate_limit_window_seconds: int = Field(default=60, ge=1)
    review_submit_rate_limit_max_attempts: int = Field(
        default=3, ge=1, description="Public traveller story submissions per client per window."
    )
    review_submit_rate_limit_window_seconds: int = Field(default=3600, ge=1)
    question_submit_rate_limit_max_attempts: int = Field(
        default=5, ge=1, description="Public trek Q&A submissions per client per window."
    )
    question_submit_rate_limit_window_seconds: int = Field(default=3600, ge=1)
    waitlist_notify_grace_minutes: int = Field(
        default=120,
        ge=1,
        description="How long notified waitlisters keep priority on reopened seats.",
    )
    waitlist_offer_hold_minutes: int = Field(
        default=720,
        ge=15,
        le=4320,
        description="How long a waitlist offer holds seats before expiring.",
    )
    substitution_cutoff_hours: int = Field(
        default=24,
        ge=0,
        le=720,
        description="Hours before 00:00 IST on the start date that staff can swap a traveller.",
    )
    split_share_link_days: int = Field(
        default=14,
        ge=1,
        le=60,
        description="How many days a private split-payment share link stays valid.",
    )
    split_share_rate_limit_max_attempts: int = Field(
        default=60,
        ge=1,
        description=(
            "Split-share payment link resolve/order attempts allowed per client per "
            "10-minute window."
        ),
    )

    met_norway_forecast_url: str = Field(
        default="https://api.met.no/weatherapi/locationforecast/2.0/complete",
        description="MET Norway Locationforecast 2.0 complete endpoint.",
    )
    weather_contact: str = Field(
        default="",
        description=(
            "Website or business email sent to MET Norway with every request, as its terms "
            "require. Falls back to PUBLIC_SITE_URL when that is https."
        ),
    )
    weather_cache_seconds: int = Field(
        default=10800,
        ge=60,
        description=(
            "How long a forecast is reused per location. Values under 3 hours count as "
            "3 hours, the shortest interval MET Norway allows."
        ),
    )
    weather_failure_cache_seconds: int = Field(
        default=300, ge=10, description="How long to wait before retrying after a failed fetch."
    )
    weather_timeout_seconds: float = Field(default=4.0, gt=0, le=30)

    brochure_rate_limit_max_attempts: int = Field(
        default=10, ge=1, description="Brochure PDF renders allowed per client per window."
    )
    brochure_rate_limit_window_seconds: int = Field(default=60, ge=1)
    brochure_max_concurrent_renders: int = Field(
        default=2, ge=1, le=16, description="Simultaneous WeasyPrint renders per process."
    )

    razorpay_key_id: str = Field(default="", description="Razorpay public Key ID.")
    razorpay_key_secret: str = Field(default="", description="Razorpay API Key Secret.")
    razorpay_webhook_secret: str = Field(default="", description="Razorpay Webhook Secret.")
    payment_simulator_enabled: bool = Field(
        default=False,
        description="Local browser test payment simulator; refused in staging/production.",
    )

    aws_region: str = Field(default="ap-south-1", description="AWS region for S3 operations.")
    s3_public_bucket: str = Field(default="", description="S3 bucket for public media.")
    s3_private_bucket: str = Field(default="", description="S3 bucket for private documents.")
    id_photo_retention_days: int = Field(
        default=30,
        ge=1,
        le=365,
        description="Days after a trek ends before travellers' ID photos are deleted.",
    )
    s3_public_cdn_base_url: str = Field(default="", description="Optional public CDN base URL.")
    s3_presigned_expire_seconds: int = Field(default=300, ge=60, le=900)
    s3_max_upload_bytes: int = Field(default=10 * 1024 * 1024, ge=1024)
    local_media_dir: str = Field(
        default="media",
        description=(
            "Local-dev fallback for server-processed uploads when S3_PUBLIC_BUCKET is unset; "
            "served at /media. Production must use S3 so containers stay stateless."
        ),
    )

    local_private_dir: str = Field(
        default="private-media",
        description=(
            "Local-dev folder for private documents when S3_PRIVATE_BUCKET is unset; never served."
        ),
    )

    public_site_url: str = Field(
        default="http://localhost:3000",
        description="Public customer website origin used for absolute URLs such as the sitemap.",
    )

    whatsapp_phone_number_id: str = Field(default="", description="Meta WhatsApp Phone Number ID.")
    whatsapp_access_token: str = Field(default="", description="Meta WhatsApp Cloud API token.")
    # Meta webhook (delivery updates and STOP replies). Both empty = the endpoint stays off.
    whatsapp_app_secret: str = Field(
        default="", description="Meta app secret; verifies X-Hub-Signature-256 on webhooks."
    )
    whatsapp_webhook_verify_token: str = Field(
        default="", description="Token Meta echoes when subscribing the webhook."
    )

    @model_validator(mode="after")
    def validate_non_local_secrets(self) -> "Settings":
        """Prevent staging or production startup with weak or placeholder JWT secrets."""
        if self.app_env in {"staging", "production"} and (
            self.jwt_secret_key == _DEV_JWT_PLACEHOLDER or len(self.jwt_secret_key) < 32
        ):
            raise ValueError(
                "JWT_SECRET_KEY must be set to a strong >=32-char secret in staging/production."
            )
        if self.two_factor_key and len(self.two_factor_key) < 32:
            raise ValueError("TWO_FACTOR_KEY must be empty or a strong >=32-char secret.")
        if self.app_env in {"staging", "production"} and not self.public_site_url.startswith(
            "https://"
        ):
            raise ValueError("PUBLIC_SITE_URL must be an https:// origin in staging/production.")
        if not self.payment_simulator_enabled and self.razorpay_key_id.startswith("rzp_sim_"):
            raise ValueError("RAZORPAY_KEY_ID must be a real Razorpay key, not a simulator key.")
        if self.payment_simulator_enabled and self.app_env in {"staging", "production"}:
            raise ValueError("PAYMENT_SIMULATOR_ENABLED must be false in staging/production.")
        if self.payment_simulator_enabled and (
            not self.razorpay_key_secret.strip() or not self.razorpay_webhook_secret.strip()
        ):
            raise ValueError(
                "PAYMENT_SIMULATOR_ENABLED requires non-empty RAZORPAY_KEY_SECRET "
                "and RAZORPAY_WEBHOOK_SECRET."
            )
        return self

    @property
    def uses_local_media(self) -> bool:
        """Processed uploads go to a local folder only in local dev without an S3 bucket."""
        return not self.s3_public_bucket and self.app_env not in {"staging", "production"}


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
