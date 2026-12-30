"""Password change for the signed-in Admin."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.api.admin_auth import _bounded_body, _rate_limit
from app.api.profile_access import _admin_principal
from app.auth.admin_login import _acquire
from app.auth.owner import validate_owner_password
from app.auth.password_change import change_password
from app.observability.logging import request_id

router = APIRouter(prefix="/api/v1/admin/password", tags=["admin password"])
_bearer = HTTPBearer(auto_error=False)


class PasswordChangeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str = Field(min_length=1, max_length=4096)
    new_password: str = Field(max_length=4096)

    @field_validator("new_password")
    @classmethod
    def _policy(cls, value: str) -> str:
        validate_owner_password(value)
        return value


@router.post("", status_code=204)
async def password_change(
    request: Request,
    response: Response,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    configured=Depends(_rate_limit),
):
    settings, factory = configured
    body = await _bounded_body(request, PasswordChangeBody)
    admin_id, session_id = await run_in_threadpool(_admin_principal, request, credentials)
    semaphore = request.app.state.password_hash_capacity
    _acquire(semaphore)
    try:
        changed = await run_in_threadpool(
            change_password, factory, admin_id, session_id, body.current_password, body.new_password,
            UUID(request_id()),
            lockout_attempts=settings.admin_lockout_attempts,
            lockout_seconds=settings.admin_lockout_seconds,
        )
    finally:
        semaphore.release()
    if not changed:
        raise HTTPException(403, "The current password is not valid.")
    response.headers["Cache-Control"] = "no-store"
