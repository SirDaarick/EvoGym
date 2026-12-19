"""Shared documents: administrators upload and delete, every signed-in profile reads."""
import io
import zipfile
from pathlib import PurePosixPath
from uuid import UUID

from sqlalchemy import select

from app.db.models import Document
from app.db.models.documents import DOCUMENT_MAX_BYTES
from app.errors import HttpStatusError, session_factory

CATEGORIES = ("Procedimientos", "Formatos", "Reglamento", "Precios", "Otros")

_OFFICE = "application/vnd.openxmlformats-officedocument."
_TYPES = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".docx": _OFFICE + "wordprocessingml.document",
    ".xlsx": _OFFICE + "spreadsheetml.sheet",
    ".pptx": _OFFICE + "presentationml.presentation",
}
_OFFICE_PARTS = {".docx": "word/document.xml", ".xlsx": "xl/workbook.xml", ".pptx": "ppt/presentation.xml"}


def _matches(extension: str, content: bytes) -> bool:
    """The bytes must be what the extension says: the declared type is never trusted."""
    if extension == ".pdf":
        return content.startswith(b"%PDF-")
    if extension == ".png":
        return content.startswith(b"\x89PNG\r\n\x1a\n")
    if extension in {".jpg", ".jpeg"}:
        return content.startswith(b"\xff\xd8\xff")
    if extension == ".webp":
        return content[:4] == b"RIFF" and content[8:12] == b"WEBP"
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            return _OFFICE_PARTS[extension] in archive.namelist()
    except (zipfile.BadZipFile, KeyError):
        return False


def _item(row: Document) -> dict:
    return {"id": row.id, "title": row.title, "category": row.category, "file_name": row.file_name,
            "content_type": row.content_type, "size_bytes": row.size_bytes, "created_at": row.created_at}


def list_documents(factory) -> dict:
    with session_factory(factory)() as session:
        rows = session.scalars(select(Document).order_by(Document.category, Document.title, Document.id)).all()
        return {"documents": [_item(row) for row in rows], "categories": CATEGORIES}


def read_document(factory, document_id: UUID) -> tuple[str, str, bytes]:
    with session_factory(factory)() as session:
        row = session.execute(select(Document.file_name, Document.content_type, Document.content)
                              .where(Document.id == document_id)).one_or_none()
        if row is None:
            raise HttpStatusError(404)
        return row.file_name, row.content_type, row.content


def create_document(factory, actor_id: UUID, *, title: str, category: str, file_name: str, content: bytes) -> dict:
    name = PurePosixPath(file_name.replace("\\", "/")).name.strip()
    name = "".join(char for char in name if char.isprintable())[-180:]
    extension = PurePosixPath(name).suffix.lower()
    if len(content) > DOCUMENT_MAX_BYTES:
        raise HttpStatusError(413)
    if not title.strip() or category not in CATEGORIES:
        raise HttpStatusError(422)
    if extension not in _TYPES or not _matches(extension, content):
        raise HttpStatusError(415)
    with session_factory(factory).begin() as session:
        row = Document(title=title.strip(), category=category, file_name=name, content_type=_TYPES[extension],
                       size_bytes=len(content), content=content, uploaded_by=actor_id)
        session.add(row)
        session.flush()
        session.refresh(row, ["created_at"])
        return _item(row)


def delete_document(factory, document_id: UUID) -> None:
    with session_factory(factory).begin() as session:
        row = session.get(Document, document_id)
        if row is None:
            raise HttpStatusError(404)
        session.delete(row)
