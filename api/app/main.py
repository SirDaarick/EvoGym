from contextlib import asynccontextmanager
import logging
from collections import OrderedDict
from threading import Lock, BoundedSemaphore

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.datastructures import Headers
from sqlalchemy import text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import SQLAlchemyError

from app.settings import Settings, get_settings
from app.db.models.documents import DOCUMENT_MAX_BYTES
from app.errors import install_error_handlers
from app.health import BoundedReadinessProbe, build_health_router
from app.observability.metrics import RequestMetrics
from app.observability.monitor import monitor
from app.observability.logging import install_safe_logging
from app.observability.request_id import RequestIdMiddleware
from app.observability.security import OperationalSecurityLogStore
from app.db.session import create_session_factory
from app.api.admin_auth import router as admin_auth_router
from app.api.admin_password import router as admin_password_router
from app.api.admin_totp import router as admin_totp_router
from app.api.staff_credentials import router as staff_credentials_router
from app.api.reception_auth import router as reception_auth_router
from app.api.admin_sessions import router as admin_sessions_router
from app.api.admin_enrollment import router as admin_enrollment_router
from app.api.admin_staff_accounts import router as admin_staff_accounts_router
from app.api.admin_security_alerts import router as admin_security_alerts_router
from app.api.admin_role_management import router as admin_role_management_router
from app.api.device_pairing import router as device_pairing_router
from app.api.profile_access import router as profile_access_router
from app.api.members import router as members_router
from app.api.catalog import router as catalog_router
from app.api.staff_roster import router as staff_roster_router
from app.api.staff_attendance import router as staff_attendance_router
from app.api.staff_schedules import router as staff_schedules_router
from app.api.shifts import router as shifts_router
from app.api.inventory import router as inventory_router
from app.api.member_credit import router as member_credit_router
from app.api.sales import router as sales_router
from app.api.pending_money import router as pending_money_router
from app.api.membership_access import router as membership_access_router
from app.api.member_check_ins import router as member_check_ins_router
from app.api.member_reads import router as member_reads_router
from app.api.rentals import router as rentals_router
from app.api.expenses import router as expenses_router
from app.api.payroll import router as payroll_router
from app.api.sync import router as sync_router


class _AuthRateLimiter:
    """Bounded process-local throttling; deployment must use a shared edge limit across workers."""
    def __init__(self, capacity: int = 2048):
        self._capacity = capacity
        self._lock = Lock()
        self._entries = OrderedDict()

    def allow(self, key: str, maximum: int, window_seconds: int) -> bool:
        now = __import__("time").monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None or now - entry[0] >= window_seconds:
                self._entries[key] = (now, 1)
                allowed = True
            else:
                self._entries[key] = (entry[0], entry[1] + 1)
                allowed = entry[1] < maximum
            self._entries.move_to_end(key)
            while len(self._entries) > self._capacity:
                self._entries.popitem(last=False)
            return allowed


