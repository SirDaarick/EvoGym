"""Shared documents HTTP transport. The file travels as the raw request body, read only after the admin check."""
from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response

from app.api.deps import AdminDep, AdminPrincipal, FinancePrincipal, RawFactoryDep, _principal
from app.auth.owner import has_business_access
from app.db.models.documents import DOCUMENT_MAX_BYTES
from app.documents import service
from app.errors import HttpStatusError

router = APIRouter(prefix="/api/v1/documents", tags=["documents"])
ReaderDep = Annotated[FinancePrincipal, Depends(_principal)]


def _document_manager(request: Request, principal: AdminDep) -> AdminPrincipal:
    """An Admin login that holds no role from the owner may read the shared documents but not change them."""
    with request.app.state.session_factory() as session:
        if not has_business_access(session, principal.staff_id):
            raise HttpStatusError(403)
    return principal


ManagerDep = Annotated[AdminPrincipal, Depends(_document_manager)]


async def _bounded_body(request: Request, _principal: ManagerDep) -> bytes:
    content = bytearray()
    async for chunk in request.stream():
        content += chunk
        if len(content) > DOCUMENT_MAX_BYTES:
            raise HttpStatusError(413)
    return bytes(content)


@router.get("")
def list_documents(factory: RawFactoryDep, _reader: ReaderDep):
    return service.list_documents(factory)


@router.get("/{document_id}/file")
def read_document(document_id: UUID, factory: RawFactoryDep, _reader: ReaderDep):
    file_name, content_type, content = service.read_document(factory, document_id)
    return Response(content, media_type=content_type, headers={
        "Content-Disposition": f"inline; filename*=UTF-8''{quote(file_name)}", "Cache-Control": "private, no-store"})


@router.post("", status_code=201)
def create_document(
    factory: RawFactoryDep,
    principal: ManagerDep,
    content: Annotated[bytes, Depends(_bounded_body)],
    title: str = Query(min_length=1, max_length=120),
    category: str = Query(max_length=40),
    file_name: str = Query(min_length=1, max_length=255),
):
    return service.create_document(factory, principal.staff_id, title=title, category=category,
                                   file_name=file_name, content=content)


@router.delete("/{document_id}", status_code=204)
def delete_document(document_id: UUID, factory: RawFactoryDep, _principal: ManagerDep):
    service.delete_document(factory, document_id)
