"""Expense use cases: register/branch scope, idempotent creation, voiding and evidence uploads.

SQL lives in `app.expenses.queries`; HTTP transport in `app.api.expenses`. Failures are `HttpStatusError`s.
`storage` and `resolve_finance` are lazy callables supplied by the router (evidence storage / finance
principal), because they must run at the same point of the flow as before.
"""
from datetime import date, datetime, time, timedelta, timezone
from functools import lru_cache
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.auth.owner import owner_registry
from app.db.models import Expense, InventoryPurchase, ShiftCashContribution
from app.errors import HttpStatusError
from app.inventory.service import assert_and_reverse_purchase_inventory
from app.expenses import queries as q
from app.finance import queries as fq
from app.finance.service import PAYROLL_KEY_PREFIX, authorized_branches, can_read_payroll, is_payroll_expense
from app.rentals.payments import clean_idempotency_key, fingerprint, staff_display_name
from app.errors import session_factory
from app.rentals.service import require_receptionist
from app.shifts.queries import expected_cash_for_shift
from app.shifts.schemas import _serialize_datetime


def _register(session, register_id, principal, *, lock=False):
    register = q.get_register(session, register_id, lock=lock)
    if register is None:
        raise HttpStatusError(404)
    require_receptionist(session, register.branch_id, principal)
    return register


def _dto(session, row, storage):
    base = {"id": row.id, "shift_id": row.shift_id, "concept": row.concept,
            "amount_minor": row.amount_minor, "recorded_by_name": staff_display_name(session, row.recorded_by_id, row.branch_id),
            "recorded_at": _serialize_datetime(row.created_at)}
    if isinstance(row, Expense):
        store = storage() if row.evidence_key else None
        base.update(branch_id=row.branch_id, category=row.category, payee_name=row.payee_name,
                    payment_method=row.payment_method, voucher_reference=row.voucher_reference,
                    evidence_url=store.presign_get(row.evidence_key) if store else None, voided_at=_serialize_datetime(row.voided_at),
                    voided_by_name=staff_display_name(session, row.voided_by_id, row.branch_id) if row.voided_by_id else None,
                    void_reason=row.void_reason)
    else:
        base["contributor_name"] = row.contributor_name
    return base


def _clean_key(key):
    try:
        clean_idempotency_key(key)
    except ValueError:
        raise HttpStatusError(422) from None
    if key.startswith(PAYROLL_KEY_PREFIX):
        raise HttpStatusError(422)  # reserved: these expenses hide the payee and cannot be voided


def _validate_evidence(storage, branch_id, key):
    if key is None:
        return
    if not key.startswith(f"expenses/{branch_id}/"):
        raise HttpStatusError(422)
    store = storage()
    if store is None:
        raise HttpStatusError(501)
    if not store.exists(key):
        raise HttpStatusError(422)


def add_shift_movement(session, storage, register_id, principal, payload, key, model):
    """Session-level write shared by the shift screen and the assistant; the caller commits."""
    _clean_key(key)
    values = payload.model_dump()
    request_hash = fingerprint(str(register_id), values)
    register = _register(session, register_id, principal, lock=True)
    prior = fq.prior_by_key(session, model, branch_id=register.branch_id,
                            staff_id=principal.staff_id, key=key, lock=True)
    if prior is not None:
        if prior.request_fingerprint != request_hash:
            raise HttpStatusError(409)
        return prior
    shift = q.open_shift(session, register_id, lock=True)
    if shift is None:
        raise HttpStatusError(409)
    _validate_evidence(storage, register.branch_id, values.get("evidence_key"))
    if model is Expense:
        values["payment_method"] = "cash"
    row = fq.add(session, model(
        **values, branch_id=register.branch_id, shift_id=shift.id,
        recorded_by_id=principal.staff_id, idempotency_key=key, request_fingerprint=request_hash,
        created_at=datetime.now(timezone.utc)))
    try:
        expected_cash_for_shift(session, shift)
    except ValueError:
        raise HttpStatusError(422) from None
    return row


def _create(factory, storage, register_id, principal, payload, key, model):
    try:
        with session_factory(factory).begin() as session:
            row = add_shift_movement(session, storage, register_id, principal, payload, key, model)
            return _dto(session, row, storage)
    except IntegrityError:
        raise HttpStatusError(409) from None


def _list(factory, storage, register_id, principal, model):
    with session_factory(factory)() as session:
        _register(session, register_id, principal)
        shift = q.open_shift(session, register_id)
        rows = [] if shift is None else q.movements_for_shift(session, model, shift.id)
        return {"items": [_dto(session, row, storage) for row in rows],
                "total_minor": sum(row.amount_minor for row in rows if not isinstance(row, Expense) or row.voided_at is None)}


def create_shift_expense(factory, storage, register_id, principal, payload, key):
    return _create(factory, storage, register_id, principal, payload, key, Expense)


