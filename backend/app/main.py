"""
Aught2 Pickleball — FastAPI Application Entry Point

IMPORTANT:
  - Tables are NEVER created here. Use Alembic migrations.
  - Debug mode is NEVER enabled from inside the app. Use environment config.
  - Secrets come from environment variables only.
  - CORS is configured from settings — not hardcoded.
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
import sys
from contextlib import asynccontextmanager

# On Windows, preserve standard Proactor event loop policy for modern Python


# Allow .local domain for development / demo seed accounts
try:
    import email_validator
    if "local" in email_validator.SPECIAL_USE_DOMAIN_NAMES:
        email_validator.SPECIAL_USE_DOMAIN_NAMES.remove("local")
except Exception:
    pass

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.v1 import api_router
from app.core.config import get_settings

# ─── Logging Setup ────────────────────────────────────────────────────────────
def _configure_logging(log_level: str) -> None:
    logging.basicConfig(
        level=getattr(logging, log_level.upper(), logging.INFO),
        format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        handlers=[logging.StreamHandler(sys.stdout)],
    )
    # Suppress noisy SQLAlchemy echo in production
    if get_settings().is_production:
        logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)


logger = logging.getLogger(__name__)


# ─── Database Migrations ──────────────────────────────────────────────────────
def _run_db_migrations() -> None:
    """
    Apply any pending Alembic migrations on startup.
    Ensures cloud databases (e.g. Render PostgreSQL) stay synchronized with schema changes.
    """
    try:
        from pathlib import Path
        from alembic import command
        from alembic.config import Config

        backend_dir = Path(__file__).resolve().parent.parent
        alembic_ini_path = backend_dir / "alembic.ini"
        if not alembic_ini_path.exists():
            logger.warning("alembic.ini not found at %s; skipping auto-migration", alembic_ini_path)
            return

        alembic_cfg = Config(str(alembic_ini_path))
        alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        settings = get_settings()
        if settings.DATABASE_URL:
            alembic_cfg.set_main_option("sqlalchemy.url", settings.DATABASE_URL)

        logger.info("Applying pending database migrations (alembic upgrade head)...")
        command.upgrade(alembic_cfg, "head")
        logger.info("Database migrations applied successfully to head.")
    except Exception as exc:
        logger.error("Database migration check failed on startup: %s", exc, exc_info=True)


async def _ensure_platform_admin_exists() -> None:
    """
    Ensure the primary platform administrator account exists in the database.
    Matches the emails configured in PLATFORM_OWNER_EMAILS.

    Security: if the account does not exist yet a cryptographically secure
    random one-time password is generated and written to stdout ONCE.
    The operator MUST capture this password from the server log on first boot.
    It is never stored in plaintext and is never logged again.
    """
    try:
        import secrets
        import string
        from app.core.database import AsyncSessionLocal
        from app.core.security import hash_password
        from app.models.user import User
        from sqlalchemy import select

        settings = get_settings()
        admin_emails = [e.lower() for e in settings.PLATFORM_OWNER_EMAILS]
        if not admin_emails:
            return

        primary_email = admin_emails[0]
        async with AsyncSessionLocal() as session:
            result = await session.execute(
                select(User).where(User.email.in_(admin_emails))
            )
            existing = result.scalar_one_or_none()
            if existing:
                logger.info("Platform administrator account verified.")
                return

            # Generate a secure 20-char random password:
            # letters + digits + a handful of safe punctuation
            alphabet = string.ascii_letters + string.digits + "!@#%^&*"
            one_time_password = "".join(secrets.choice(alphabet) for _ in range(20))
            admin = User(
                email=primary_email,
                hashed_password=hash_password(one_time_password),
                full_name="Platform Administrator",
                is_active=True,
                is_verified=True,
                is_registered_account=True,
                registration_source="platform_admin",
            )
            session.add(admin)
            await session.commit()
            # Log the generated password exactly once — the operator must capture it now.
            logger.warning(
                "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
                "  Platform administrator account auto-provisioned!\n"
                "  Email   : %s\n"
                "  Password: %s\n"
                "  ⚠  Save this password now — it will NOT be shown again.\n"
                "     Change it immediately after first login.\n"
                "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━",
                primary_email,
                one_time_password,
            )
    except Exception as exc:
        logger.warning("Platform administrator auto-provisioning skipped: %s", exc)


async def _ensure_platform_banners_exist() -> None:
    """Ensure platform default banners exist in durable storage and initialize cache."""
    try:
        from app.core.database import AsyncSessionLocal
        from app.services.platform_banner_service import PlatformBannerService
        async with AsyncSessionLocal() as session:
            await PlatformBannerService(session).get_all_banners()
    except Exception as exc:
        logger.warning("Platform banners auto-seeding skipped: %s", exc)


async def _reconcile_subscriptions_once() -> None:
    """Activate due payment-verified subscriptions and expire overdue ones."""
    try:
        from app.core.database import AsyncSessionLocal
        from app.services.member_subscription_service import MemberSubscriptionService

        async with AsyncSessionLocal() as session:
            result = await MemberSubscriptionService(session).reconcile_due_and_expired_subscriptions(
                commit=True
            )
            if result.get("activated") or result.get("expired"):
                logger.info(
                    "Subscription lifecycle sweep: activated=%s expired=%s",
                    result.get("activated", 0),
                    result.get("expired", 0),
                )
    except Exception as exc:
        logger.warning("Subscription lifecycle sweep skipped: %s", exc)


async def _subscription_lifecycle_loop(interval_seconds: int = 900) -> None:
    """Periodic background task promoting future scheduled paid memberships at start_date."""
    initial_delay = True
    while True:
        try:
            await asyncio.sleep(5 if initial_delay else interval_seconds)
            initial_delay = False
            await _reconcile_subscriptions_once()
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.warning("Periodic subscription lifecycle loop error: %s", exc)


async def _reconcile_payments_once() -> None:
    """Reconcile unresolved online payment sessions against gateways and expire abandoned checkouts."""
    try:
        from app.core.database import AsyncSessionLocal
        from app.services.payment_reconciliation import PaymentReconciliationService

        async with AsyncSessionLocal() as session:
            stats = await PaymentReconciliationService(session).reconcile_unresolved_batch(
                limit=50,
                trigger_source="background_scheduler",
            )
            if stats.get("checked"):
                logger.info(
                    "Payment reconciliation sweep: checked=%s succeeded=%s failed=%s cancelled=%s expired=%s errors=%s",
                    stats.get("checked", 0),
                    stats.get("succeeded", 0),
                    stats.get("failed", 0),
                    stats.get("cancelled", 0),
                    stats.get("expired", 0),
                    stats.get("errors", 0),
                )
    except Exception as exc:
        logger.warning("Payment reconciliation sweep skipped: %s", exc)


async def _payment_reconciliation_loop(interval_seconds: int = 60) -> None:
    """Periodic background task reconciling unresolved checkout transactions with backoff."""
    initial_delay = True
    while True:
        try:
            await asyncio.sleep(5 if initial_delay else interval_seconds)
            initial_delay = False
            await _reconcile_payments_once()
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.warning("Periodic payment reconciliation loop error: %s", exc)


async def _reconcile_competition_lifecycle_once() -> None:
    """Catch up overdue tournament & league lifecycle transitions and broadcast updates."""
    try:
        from app.services.competition_lifecycle import process_due_competition_lifecycle

        stats = await process_due_competition_lifecycle()
        if stats.get("tournaments_transitioned") or stats.get("leagues_transitioned"):
            logger.info(
                "Competition lifecycle sweep: tournaments=%s leagues=%s",
                stats.get("tournaments_transitioned", 0),
                stats.get("leagues_transitioned", 0),
            )
    except Exception as exc:
        logger.warning("Competition lifecycle sweep skipped: %s", exc)


async def _competition_lifecycle_loop(interval_seconds: int = 30) -> None:
    """Periodic background task processing due tournament and league transitions."""
    initial_delay = True
    while True:
        try:
            await asyncio.sleep(3 if initial_delay else interval_seconds)
            initial_delay = False
            await _reconcile_competition_lifecycle_once()
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.warning("Periodic competition lifecycle loop error: %s", exc)


# ─── Lifespan ────────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Application startup/shutdown lifecycle.
    Automatically applies pending Alembic migrations to ensure the database schema matches models.
    """
    settings = get_settings()
    _configure_logging(settings.LOG_LEVEL)
    logger.info(
        "Starting %s v%s [%s]",
        settings.APP_NAME,
        settings.APP_VERSION,
        settings.APP_ENV,
    )
    lifecycle_task = None
    reconcile_task = None
    competition_lifecycle_task = None
    outbox_task = None
    if settings.APP_ENV != "test":
        # Apply database migrations in a worker thread so the async event loop is not blocked
        await asyncio.to_thread(_run_db_migrations)
        await _ensure_platform_admin_exists()
        await _ensure_platform_banners_exist()
        from app.core.redis_pubsub import redis_bridge
        from app.core.websocket_manager import ws_manager
        await redis_bridge.start(
            redis_url=settings.REDIS_URL,
            channel_prefix=settings.REDIS_CHANNEL_PREFIX,
            connect_timeout=settings.REDIS_CONNECT_TIMEOUT_SECONDS,
            socket_timeout=settings.REDIS_SOCKET_TIMEOUT_SECONDS,
            on_message=ws_manager.handle_remote_envelope,
        )
        lifecycle_task = asyncio.create_task(_subscription_lifecycle_loop())
        reconcile_interval = max(15, int(getattr(settings, "PAYMENT_RECONCILIATION_INTERVAL_SECONDS", 60) or 60))
        reconcile_task = asyncio.create_task(_payment_reconciliation_loop(reconcile_interval))
        comp_interval = max(10, int(getattr(settings, "COMPETITION_LIFECYCLE_INTERVAL_SECONDS", 30) or 30))
        competition_lifecycle_task = asyncio.create_task(_competition_lifecycle_loop(comp_interval))
        from app.services.outbox_relay import outbox_relay_loop
        outbox_interval = max(1, int(getattr(settings, "OUTBOX_RELAY_INTERVAL_SECONDS", 5) or 5))
        outbox_task = asyncio.create_task(outbox_relay_loop(outbox_interval))

    yield
    for task in (outbox_task, lifecycle_task, reconcile_task, competition_lifecycle_task):
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
    from app.core.redis_pubsub import redis_bridge
    from app.core.websocket_manager import ws_manager
    await ws_manager.shutdown()
    await redis_bridge.shutdown()
    logger.info("Shutting down %s", settings.APP_NAME)


