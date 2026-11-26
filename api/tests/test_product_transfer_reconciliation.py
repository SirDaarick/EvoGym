from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select

from app.db.models import Member, MembershipDebt, PaymentReviewEvent, Product, StockInitialization
from app.main import create_app
from app.shifts.queries import create_cash_register
from admin_session_helpers import approved_admin_headers
from test_admin_auth import FakeRecoveryDelivery, configured_settings, seed_admin
from test_sales_postgres import postgres_sales_target
from test_shifts import _seed_branch, _seed_receptionist, _setup_db, open_shift


@pytest.mark.parametrize(("decision", "settled_transfer", "collectable"), [
    ({"status": "confirmed", "received_amount_minor": 5000}, 5000, 6500),
    ({"status": "rejected"}, 0, 11500),
])
@pytest.mark.parametrize("database", ["sqlite", "postgresql"])
def test_review_adds_only_unreceived_tender_to_existing_product_debt(
    tmp_path, request, database, decision, settled_transfer, collectable,
):
    if database == "postgresql":
        engine, factory, _ = request.getfixturevalue("postgres_sales_target")
        url = engine.url.render_as_string(hide_password=False)
    else:
        url, engine, factory = _setup_db(tmp_path)
    try:
        branch_id = _seed_branch(factory)
        staff_id, token = _seed_receptionist(factory, branch_id)
        seed_admin(factory)
        with factory.begin() as session:
            register = create_cash_register(session, branch_id, "sale-review", "Sale Review")
            shift = open_shift(session, register_id=register.id, opened_by=staff_id,
                               denomination_counts=[{"denomination_minor": 100, "quantity": 0}])
            member = Member(member_number="SOC-SALE-REVIEW", full_name="Sale Review Member", phone="5550002")
            product = Product(code="review-water", name="Water", price_minor=20000, created_by=staff_id)
            session.add_all([member, product])
            session.flush()
            session.add(StockInitialization(branch_id=branch_id, product_id=product.id, quantity=3,
                                            initialized_by=staff_id))
            register_id, shift_id, member_id, product_id = register.id, shift.id, member.id, product.id
        register_path = f"/api/v1/registers/{register_id}"
        debt_path = f"{register_path}/members/{member_id}/debts"
        reception = {"Authorization": f"Bearer {token}"}
        checkout = {**reception, "Idempotency-Key": "sale-review"}
        payload = {
            "member_id": str(member_id), "items": [{"product_id": str(product_id), "quantity": 1}],
            "expected_total_minor": 20000, "cash_amount_minor": 6000, "transfer_amount_minor": 10000,
        }
        delivery = FakeRecoveryDelivery()
        app = create_app(configured_settings(url), recovery_delivery=delivery)
        with TestClient(app) as client:
            if database == "postgresql":
                # Requests must use the fixture's isolated schema, not the connection's default search path.
                app.state.session_factory = factory
            prepare = client.post(f"{register_path}/product-sale-intent", headers=checkout, json=payload)
            assert prepare.status_code == 200, prepare.text
            sale = client.post(f"{register_path}/product-sales", headers=checkout, json=payload)
            assert sale.status_code == 201, sale.text
            order_id = sale.json()["order"]["id"]
            payment_id = next(item["id"] for item in sale.json()["payments"] if item["method"] == "transfer")
            repayment = client.post(f"{register_path}/membership-debt-payments",
                                    headers={**reception, "Idempotency-Key": "uncovered-abono"},
                                    json={"order_id": order_id, "amount_minor": 2500})
            assert repayment.status_code == 201, repayment.text
            before = client.get(debt_path, headers=reception).json()
            assert len(before) == 1 and before[0]["remaining_balance_minor"] == 1500
            purchases_path = f"/api/v1/members/{member_id}/purchases"

            def purchase():
                history = client.get(purchases_path, headers=reception)
                assert history.status_code == 200, history.text
                return next(item for item in history.json()["items"] if item["id"] == order_id)

            preview = purchase()
            assert preview["collectable_minor"] == 1500
            assert {part["method"]: part["status"] for part in preview["payment_breakdown"]} == {
                "cash": "confirmed", "transfer": "pending",
            }

            review = f"/api/v1/registers/transfer-payments/{payment_id}/review"
            denied = client.post(review, headers={**reception, "Idempotency-Key": "denied"}, json=decision)
            assert denied.status_code == 403
            admin = approved_admin_headers(client, delivery)
            headers = {**admin, "Idempotency-Key": "final-sale-review"}
            accepted = client.post(review, headers=headers, json=decision)
            assert accepted.status_code == 200, accepted.text
            replay = client.post(review, headers=headers, json=decision)
            assert replay.status_code == 200 and replay.json() == accepted.json()
            conflict = client.post(review, headers={**admin, "Idempotency-Key": "different-review"}, json=decision)
            assert conflict.status_code == 409
            after = client.get(debt_path, headers=reception).json()
            assert len(after) == 1
            assert after[0]["debt_id"] == before[0]["debt_id"]
            assert after[0]["remaining_balance_minor"] == collectable
            reviewed_purchase = purchase()
            assert reviewed_purchase["collectable_minor"] == collectable
            assert reviewed_purchase["created_at"] == preview["created_at"]
            part = next(part for part in reviewed_purchase["payment_breakdown"] if part["method"] == "transfer")
            assert part["status"] == ("partially_accepted" if settled_transfer else "rejected")
            assert part["declared_amount_minor"] == 10000
            assert part["settled_amount_minor"] == settled_transfer
            pending_items = client.get("/api/v1/admin/pending-money", headers=admin).json()["items"]
            assert not any(item["source_event_id"] == payment_id for item in pending_items)
            assert next(item["amount_minor"] for item in pending_items if item["order_id"] == order_id) == collectable
            shift_totals = client.get(f"/api/v1/shifts/{shift_id}/summary", headers=reception).json()
            assert shift_totals["confirmed_cash_minor"] == 8500
            assert shift_totals["confirmed_minor"] == 8500 + settled_transfer
            assert shift_totals["pending_transfer_minor"] == 0
        with factory() as session:
            assert session.scalar(select(func.count()).select_from(MembershipDebt)) == 1
            assert session.scalar(select(func.count()).select_from(PaymentReviewEvent)) == 1
    finally:
        engine.dispose()
