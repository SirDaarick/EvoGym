"""Domain effect executors for offline contingency events (T5.7, T5.8)."""

from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models.orders import Order, ProductSaleCancellation
from app.db.models.shifts import CashRegister, Shift
from app.db.models.sync import ContingencyEvent, SyncAuditFlag, SyncDevice
from app.inventory.queries import capture_register_inventory_snapshot
from app.memberships.service import apply_member_check_in
from app.sales.queries import post_contingency_cash_sale
from app.sales.schemas import ProductCartLineRequest
from app.settings import Settings
from app.shifts.queries import ShiftCloseConflictError, close_shift, expected_opening_cash_for_register, open_shift
from app.sync.clock import classify_clock
from app.sync.devices import _aware, check_staff_branch_authorization, first_issued_at, signed_in_around
from app.sync.envelope import (
    ArqueoClosePayload,
    CashSalePayload,
    CheckInPayload,
    ShiftOpenPayload,
    parse_payload,
)
from app.sync.flags import raise_flag


def _closing_time(session: Session, shift: Shift, recorded_at: datetime, received_at: datetime) -> datetime:
    """The station's closing time, never before the shift's last order nor after the server received it."""
    last_order = session.scalar(select(func.max(Order.created_at)).where(Order.shift_id == shift.id))
    earliest = max(_aware(moment) for moment in (shift.opened_at, last_order) if moment is not None)
    return min(max(_aware(recorded_at), earliest), received_at)


