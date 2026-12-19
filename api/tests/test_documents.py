"""Shared documents: the administrator manages them and reception only reads."""
import io
import zipfile

from fastapi.testclient import TestClient
import pytest

from admin_session_helpers import approved_admin_headers
from app.db.models.documents import DOCUMENT_MAX_BYTES
from app.main import create_app
from test_admin_auth import FakeRecoveryDelivery, configured_settings, seed_admin
from test_shifts import _seed_branch, _seed_receptionist, _setup_db

PDF = b"%PDF-1.7 synthetic"
URL = "/api/v1/documents"


def _office(part: str) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(part, "<xml/>")
    return buffer.getvalue()


@pytest.fixture
def api(tmp_path):
    url, engine, factory = _setup_db(tmp_path)
    _, token = _seed_receptionist(factory, _seed_branch(factory))
    seed_admin(factory)
    delivery = FakeRecoveryDelivery()
    with TestClient(create_app(configured_settings(url), recovery_delivery=delivery)) as client:
        yield client, approved_admin_headers(client, delivery), {"Authorization": f"Bearer {token}"}
    engine.dispose()


def _upload(client, headers, *, content=PDF, **params):
    query = {"title": "Reglamento", "category": "Reglamento", "file_name": "Reglamento 2026.pdf", **params}
    return client.post(URL, params=query, content=content, headers=headers)


def test_admin_uploads_reception_reads_and_admin_deletes(api):
    client, admin, reception = api
    created = _upload(client, admin, file_name="C:\\docs\\Guía de caja.pdf")
    assert created.status_code == 201, created.text
    assert created.json()["file_name"] == "Guía de caja.pdf"
    assert created.json()["size_bytes"] == len(PDF)

    listed = client.get(URL, headers=reception).json()
    assert [row["id"] for row in listed["documents"]] == [created.json()["id"]]
    assert "Reglamento" in listed["categories"]

    path = f"{URL}/{created.json()['id']}"
    file = client.get(f"{path}/file", headers=reception)
    assert file.content == PDF
    assert file.headers["content-type"] == "application/pdf"
    assert "filename*=UTF-8''Gu%C3%ADa%20de%20caja.pdf" in file.headers["content-disposition"]
    assert file.headers["x-content-type-options"] == "nosniff"

    assert client.delete(path, headers=reception).status_code == 401
    assert client.delete(path, headers=admin).status_code == 204
    assert client.get(f"{path}/file", headers=reception).status_code == 404
    assert client.delete(path, headers=admin).status_code == 404


def test_only_signed_in_people_read_and_only_admin_uploads(api):
    client, _admin, reception = api
    assert client.get(URL).status_code == 401
    assert _upload(client, {}).status_code == 401
    assert _upload(client, reception).status_code == 401
    assert client.get(URL, headers=reception).json()["documents"] == []


@pytest.mark.parametrize("changes,status", [
    ({"content": b"<html>not a pdf</html>"}, 415),
    ({"file_name": "page.html", "content": b"<html></html>"}, 415),
    ({"file_name": "sheet.xlsx", "content": _office("word/document.xml")}, 415),
    ({"file_name": "sheet.xlsx", "content": _office("xl/workbook.xml")}, 201),
    ({"file_name": "photo.png", "content": b"\x89PNG\r\n\x1a\nrest"}, 201),
    ({"content": b""}, 415),
    ({"title": "   "}, 422),
    ({"category": "Inventada"}, 422),
    ({"content": PDF + b"0" * DOCUMENT_MAX_BYTES}, 413),
])
def test_upload_checks_type_size_and_fields(api, changes, status):
    client, admin, _reception = api
    assert _upload(client, admin, **changes).status_code == status
    assert len(client.get(URL, headers=admin).json()["documents"]) == (status == 201)
