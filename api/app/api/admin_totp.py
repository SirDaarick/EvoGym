"""Authenticated Admin/Owner TOTP 2FA management routes."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field

from app.api.admin_auth import _bounded_body, _configured, _rate_limit
from app.api.profile_access import _admin_principal
from app.auth import totp_service as service
from app.auth.admin_login import _acquire
from app.observability.logging import request_id

router = APIRouter(prefix="/api/v1/admin/totp", tags=["admin totp"])
_bearer = HTTPBearer(auto_error=False)


class TotpSetupBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=1, max_length=4096)


class TotpConfirmBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=6, max_length=16)


class TotpDisableBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=1, max_length=4096)
    code: str = Field(min_length=6, max_length=16)


def _require_signing_secret(request: Request) -> str:
    settings = request.app.state.settings
    if not settings.admin_token_signing_configured:
        raise HTTPException(503, "Authentication is temporarily unavailable.")
    return settings.admin_token_signing_secret.get_secret_value()


@router.get("/status")
def totp_status(
    request: Request,
    response: Response,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    configured=Depends(_configured),  # Read on every entry: it must not spend the sign-in attempts.
):
    _settings, factory = configured
    admin_id, _ = _admin_principal(request, credentials)
    response.headers["Cache-Control"] = "no-store"
    return service.get_totp_status(factory, admin_id)


@router.post("/setup")
async def totp_setup(
    request: Request,
    response: Response,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    configured=Depends(_rate_limit),
):
    settings, factory = configured
    body = await _bounded_body(request, TotpSetupBody)
    admin_id, _ = await run_in_threadpool(_admin_principal, request, credentials)
    signing_secret = _require_signing_secret(request)
    semaphore = request.app.state.password_hash_capacity
    _acquire(semaphore)
    try:
        response.headers["Cache-Control"] = "no-store"
        return await run_in_threadpool(
            service.start_totp_setup,
            factory,
            admin_id,
            body.password,
            signing_secret,
            lockout_attempts=settings.admin_lockout_attempts,
            lockout_seconds=settings.admin_lockout_seconds,
        )
    finally:
        semaphore.release()


@router.post("/confirm")
async def totp_confirm(
    request: Request,
    response: Response,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    configured=Depends(_rate_limit),
):
    settings, factory = configured
    body = await _bounded_body(request, TotpConfirmBody)
    admin_id, _ = await run_in_threadpool(_admin_principal, request, credentials)
    signing_secret = _require_signing_secret(request)
    response.headers["Cache-Control"] = "no-store"
    return await run_in_threadpool(
        service.confirm_totp_setup,
        factory,
        admin_id,
        body.code,
        signing_secret,
        UUID(request_id()),
        lockout_attempts=settings.admin_lockout_attempts,
        lockout_seconds=settings.admin_lockout_seconds,
    )


@router.post("/disable")
async def totp_disable(
    request: Request,
    response: Response,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    configured=Depends(_rate_limit),
):
    settings, factory = configured
    body = await _bounded_body(request, TotpDisableBody)
    admin_id, _ = await run_in_threadpool(_admin_principal, request, credentials)
    signing_secret = _require_signing_secret(request)
    semaphore = request.app.state.password_hash_capacity
    _acquire(semaphore)
    try:
        response.headers["Cache-Control"] = "no-store"
        return await run_in_threadpool(
            service.disable_totp,
            factory,
            admin_id,
            body.password,
            body.code,
            signing_secret,
            UUID(request_id()),
            lockout_attempts=settings.admin_lockout_attempts,
            lockout_seconds=settings.admin_lockout_seconds,
        )
    finally:
        semaphore.release()