def reconcile_event(
    session: Session,
    device: SyncDevice,
    event_row: ContingencyEvent,
    settings: Settings,
    now: datetime | None = None,
) -> list[SyncAuditFlag]:
    flags: list[SyncAuditFlag] = []
    current_time = now or datetime.now(timezone.utc)

    # 1. Clock classification check
    clock_skew_tolerance = getattr(settings, "sync_clock_skew_tolerance_seconds", 300)
    clock_status = classify_clock(
        event_row.client_recorded_at,
        event_row.clock_anchor_utc,
        event_row.clock_monotonic_delta_ms,
        tolerance_s=clock_skew_tolerance,
    )
    # The anchor comes from the same body, so also bound the event by what the server knows.
    recorded_at, tolerance = _aware(event_row.client_recorded_at), timedelta(seconds=clock_skew_tolerance)
    if clock_status == "within_tolerance" and not (
            first_issued_at(session, device) - tolerance <= recorded_at <= _aware(current_time) + tolerance):
        clock_status = "clock_skew"
    if clock_status != "within_tolerance":
        flags.append(
            raise_flag(
                session,
                event_row_id=event_row.id,
                branch_id=device.branch_id,
                shift_id=None,
                kind=clock_status,
                details={
                    "client_recorded_at": event_row.client_recorded_at.isoformat(),
                    "clock_anchor_utc": event_row.clock_anchor_utc.isoformat() if event_row.clock_anchor_utc else None,
                    "clock_monotonic_delta_ms": event_row.clock_monotonic_delta_ms,
                },
                now=current_time,
            )
        )

    # 2. Actor authorization check
    is_authorized = check_staff_branch_authorization(session, event_row.actor_staff_id, device.branch_id)
    if not is_authorized:
        flags.append(
            raise_flag(
                session,
                event_row_id=event_row.id,
                branch_id=device.branch_id,
                shift_id=None,
                kind="actor_not_authorized",
                details={"actor_staff_id": str(event_row.actor_staff_id), "branch_id": str(device.branch_id)},
                now=current_time,
            )
        )
    elif not signed_in_around(session, event_row.actor_staff_id, device.branch_id, recorded_at + tolerance):
        # The station chooses the actor, so tell the owner when that employee had not signed in here.
        flags.append(
            raise_flag(
                session,
                event_row_id=event_row.id,
                branch_id=device.branch_id,
                shift_id=None,
                kind="actor_not_authorized",
                details={"actor_staff_id": str(event_row.actor_staff_id), "reason": "no_recent_sign_in"},
                now=current_time,
            )
        )

    # 3. Domain dispatch by event_type
    if event_row.event_type in ("pos.cash_sale", "shift.open") and session.scalar(
            select(CashRegister.branch_id).where(CashRegister.id == parse_payload(
                event_row.event_type, event_row.payload).register_id)) not in (None, device.branch_id):
        # A device only moves money of its own branch: keep the event in the journal, flagged and without effect.
        flags.append(
            raise_flag(
                session,
                event_row_id=event_row.id,
                branch_id=device.branch_id,
                shift_id=None,
                kind="orphan_shift_reference",
                details={"reason": "register_of_another_branch"},
                now=current_time,
            )
        )
    elif event_row.event_type == "attendance.check_in":
        payload = parse_payload(event_row.event_type, event_row.payload)
        assert isinstance(payload, CheckInPayload)
        import hashlib
        key = payload.online_idempotency_key or f"contingency:{event_row.event_id}"
        fingerprint_text = (f"{device.branch_id}\n{payload.period_id}\n{event_row.actor_staff_id}"
                            if payload.online_idempotency_key else f"contingency:{event_row.event_id}:{payload.member_id}")
        if payload.online_idempotency_key and payload.confirm_outstanding_balance:
            fingerprint_text += "\nconfirmed"
        fingerprint = hashlib.sha256(fingerprint_text.encode()).hexdigest()
        res = apply_member_check_in(
            session,
            branch_id=device.branch_id,
            period_id=payload.period_id,
            confirm_outstanding_balance=payload.confirm_outstanding_balance,
            actor_id=event_row.actor_staff_id,
            occurred_at=event_row.client_recorded_at,
            idempotency_key=key,
            request_fingerprint=fingerprint,
            enforce_access=False,
        )
        event_row.result_check_in_id = res.check_in.id
        if res.linked_to_existing_visit and not res.replayed:
            flags.append(
                raise_flag(
                    session,
                    event_row_id=event_row.id,
                    branch_id=device.branch_id,
                    shift_id=None,
                    kind="linked_check_in",
                    details={"visit_id": str(res.visit.id) if res.visit else None},
                    now=current_time,
                )
            )
        if res.access_decision is not None and not res.access_decision.allowed:
            flags.append(
                raise_flag(
                    session,
                    event_row_id=event_row.id,
                    branch_id=device.branch_id,
                    shift_id=None,
                    kind="entitlement_denied_on_sync",
                    details={
                        "reason": res.access_decision.reason,
                        "status": res.access_decision.status.value,
                    },
                    now=current_time,
                )
            )

    elif event_row.event_type == "pos.cash_sale":
        payload = parse_payload(event_row.event_type, event_row.payload)
        assert isinstance(payload, CashSalePayload)
        cart_lines = [
            ProductCartLineRequest(product_id=it.product_id, quantity=it.quantity)
            for it in payload.items
        ]
        unit_prices = {it.product_id: it.unit_price_minor for it in payload.items}

        # Resolve shift
        target_shift_id: UUID | None = None
        orphan_detected = False
        try:
            target_shift_id = UUID(payload.local_shift_ref)
            shift = session.get(Shift, target_shift_id)
            if shift is None or shift.cash_register_id != payload.register_id or shift.status != "open":
                orphan_detected = True
                target_shift_id = None
        except (ValueError, TypeError):
            orphan_detected = True
            target_shift_id = None

        # The station saves a sale it could not confirm online with that attempt's key: one sale, whichever arrives first.
        key = payload.online_idempotency_key
        if key is None or session.get(ProductSaleCancellation, (event_row.actor_staff_id, device.branch_id, key)):
            key = f"contingency:{event_row.event_id}"
        sale_result = post_contingency_cash_sale(
            session,
            register_id=payload.register_id,
            actor_id=event_row.actor_staff_id,
            member_id=payload.member_id,
            items=cart_lines,
            expected_total_minor=payload.total_minor,
            idempotency_key=key,
            occurred_at=event_row.client_recorded_at,
            unit_prices=unit_prices,
            offline_receipt_number=event_row.event_id,
            shift_id=target_shift_id,
        )
        event_row.result_order_id = sale_result.order.id
        event_row.result_shift_id = sale_result.order.shift_id

        if orphan_detected:
            flags.append(
                raise_flag(
                    session,
                    event_row_id=event_row.id,
                    branch_id=device.branch_id,
                    shift_id=sale_result.order.shift_id,
                    kind="orphan_shift_reference",
                    details={
                        "local_shift_ref": payload.local_shift_ref,
                        "reconciled_shift_id": str(sale_result.order.shift_id) if sale_result.order.shift_id else None,
                    },
                    now=current_time,
                )
            )
        if sale_result.variances:
            flags.append(
                raise_flag(
                    session,
                    event_row_id=event_row.id,
                    branch_id=device.branch_id,
                    shift_id=sale_result.order.shift_id,
                    kind="inventory_variance",
                    details={"variances": [str(v) for v in sale_result.variances]},
                    now=current_time,
                )
            )
        if sale_result.price_drifts:
            flags.append(
                raise_flag(
                    session,
                    event_row_id=event_row.id,
                    branch_id=device.branch_id,
                    shift_id=sale_result.order.shift_id,
                    kind="price_drift",
                    details={"price_drifts": [str(d) for d in sale_result.price_drifts]},
                    now=current_time,
                )
            )

    elif event_row.event_type == "shift.open":
        payload = parse_payload(event_row.event_type, event_row.payload)
        assert isinstance(payload, ShiftOpenPayload)
        existing_shift = session.scalar(
            select(Shift).where(
                Shift.cash_register_id == payload.register_id,
                Shift.status.in_(["open", "closing"]),
            )
        )
        if existing_shift is not None:
            event_row.result_shift_id = existing_shift.id
            flags.append(
                raise_flag(
                    session,
                    event_row_id=event_row.id,
                    branch_id=device.branch_id,
                    shift_id=existing_shift.id,
                    kind="cash_discrepancy",
                    details={
                        "reason": "shift_already_open",
                        "opening_cash_minor": payload.opening_cash_minor,
                        "existing_opening_cash_minor": existing_shift.opening_cash_minor,
                    },
                    now=current_time,
                )
            )
        else:
            snapshot = capture_register_inventory_snapshot(
                session, register_id=payload.register_id, actor_id=event_row.actor_staff_id
            )
            counts = [
                {"denomination_minor": d.denomination_minor, "quantity": d.quantity}
                for d in payload.denomination_counts
            ]
            expected, has_baseline = expected_opening_cash_for_register(session, payload.register_id)
            shift = open_shift(
                session,
                register_id=payload.register_id,
                opened_by=event_row.actor_staff_id,
                denomination_counts=counts,
                inventory_snapshot_id=snapshot.id,
                opening_cash_minor=payload.opening_cash_minor,
                notes=(payload.notes or "").strip()[:500] or None,
                now=min(_aware(event_row.client_recorded_at), current_time),
                require_notes_on_discrepancy=False,
            )
            event_row.result_shift_id = shift.id
            if has_baseline and expected != shift.opening_cash_minor:
                flags.append(
                    raise_flag(
                        session,
                        event_row_id=event_row.id,
                        branch_id=device.branch_id,
                        shift_id=shift.id,
                        kind="cash_discrepancy",
                        details={
                            "reason": "opening_difference",
                            "opening_cash_minor": shift.opening_cash_minor,
                            "expected_opening_cash_minor": expected,
                        },
                        now=current_time,
                    )
                )

    elif event_row.event_type == "shift.arqueo_close":
        payload = parse_payload(event_row.event_type, event_row.payload)
        assert isinstance(payload, ArqueoClosePayload)
        shift = None
        try:
            target_shift_id = UUID(payload.shift_ref)
            shift = session.get(Shift, target_shift_id)
        except (ValueError, TypeError):
            shift = session.scalar(
                select(Shift)
                .join(CashRegister, CashRegister.id == Shift.cash_register_id)
                .where(CashRegister.branch_id == device.branch_id, Shift.status == "open")
                .order_by(Shift.opened_at.desc())
            )
        if shift is not None and session.scalar(
            select(CashRegister.branch_id).where(CashRegister.id == shift.cash_register_id)
        ) != device.branch_id:
            shift = None  # a device may only close shifts of its own branch

        if shift is None:
            flags.append(
                raise_flag(
                    session,
                    event_row_id=event_row.id,
                    branch_id=device.branch_id,
                    shift_id=None,
                    kind="orphan_shift_reference",
                    details={"shift_ref": payload.shift_ref},
                    now=current_time,
                )
            )
        elif shift.status == "closing":
            event_row.result_shift_id = shift.id
            flags.append(
                raise_flag(
                    session,
                    event_row_id=event_row.id,
                    branch_id=device.branch_id,
                    shift_id=shift.id,
                    kind="orphan_shift_reference",
                    details={"shift_ref": payload.shift_ref, "reason": "shift_closing"},
                    now=current_time,
                )
            )
        else:
            event_row.result_shift_id = shift.id
            counts = (
                {str(k): int(v) for k, v in payload.denomination_counts.items()}
                if isinstance(payload.denomination_counts, dict)
                else [{"denomination_minor": d.denomination_minor, "quantity": d.quantity} for d in payload.denomination_counts]
                if payload.denomination_counts
                else None
            )
            total_counted = payload.counted_cash_minor or 0  # legacy [] close = zero count
            try:
                close_res = close_shift(
                    session,
                    shift_id=shift.id,
                    closed_by=event_row.actor_staff_id,
                    denomination_counts=counts,
                    counted_cash_minor=total_counted if counts is None else None,
                    # shift close accepts 500; a longer note must not stop the station's queue
                    closing_notes=payload.closing_notes[:500] if payload.closing_notes else payload.closing_notes,
                    now=_closing_time(session, shift, event_row.client_recorded_at, current_time),
                    require_notes_on_discrepancy=False,
                )
            except ShiftCloseConflictError:
                flags.append(
                    raise_flag(
                        session,
                        event_row_id=event_row.id,
                        branch_id=device.branch_id,
                        shift_id=shift.id,
                        kind="orphan_shift_reference",
                        details={"shift_ref": payload.shift_ref, "reason": f"shift_{shift.status}"},
                        now=current_time,
                    )
                )
            else:
                if not close_res.replayed and close_res.shift.difference_minor != 0:
                    flags.append(
                        raise_flag(
                            session,
                            event_row_id=event_row.id,
                            branch_id=device.branch_id,
                            shift_id=close_res.shift.id,
                            kind="cash_discrepancy",
                            details={
                                "difference_minor": close_res.shift.difference_minor,
                                "expected_minor": close_res.shift.expected_cash_at_close_minor,
                                "counted_minor": close_res.shift.counted_cash_minor,
                            },
                            now=current_time,
                        )
                    )

    # 4. Finalize event status
    if flags:
        event_row.status = "flagged_audit"
        event_row.reason_code = flags[0].kind
    else:
        event_row.status = "accepted"
        event_row.reason_code = None

    session.flush()
    return flags