# ─── App Factory ─────────────────────────────────────────────────────────────
def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        description="Pickleball Club & Facility Management Platform API",
        lifespan=lifespan,
        # Disable docs in production
        docs_url="/docs" if not settings.is_production else None,
        redoc_url="/redoc" if not settings.is_production else None,
        openapi_url="/openapi.json" if not settings.is_production else None,
    )

    _prod_vercel_origin_regex = r"^https://pickleball-club-management(-[a-zA-Z0-9-]+)?\.vercel\.app$"
    _prod_vercel_origin_pattern = re.compile(_prod_vercel_origin_regex)

    def _normalized_allowed_origins(current_settings) -> list[str]:
        origins: list[str] = []
        seen: set[str] = set()
        raw_list = list(current_settings.CORS_ORIGINS or [])
        if getattr(current_settings, "FRONTEND_BASE_URL", None):
            raw_list.append(str(current_settings.FRONTEND_BASE_URL))
        for item in raw_list:
            cleaned = str(item or "").strip().rstrip("/")
            if cleaned and cleaned != "*" and cleaned not in seen:
                seen.add(cleaned)
                origins.append(cleaned)
        return origins

    def _is_allowed_origin(origin: str) -> bool:
        clean_origin = (origin or "").strip().rstrip("/")
        if not clean_origin:
            return False
        current = get_settings()
        if current.is_development:
            return bool(re.match(r"^https?://.*", clean_origin))
        if clean_origin in _normalized_allowed_origins(current):
            return True
        return bool(_prod_vercel_origin_pattern.match(clean_origin))

    def _build_security_headers() -> dict[str, str]:
        sec_headers = {
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "strict-origin-when-cross-origin",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        }
        if get_settings().is_production:
            sec_headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        return sec_headers

    # ─── Security Headers (Pure ASGI, inner to CORSMiddleware) ────────────────
    class _SecurityHeadersMiddleware:
        def __init__(self, asgi_app) -> None:
            self.app = asgi_app

        async def __call__(self, scope, receive, send) -> None:
            if scope.get("type") != "http":
                await self.app(scope, receive, send)
                return

            sec_headers = _build_security_headers()

            async def send_wrapper(message) -> None:
                if message.get("type") == "http.response.start":
                    raw_headers = list(message.get("headers", []))
                    existing_names = {k.lower() for k, _ in raw_headers}
                    for k, v in sec_headers.items():
                        if k.lower().encode("latin-1") not in existing_names:
                            raw_headers.append((k.encode("latin-1"), v.encode("latin-1")))
                    message = {**message, "headers": raw_headers}
                await send(message)

            await self.app(scope, receive, send_wrapper)

    app.add_middleware(_SecurityHeadersMiddleware)

    # ─── CORS (Registered LAST so it wraps OUTERMOST around all HTTP routes) ─
    if settings.is_development:
        app.add_middleware(
            CORSMiddleware,
            allow_origin_regex=r"^https?://.*",
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            max_age=3600,
        )
    else:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=_normalized_allowed_origins(settings),
            allow_origin_regex=_prod_vercel_origin_regex,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            max_age=3600,
        )

    # ─── Static Files for Uploads and Defaults ─────────────────────────────────
    import os
    from fastapi.staticfiles import StaticFiles
    from starlette.responses import FileResponse, Response

    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    uploads_dir = os.path.abspath(settings.UPLOAD_DIR) if settings.UPLOAD_DIR else os.path.join(backend_dir, "uploads")
    for category_dir in (
        "avatars",
        "logo",
        "logos",
        "club-logo",
        "cover",
        "club-cover",
        "courts",
        "court-photo",
        "tournament-banner",
        "league-banner",
        "event-cover",
        "slides",
        "carousel_slide",
        "carousel-slide",
        "promotional_ad",
        "promotional-ad",
        "lesson-image",
        "general",
        "platform_banners",
        "defaults",
    ):
        os.makedirs(os.path.join(uploads_dir, category_dir), exist_ok=True)

    static_dir = os.path.join(backend_dir, "static")
    os.makedirs(static_dir, exist_ok=True)
    static_defaults = os.path.join(static_dir, "defaults")
    uploads_defaults = os.path.join(uploads_dir, "defaults")
    if os.path.exists(static_defaults):
        try:
            import shutil
            shutil.copytree(static_defaults, uploads_defaults, dirs_exist_ok=True)
        except Exception as exc:
            logger.warning("Failed to sync default static assets to uploads: %s", exc)

    class ResilientStaticFiles(StaticFiles):
        """
        Serves uploaded assets with graceful fallback to static defaults if an
        ephemeral file was rotated or missing on cloud deployments, avoiding 404s.
        """
        async def get_response(self, path: str, scope) -> Response:
            try:
                return await super().get_response(path, scope)
            except (HTTPException, StarletteHTTPException) as exc:
                if exc.status_code == 404:
                    clean_path = path.lower()
                    defaults_dir = os.path.join(self.directory, "defaults")
                    fallback_file = None
                    if any(kw in clean_path for kw in ("promotional", "carousel", "slide")):
                        fallback_file = os.path.join(defaults_dir, "tournaments", "card_round_robin.jpg")
                    elif "tournament" in clean_path:
                        fallback_file = os.path.join(defaults_dir, "tournaments", "card_round_robin.jpg")
                    elif "event" in clean_path:
                        fallback_file = os.path.join(defaults_dir, "events", "hero_events_photo.jpg")
                    elif "league" in clean_path:
                        fallback_file = os.path.join(defaults_dir, "leagues", "hero_banner.jpg")
                    elif "lesson" in clean_path:
                        fallback_file = os.path.join(defaults_dir, "lessons", "hero_lessons_photo.jpg")

                    if fallback_file and os.path.exists(fallback_file):
                        return FileResponse(fallback_file, media_type="image/jpeg")
                raise exc

    app.mount("/uploads", ResilientStaticFiles(directory=uploads_dir), name="uploads")
    app.mount("/static", StaticFiles(directory=static_dir), name="static")

    # ─── Routers ──────────────────────────────────────────────────────────────
    app.include_router(api_router)

    # ─── Global Error Handlers ────────────────────────────────────────────────
    def _build_cors_headers(request: Request) -> dict[str, str]:
        origin = request.headers.get("origin")
        if not origin or not _is_allowed_origin(origin):
            return {}
        return {
            "Access-Control-Allow-Origin": origin.strip().rstrip("/"),
            "Access-Control-Allow-Credentials": "true",
            "Access-Control-Allow-Methods": "*",
            "Access-Control-Allow-Headers": "*",
            "Vary": "Origin",
        }

    @app.exception_handler(StarletteHTTPException)
    async def http_exception_handler(
        request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        """Ensure HTTP errors (including 429 rate-limits & 401/403) always include CORS & security headers."""
        headers = {
            **(dict(exc.headers) if exc.headers else {}),
            **_build_security_headers(),
            **_build_cors_headers(request),
        }
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail},
            headers=headers,
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        """
        Catch-all handler. Logs the error and returns JSONResponse with explicit CORS headers
        so browsers never misinterpret an unhandled server error as a CORS policy violation.
        """
        logger.exception("Unhandled exception on %s %s: %s", request.method, request.url.path, type(exc).__name__)
        headers = {**_build_security_headers(), **_build_cors_headers(request)}
        
        # Sanitize sensitive database errors and internal tracebacks
        from sqlalchemy.exc import SQLAlchemyError
        if not settings.is_development:
            detail = "An internal server error occurred while processing the request. Please try again later."
        elif isinstance(exc, SQLAlchemyError):
            detail = f"Database error ({type(exc).__name__}). Please contact platform support if this persists."
        else:
            first_line = str(exc).splitlines()[0] if str(exc) else type(exc).__name__
            detail = f"Internal server error: {type(exc).__name__}: {first_line}"

        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": detail},
            headers=headers,
        )

    # ─── Health & Root ────────────────────────────────────────────────────────
    @app.get("/", tags=["Root"], include_in_schema=False)
    async def root():
        return {
            "name": settings.APP_NAME,
            "status": "online",
            "version": settings.APP_VERSION,
            "commit": os.getenv("RENDER_GIT_COMMIT", "local"),
        }

    @app.get("/health", tags=["Health"], include_in_schema=False)
    @app.get("/api/v1/health", tags=["Health"], include_in_schema=True)
    async def health_check():
        db_status = "ok"
        alembic_revision: str | None = None
        outbox_table_present: bool = False
        outbox_counts: dict[str, int] = {"pending": 0, "failed": 0, "dead_letter": 0}
        db_pool_stats: dict[str, int] | None = None
        try:
            from sqlalchemy import inspect as sa_inspect, text
            from app.core.database import AsyncSessionLocal, engine
            try:
                pool = engine.pool
                if hasattr(pool, "size") and hasattr(pool, "checkedout"):
                    db_pool_stats = {
                        "size": int(pool.size()),
                        "checkedout": int(pool.checkedout()),
                        "overflow": int(pool.overflow()) if hasattr(pool, "overflow") else 0,
                    }
            except Exception:
                pass
            async with AsyncSessionLocal() as session:
                await session.execute(text("SELECT 1"))
                try:
                    def _inspect_schema(sync_conn):
                        insp = sa_inspect(sync_conn)
                        has_alembic = insp.has_table("alembic_version")
                        has_outbox = insp.has_table("outbox_events")
                        return has_alembic, has_outbox

                    conn = await session.connection()
                    has_alembic, has_outbox = await conn.run_sync(_inspect_schema)
                    outbox_table_present = bool(has_outbox)
                    if has_alembic:
                        rev = await session.scalar(text("SELECT version_num FROM alembic_version LIMIT 1"))
                        if rev:
                            alembic_revision = str(rev)
                    if has_outbox:
                        rows = await session.execute(
                            text(
                                "SELECT status, COUNT(*) FROM outbox_events "
                                "WHERE status IN ('pending', 'failed', 'dead_letter') "
                                "GROUP BY status"
                            )
                        )
                        for st, cnt in rows.all():
                            if str(st) in outbox_counts:
                                outbox_counts[str(st)] = int(cnt)
                except Exception:
                    pass
        except Exception as e:
            logging.getLogger(__name__).error("Database health check failed: %s", type(e).__name__)
            db_status = "unavailable"

        current_settings = get_settings()
        from app.core.redis_pubsub import redis_bridge
        redis_health = await redis_bridge.health_check()
        redis_status = redis_health.get("status", "not_configured")

        # Fail readiness ("degraded") if DB fails, if configured Redis is down, or if production lacks Redis
        redis_ready = (redis_status == "ok") or (not current_settings.is_production and redis_status == "not_configured")
        overall_ok = (db_status == "ok") and redis_ready

        return {
            "status": "ok" if overall_ok else "degraded",
            "version": current_settings.APP_VERSION,
            "commit": os.getenv("RENDER_GIT_COMMIT", "local"),
            "database": db_status,
            "db_pool": db_pool_stats,
            "alembic_revision": alembic_revision,
            "outbox_table_present": outbox_table_present,
            "outbox": outbox_counts,
            "redis": redis_status,
            "redis_details": redis_health,
            "realtime_mode": "redis_pubsub" if redis_status == "ok" else "single_worker_degraded",
        }

    @app.api_route(
        "/api/v1/system/run-migrations",
        methods=["GET", "POST"],
        tags=["System"],
        include_in_schema=False,
    )
    async def run_migrations_endpoint(request: Request):
        """
        Run pending alembic database migrations on demand.
        In production, the endpoint is disabled by default (returns 404).
        If MIGRATION_SECRET is explicitly configured, it requires a matching X-Migration-Secret header.
        Never accepts JWT_SECRET_KEY as a substitute.
        """
        import secrets
        current_settings = get_settings()

        if current_settings.is_production:
            if not current_settings.MIGRATION_SECRET:
                return JSONResponse(
                    status_code=status.HTTP_404_NOT_FOUND,
                    content={"detail": "Migration endpoint is disabled in production"},
                    headers=_build_cors_headers(request),
                )
            migration_secret = request.headers.get("X-Migration-Secret")
            if (
                not migration_secret
                or (current_settings.JWT_SECRET_KEY and secrets.compare_digest(migration_secret, current_settings.JWT_SECRET_KEY))
                or not secrets.compare_digest(migration_secret, current_settings.MIGRATION_SECRET)
            ):
                return JSONResponse(
                    status_code=status.HTTP_403_FORBIDDEN,
                    content={"detail": "Forbidden: valid migration secret required in production"},
                    headers=_build_cors_headers(request),
                )
        try:
            await asyncio.to_thread(_run_db_migrations)
            return JSONResponse(
                content={"status": "success", "message": "Migrations applied successfully"},
                headers=_build_cors_headers(request),
            )
        except Exception as e:
            logger.error("Error executing migrations on-demand: %s", type(e).__name__)
            error_msg = "Migration execution failed" if current_settings.is_production else str(e)
            return JSONResponse(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                content={"status": "error", "message": error_msg},
                headers=_build_cors_headers(request),
            )

    return app


app = create_app()
