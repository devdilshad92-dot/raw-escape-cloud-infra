from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEV_JWT_PLACEHOLDER = "dev-only-insecure-secret-change-in-production"


class Settings(BaseSettings):
    """Application settings loaded from environment variables with safe local defaults."""

    model_config = SettingsConfigDict(
        env_file=".env",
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
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = Field(default=15, ge=1, le=60)
    refresh_token_expire_days: int = Field(default=7, ge=1, le=30)

    login_rate_limit_max_attempts: int = Field(default=5, ge=1)
    login_rate_limit_window_seconds: int = Field(default=60, ge=1)

    reservation_hold_minutes: int = Field(default=15, ge=1, le=60)
    booking_rate_limit_max_attempts: int = Field(default=10, ge=1)
    booking_rate_limit_window_seconds: int = Field(default=60, ge=1)

    razorpay_key_id: str = Field(default="", description="Razorpay public Key ID.")
    razorpay_key_secret: str = Field(default="", description="Razorpay API Key Secret.")
    razorpay_webhook_secret: str = Field(default="", description="Razorpay Webhook Secret.")

    @model_validator(mode="after")
    def validate_non_local_secrets(self) -> "Settings":
        """Prevent staging or production startup with weak or placeholder JWT secrets."""
        if self.app_env in {"staging", "production"} and (
            self.jwt_secret_key == _DEV_JWT_PLACEHOLDER or len(self.jwt_secret_key) < 32
        ):
            raise ValueError(
                "JWT_SECRET_KEY must be set to a strong >=32-char secret in staging/production."
            )
        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
