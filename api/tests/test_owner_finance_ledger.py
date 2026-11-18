from datetime import datetime, timezone

from fastapi.testclient import TestClient

from app.db.models import Expense, Member
from app.inventory.queries import create_product
from app.main import create_app
from app.sales.queries import post_cash_product_sale, post_product_return
from app.sales.schemas import ProductCartLineRequest
from app.shifts.queries import create_cash_register
from admin_session_helpers import approved_admin_headers
from test_admin_auth import FakeRecoveryDelivery, configured_settings, seed_admin
from test_shifts import _seed_branch, _seed_receptionist, _setup_db, open_shift


def test_owner_finance_ledger_lists_stored_sales_and_outflows(tmp_path):
    url, engine, factory = _setup_db(tmp_path)
    try:
        branch = _seed_branch(factory)
        actor, reception_token = _seed_receptionist(factory, branch)
        seed_admin(factory)
        with factory.begin() as session:
            product = create_product(session, name="Water", created_by=actor, price_minor=500,
                                     initial_quantity=6, initial_branch_id=branch)
            register = create_cash_register(session, branch, "ledger", "Ledger")
            open_shift(session, register_id=register.id, opened_by=actor,
                       denomination_counts=[{"denomination_minor": 100, "quantity": 0}])
            member = Member(member_number="SOC-LEDGER", full_name="Ledger Member", phone="5550123")
            session.add(member)
            session.flush()
            order, _ = post_cash_product_sale(session, register_id=register.id, actor_id=actor, member_id=member.id,
                items=[ProductCartLineRequest(product_id=product.id, quantity=2)],
                expected_total_minor=1000, idempotency_key="ledger-sale")
            post_product_return(session, register_id=register.id, actor_id=actor, order_item_id=order.items[0].id,
                reason="Returned", disposition="restock", payout_method="cash", idempotency_key="ledger-return")
            session.add(Expense(branch_id=branch, shift_id=None, category="general", concept="Nómina semanal",
                payee_name="Ana", amount_minor=300, payment_method="cash", recorded_by_id=actor,
                idempotency_key="ledger-payroll", request_fingerprint="f" * 64))
            session.add(Expense(branch_id=branch, shift_id=None, category="general", concept="Equipment repair",
                payee_name="Shop", amount_minor=200, payment_method="cash", recorded_by_id=actor,
                idempotency_key="ledger-repair", request_fingerprint="f" * 64))
            session.add(Expense(branch_id=branch, shift_id=None, category="general", concept="Voided", payee_name="Ana",
                amount_minor=900, payment_method="cash", recorded_by_id=actor, idempotency_key="ledger-voided",
                request_fingerprint="f" * 64, voided_at=datetime.now(timezone.utc),
                voided_by_id=actor, void_reason="mistake"))
        delivery = FakeRecoveryDelivery()
        with TestClient(create_app(configured_settings(url), recovery_delivery=delivery)) as client:
            path = f"/api/v1/owner/finance/ledger?branch_id={branch}"
            assert client.get(path).status_code == 403
            assert client.get(path, headers={"Authorization": f"Bearer {reception_token}"}).status_code == 403
            headers = approved_admin_headers(client, delivery)
            response = client.get(path, headers=headers)
            assert response.status_code == 200, response.text
            rows = response.json()["rows"]
            sale = [row for row in rows if row["subtype"] == "collection"]
            assert [(row["amount_minor"], row["source_family"], row["method"]) for row in sale] == [(1000, "product", "cash")]
            refunds = [row for row in rows if row["subtype"] == "refund"]
            assert [(row["amount_minor"], row["source_family"], row["method"]) for row in refunds] == [(-1000, "product", "cash")]
            outflows = [row for row in rows if row["subtype"] == "expense"]
            assert sorted((row["amount_minor"], row["description"]) for row in outflows) == [
                (-300, "Nómina semanal · Ana"), (-200, "Equipment repair · Shop"),
            ]
            overview = client.get(f"/api/v1/owner/overview?branch_id={branch}", headers=headers).json()
            assert sum(row["amount_minor"] for row in rows if row["subtype"] in ("collection", "refund")) == overview["pulse"]["confirmed_minor"]
            assert client.get(f"{path}&from=2026-10-02&to=2026-10-01", headers=headers).status_code == 422
            # Inventory shows unsigned amounts by movement kind; the financial ledger signs the refund.
            movements = client.get(f"/api/v1/inventory/branches/{branch}/movements",
                                   headers={"Authorization": f"Bearer {reception_token}"})
            assert movements.status_code == 200, movements.text
            assert sorted((m["kind"], m["quantity"], m["amount_minor"]) for m in movements.json()["items"]) == [
                ("return", 2, 1000), ("sale", 2, 1000),
            ]
    finally:
        engine.dispose()
