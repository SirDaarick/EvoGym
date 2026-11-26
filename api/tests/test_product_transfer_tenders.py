from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.db.models import Member, Order, Payment, Product, StockInitialization
from app.inventory.queries import get_on_hand_stock
from app.main import create_app
from app.shifts.queries import create_cash_register
from admin_session_helpers import approved_admin_headers
from test_admin_auth import FakeRecoveryDelivery, configured_settings, seed_admin
from test_shifts import _seed_branch, _seed_receptionist, _setup_db, open_shift


def test_cash_and_transfer_sale_keeps_tenders_and_uncovered_balance_separate(tmp_path):
    url, engine, factory = _setup_db(tmp_path)
    try:
        branch_id = _seed_branch(factory)
        staff_id, token = _seed_receptionist(factory, branch_id)
        seed_admin(factory)
        with factory.begin() as session:
            register = create_cash_register(session, branch_id, "split-tender", "Split Tender")
            shift = open_shift(session, register_id=register.id, opened_by=staff_id,
                               denomination_counts=[{"denomination_minor": 100, "quantity": 0}])
            member = Member(member_number="SOC-SPLIT", full_name="Split Tender Member", phone="5550001")
            product = Product(code="split-water", name="Water", price_minor=20000, created_by=staff_id)
            session.add_all([member, product])
            session.flush()
            session.add(StockInitialization(branch_id=branch_id, product_id=product.id, quantity=5,
                                            initialized_by=staff_id))
            register_id, shift_id, member_id, product_id = register.id, shift.id, member.id, product.id

        register_path = f"/api/v1/registers/{register_id}"
        headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": "split-tender"}
        payload = {
            "member_id": str(member_id), "items": [{"product_id": str(product_id), "quantity": 1}],
            "expected_total_minor": 20000, "cash_amount_minor": 6000,
            "transfer_amount_minor": 10000, "transfer_reference": "SPEI-2026-1234",
        }
        delivery = FakeRecoveryDelivery()
        with TestClient(create_app(configured_settings(url), recovery_delivery=delivery)) as client:
            anonymous = client.post(f"{register_path}/product-sale-intent",
                                    headers={**headers, "Idempotency-Key": "anonymous-transfer"},
                                    json={**payload, "member_id": None})
            assert anonymous.status_code in (409, 422), anonymous.text
            prepared = client.post(f"{register_path}/product-sale-intent", headers=headers, json=payload)
            assert prepared.status_code == 200, prepared.text
            sale = client.post(f"{register_path}/product-sales", headers=headers, json=payload)
            assert sale.status_code == 201, sale.text
            result = sale.json()
            assert result["order"]["total_minor"] == 20000
            assert {p["method"]: (p["amount_minor"], p["status"]) for p in result["payments"]} == {
                "cash": (6000, "confirmed"), "transfer": (10000, "pending"),
            }
            assert next(p for p in result["payments"] if p["method"] == "transfer")[
                "transfer_reference"] == "SPEI-2026-1234"
            replay = client.post(f"{register_path}/product-sales", headers=headers, json=payload)
            assert replay.status_code == 200 and replay.json() == result
            conflict = client.post(f"{register_path}/product-sales", headers=headers,
                                   json={**payload, "transfer_amount_minor": 9900})
            assert conflict.status_code == 409
            debts = client.get(f"{register_path}/members/{member_id}/debts", headers=headers)
            assert debts.status_code == 200
            assert [(d["order_id"], d["remaining_balance_minor"]) for d in debts.json()] == [
                (result["order"]["id"], 4000),
            ]
            totals = client.get(f"/api/v1/shifts/{shift_id}/summary", headers=headers).json()
            assert totals["confirmed_cash_minor"] == totals["confirmed_minor"] == 6000
            assert totals["pending_transfer_minor"] == 10000
            pending = client.get("/api/v1/admin/pending-money", headers=approved_admin_headers(client, delivery))
            assert pending.status_code == 200, pending.text
            transfer = next(item for item in pending.json()["items"] if item["item_type"] == "pending_transfer")
            assert (transfer["order_id"], transfer["member_id"], transfer["amount_minor"], transfer["order_kind"]) == (
                result["order"]["id"], str(member_id), 10000, "product",
            )
            assert transfer["transfer_reference"] == "SPEI-2026-1234"
            assert transfer["order_created_at"] and transfer["source_event_at"]

        with factory() as session:
            assert session.scalar(select(func.count()).select_from(Order)) == 1
            assert session.scalar(select(func.count()).select_from(Payment)) == 2
            assert get_on_hand_stock(session, branch_id=branch_id, product_id=product_id) == 4
    finally:
        engine.dispose()
