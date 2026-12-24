"""Catalog HTTP transport: parse the request, call one `app.catalog.service` function, shape the response."""
from dataclasses import dataclass
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer


from app.catalog import service
from app.catalog.schemas import (
    CreatePlanDTO,
    CreateServiceDTO,
    PatchPlanDTO,
    PlanDTO,
    PlanVersionDTO,
    PublishPlanVersionDTO,
    ServiceDTO,
)
from app.api.deps import resolve_operational_actor, SessionFactoryDep

router = APIRouter(prefix="/api/v1/catalog", tags=["catalog"])
_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True, slots=True)
class CatalogActorPrincipal:
    """Authenticated actor principal for catalog operations."""

    staff_id: UUID
    is_admin: bool
    branch_id: UUID | None


def get_catalog_actor_principal(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> CatalogActorPrincipal:
    """Authenticate either an Admin or Staff actor with catalog read access."""
    return CatalogActorPrincipal(*resolve_operational_actor(request, credentials))


@router.get("/services", response_model=list[ServiceDTO])
def list_services_endpoint(
    status: str | None = Query(None, pattern="^(active|inactive)$"),
    principal: CatalogActorPrincipal = Depends(get_catalog_actor_principal),
    *, factory: SessionFactoryDep,
) -> list[ServiceDTO]:
    """List commercial services. Accessible by Staff or Admin."""
    return service.list_services(factory, status)


@router.post("/services", response_model=ServiceDTO, status_code=201)
def create_service_endpoint(
    payload: CreateServiceDTO,
    principal: CatalogActorPrincipal = Depends(get_catalog_actor_principal),
    *, factory: SessionFactoryDep,
) -> ServiceDTO:
    """Create a commercial service. Admin only."""
    return service.create_service(factory, principal, payload)


@router.get("/plans", response_model=list[PlanDTO])
def list_plans_endpoint(
    kind: str | None = Query(None, pattern="^(membership|visit)$"),
    status: str | None = Query(None, pattern="^(active|inactive|archived)$"),
    eligibility_type: str | None = Query(None, max_length=64),
    principal: CatalogActorPrincipal = Depends(get_catalog_actor_principal),
    *, factory: SessionFactoryDep,
) -> list[PlanDTO]:
    """List commercial plans with filtering. Accessible by Staff or Admin."""
    return service.list_plans(factory, kind, status, eligibility_type)


@router.post("/plans", response_model=PlanDTO, status_code=201)
def create_plan_endpoint(
    payload: CreatePlanDTO,
    principal: CatalogActorPrincipal = Depends(get_catalog_actor_principal),
    *, factory: SessionFactoryDep,
) -> PlanDTO:
    """Create a commercial plan with optional initial version. Admin only."""
    return service.create_plan(factory, principal, payload)


@router.get("/plans/{plan_id}", response_model=PlanDTO)
def get_plan_endpoint(
    plan_id: UUID,
    principal: CatalogActorPrincipal = Depends(get_catalog_actor_principal),
    *, factory: SessionFactoryDep,
) -> PlanDTO:
    """Retrieve detailed plan by ID including version history. Accessible by Staff or Admin."""
    return service.get_plan(factory, plan_id)


@router.patch("/plans/{plan_id}", response_model=PlanDTO)
def patch_plan_endpoint(
    plan_id: UUID,
    payload: PatchPlanDTO,
    principal: CatalogActorPrincipal = Depends(get_catalog_actor_principal),
    *, factory: SessionFactoryDep,
) -> PlanDTO:
    """Update plan display name or active status. Admin only."""
    return service.patch_plan(factory, principal, plan_id, payload)


@router.post("/plans/{plan_id}/versions", response_model=PlanVersionDTO, status_code=201)
def publish_plan_version_endpoint(
    plan_id: UUID,
    payload: PublishPlanVersionDTO,
    principal: CatalogActorPrincipal = Depends(get_catalog_actor_principal),
    *, factory: SessionFactoryDep,
) -> PlanVersionDTO:
    """Publish a new immutable version for an existing plan. Admin only."""
    return service.publish_plan_version(factory, principal, plan_id, payload)