class _AuthBodyLimitMiddleware:
    """Buffer every request body up to a limit before JSON parsing, authentication or hashing."""
    # These handlers stream the body and stop at their own limit.
    _self_bounded = {"/api/v1/documents", "/api/v1/webhooks/whatsapp"}
    _default = 1024 * 1024
    _paths = {
        "/api/v1/auth/sessions",
        "/api/v1/auth/reception/profiles",
        "/api/v1/auth/reception/sessions",
        "/api/v1/auth/recovery/start",
        "/api/v1/auth/recovery/complete",
        "/api/v1/auth/devices/pair",
        "/api/v1/auth/profile-access/pair",
        "/api/v1/auth/profile-access/sessions",
        "/api/v1/admin/profile-access/sessions",
        "/api/v1/auth/profile-access/station",
        "/api/v1/auth/profile-access/logout",
        "/api/v1/staff/credentials/first-change",
    }

    def __init__(self, app, maximum: int, sync_maximum: int = _default):
        self.app = app
        self.maximum = maximum
        self.larger = {"/api/v1/sync/contingency-events": sync_maximum,
                       "/api/v1/owner/gimi/knowledge/upload": DOCUMENT_MAX_BYTES}

    def _limit(self, path: str) -> int:
        if path in self._paths or path.startswith(("/api/v1/auth/", "/api/v1/admin/totp/", "/api/v1/admin/password")):
            return self.maximum
        return self.larger.get(path, self._default)

    async def __call__(self, scope, receive, send):
        if (scope.get("type") != "http" or scope.get("method") in {"GET", "HEAD", "OPTIONS"}
                or scope.get("path") in self._self_bounded):
            await self.app(scope, receive, send)
            return
        chunks = []
        total = 0
        limit = self._limit(scope.get("path") or "")
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body = message.get("body", b"")
            total += len(body)
            if total > limit:
                identifier = scope.get("state", {}).get("request_id", "")
                payload = __import__("json").dumps({"error": {"code": "request_too_large", "message": "The request is too large.", "request_id": identifier}}, separators=(",", ":")).encode()
                await send({"type": "http.response.start", "status": 413, "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(payload)).encode())]})
                await send({"type": "http.response.body", "body": payload, "more_body": False})
                return
            chunks.append(body)
            if not message.get("more_body", False):
                break
        body = b"".join(chunks)
        sent = False

        async def replay():
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        await self.app(scope, replay, send)


class _AllowlistedCredentialCORSMiddleware(CORSMiddleware):
    """Expose credentialed CORS only on the exact configured origins."""

    async def __call__(self, scope, receive, send):
        origin = Headers(scope=scope).get("origin") if scope["type"] == "http" else None
        allow_credentials = origin is not None and origin in self.allow_origins

        async def strip_untrusted_credentials(message):
            if not allow_credentials and message["type"] == "http.response.start":
                message["headers"] = [
                    (name, value) for name, value in message.get("headers", [])
                    if name.lower() != b"access-control-allow-credentials"
                ]
            await send(message)

        await super().__call__(scope, receive, strip_untrusted_credentials)


class _SecurityHeadersMiddleware:
    """Inject defense-in-depth security headers (HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy)."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                header_names = {k.lower() for k, _ in headers}
                if b"x-content-type-options" not in header_names:
                    headers.append((b"x-content-type-options", b"nosniff"))
                if b"x-frame-options" not in header_names:
                    headers.append((b"x-frame-options", b"DENY"))
                if b"referrer-policy" not in header_names:
                    headers.append((b"referrer-policy", b"strict-origin-when-cross-origin"))
                if b"strict-transport-security" not in header_names:
                    headers.append((b"strict-transport-security", b"max-age=63072000; includeSubDomains"))
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_wrapper)


def _readiness_probe(engine: Engine | None) -> bool:
    if engine is None:
        return False
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except SQLAlchemyError:
        return False


class _DevelopmentRecoveryDelivery:
    """Local development delivery that logs approval links and auto-approves new devices."""

    def __init__(self, app: FastAPI):
        self._app = app

    def enqueue_recovery_link(self, email: str, link: str):
        logging.getLogger("evogym.api").info("[DEV AUTH] Password recovery link for %s: %s", email, link)

    def enqueue_admin_device_approval(self, email: str, link: str):
        logger = logging.getLogger("evogym.api")
        logger.info("[DEV AUTH] Admin device approval link for %s: %s", email, link)
        try:
            token = link.split("approval_token=", 1)[1].split("&", 1)[0]
            factory = self._app.state.session_factory
            if factory:
                from app.auth.admin import approve_admin_login
                import uuid
                approve_admin_login(factory, token, uuid.uuid4())
                logger.info("[DEV AUTH] Device automatically approved for development.")
        except Exception as exc:
            logger.warning("[DEV AUTH] Auto-approval encountered an issue: %s", exc)

    def enqueue_admin_security_notice(self, email: str, category: str):
        logging.getLogger("evogym.api").info("[DEV AUTH] Security notice for %s on %s", email, category)


class _OperatorLogDelivery:
    """Production delivery without an email provider: the server operator reads links from the API log.

    shortcut: whoever can read the container log can approve owner devices; replace with an email provider.
    """

    _logger = logging.getLogger("evogym.api.operator")

    def enqueue_recovery_link(self, email: str, link: str):
        self._logger.warning("[OPERATOR AUTH] Password recovery link for %s: %s", email, link)

    def enqueue_admin_device_approval(self, email: str, link: str):
        self._logger.warning("[OPERATOR AUTH] Admin device approval link for %s: %s", email, link)

    def enqueue_admin_security_notice(self, email: str, category: str):
        self._logger.warning("[OPERATOR AUTH] Admin session replaced for %s on %s", email, category)


class _SmtpDelivery:
    """Production delivery by email (STARTTLS). Links go only to the verified recovery address."""

    def __init__(self, settings: Settings):
        if not settings.smtp_host or not settings.smtp_from:
            raise RuntimeError("EVOGYM_ADMIN_APPROVAL_DELIVERY=smtp requires EVOGYM_SMTP_HOST and EVOGYM_SMTP_FROM.")
        self._settings = settings

    def _send(self, to: str, subject: str, text: str) -> None:
        import smtplib
        import ssl
        from email.message import EmailMessage
        message = EmailMessage()
        message["From"], message["To"], message["Subject"] = self._settings.smtp_from, to, subject
        message.set_content(text)
        with smtplib.SMTP(self._settings.smtp_host, self._settings.smtp_port, timeout=10) as client:
            # Default context verifies the server certificate and hostname; bare starttls() does not.
            client.starttls(context=ssl.create_default_context())
            if self._settings.smtp_username and self._settings.smtp_password:
                client.login(self._settings.smtp_username, self._settings.smtp_password.get_secret_value())
            client.send_message(message)

    def enqueue_recovery_link(self, email: str, link: str):
        self._send(email, "EvoGym: restablecer contraseña",
                   f"Para restablecer tu contraseña de EvoGym abre este enlace (vence en 30 minutos):\n\n{link}\n\n"
                   "Si no lo solicitaste, ignora este correo.")

    def enqueue_admin_device_approval(self, email: str, link: str):
        self._send(email, "EvoGym: aprobar inicio de sesión",
                   f"Se intentó iniciar sesión como administrador en un equipo nuevo. Si fuiste tú, aprueba el acceso "
                   f"abriendo este enlace (vence en 30 minutos):\n\n{link}\n\nTe pedirá el código que aparece en ese equipo. "
                   "Si no fuiste tú, no lo abras y cambia tu contraseña.")

    def enqueue_admin_security_notice(self, email: str, category: str):
        self._send(email, "EvoGym: nueva sesión de administrador",
                   "Se abrió una nueva sesión de administrador y la anterior se cerró. Si no fuiste tú, cambia tu contraseña.")

    def send_test_email(self, email: str):
        self._send(email, "EvoGym: prueba de correo", "Si lees esto, EvoGym ya puede enviar correos.")


def create_app(settings: Settings | None = None, *, recovery_delivery=None) -> FastAPI:
    configuration = settings or get_settings()
    docs_url = "/docs" if configuration.docs_enabled else None
    redoc_url = "/redoc" if configuration.docs_enabled else None
    openapi_url = "/openapi.json" if configuration.docs_enabled else None
    readiness_probe = BoundedReadinessProbe(
        lambda: _readiness_probe(application.state.database_engine),
        max_workers=1,
        max_pending=1,
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        engine = None
        security_log_store = None
        if configuration.operational_security_log_directory is not None:
            configured_path = configuration.operational_security_log_directory
            if configured_path.exists():
                security_log_store = OperationalSecurityLogStore.open_managed(configured_path)
            else:
                security_log_store = OperationalSecurityLogStore.create_new(configured_path)
        application.state.operational_security_log = security_log_store
        if configuration.database_url is not None:
            url = make_url(configuration.require_database_url())
            connect_args = {}
            if url.drivername == "postgresql+psycopg":
                connect_args = {"connect_timeout": 2, "options": "-c statement_timeout=2000"}
            from sqlalchemy import create_engine
            engine = create_engine(
                url,
                echo=False,
                hide_parameters=True,
                pool_pre_ping=True,
                pool_timeout=3,
                max_overflow=0,
                connect_args=connect_args,
            )
        application.state.database_engine = engine
        application.state.session_factory = create_session_factory(engine) if engine is not None else None
        if application.state.session_factory is not None and security_log_store is not None:
            application.state.session_factory.configure(info={"operational_security_log_store": security_log_store})
        # Tests share one process and own their databases: they flush the monitor explicitly.
        if engine is not None and configuration.environment != "test":
            monitor.start(engine)
        try:
            yield
        finally:
            readiness_probe.close()
            monitor.stop(engine)
            if engine is not None:
                engine.dispose()
            application.state.database_engine = None
            application.state.session_factory = None

    application = FastAPI(
        title="EvoGym API",
        version="0.1.0",
        # Never let framework debug pages expose request/exception details.
        debug=False,
        docs_url=docs_url,
        redoc_url=redoc_url,
        openapi_url=openapi_url,
        lifespan=lifespan,
    )
    application.state.request_metrics = RequestMetrics()
    application.state.settings = configuration
    application.state.operational_security_log = None
    application.state.session_factory = None
    if recovery_delivery is None and configuration.environment == "development":
        recovery_delivery = _DevelopmentRecoveryDelivery(application)
    elif recovery_delivery is None and configuration.admin_approval_delivery == "operator_log":
        recovery_delivery = _OperatorLogDelivery()
    elif recovery_delivery is None and configuration.admin_approval_delivery == "smtp":
        recovery_delivery = _SmtpDelivery(configuration)
    application.state.recovery_delivery = recovery_delivery
    application.state.auth_rate_limiter = _AuthRateLimiter()
    application.state.password_hash_capacity = BoundedSemaphore(configuration.auth_max_concurrent_hashes or 2)
    install_safe_logging(logging.getLogger("evogym.api"))
    application.include_router(build_health_router(readiness_probe))
    application.include_router(admin_auth_router)
    application.include_router(admin_password_router)
    application.include_router(admin_totp_router)
    application.include_router(staff_credentials_router)
    application.include_router(reception_auth_router)
    application.include_router(admin_sessions_router)
    application.include_router(admin_enrollment_router)
    application.include_router(admin_staff_accounts_router)
    application.include_router(admin_security_alerts_router)
    application.include_router(admin_role_management_router)
    application.include_router(device_pairing_router)
    application.include_router(profile_access_router)
    application.include_router(members_router)
    application.include_router(catalog_router)
    application.include_router(staff_roster_router)
    application.include_router(staff_attendance_router)
    application.include_router(staff_schedules_router)
    application.include_router(shifts_router)
    application.include_router(inventory_router)
    application.include_router(sales_router)
    application.include_router(member_credit_router)
    application.include_router(pending_money_router)
    from app.api.owner_overview import router as owner_overview_router
    application.include_router(owner_overview_router)
    from app.api.owner_history import finance_router as owner_finance_router, router as owner_history_router
    application.include_router(owner_history_router)
    application.include_router(owner_finance_router)
    from app.api.owner_attendance import router as owner_attendance_router
    application.include_router(owner_attendance_router)
    application.include_router(membership_access_router)
    application.include_router(member_check_ins_router)
    application.include_router(member_reads_router)
    application.include_router(rentals_router)
    application.include_router(expenses_router)
    application.include_router(payroll_router)
    application.include_router(sync_router)
    from app.api.whatsapp_webhook import router as whatsapp_webhook_router
    application.include_router(whatsapp_webhook_router)
    from app.api.mercadopago_webhook import router as mercadopago_webhook_router
    application.include_router(mercadopago_webhook_router)
    from app.api.owner_gimi import router as owner_gimi_router
    application.include_router(owner_gimi_router)
    from app.api.documents import router as documents_router
    application.include_router(documents_router)
    from app.api.developer import reports_router as problem_reports_router, router as developer_router
    application.include_router(problem_reports_router)
    application.include_router(developer_router)
    install_error_handlers(application)
    application.add_middleware(RequestIdMiddleware)
    application.add_middleware(_SecurityHeadersMiddleware)
    application.add_middleware(_AuthBodyLimitMiddleware, maximum=configuration.auth_request_max_bytes or 4096,
                               sync_maximum=configuration.sync_batch_max_bytes)
    if configuration.cors_origin_allowlist:
        application.add_middleware(
            _AllowlistedCredentialCORSMiddleware,
            allow_origins=list(configuration.cors_origin_allowlist),
            allow_credentials=True,
            allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
            allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
            expose_headers=["X-Request-ID"],
        )
    return application


app = create_app()
