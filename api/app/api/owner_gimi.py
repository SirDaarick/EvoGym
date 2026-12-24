"""Owner Gimi and Notifications HTTP transport: call app.gimi.service."""
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile

from app.api.deps import FinancePrincipal, RawFactoryDep, SettingsDep, _bearer, _principal
from app.auth.authorization import AuthorizationDenied, Permission
from app.auth.owner import admin_scope
from app.gimi import service
from app.gimi.schemas import DeliverBatchInput, GimiChatRequest, GimiChatResponse, KnowledgeRuleInput

router = APIRouter(prefix="/api/v1/owner/gimi", tags=["owner-gimi"])


def _gimi_principal(request: Request, credentials=Depends(_bearer)) -> FinancePrincipal:
    principal = _principal(request, credentials)
    if principal.organization_admin:
        # The assistant acts with owner tools, so the login needs the same role as the screens it replaces.
        with request.app.state.session_factory() as session:
            try:
                unrestricted, _branch = admin_scope(session, principal.staff_id, (Permission.MEMBER_OPERATIONAL_READ,))
            except AuthorizationDenied:
                unrestricted = False
        if not unrestricted:
            raise HTTPException(403, "Access denied.")
    return principal


Principal = Annotated[FinancePrincipal, Depends(_gimi_principal)]


@router.get("/overview")
def get_overview(factory: RawFactoryDep, principal: Principal):
    return service.get_gimi_overview(factory, principal)


@router.get("/knowledge")
def list_knowledge(
    factory: RawFactoryDep,
    principal: Principal,
    source_kind: str | None = Query(None),
):
    return service.list_knowledge_chunks(factory, principal, source_kind=source_kind)


@router.post("/knowledge", status_code=201)
def create_knowledge_rule(
    payload: KnowledgeRuleInput,
    factory: RawFactoryDep,
    principal: Principal,
):
    return service.create_knowledge_rule(factory, principal, payload)


@router.post("/knowledge/upload", status_code=201)
async def upload_knowledge_document(
    factory: RawFactoryDep,
    principal: Principal,
    file: UploadFile = File(...),
    category: str = Form("regulations"),
    title: str | None = Form(None),
):
    content = await file.read()
    return service.upload_knowledge_document(
        factory,
        principal,
        file_bytes=content,
        filename=file.filename or "document.txt",
        category=category,
        title=title,
    )


@router.delete("/knowledge/{chunk_id}")
def delete_knowledge(
    chunk_id: UUID,
    factory: RawFactoryDep,
    principal: Principal,
):
    return service.delete_knowledge_chunk(factory, principal, chunk_id)


@router.get("/notifications")
def list_notifications(
    factory: RawFactoryDep,
    principal: Principal,
    status: str | None = Query(None),
    limit: int = Query(50, ge=1, le=100),
):
    return service.list_outbox_notifications(factory, principal, status=status, limit=limit)


@router.post("/notifications/deliver")
def deliver_notifications(
    request: Request,
    payload: DeliverBatchInput,
    factory: RawFactoryDep,
    principal: Principal,
):
    # No provider is wired yet: rows are only sent when a real/test adapter is placed on app.state.
    adapter = getattr(request.app.state, "notification_adapter", None)
    return service.trigger_outbox_delivery(factory, principal, payload, adapter=adapter)


@router.post("/chat", response_model=GimiChatResponse)
def chat_with_gimi(
    payload: GimiChatRequest,
    factory: RawFactoryDep,
    principal: Principal,
    settings: SettingsDep,
):
    return service.chat(factory, principal, settings, payload)


from app.gimi.schemas import WhatsappSimulateInput, WhatsappSimulateResponse

@router.post("/whatsapp/simulate", response_model=WhatsappSimulateResponse)
def simulate_whatsapp(
    payload: WhatsappSimulateInput,
    factory: RawFactoryDep,
    principal: Principal,
    settings: SettingsDep,
):
    return service.simulate_whatsapp_inbound(factory, principal, payload, settings=settings)

