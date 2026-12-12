import hashlib
import hmac
from uuid import uuid4

from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import create_engine, func, select

from app.db.base import Base
from app.db.models import Member
from app.db.models.notifications import NotificationOutbox
from app.db.session import create_session_factory
from app.main import create_app
from app.payments import mercadopago_webhook
from app.settings import Settings

SECRET = "webhook-secret"


def _signed(data_id: str, request_id: str = "req-1", ts: str = "1700000000") -> dict:
    manifest = f"id:{data_id};request-id:{request_id};ts:{ts};"
    v1 = hmac.new(SECRET.encode(), manifest.encode(), hashlib.sha256).hexdigest()
    return {"x-signature": f"ts={ts},v1={v1}", "x-request-id": request_id}


def _app(tmp_path, monkeypatch, payment):
    url = f"sqlite+pysqlite:///{tmp_path / 'mp.db'}"
    engine = create_engine(url)
    Base.metadata.create_all(engine)
    factory = create_session_factory(engine)
    with factory.begin() as session:
        member = Member(member_number="2001", full_name="Ana Pérez", phone="+525500002001")
        session.add(member)
        session.flush()
        member_id = member.id
    payment = {**payment, "external_reference": payment.get("external_reference", "").format(member=member_id)}

    class FakeClient:
        def __init__(self, *_args, **_kwargs):
            pass

        def get_payment(self, payment_id):
            assert payment_id == "123456"
            return payment

    monkeypatch.setattr(mercadopago_webhook, "MercadoPagoCheckoutClient", FakeClient)
    settings = Settings(database_url=SecretStr(url), environment="test",
                        mercado_pago_access_token=SecretStr("APP_USR-token"),
                        mercado_pago_webhook_secret=SecretStr(SECRET))
    return create_app(settings), factory, engine


def _outbox_count(factory):
    with factory() as session:
        return session.scalar(select(func.count()).select_from(NotificationOutbox)
                              .where(NotificationOutbox.kind == "online_payment_received"))


def test_approved_payment_creates_one_owner_notice_even_when_mercado_pago_retries(tmp_path, monkeypatch):
    app, factory, engine = _app(tmp_path, monkeypatch, {
        "status": "approved", "transaction_amount": 650.0, "external_reference": "renew_{member}_" + uuid4().hex[:8]})
    try:
        with TestClient(app) as client:
            url = "/api/v1/payments/mercadopago/webhook?data.id=123456&type=payment"
            assert client.post(url, headers=_signed("123456")).json() == {"status": "recorded"}
            assert client.post(url, headers=_signed("123456")).status_code == 200
        assert _outbox_count(factory) == 1
        with factory() as session:
            body = session.scalar(select(NotificationOutbox.body))
        assert "$650.00 MXN" in body and "Ana Pérez (#2001)" in body
    finally:
        engine.dispose()


def test_rejects_bad_signature_and_ignores_unapproved_payments(tmp_path, monkeypatch):
    app, factory, engine = _app(tmp_path, monkeypatch, {"status": "pending", "transaction_amount": 650.0})
    try:
        with TestClient(app) as client:
            url = "/api/v1/payments/mercadopago/webhook?data.id=123456&type=payment"
            forged = {**_signed("123456"), "x-request-id": "other"}
            assert client.post(url, headers=forged).status_code == 401
            assert client.post(url).status_code == 401
            assert client.post(url, headers=_signed("123456")).json() == {"status": "ignored"}
        assert _outbox_count(factory) == 0
    finally:
        engine.dispose()


def test_unconfigured_webhook_secret_is_unavailable(tmp_path):
    settings = Settings(database_url=SecretStr(f"sqlite+pysqlite:///{tmp_path / 'x.db'}"), environment="test",
                        mercado_pago_access_token=SecretStr("APP_USR-token"))
    with TestClient(create_app(settings)) as client:
        response = client.post("/api/v1/payments/mercadopago/webhook?data.id=1&type=payment", headers=_signed("1"))
    assert response.status_code == 503
