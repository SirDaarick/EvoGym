"""Regression coverage for product transfer boundaries on disposable PostgreSQL."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import MetaData, Table, event, select, text

from app.db.models import MembershipDebt, MembershipDebtPayment, Order, Product, Shift, StockInitialization
from app.main import create_app
from app.shifts.queries import create_cash_register
from admin_session_helpers import approved_admin_headers
from test_admin_auth import FakeRecoveryDelivery, configured_settings, seed_admin
from test_sales_postgres import postgres_sales_target
from test_shifts import _seed_branch, _seed_receptionist, open_shift


@pytest.fixture
def checkout_api(postgres_sales_target):
    engine, factory, (_, member_id, *_rest) = postgres_sales_target
    seed_admin(factory)
    delivery = FakeRecoveryDelivery()
    app = create_app(configured_settings(engine.url.render_as_string(hide_password=False)), recovery_delivery=delivery)
    with TestClient(app) as client:
        app.state.session_factory = factory
        yield client, factory, member_id, approved_admin_headers(client, delivery)


def _checkout(client, factory, member_id, code):
    branch = _seed_branch(factory, code, code)
    staff, token = _seed_receptionist(factory, branch, login=f"{code}@example.invalid")
    with factory.begin() as session:
        register = create_cash_register(session, branch, code, code)
        open_shift(session, register_id=register.id, opened_by=staff,
                   denomination_counts=[{"denomination_minor": 100, "quantity": 0}])
        product = Product(code=code, name="Water", price_minor=20000, created_by=staff)
        session.add(product)
        session.flush()
        session.add(StockInitialization(branch_id=branch, product_id=product.id, quantity=2, initialized_by=staff))
        register_path = f"/api/v1/registers/{register.id}"
        payload = {
            "member_id": str(member_id), "items": [{"product_id": str(product.id), "quantity": 1}],
            "expected_total_minor": 20000, "cash_amount_minor": 6000, "transfer_amount_minor": 10000,
        }
    reception = {"Authorization": f"Bearer {token}"}
    headers = {**reception, "Idempotency-Key": code}
    intent = client.post(f"{register_path}/product-sale-intent", headers=headers, json=payload)
    assert intent.status_code == 200, intent.text
    sale = client.post(f"{register_path}/product-sales", headers=headers, json=payload)
    assert sale.status_code == 201, sale.text
    payment = next(part for part in sale.json()["payments"] if part["method"] == "transfer")
    return branch, reception, register_path, sale.json()["order"]["id"], payment["id"]


def _ledger(factory):
    with factory() as session:
        return tuple(
            session.execute(text(f"SELECT to_jsonb(t)::text FROM {table} AS t ORDER BY id")).scalars().all()
            for table in ("payments", "membership_debts", "membership_debt_payments", "payment_review_events")
        )


def test_product_transfer_queue_and_history_are_branch_scoped(checkout_api):
    client, factory, member, admin = checkout_api
    branch_a, reception, _, order_a, payment_a = _checkout(client, factory, member, "transfer-a")
    branch_b, _, _, order_b, payment_b = _checkout(client, factory, member, "transfer-b")
    queue = "/api/v1/admin/pending-money"
    for branch, payment in ((branch_a, payment_a), (branch_b, payment_b)):
        response = client.get(queue, headers=admin, params={"branch_id": str(branch)})
        assert response.status_code == 200, response.text
        assert {item["source_event_id"] for item in response.json()["items"]
                if item["item_type"] == "pending_transfer"} == {payment}
    assert client.get(queue, headers=reception).status_code == 403

    purchases = f"/api/v1/members/{member}/purchases"
    for headers, branch, order in ((reception, branch_a, order_a), (admin, branch_b, order_b)):
        history = client.get(purchases, headers=headers, params={"branch_id": str(branch)})
        assert history.status_code == 200, history.text
        assert [item["id"] for item in history.json()["items"]] == [order]
    assert client.get(purchases, headers=reception, params={"branch_id": str(branch_b)}).status_code == 403

    before = _ledger(factory)
    for payment in (payment_a, payment_b):
        path = f"/api/v1/registers/transfer-payments/{payment}/review"
        denied = client.post(path, headers={**reception, "Idempotency-Key": "denied"}, json={"status": "rejected"})
        assert denied.status_code == 403, denied.text
        assert _ledger(factory) == before
    invalid = client.post(path, headers={**admin, "Idempotency-Key": "too-high"},
                          json={"status": "confirmed", "received_amount_minor": 10001})
    assert invalid.status_code == 422, invalid.text
    assert _ledger(factory) == before
    accepted = client.post(path, headers={**admin, "Idempotency-Key": "valid"}, json={"status": "confirmed"})
    assert accepted.status_code == 200, accepted.text
    assert not any(item["source_event_id"] == payment_b for item in
                   client.get(queue, headers=admin, params={"branch_id": str(branch_b)}).json()["items"])


def test_competing_product_transfer_decisions_write_once(checkout_api):
    client, factory, member, admin = checkout_api
    _, reception, register, order, payment = _checkout(client, factory, member, "transfer-race")
    abono = client.post(f"{register}/membership-debt-payments",
                        headers={**reception, "Idempotency-Key": "initial-abono"},
                        json={"order_id": order, "amount_minor": 2500})
    assert abono.status_code == 201, abono.text
    _, debts_before, receipts_before, _ = _ledger(factory)
    path = f"/api/v1/registers/transfer-payments/{payment}/review"
    candidates = [
        ("partial", {"status": "confirmed", "received_amount_minor": 5000}, 6500),
        ("reject", {"status": "rejected"}, 11500),
    ]
    start = Barrier(2, timeout=10)
    engine = factory.kw["bind"]

    def synchronize_register_locks(conn, cursor, statement, parameters, context, executemany):
        if "FROM cash_registers" in statement and "FOR UPDATE" in statement:
            start.wait()

    def review(candidate):
        key, body, _ = candidate
        return client.post(path, headers={**admin, "Idempotency-Key": key}, json=body)

    event.listen(engine, "before_cursor_execute", synchronize_register_locks)
    try:
        with ThreadPoolExecutor(max_workers=2) as workers:
            futures = [workers.submit(review, candidate) for candidate in candidates]
            results = [future.result(timeout=20) for future in futures]
    finally:
        event.remove(engine, "before_cursor_execute", synchronize_register_locks)
    assert sorted(result.status_code for result in results) == [200, 409], [r.text for r in results]
    winner, = (i for i, response in enumerate(results) if response.status_code == 200)
    key, body, remaining = candidates[winner]
    after = _ledger(factory)
    assert after[1:3] == (debts_before, receipts_before)
    with factory() as session:
        events = session.execute(text("SELECT idempotency_key, to_status FROM payment_review_events")).all()
        assert events == [(key, body["status"])]
    debt = client.get(f"{register}/members/{member}/debts", headers=reception)
    assert debt.status_code == 200, debt.text
    assert [row["remaining_balance_minor"] for row in debt.json()] == [remaining]
    replay = client.post(path, headers={**admin, "Idempotency-Key": key}, json=body)
    assert replay.status_code == 200 and replay.json() == results[winner].json()
    assert _ledger(factory) == after


def test_product_transfer_migrations_preserve_populated_0070_ledger(postgres_sales_target):
    engine, factory, (staff, member, _, register, _, branch) = postgres_sales_target
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.downgrade(config, "0070_product_refund_payout")
    payments = Table("payments", MetaData(), autoload_with=engine)
    assert "is_primary" not in payments.c
    payment_id, order_id, debt_id = uuid4(), uuid4(), uuid4()
    with factory.begin() as session:
        shift = session.scalar(select(Shift.id).where(Shift.cash_register_id == register))
        session.add(Order(id=order_id, branch_id=branch, register_id=register, shift_id=shift,
                          member_id=member, order_kind="product", seller_id=staff, idempotency_key="legacy-sale",
                          request_fingerprint="a" * 64, total_minor=20000))
        session.flush()
        session.execute(payments.insert().values(id=payment_id, order_id=order_id, method="cash", status="confirmed",
                                                 amount_minor=16000, received_by=staff))
        session.execute(MembershipDebt.__table__.insert().values(id=debt_id, order_id=order_id, member_id=member,
                                                                initial_outstanding_minor=4000))
        session.add(MembershipDebtPayment(debt_id=debt_id, order_id=order_id, member_id=member, branch_id=branch,
                                          register_id=register, shift_id=shift, amount_minor=2500,
                                          remaining_after_minor=1500, received_by=staff, idempotency_key="legacy-abono",
                                          request_fingerprint="b" * 64))
    before = _ledger(factory)
    assert [len(rows) for rows in before] == [1, 1, 1, 0]
    command.upgrade(config, "head")
    with engine.connect() as connection:
        payment = connection.execute(text(
            "SELECT is_primary, transfer_reference, (to_jsonb(p) - 'is_primary' - 'transfer_reference')::text "
            "FROM payments AS p WHERE id = :id"
        ), {"id": payment_id}).one()
        assert payment == (True, None, before[0][0])
    assert _ledger(factory)[1:] == before[1:]
    with factory() as session:
        order = session.get(Order, order_id)
        assert order.payment.id == payment_id
        assert session.get(MembershipDebt, debt_id).principal_minor == 4000
