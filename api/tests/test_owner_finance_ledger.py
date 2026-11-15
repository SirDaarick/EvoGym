from datetime import datetime, timezone

from fastapi.testclient import TestClient

from app.db.models import Expense
from app.inventory.queries import create_product
from app.main import create_app
from app.sales.queries import post_cash_product_sale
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
            post_cash_product_sale(session, register_id=register.id, actor_id=actor, member_id=None,
                items=[ProductCartLineRequest(product_id=product.id, quantity=2)],
                expected_total_minor=1000, idempotency_key="ledger-sale")
            session.add(Expense(branch_id=branch, shift_id=None, category="general", concept="Nómina semanal",
                payee_name="Ana", amount_minor=300, payment_method="cash", recorded_by_id=actor,
                idempotency_key="ledger-payroll", request_fingerprint="f" * 64))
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
            outflows = [row for row in rows if row["subtype"] == "expense"]
            assert [(row["amount_minor"], row["description"]) for row in outflows] == [(-300, "Nómina semanal · Ana")]
            overview = client.get(f"/api/v1/owner/overview?branch_id={branch}", headers=headers).json()
            assert sum(row["amount_minor"] for row in rows if row["subtype"] in ("collection", "refund")) == overview["pulse"]["confirmed_minor"]
            assert client.get(f"{path}&from=2026-10-02&to=2026-10-01", headers=headers).status_code == 422
            # Sale movements carry the amount charged at sale time, so inventory reports need no price guess.
            movements = client.get(f"/api/v1/inventory/branches/{branch}/movements",
                                   headers={"Authorization": f"Bearer {reception_token}"})
            assert movements.status_code == 200, movements.text
            assert [(m["kind"], m["quantity"], m["amount_minor"]) for m in movements.json()["items"]] == [("sale", 2, 1000)]
    finally:
        engine.dispose()
