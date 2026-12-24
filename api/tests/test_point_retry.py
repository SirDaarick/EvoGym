"""The Mercado Pago adapter must never turn a lost reply into a second charge."""
import pytest

from app.sales.point import MercadoPagoPointHttpClient, PointRejected


def _client(monkeypatch, *answers):
    client = MercadoPagoPointHttpClient(access_token="test-token")
    keys, pending = [], list(answers)

    def call(_method, _path, *, body=None, headers=None):
        keys.append(headers["X-Idempotency-Key"])
        answer = pending.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return 201, answer

    monkeypatch.setattr(client, "_call", call)
    return client, keys


def test_a_lost_reply_is_asked_again_with_the_same_key(monkeypatch):
    client, keys = _client(monkeypatch, TimeoutError(), {"id": "ORD1", "status": "created"})
    assert client.create_payment_intent("device", 1500, "rental:1", idempotency_key="attempt-1").id == "ORD1"
    assert keys == ["attempt-1", "attempt-1"]


def test_only_a_refusal_of_the_first_request_proves_nothing_was_charged(monkeypatch):
    client, keys = _client(monkeypatch, PointRejected("no"))
    with pytest.raises(PointRejected):
        client.create_payment_intent("device", 1500, "rental:1")
    assert len(keys) == 1

    client, _keys = _client(monkeypatch, TimeoutError(), PointRejected("no"))
    with pytest.raises(RuntimeError) as failure:
        client.create_payment_intent("device", 1500, "rental:1")
    assert not isinstance(failure.value, PointRejected)
