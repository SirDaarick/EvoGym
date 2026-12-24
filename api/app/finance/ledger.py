"""Owner finance ledger: stored money movements (collections, refunds, pending transfers, expenses) for reports."""
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from app.errors import HttpStatusError, session_factory
from app.expenses.queries import expenses_between
from app.finance.overview import _utc, branch_money
from app.finance.service import authorized_branches, can_read_payroll, is_payroll_expense


def owner_finance_ledger(factory, principal, from_date, to_date, branch_id):
    with session_factory(factory)() as session:
        try:
            branches = authorized_branches(session, principal, branch_id)
        except HttpStatusError as exc:
            if exc.status == 404:
                raise HttpStatusError(403) from None
            raise
        if not branches:
            raise HttpStatusError(403)
        # shortcut: day windows use the first branch's timezone, like owner history; upgrade if branches span timezones.
        zone = ZoneInfo(branches[0].timezone or "America/Mexico_City")
        today = datetime.now(timezone.utc).astimezone(zone).date()
        first, last = from_date or today, to_date or today
        if last < first or (last - first).days > 366:
            raise HttpStatusError(422)
        start = datetime.combine(first, time.min, zone).astimezone(timezone.utc)
        end = datetime.combine(last + timedelta(days=1), time.min, zone).astimezone(timezone.utc)
        rows = []

        def emit(row_id, family, description, method, status, at, amount, subtype):
            rows.append({"id": str(row_id), "source_family": family, "description": description, "method": method,
                         "status": status, "recorded_at": _utc(at), "amount_minor": amount, "subtype": subtype})

        for branch in branches:
            # Same inputs as the owner overview, so the ledger total always equals its confirmed-money headline.
            _, payments, _, refunds = branch_money(session, branch, start, end)
            for row in payments:
                amount = row["amount_minor"]
                family, description = row.get("family", "unknown"), row.get("description", "Cobro fuera de turno")
                if row["status"] == "confirmed" and amount:
                    emit(f"payment:{row['id']}", family, description, row["method"],
                         "refunded" if amount < 0 else "confirmed", row["recorded_at"], amount, "refund" if amount < 0 else "collection")
                elif row["method"] == "transfer" and row["status"] in ("pending", "under_review"):
                    emit(f"pending:{row['id']}", family, description, "transfer", "pending", row["recorded_at"], amount, "pending")
            for refund in refunds:
                emit(f"refund:{refund.id}", "product", "Reembolso de producto", refund.payout_method, "refunded",
                     refund.created_at, -refund.amount_minor, "refund")
            payroll_visible = can_read_payroll(session, principal, branch.id)
            for expense in expenses_between(session, branch.id, start, end):
                if expense.voided_at is None:
                    payee = expense.payee_name if payroll_visible or not is_payroll_expense(expense) else "Personal"
                    emit(f"expense:{expense.id}", "expense", f"{expense.concept} · {payee}",
                         expense.payment_method, "recorded", expense.created_at, -expense.amount_minor, "expense")
        rows.sort(key=lambda row: (row["recorded_at"], row["id"]))
        return {"period": {"from": first, "to": last, "timezone": str(zone)}, "rows": rows}
