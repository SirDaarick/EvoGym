"""HTTP transport for problem reports (every profile) and the developer profile (accounts with the developer flag)."""
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.api.deps import AdminDep, FinancePrincipal, RawFactoryDep, _principal
from app.auth.totp_service import set_totp_required
from app.errors import HttpStatusError
from app.observability import developer as service, developer_access
from app.observability.monitor import monitor

reports_router = APIRouter(prefix="/api/v1/problems", tags=["problems"])
router = APIRouter(prefix="/api/v1/developer", tags=["developer"])
PersonDep = Annotated[FinancePrincipal, Depends(_principal)]


def _developer(factory: RawFactoryDep, principal: AdminDep) -> None:
    service.require_developer(factory, principal.staff_id)


DeveloperOnly = Depends(_developer)


def _text(minimum: int, maximum: int):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=minimum, max_length=maximum)]


class ReportBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["error", "duda", "idea"]
    page: _text(1, 200)
    description: _text(5, 2000)


class BrowserErrorBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: _text(1, 160)
    page: _text(1, 200)
    trace: str = Field(max_length=4000)


class ReportUpdateBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["new", "in_progress", "resolved"]
    reply: _text(1, 1000) | None = None


class AccessUpdateBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    totp_required: bool


class ErrorUpdateBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resolved: bool


@reports_router.post("", status_code=201)
def create_report(body: ReportBody, request: Request, factory: RawFactoryDep, person: PersonDep):
    return service.create_report(factory, person, kind=body.kind, page=body.page, description=body.description,
                                 browser=request.headers.get("user-agent", ""))


@reports_router.get("/mine")
def own_reports(factory: RawFactoryDep, person: PersonDep):
    return service.own_reports(factory, person.staff_id)


@reports_router.post("/browser-errors", status_code=204)
def browser_error(body: BrowserErrorBody, request: Request, person: PersonDep):
    limiter = request.app.state.auth_rate_limiter
    if not limiter.allow(f"browser-error:{person.staff_id}", 30, 3600):
        raise HttpStatusError(429)
    monitor.error("browser", body.kind, body.page, body.trace)


@router.get("/status", dependencies=[DeveloperOnly])
def status(request: Request, factory: RawFactoryDep, hours: int = Query(24, ge=1, le=720)):
    return service.status(factory, request.app.state.settings, hours)


@router.get("/access", dependencies=[DeveloperOnly])
def access(request: Request, factory: RawFactoryDep):
    return developer_access.access(factory, request.app.state.settings)


@router.patch("/access", status_code=204, dependencies=[DeveloperOnly])
def update_access(body: AccessUpdateBody, factory: RawFactoryDep, principal: AdminDep):
    set_totp_required(factory, principal.staff_id, body.totp_required)


def _limit_messages(request: Request, principal: AdminDep) -> None:
    if not request.app.state.auth_rate_limiter.allow(f"developer-message:{principal.staff_id}", 10, 3600):
        raise HttpStatusError(429)


@router.post("/access/email-test", dependencies=[DeveloperOnly, Depends(_limit_messages)])
def email_test(request: Request, factory: RawFactoryDep, principal: AdminDep):
    state = request.app.state
    return developer_access.send_test_email(factory, state.settings, state.recovery_delivery, principal.staff_id)


@router.post("/access/{staff_id}/recovery", dependencies=[DeveloperOnly, Depends(_limit_messages)])
def send_recovery(staff_id: UUID, request: Request, factory: RawFactoryDep):
    state = request.app.state
    return developer_access.send_recovery(factory, state.settings, state.recovery_delivery, staff_id)


@router.get("/events", dependencies=[DeveloperOnly])
def events(factory: RawFactoryDep, level: Literal["info", "warning", "error"] | None = None,
           before: int | None = Query(None, ge=1)):
    return service.events(factory, level, before)


@router.patch("/errors/{fingerprint}", status_code=204, dependencies=[DeveloperOnly])
def update_error(fingerprint: str, body: ErrorUpdateBody, factory: RawFactoryDep):
    service.set_error_resolved(factory, fingerprint, body.resolved)


@router.get("/reports", dependencies=[DeveloperOnly])
def list_reports(factory: RawFactoryDep):
    return service.list_reports(factory)


@router.patch("/reports/{report_id}", status_code=204, dependencies=[DeveloperOnly])
def update_report(report_id: UUID, body: ReportUpdateBody, factory: RawFactoryDep):
    service.update_report(factory, report_id, status=body.status, reply=body.reply)
