"""
Aught2 Pickleball — Backend Configuration
Reads all settings from environment variables via pydantic-settings.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Union
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.core.branding import PRODUCT_API_NAME

_BACKEND_DIR = Path(__file__).resolve().parent.parent.parent


def normalize_async_database_url(url: str) -> str:
    """
    Normalize PostgreSQL URLs (including Neon `?sslmode=require&channel_binding=require`)
    so SQLAlchemy `asyncpg` engines connect cleanly without invalid libpq kwargs.
    """
    v = (url or "").strip()
    if not v or "sqlite" in v.lower():
        return v
    if v.startswith("postgres://"):
        v = "postgresql+asyncpg://" + v[len("postgres://"):]
    elif v.startswith("postgresql://") and not v.startswith("postgresql+"):
        v = "postgresql+asyncpg://" + v[len("postgresql://"):]

    if "postgresql+asyncpg://" in v and "?" in v:
        parts = urlsplit(v)
        cleaned_qs: list[tuple[str, str]] = []
        has_ssl = False
        for k, val in parse_qsl(parts.query, keep_blank_values=True):
            kl = k.lower()
            if kl == "channel_binding":
                continue
            if kl == "sslmode":
                mapped = "require" if val.lower() in ("require", "verify-ca", "verify-full") else val
                cleaned_qs.append(("ssl", mapped))
                has_ssl = True
            else:
                if kl == "ssl":
                    has_ssl = True
                cleaned_qs.append((k, val))
        if not has_ssl and "neon.tech" in (parts.hostname or "").lower():
            cleaned_qs.append(("ssl", "require"))
        v = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(cleaned_qs), parts.fragment))
    return v


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", str(_BACKEND_DIR / ".env")),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ─── Application ────────────────────────────────────────────
    APP_NAME: str = PRODUCT_API_NAME
    APP_VERSION: str = "1.0.0"
    APP_ENV: str = "development"
    LOG_LEVEL: str = "INFO"
    DEBUG: bool = False

    # ─── Database ───────────────────────────────────────────────
    DATABASE_URL: str = "postgresql+asyncpg://postgres:9030@localhost:5432/aught2_pickleball"
    DB_POOL_SIZE: int = 5
    DB_MAX_OVERFLOW: int = 5

    # ─── Redis (Real-Time Pub/Sub) ──────────────────────────────
    REDIS_URL: str | None = None
    REDIS_CHANNEL_PREFIX: str = "aught2:ws"
    REDIS_CONNECT_TIMEOUT_SECONDS: float = 3.0
    REDIS_SOCKET_TIMEOUT_SECONDS: float = 5.0
    REDIS_REQUIRED_IN_PRODUCTION: bool = False

    # ─── JWT / Security ─────────────────────────────────────────
    JWT_SECRET_KEY: str = "CHANGE-THIS-IN-PRODUCTION"
    JWT_ALGORITHM: str = "HS256"
    JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    JWT_REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    JWT_ISSUER: str | None = None
    JWT_AUDIENCE: str | None = None

    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def normalize_database_url(cls, v: Any) -> str:
        if isinstance(v, str):
            return normalize_async_database_url(v)
        return v

    # ─── CORS ───────────────────────────────────────────────────
    CORS_ORIGINS: Union[list[str], str] = [
        "http://localhost:8081",
        "http://localhost:19006",
        "https://pickleball-club-management.vercel.app",
    ]

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors_origins(cls, v: Any) -> list[str]:
        if isinstance(v, str):
            v = v.strip()
            if not v:
                return [
                    "http://localhost:8081",
                    "http://localhost:19006",
                    "https://pickleball-club-management.vercel.app",
                ]
            if v.startswith("[") and v.endswith("]"):
                try:
                    return json.loads(v)
                except Exception:
                    pass
            return [origin.strip() for origin in v.replace(";", ",").split(",") if origin.strip()]
        elif isinstance(v, (list, tuple, set)):
            return [str(origin).strip() for origin in v if str(origin).strip()]
        return [
            "http://localhost:8081",
            "http://localhost:19006",
            "https://pickleball-club-management.vercel.app",
        ]

    MIGRATION_SECRET: str | None = None

    # ─── Storage Configuration ──────────────────────────────────
    STORAGE_BACKEND: str = "local"  # "local" or "s3"
    UPLOAD_DIR: str | None = None
    UPLOAD_BASE_URL: str = "/uploads"
    MAX_UPLOAD_SIZE_BYTES: int = 5 * 1024 * 1024  # 5 MB
    S3_BUCKET: str | None = None
    S3_REGION: str | None = None
    S3_ACCESS_KEY_ID: str | None = None
    S3_SECRET_ACCESS_KEY: str | None = None
    S3_ENDPOINT_URL: str | None = None
    S3_PUBLIC_URL_PREFIX: str | None = None

    # ─── Payment Provider Configuration ─────────────────────────
    PAYMENT_PROVIDER: str = "direct"  # "direct", "razorpay", "stripe", or "sandbox"
    PAYMENT_SANDBOX_MODE: bool = True
    # Optional / Alternate Gateway Settings
    CASHFREE_APP_ID: str | None = None
    CASHFREE_SECRET_KEY: str | None = None
    CASHFREE_ENV: str = "sandbox"
    CASHFREE_API_VERSION: str = "2023-08-01"
    # Legacy / Alternate Gateway Settings
    RAZORPAY_KEY_ID: str = "rzp_test_aug2pickleball"
    RAZORPAY_KEY_SECRET: str = "mock_secret_aug2pickleball_key"
    RAZORPAY_WEBHOOK_SECRET: str = "whsec_razorpay_mock"
    STRIPE_PUBLISHABLE_KEY: str | None = None
    STRIPE_SECRET_KEY: str | None = None
    STRIPE_WEBHOOK_SECRET: str | None = None

    # ─── Payment Lifecycle & Reconciliation ─────────────────────
    FRONTEND_BASE_URL: str = "https://pickleball-club-management.vercel.app"
    PAYMENT_CHECKOUT_EXPIRY_MINUTES: int = 30
    PAYMENT_RECONCILIATION_INTERVAL_SECONDS: int = 60
    PAYMENT_RECONCILIATION_MAX_ATTEMPTS: int = 12
    COMPETITION_LIFECYCLE_INTERVAL_SECONDS: int = 30
    OUTBOX_RELAY_INTERVAL_SECONDS: int = 30
    OUTBOX_RETRY_POLL_SECONDS: int = 5
    OUTBOX_BATCH_SIZE: int = 50
    OUTBOX_MAX_ATTEMPTS: int = 12
    OUTBOX_DELIVERED_RETENTION_HOURS: int = 72
    OUTBOX_FAILED_RETENTION_DAYS: int = 30

    # ─── Platform Owners (distinct from club staff roles) ─────────
    PLATFORM_OWNER_EMAILS: Union[list[str], str] = [
        "admin@pickleball.com",
    ]

    @field_validator("PLATFORM_OWNER_EMAILS", mode="before")
    @classmethod
    def parse_platform_owner_emails(cls, v: Any) -> list[str]:
        if isinstance(v, str):
            v = v.strip()
            if not v:
                return ["admin@pickleball.com"]
            if v.startswith("[") and v.endswith("]"):
                try:
                    return [e.strip().lower() for e in json.loads(v)]
                except Exception:
                    pass
            return [e.strip().lower() for e in v.replace(";", ",").split(",") if e.strip()]
        elif isinstance(v, (list, tuple, set)):
            return [str(e).strip().lower() for e in v if str(e).strip()]
        return ["admin@pickleball.com"]

    @model_validator(mode="after")
    def validate_production_settings(self) -> Settings:
        """
        Fail closed at startup if production environment lacks mandatory secure configuration.
        Ensures production never runs with default placeholder credentials or debug configurations.
        """
        if self.is_production:
            insecure_placeholders = {
                "change-this-in-production",
                "your-super-secret-jwt-key-change-this-in-production",
                "your-super-secret-key-at-least-32-characters",
                "secret",
                "password",
            }
            # 1. JWT Signing Secret
            jwt_key = (self.JWT_SECRET_KEY or "").strip()
            if not jwt_key or jwt_key.lower() in insecure_placeholders:
                raise ValueError(
                    "Production configuration error: JWT_SECRET_KEY must be a cryptographically secure string and cannot be a default placeholder."
                )
            if len(jwt_key) < 32:
                raise ValueError(
                    "Production configuration error: JWT_SECRET_KEY must be at least 32 characters long."
                )

            # 2. Database Connection URL
            db_url = (self.DATABASE_URL or "").lower()
            if "localhost" in db_url or "127.0.0.1" in db_url:
                raise ValueError(
                    "Production configuration error: DATABASE_URL must not point to localhost in production."
                )
            if "sqlite" in db_url:
                raise ValueError(
                    "Production configuration error: DATABASE_URL must be a PostgreSQL connection in production."
                )

            # 3. Dedicated Migration Secret Separation
            if self.MIGRATION_SECRET and self.MIGRATION_SECRET.strip() == jwt_key:
                raise ValueError(
                    "Production configuration error: MIGRATION_SECRET must not be identical to JWT_SECRET_KEY."
                )

            # 4. Debug Mode Guard
            if self.DEBUG:
                raise ValueError(
                    "Production configuration error: DEBUG mode must not be enabled in production."
                )

            # 5. CORS Origins
            if isinstance(self.CORS_ORIGINS, list):
                if "*" in self.CORS_ORIGINS:
                    raise ValueError(
                        "Production configuration error: CORS_ORIGINS must not contain wildcard '*' in production."
                    )

            # 6. Redis Pub/Sub Configuration Validation
            redis_url = (self.REDIS_URL or "").strip()
            if redis_url:
                redis_lower = redis_url.lower()
                if not redis_lower.startswith(("redis://", "rediss://", "unix://")):
                    raise ValueError(
                        "Production configuration error: REDIS_URL must use redis://, rediss://, or unix:// scheme."
                    )
                if "localhost" in redis_lower or "127.0.0.1" in redis_lower:
                    raise ValueError(
                        "Production configuration error: REDIS_URL must not point to localhost in production."
                    )
            else:
                if self.REDIS_REQUIRED_IN_PRODUCTION:
                    raise ValueError(
                        "Production configuration error: REDIS_URL is required when REDIS_REQUIRED_IN_PRODUCTION is enabled."
                    )
                import warnings
                warnings.warn(
                    "Production warning: REDIS_URL is not configured. Cross-worker WebSocket Pub/Sub fanout "
                    "will run in single-worker degraded mode until REDIS_URL is set.",
                    UserWarning,
                    stacklevel=2,
                )

            # 7. Durable Storage Validation
            if self.STORAGE_BACKEND.lower() == "s3":
                if not self.S3_BUCKET:
                    raise ValueError(
                        "Production configuration error: S3_BUCKET is required when STORAGE_BACKEND is 's3'."
                    )
            elif self.STORAGE_BACKEND.lower() == "local":
                if not self.UPLOAD_DIR:
                    import warnings
                    warnings.warn(
                        "Production warning: STORAGE_BACKEND is 'local' with default ephemeral path. "
                        "Uploaded media will not survive container restarts unless UPLOAD_DIR is mounted to persistent storage "
                        "or STORAGE_BACKEND is set to 's3' with configured credentials.",
                        UserWarning,
                        stacklevel=2,
                    )
        return self

    @property
    def is_production(self) -> bool:
        return self.APP_ENV == "production"

    @property
    def is_development(self) -> bool:
        return self.APP_ENV == "development"


@lru_cache
def get_settings() -> Settings:
    """Cached settings singleton — call this everywhere instead of Settings()."""
    return Settings()