def list_shift_expenses(factory, storage, register_id, principal):
    return _list(factory, storage, register_id, principal, Expense)


def create_contribution(factory, storage, register_id, principal, payload, key):
    return _create(factory, storage, register_id, principal, payload, key, ShiftCashContribution)


def list_contributions(factory, storage, register_id, principal):
    return _list(factory, storage, register_id, principal, ShiftCashContribution)


def add_business_expense(session, storage, principal, payload, key):
    """Session-level write shared by the finance screen and the assistant; the caller commits."""
    _clean_key(key)
    values = payload.model_dump()
    request_hash = fingerprint(values)
    if not principal.organization_admin:
        raise HttpStatusError(403)
    authorized_branches(session, principal, payload.branch_id)
    prior = fq.prior_by_key(session, Expense, branch_id=payload.branch_id,
                            staff_id=principal.staff_id, key=key, lock=True)
    if prior:
        if prior.request_fingerprint != request_hash:
            raise HttpStatusError(409)
        return prior
    _validate_evidence(storage, payload.branch_id, values.get("evidence_key"))
    return fq.add(session, Expense(
        **values, recorded_by_id=principal.staff_id, idempotency_key=key,
        request_fingerprint=request_hash, created_at=datetime.now(timezone.utc)))


def create_business_expense(factory, storage, principal, payload, key):
    try:
        with session_factory(factory).begin() as session:
            return _dto(session, add_business_expense(session, storage, principal, payload, key), storage)
    except IntegrityError:
        raise HttpStatusError(409) from None


def list_admin_expenses(factory, storage, principal, from_date, to_date, branch_id):
    if to_date < from_date or to_date == date.max or to_date - from_date > timedelta(days=366):
        raise HttpStatusError(422)
    storage = lru_cache(maxsize=1)(storage)  # one client for the whole list
    with session_factory(factory)() as session:
        branches = authorized_branches(session, principal, branch_id)
        rows = []
        for branch in branches:
            zone = ZoneInfo(branch.timezone)
            start = datetime.combine(from_date, time.min, zone).astimezone(timezone.utc)
            end = datetime.combine(to_date + timedelta(days=1), time.min, zone).astimezone(timezone.utc)
            rows.extend(q.expenses_between(session, branch.id, start, end))
        rows.sort(key=lambda row: (row.created_at, str(row.id)), reverse=True)
        payroll_visible = {branch.id for branch in branches if can_read_payroll(session, principal, branch.id)}
        items = [_dto(session, row, storage) for row in rows]
        for row, item in zip(rows, items):
            if is_payroll_expense(row) and row.branch_id not in payroll_visible:
                item["payee_name"] = "Personal"  # who earned it needs the compensation permission
        return {"items": items,
                "branches": [{"id": branch.id, "name": branch.name} for branch in branches]}


def void_expense(factory, storage, resolve_finance, expense_id, principal, payload):
    with session_factory(factory).begin() as session:
        row = q.get_expense(session, expense_id)
        if row is None:
            raise HttpStatusError(404)
        if not principal.is_admin:
            raise HttpStatusError(403)
        authorized_branches(session, resolve_finance(), row.branch_id)
        owner = owner_registry(session)
        if owner is not None and owner.staff_id not in {None, principal.staff_id}:
            raise HttpStatusError(403)  # once the business has an owner, only the owner voids expenses
        if row.shift_id is not None:
            q.get_register(session, q.shift_register_id(session, row.shift_id), lock=True)
            shift = q.lock_shift(session, row.shift_id)
        row = q.lock_expense(session, expense_id)
        if row.voided_at is not None:
            if row.void_reason == payload.reason:
                return _dto(session, row, storage)
            raise HttpStatusError(409)
        if row.shift_id is not None and (shift is None or shift.status != "open"):
            raise HttpStatusError(409)
        if is_payroll_expense(row):
            raise HttpStatusError(409)  # payroll would still count the payment as made
        purchase = session.scalar(
            select(InventoryPurchase).where(InventoryPurchase.expense_id == expense_id).with_for_update()
        )
        if purchase is not None:
            assert_and_reverse_purchase_inventory(session, purchase, principal.staff_id, payload.reason)
        row.voided_at = datetime.now(timezone.utc)
        row.voided_by_id = principal.staff_id
        row.void_reason = payload.reason
        session.flush()
        return _dto(session, row, storage)


def request_evidence_upload(factory, storage, resolve_finance, principal, payload):
    with session_factory(factory)() as session:
        if principal.is_admin:
            authorized_branches(session, resolve_finance(), payload.branch_id)
        else:
            require_receptionist(session, payload.branch_id, principal)
    store = storage()
    if store is None:
        raise HttpStatusError(501)
    key = f"expenses/{payload.branch_id}/{uuid4()}.webp"
    return {"upload_url": store.presign_put(key, payload.content_type, payload.file_size_bytes), "evidence_key": key}
