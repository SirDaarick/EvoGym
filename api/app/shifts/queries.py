"""Database queries and operations for terminals, cash registers, and shifts."""
from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.db.models import MembershipDebt, RoleGrant
from app.db.models.inventory import StockMovement
from app.db.models.orders import Order, OrderItem, Payment, ProductRefund
from app.db.models.member_credit_movements import MemberCreditMovement
from app.db.models.membership_debt_payments import MembershipDebtPayment
from app.db.models.rentals import Rental, RentalCancellation, RentalCharge, RentalDepositMovement
from app.db.models.shifts import (
    CashRegister,
    PaymentTerminal,
    Shift,
    ShiftClosingDenominationCount,
    ShiftDenominationCount,
    ShiftInventoryObservation,
    ShiftInventoryReview,
)
from app.inventory.queries import validate_opening_inventory_snapshot
from app.shifts.schemas import (
    CashRegisterDTO,
    PaymentTerminalDTO,
    ShiftDTO,
    ShiftInventoryReviewDTO,
)


class ShiftAlreadyOpenError(Exception):
    """Raised when opening a shift on a register that already has an active open shift."""


class CashRegisterNotFoundError(Exception):
    """Raised when a specified cash register cannot be found."""


class ShiftNotFoundError(Exception):
    """Raised when a shift cannot be found."""


class ShiftCloseConflictError(Exception):
    """Raised when a shift cannot be closed or a frozen close is retried differently."""


@dataclass(frozen=True)
class ShiftCloseResult:
    shift: Shift
    replayed: bool


def create_payment_terminal(
    session: Session,
    branch_id: UUID,
    code: str,
    name: str,
    device_id: str,
    provider: str = "mercado_pago",
    mp_store_id: str | None = None,
    mp_pos_id: str | None = None,
) -> PaymentTerminal:
    """Create a new payment terminal for a branch."""
    terminal = PaymentTerminal(
        branch_id=branch_id,
        code=code.strip(),
        name=name.strip(),
        device_id=device_id.strip(),
        provider=provider.strip(),
        mp_store_id=mp_store_id.strip() if mp_store_id else None,
        mp_pos_id=mp_pos_id.strip() if mp_pos_id else None,
        status="active",
    )
    session.add(terminal)
    session.flush()
    return terminal


def list_payment_terminals(
    session: Session,
    branch_id: UUID | None = None,
) -> list[PaymentTerminal]:
    """List payment terminals, optionally filtered by branch."""
    stmt = select(PaymentTerminal)
    if branch_id is not None:
        stmt = stmt.where(PaymentTerminal.branch_id == branch_id)
    stmt = stmt.order_by(PaymentTerminal.code.asc())
    return list(session.scalars(stmt).all())


def create_cash_register(
    session: Session,
    branch_id: UUID,
    code: str,
    name: str,
    default_terminal_id: UUID | None = None,
) -> CashRegister:
    """Create a new cash register for a branch."""
    register = CashRegister(
        branch_id=branch_id,
        code=code.strip(),
        name=name.strip(),
        default_terminal_id=default_terminal_id,
        status="active",
    )
    session.add(register)
    session.flush()
    return register


def list_cash_registers(
    session: Session,
    branch_id: UUID | None = None,
) -> list[CashRegister]:
    """List cash registers, optionally filtered by branch."""
    stmt = select(CashRegister)
    if branch_id is not None:
        stmt = stmt.where(CashRegister.branch_id == branch_id)
    stmt = stmt.order_by(CashRegister.code.asc())
    return list(session.scalars(stmt).all())


def has_receptionist_grant(session: Session, *, staff_id: UUID, branch_id: UUID | None) -> bool:
    return session.scalar(select(RoleGrant.id).where(
        RoleGrant.staff_id == staff_id, RoleGrant.role == "receptionist",
        RoleGrant.scope_kind == "branch", RoleGrant.branch_id == branch_id,
        RoleGrant.is_active.is_(True),
    )) is not None


def get_active_register_ids(session: Session) -> set[UUID]:
    """Return set of cash_register_ids that have an open shift."""
    stmt = select(Shift.cash_register_id).where(Shift.status == "open")
    return set(session.scalars(stmt).all())


def get_cash_register(
    session: Session,
    register_id: UUID,
) -> CashRegister | None:
    """Retrieve a single cash register by ID."""
    stmt = select(CashRegister).where(CashRegister.id == register_id)
    return session.scalar(stmt)


def get_open_shift(
    session: Session,
    register_id: UUID,
) -> Shift | None:
    """Retrieve the currently open shift for a cash register."""
    stmt = (
        select(Shift)
        .where(
            Shift.cash_register_id == register_id,
            Shift.status == "open",
        )
        .options(
            selectinload(Shift.inventory_review).joinedload(ShiftInventoryReview.snapshot),
            selectinload(Shift.inventory_review).selectinload(ShiftInventoryReview.observations),
        )
        .order_by(Shift.opened_at.desc())
    )
    return session.scalar(stmt)


def get_latest_closed_shift_id(session: Session, register_id: UUID) -> UUID | None:
    """Return the most recently closed shift ID for a register, if any."""
    return session.scalar(
        select(Shift.id)
        .where(
            Shift.cash_register_id == register_id,
            Shift.status == "closed",
        )
        .order_by(Shift.closed_at.desc(), Shift.opened_at.desc(), Shift.id.desc())
        .limit(1)
    )


def expected_opening_cash_for_register(session: Session, register_id: UUID) -> tuple[int, bool]:
    """Calculate expected opening cash and whether a prior baseline exists on this register.

    Takes the previous counted closing amount and intervening overtime cash sales into account.
    Returns (expected_opening_cash, has_prior_baseline).
    """
    last_closed_shift = session.scalar(
        select(Shift)
        .where(
            Shift.cash_register_id == register_id,
            Shift.status == "closed",
        )
        .order_by(Shift.closed_at.desc(), Shift.opened_at.desc(), Shift.id.desc())
        .limit(1)
    )
    overtime_cash = session.scalar(
        select(func.coalesce(func.sum(Payment.amount_minor), 0))
        .join(Order, Order.id == Payment.order_id)
        .where(
            Order.register_id == register_id,
            Order.is_overtime.is_(True),
            Order.financial_shift_id.is_(None),
            Payment.method == "cash",
            Payment.status == "confirmed",
        )
    ) or 0
    if last_closed_shift is not None:
        base = last_closed_shift.counted_cash_minor if last_closed_shift.counted_cash_minor is not None else 0
        return base + overtime_cash, True
    elif overtime_cash > 0:
        return overtime_cash, True
    else:
        return 0, False


def expected_opening_cash_for_shift(session: Session, shift: Shift) -> tuple[int | None, int | None]:
    """Calculate expected opening cash and opening difference for a shift.

    Returns (expected_opening_cash, opening_difference).
    """
    last_closed_shift = session.scalar(
        select(Shift)
        .where(
            Shift.cash_register_id == shift.cash_register_id,
            Shift.status == "closed",
            Shift.id != shift.id,
            Shift.opened_at <= shift.opened_at,
        )
        .order_by(Shift.closed_at.desc(), Shift.opened_at.desc(), Shift.id.desc())
        .limit(1)
    )
    overtime_cash = session.scalar(
        select(func.coalesce(func.sum(Payment.amount_minor), 0))
        .join(Order, Order.id == Payment.order_id)
        .where(
            Order.register_id == shift.cash_register_id,
            Order.financial_shift_id == shift.id,
            Order.cash_included_in_opening.is_(True),
            Payment.method == "cash",
            Payment.status == "confirmed",
        )
    ) or 0
    if last_closed_shift is not None:
        base = last_closed_shift.counted_cash_minor if last_closed_shift.counted_cash_minor is not None else 0
        expected = base + overtime_cash
        return expected, shift.opening_cash_minor - expected
    elif overtime_cash > 0:
        expected = overtime_cash
        return expected, shift.opening_cash_minor - expected
    return None, None


def open_shift(
    session: Session,
    register_id: UUID,
    opened_by: UUID,
    denomination_counts: list[dict[str, int]],
    inventory_snapshot_id: UUID,
    inventory_observations: list[dict[str, object]] | None = None,
    opening_cash_minor: int | None = None,
    notes: str | None = None,
    now: datetime | None = None,
    require_notes_on_discrepancy: bool = True,
) -> Shift:
    """Open a new shift for a cash register with pessimistic locking and uniqueness guard."""
    maximum = 2**63 - 1
    if not isinstance(denomination_counts, list):
        raise ValueError("Opening denomination counts must be a list.")
    if not denomination_counts and (
        type(opening_cash_minor) is not int or not 0 <= opening_cash_minor <= maximum
    ):
        raise ValueError("An explicit valid opening cash total is required without denomination counts.")
    total = 0
    seen: set[int] = set()
    validated_counts: list[tuple[int, int]] = []
    for item in denomination_counts:
        if not isinstance(item, dict):
            raise ValueError("Opening denomination counts must be mappings.")
        denomination = item.get("denomination_minor")
        quantity = item.get("quantity")
        if type(denomination) is not int or not 0 < denomination <= maximum:
            raise ValueError("Denominations must be positive signed 64-bit integers.")
        if type(quantity) is not int or not 0 <= quantity <= maximum:
            raise ValueError("Quantities must be nonnegative signed 64-bit integers.")
        if denomination in seen:
            raise ValueError("Opening denomination counts cannot contain duplicates.")
        seen.add(denomination)
        value = denomination * quantity
        if value > maximum or total > maximum - value:
            raise ValueError("Opening denomination total exceeds signed 64-bit minor units.")
        total += value
        validated_counts.append((denomination, quantity))
    if type(opening_cash_minor) is int and opening_cash_minor < 0:
        raise ValueError("Opening cash cannot be negative.")
    if denomination_counts and opening_cash_minor is not None and (
        type(opening_cash_minor) is not int or opening_cash_minor != total
    ):
        raise ValueError("Opening cash total must match denomination counts.")
    if denomination_counts:
        opening_cash_minor = total

    # 1. Lock the CashRegister row
    stmt = select(CashRegister).where(CashRegister.id == register_id).with_for_update()
    register = session.scalar(stmt)
    if register is None:
        raise CashRegisterNotFoundError(f"Cash register {register_id} not found.")

    # 2. Check for active shift
    active_shift_stmt = (
        select(Shift)
        .where(
            Shift.cash_register_id == register_id,
            Shift.status == "open",
        )
        .with_for_update()
    )
    existing_shift = session.scalar(active_shift_stmt)
    if existing_shift is not None:
        raise ShiftAlreadyOpenError(
            f"An open shift is already active on cash register {register_id}."
        )

    expected_opening, has_baseline = expected_opening_cash_for_register(session, register_id)
    if require_notes_on_discrepancy and has_baseline and opening_cash_minor != expected_opening and not notes:
        raise ValueError("A comment is required when there is a cash difference at opening.")

    snapshot, snapshot_items = validate_opening_inventory_snapshot(
        session, register_id=register_id, branch_id=register.branch_id, snapshot_id=inventory_snapshot_id
    )
    observations = [] if inventory_observations is None else inventory_observations
    if not isinstance(observations, list):
        raise ValueError("Inventory observations must be a list.")
    seen_products: set[UUID] = set()
    persisted_observations: list[ShiftInventoryObservation] = []
    stock_movements: list[StockMovement] = []
    for item in observations:
        if not isinstance(item, dict):
            raise ValueError("Inventory observations must be mappings.")
        product_id = item.get("product_id")
        quantity = item.get("physical_quantity")
        reason = item.get("reason")
        if not isinstance(product_id, UUID) or product_id not in snapshot_items:
            raise ValueError("Inventory observation product is not present in the snapshot.")
        if product_id in seen_products:
            raise ValueError("Inventory observations cannot contain duplicate products.")
        if type(quantity) is not int or not 0 <= quantity <= maximum:
            raise ValueError("Physical quantities must be nonnegative signed 64-bit integers.")
        if reason is not None and not isinstance(reason, str):
            raise ValueError("Inventory observation reason must be text.")
        reason = reason.strip() if reason is not None else None
        if reason is not None and len(reason) > 500:
            raise ValueError("Inventory observation reason cannot exceed 500 characters.")
        snapshot_item = snapshot_items[product_id]
        if (
            snapshot_item.initialized
            and snapshot_item.expected_quantity is not None
            and quantity != snapshot_item.expected_quantity
        ):
            if not reason:
                raise ValueError("A reason is required when physical inventory differs from the known baseline.")
            diff = quantity - snapshot_item.expected_quantity
            kind = "open_in" if diff > 0 else "open_out"
            stock_movements.append(StockMovement(
                branch_id=register.branch_id,
                product_id=product_id,
                kind=kind,
                quantity=abs(diff),
                reason=reason,
                recorded_by=opened_by,
                idempotency_key=f"shift-open:{snapshot.id}:{product_id}",
                recorded_at=now or datetime.now(timezone.utc),
            ))
        seen_products.add(product_id)
        persisted_observations.append(ShiftInventoryObservation(
            snapshot_item=snapshot_item, physical_quantity=quantity, reason=reason
        ))

    # 3. Create shift and flush to trigger DB constraints
    shift = Shift(
        cash_register_id=register_id,
        opened_by=opened_by,
        opening_cash_minor=opening_cash_minor,
        closing_notes=notes,
        status="open",
        opened_at=now or datetime.now(timezone.utc),
    )
    shift.denomination_counts = [
        ShiftDenominationCount(denomination_minor=denomination, quantity=quantity)
        for denomination, quantity in validated_counts
    ]
    shift.inventory_review = ShiftInventoryReview(
        snapshot_id=snapshot.id,
        confirmed_by=opened_by,
        mode="physical_counts_reported" if persisted_observations else "no_changes_declared",
        observations=persisted_observations,
    )
    session.add(shift)
    for sm in stock_movements:
        session.add(sm)
    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise ShiftAlreadyOpenError(
            f"An open shift is already active on cash register {register_id}."
        ) from exc

    # The mandatory opening count already includes pending overtime cash. Link it
    # under the same register lock and mark it as part of the physical baseline.
    session.execute(
        update(Order)
        .where(
            Order.register_id == register_id,
            Order.is_overtime.is_(True),
            Order.financial_shift_id.is_(None),
        )
        .values(financial_shift_id=shift.id, cash_included_in_opening=True)
    )
    session.flush()

    return shift


def close_shift(
    session: Session,
    *,
    shift_id: UUID,
    closed_by: UUID,
    denomination_counts: list[dict[str, int]] | None,
    counted_cash_minor: int | None = None,
    closing_notes: str | None = None,
    now: datetime | None = None,
    require_notes_on_discrepancy: bool = True,
) -> ShiftCloseResult:
    """Freeze a shift's physical cash cut while serializing against register posting/opening."""
    maximum = 2**63 - 1
    if (denomination_counts is None) == (counted_cash_minor is None):
        raise ValueError("Provide either closing denomination counts or a manual counted total.")
    if denomination_counts is not None and (not isinstance(denomination_counts, list) or not denomination_counts):
        raise ValueError("At least one closing denomination count is required.")
    if counted_cash_minor is not None and (type(counted_cash_minor) is not int or not 0 <= counted_cash_minor <= maximum):
        raise ValueError("Counted cash must be a nonnegative signed 64-bit integer.")
    if closing_notes is not None:
        if not isinstance(closing_notes, str) or len(closing_notes.strip()) > 500:
            raise ValueError("Closing notes must be at most 500 characters.")
        closing_notes = closing_notes.strip() or None
    total_counted = counted_cash_minor if counted_cash_minor is not None else 0
    seen: set[int] = set()
    validated: list[tuple[int, int]] = []
    for item in denomination_counts or []:
        if not isinstance(item, dict):
            raise ValueError("Closing denomination counts must be mappings.")
        denomination = item.get("denomination_minor")
        quantity = item.get("quantity")
        if type(denomination) is not int or not 0 < denomination <= maximum:
            raise ValueError("Denominations must be positive signed 64-bit integers.")
        if type(quantity) is not int or not 0 <= quantity <= maximum:
            raise ValueError("Quantities must be nonnegative signed 64-bit integers.")
        if denomination in seen:
            raise ValueError("Closing denomination counts cannot contain duplicates.")
        seen.add(denomination)
        value = denomination * quantity
        if value > maximum or total_counted > maximum - value:
            raise ValueError("Closing denomination total exceeds signed 64-bit minor units.")
        total_counted += value
        validated.append((denomination, quantity))

    register_id = session.scalar(select(Shift.cash_register_id).where(Shift.id == shift_id))
    if register_id is None:
        raise ShiftNotFoundError("Shift not found.")
    register = session.scalar(
        select(CashRegister).where(CashRegister.id == register_id)
        .execution_options(populate_existing=True).with_for_update()
    )
    if register is None:
        raise CashRegisterNotFoundError("Cash register not found.")
    shift = session.scalar(
        select(Shift).where(Shift.id == shift_id)
        .execution_options(populate_existing=True).with_for_update()
    )
    if shift is None:
        raise ShiftNotFoundError("Shift not found.")

    if shift.status == "closed":
        stored = sorted(
            (item.denomination_minor, item.quantity) for item in shift.closing_denomination_counts
        )
        same_counts = denomination_counts is not None and stored == sorted(validated)
        same_manual = denomination_counts is None and not stored and shift.counted_cash_minor == total_counted
        same_notes = (
            (shift.closing_notes == closing_notes)
            or (closing_notes is None and shift.difference_minor == 0 and (shift.closing_notes is None or "\n[Cierre] " not in shift.closing_notes))
            or (closing_notes is not None and shift.closing_notes is not None and closing_notes in shift.closing_notes)
        )
        if not (same_counts or same_manual) or not same_notes:
            raise ShiftCloseConflictError("A closed shift's cash cut cannot be changed.")
        return ShiftCloseResult(shift, replayed=True)
    if shift.status != "open":
        raise ShiftCloseConflictError("Only an open shift can be closed.")

    expected = expected_cash_for_shift(session, shift)
    diff = total_counted - expected
    if require_notes_on_discrepancy and diff != 0 and not closing_notes:
        raise ValueError("A comment is required when there is a cash difference at closing.")

    shift.closed_by = closed_by
    shift.closed_at = now or datetime.now(timezone.utc)
    shift.expected_cash_at_close_minor = expected
    shift.counted_cash_minor = total_counted
    shift.difference_minor = diff
    if closing_notes:
        if shift.closing_notes and closing_notes not in shift.closing_notes:
            shift.closing_notes = f"{shift.closing_notes}\n[Cierre] {closing_notes}"
        else:
            shift.closing_notes = closing_notes
    shift.status = "closed"
    shift.closing_draft = None
    shift.closing_denomination_counts = [
        ShiftClosingDenominationCount(denomination_minor=denomination, quantity=quantity)
        for denomination, quantity in validated
    ]
    session.flush()
    return ShiftCloseResult(shift, replayed=False)


def save_shift_close_draft(
    session: Session,
    *,
    shift_id: UUID,
    draft: dict[str, object],
    now: datetime | None = None,
) -> Shift:
    """Persist a progressive closing draft while keeping the shift open."""
    shift = session.scalar(
        select(Shift)
        .where(Shift.id == shift_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if shift is None:
        raise ShiftNotFoundError("Shift not found.")
    if shift.status != "open":
        raise ShiftCloseConflictError("Only an open shift can save a closing draft.")
    payload = dict(draft)
    payload["updated_at"] = (now or datetime.now(timezone.utc)).isoformat()
    shift.closing_draft = payload
    session.flush()
    return shift


def expected_cash_for_shift(session: Session, shift: Shift) -> int:
    """Calculate current expected cash from the same authoritative sources used by close."""
    from app.db.models.expenses import Expense, ShiftCashContribution
    maximum = 2**63 - 1
    inflow = 0
    amounts = session.scalars(
        select(Payment.amount_minor)
        .join(Order, Order.id == Payment.order_id)
        .where(
            Order.financial_shift_id == shift.id,
            Order.cash_included_in_opening.is_(False),
            Payment.method == "cash",
            Payment.status == "confirmed",
        )
    )
    for amount in amounts:
        if type(amount) is not int or amount < 0 or inflow > maximum - amount:
            raise ValueError("Cash inflow exceeds signed 64-bit minor units.")
        inflow += amount
    repayment_amounts = session.scalars(
        select(MembershipDebtPayment.amount_minor - MembershipDebtPayment.credit_minor)
        .where(MembershipDebtPayment.shift_id == shift.id)
    )
    for amount in repayment_amounts:
        if type(amount) is not int or amount < 0 or inflow > maximum - amount:
            raise ValueError("Cash repayment inflow exceeds signed 64-bit minor units.")
        inflow += amount
    for amount in session.scalars(select(MemberCreditMovement.amount_minor).where(
            MemberCreditMovement.shift_id == shift.id, MemberCreditMovement.kind == "deposit")):
        if type(amount) is not int or amount <= 0 or inflow > maximum - amount:
            raise ValueError("Credit deposit inflow exceeds signed 64-bit minor units.")
        inflow += amount
    rental_amounts = session.scalars(
        select(Payment.amount_minor).where(
            Payment.shift_id == shift.id,
            Payment.method == "cash",
            Payment.status == "confirmed",
        )
    )
    for amount in rental_amounts:
        if type(amount) is not int or amount < 0 or inflow > maximum - amount:
            raise ValueError("Rental cash inflow exceeds signed 64-bit minor units.")
        inflow += amount
    for amount in session.scalars(select(RentalDepositMovement.amount_minor).where(
            RentalDepositMovement.shift_id == shift.id, RentalDepositMovement.kind == "hold")):
        if type(amount) is not int or amount <= 0 or inflow > maximum - amount:
            raise ValueError("Rental deposit inflow exceeds signed 64-bit minor units.")
        inflow += amount
    for amount in session.scalars(select(ShiftCashContribution.amount_minor).where(ShiftCashContribution.shift_id == shift.id)):
        if type(amount) is not int or amount <= 0 or inflow > maximum - amount:
            raise ValueError("Cash contribution inflow exceeds signed 64-bit minor units.")
        inflow += amount
    if type(shift.opening_cash_minor) is not int or shift.opening_cash_minor < 0:
        raise ValueError("Opening cash is outside supported minor-unit bounds.")
    if shift.opening_cash_minor > maximum - inflow:
        raise ValueError("Expected closing cash exceeds signed 64-bit minor units.")
    refund_outflow = 0
    refund_amounts = session.scalars(
        select(ProductRefund.amount_minor).where(
            ProductRefund.financial_shift_id == shift.id,
            ProductRefund.payout_method == "cash",
        )
    )
    for amount in refund_amounts:
        if type(amount) is not int or amount <= 0 or refund_outflow > maximum - amount:
            raise ValueError("Cash refund outflow exceeds signed 64-bit minor units.")
        refund_outflow += amount
    rental_refunds = session.scalars(
        select(RentalCancellation.refund_amount_minor).where(
            RentalCancellation.shift_id == shift.id,
            RentalCancellation.refund_method == "cash",
        )
    )
    for amount in rental_refunds:
        if type(amount) is not int or amount < 0 or refund_outflow > maximum - amount:
            raise ValueError("Rental cash refund outflow exceeds signed 64-bit minor units.")
        refund_outflow += amount
    for amount in session.scalars(select(RentalDepositMovement.amount_minor).where(
            RentalDepositMovement.shift_id == shift.id, RentalDepositMovement.kind == "refund")):
        if type(amount) is not int or amount < 0 or refund_outflow > maximum - amount:
            raise ValueError("Rental deposit refund outflow exceeds signed 64-bit minor units.")
        refund_outflow += amount
    for amount in session.scalars(select(Expense.amount_minor).where(Expense.shift_id == shift.id, Expense.voided_at.is_(None))):
        if type(amount) is not int or amount <= 0 or refund_outflow > maximum - amount:
            raise ValueError("Cash expense outflow exceeds signed 64-bit minor units.")
        refund_outflow += amount
    return shift.opening_cash_minor + inflow - refund_outflow


def shift_financial_summary(session: Session, shift: Shift) -> dict[str, object]:
    """Return only canonical order and membership-debt payment activity for a shift."""
    from app.db.models.expenses import Expense, ShiftCashContribution
    payment_rows = session.execute(
        select(Payment, Order)
        .join(Order, Order.id == Payment.order_id)
        .where(or_(
            Order.financial_shift_id == shift.id,
            and_(Order.shift_id == shift.id, Payment.method == "transfer"),
        ))
        .order_by(Payment.received_at.desc(), Payment.id.desc())
    ).all()
    debt_rows = session.execute(
        select(MembershipDebtPayment, Order.order_kind)
        .join(Order, Order.id == MembershipDebtPayment.order_id)
        .where(MembershipDebtPayment.shift_id == shift.id)
        .order_by(MembershipDebtPayment.created_at.desc(), MembershipDebtPayment.id.desc())
    ).all()
    rental_rows = session.execute(
        select(Payment, Rental)
        .join(RentalCharge, RentalCharge.id == Payment.rental_charge_id)
        .join(Rental, Rental.id == RentalCharge.rental_id)
        .where(Payment.shift_id == shift.id)
        .order_by(Payment.received_at.desc(), Payment.id.desc())
    ).all()
    rental_refund_rows = session.scalars(
        select(RentalCancellation)
        .where(RentalCancellation.shift_id == shift.id)
        .order_by(RentalCancellation.created_at.desc(), RentalCancellation.id.desc())
    ).all()
    deposit_rows = session.scalars(
        select(RentalDepositMovement).where(RentalDepositMovement.shift_id == shift.id)
        .order_by(RentalDepositMovement.created_at.desc(), RentalDepositMovement.id.desc())
    ).all()
    credit_rows = session.scalars(
        select(MemberCreditMovement).where(
            MemberCreditMovement.shift_id == shift.id, MemberCreditMovement.kind == "deposit")
        .order_by(MemberCreditMovement.created_at.desc(), MemberCreditMovement.id.desc())
    ).all()

    order_descriptions: dict[UUID, str] = {}
    if payment_rows:
        for order_id, description in session.execute(
            select(OrderItem.order_id, OrderItem.description_snapshot)
            .where(OrderItem.order_id.in_({order.id for _, order in payment_rows}))
            .order_by(OrderItem.order_id, OrderItem.line_number)
        ):
            order_descriptions.setdefault(order_id, description)

    payments: list[dict[str, object]] = []
    confirmed_minor = 0
    cash_minor = 0
    pending_transfer_minor = 0
    methods: dict[str, dict[str, int | str]] = {}
    families: dict[str, dict[str, int | str]] = {}
    credited_orders = set(session.scalars(select(MemberCreditMovement.order_id).where(
        MemberCreditMovement.shift_id == shift.id, MemberCreditMovement.kind == "apply",
        MemberCreditMovement.order_id.is_not(None))))
    for payment, order in payment_rows:
        if payment.amount_minor == 0 and order.id in credited_orders:
            continue  # paid entirely from saldo a favor: reported from its ledger row
        description = order_descriptions.get(order.id) or "Membresía"
        payments.append({"id": payment.id, "description": description, "method": payment.method,
                         "status": payment.status, "amount_minor": payment.amount_minor,
                         "recorded_at": payment.received_at, "is_overtime": bool(order.is_overtime),
                         "family": "product" if order.order_kind == "product" else "membership"})
        if payment.status == "confirmed":
            confirmed_minor += payment.amount_minor
            family = "product" if order.order_kind == "product" else "membership"
            activity = families.setdefault(family, {"family": family, "count": 0, "amount_minor": 0})
            activity["count"] = int(activity["count"]) + 1
            activity["amount_minor"] = int(activity["amount_minor"]) + payment.amount_minor
            bucket = methods.setdefault(payment.method, {"method": payment.method, "count": 0, "amount_minor": 0})
            bucket["count"] = int(bucket["count"]) + 1
            bucket["amount_minor"] = int(bucket["amount_minor"]) + payment.amount_minor
            if payment.method == "cash":
                cash_minor += payment.amount_minor
        elif payment.method == "transfer":
            pending_transfer_minor += payment.amount_minor

    for debt, order_kind in debt_rows:
        cash_part = debt.amount_minor - debt.credit_minor  # the credit part is reported from its ledger row
        if cash_part == 0:
            continue
        is_product = order_kind == "product"
        family = "product" if is_product else "membership"
        description = "Abono de producto" if is_product else "Abono de membresía"
        payments.append({"id": debt.id, "description": description, "method": "cash",
                         "status": "confirmed", "amount_minor": cash_part,
                         "recorded_at": debt.created_at, "family": family})
        confirmed_minor += cash_part
        cash_minor += cash_part
        activity = families.setdefault(family, {"family": family, "count": 0, "amount_minor": 0})
        activity["count"] = int(activity["count"]) + 1
        activity["amount_minor"] = int(activity["amount_minor"]) + cash_part
        bucket = methods.setdefault("cash", {"method": "cash", "count": 0, "amount_minor": 0})
        bucket["count"] = int(bucket["count"]) + 1
        bucket["amount_minor"] = int(bucket["amount_minor"]) + cash_part

    for payment, rental in rental_rows:
        description = "Renta de guantes" if rental.kind == "glove" else "Renta de casillero"
        payments.append({"id": payment.id, "description": description, "method": payment.method,
                         "status": payment.status, "amount_minor": payment.amount_minor,
                         "recorded_at": payment.received_at, "family": "glove" if rental.kind == "glove" else "locker"})
        if payment.status == "confirmed":
            confirmed_minor += payment.amount_minor
            activity = families.setdefault("rental", {"family": "rental", "count": 0, "amount_minor": 0})
            activity["count"] = int(activity["count"]) + 1
            activity["amount_minor"] = int(activity["amount_minor"]) + payment.amount_minor
            bucket = methods.setdefault(payment.method, {"method": payment.method, "count": 0, "amount_minor": 0})
            bucket["count"] = int(bucket["count"]) + 1
            bucket["amount_minor"] = int(bucket["amount_minor"]) + payment.amount_minor
            if payment.method == "cash":
                cash_minor += payment.amount_minor
        elif payment.method == "transfer":
            pending_transfer_minor += payment.amount_minor

    for refund in rental_refund_rows:
        if refund.refund_amount_minor == 0:
            continue
        payments.append({"id": refund.id, "description": "Reembolso de renta", "method": refund.refund_method,
                         "status": "confirmed", "amount_minor": -refund.refund_amount_minor,
                         "recorded_at": refund.created_at, "family": "rental"})
        confirmed_minor -= refund.refund_amount_minor
        if refund.refund_method == "cash":
            cash_minor -= refund.refund_amount_minor
        activity = families.setdefault("rental", {"family": "rental", "count": 0, "amount_minor": 0})
        activity["count"] = int(activity["count"]) + 1
        activity["amount_minor"] = int(activity["amount_minor"]) - refund.refund_amount_minor
        bucket = methods.setdefault(refund.refund_method, {
            "method": refund.refund_method, "count": 0, "amount_minor": 0})
        bucket["count"] = int(bucket["count"]) + 1
        bucket["amount_minor"] = int(bucket["amount_minor"]) - refund.refund_amount_minor

    for movement in deposit_rows:
        if movement.kind == "refund" and movement.amount_minor == 0:
            continue
        signed = movement.amount_minor if movement.kind == "hold" else -movement.amount_minor
        payments.append({"id": movement.id,
                         "description": "Depósito de renta" if movement.kind == "hold" else "Devolución de depósito",
                         "method": "cash", "status": "confirmed", "amount_minor": signed,
                         "recorded_at": movement.created_at, "family": "rental"})
        confirmed_minor += signed
        cash_minor += signed
        activity = families.setdefault("rental", {"family": "rental", "count": 0, "amount_minor": 0})
        activity["count"] = int(activity["count"]) + 1
        activity["amount_minor"] = int(activity["amount_minor"]) + signed
        bucket = methods.setdefault("cash", {"method": "cash", "count": 0, "amount_minor": 0})
        bucket["count"] = int(bucket["count"]) + 1
        bucket["amount_minor"] = int(bucket["amount_minor"]) + signed

    # Credit applications are income paid from a member's saldo a favor: no cash moves, method "credit".
    apply_movements = session.scalars(
        select(MemberCreditMovement).where(
            MemberCreditMovement.shift_id == shift.id, MemberCreditMovement.kind == "apply")
        .order_by(MemberCreditMovement.created_at.desc(), MemberCreditMovement.id.desc())
    ).all()
    debt_order_kinds: dict[UUID, str] = {}
    apply_debt_ids = {movement.debt_id for movement in apply_movements if movement.debt_id is not None}
    if apply_debt_ids:
        debt_order_kinds = dict(session.execute(
            select(MembershipDebt.id, Order.order_kind)
            .join(Order, Order.id == MembershipDebt.order_id)
            .where(MembershipDebt.id.in_(apply_debt_ids))
        ).all())
    for movement in apply_movements:
        if movement.rental_charge_id is not None:
            continue  # rental credit is also a `credit` Payment row, reported with the rental payments
        movement_is_overtime = False
        if movement.debt_id is not None:
            if debt_order_kinds.get(movement.debt_id) == "product":
                family, description = "product", "Abono de producto"
            else:
                family, description = "membership", "Abono de membresía"
        elif movement.order_id is not None:
            order = session.get(Order, movement.order_id)
            movement_is_overtime = bool(order.is_overtime) if order is not None else False
            family = "product" if order.order_kind == "product" else "membership"
            description = session.scalar(
                select(OrderItem.description_snapshot).where(OrderItem.order_id == order.id)
                .order_by(OrderItem.line_number).limit(1)) or "Membresía"
        else:
            family, description = "rental", "Renta"
        payments.append({"id": movement.id, "description": f"{description} (saldo a favor)", "method": "credit",
                         "status": "confirmed", "amount_minor": movement.amount_minor,
                         "recorded_at": movement.created_at, "is_overtime": movement_is_overtime, "family": family})
        confirmed_minor += movement.amount_minor
        activity = families.setdefault(family, {"family": family, "count": 0, "amount_minor": 0})
        activity["count"] = int(activity["count"]) + 1
        activity["amount_minor"] = int(activity["amount_minor"]) + movement.amount_minor
        bucket = methods.setdefault("credit", {"method": "credit", "count": 0, "amount_minor": 0})
        bucket["count"] = int(bucket["count"]) + 1
        bucket["amount_minor"] = int(bucket["amount_minor"]) + movement.amount_minor

    # Credit deposits are cash held for the member (a liability, like rental deposits), not sales.
    for movement in credit_rows:
        payments.append({"id": movement.id, "description": "Saldo a favor recibido", "method": "cash",
                         "status": "confirmed", "amount_minor": movement.amount_minor,
                         "recorded_at": movement.created_at, "family": "credit"})
        confirmed_minor += movement.amount_minor
        cash_minor += movement.amount_minor
        activity = families.setdefault("credit", {"family": "credit", "count": 0, "amount_minor": 0})
        activity["count"] = int(activity["count"]) + 1
        activity["amount_minor"] = int(activity["amount_minor"]) + movement.amount_minor
        bucket = methods.setdefault("cash", {"method": "cash", "count": 0, "amount_minor": 0})
        bucket["count"] = int(bucket["count"]) + 1
        bucket["amount_minor"] = int(bucket["amount_minor"]) + movement.amount_minor

    payments.sort(key=lambda row: (row["recorded_at"], str(row["id"])), reverse=True)
    activities = list(families.values()) if confirmed_minor else []
    expense_amounts = list(session.scalars(select(Expense.amount_minor).where(Expense.shift_id == shift.id, Expense.voided_at.is_(None))))
    extra_amounts = list(session.scalars(select(ShiftCashContribution.amount_minor).where(ShiftCashContribution.shift_id == shift.id)))
    from app.db.models.sync import SyncAuditFlag
    flags_count = session.scalar(
        select(func.count(SyncAuditFlag.id)).where(
            SyncAuditFlag.shift_id == shift.id,
            SyncAuditFlag.resolved_at.is_(None),
        )
    ) or 0
    return {"shift_id": shift.id, "contingency_flags_count": flags_count, "confirmed_minor": confirmed_minor, "confirmed_cash_minor": cash_minor,
            "expense_minor": sum(expense_amounts), "expense_count": len(expense_amounts), "extra_minor": sum(extra_amounts),
            "pending_transfer_minor": pending_transfer_minor,
            "payment_methods": sorted(methods.values(), key=lambda item: str(item["method"])),
            "activities": activities, "payments": payments,
            "expected_cash_minor": (shift.expected_cash_at_close_minor if shift.status == "closed" and shift.expected_cash_at_close_minor is not None else expected_cash_for_shift(session, shift))}


def get_shift_by_id(
    session: Session,
    shift_id: UUID,
) -> Shift | None:
    """Retrieve a shift by ID."""
    stmt = select(Shift).where(Shift.id == shift_id).options(
        selectinload(Shift.inventory_review).joinedload(ShiftInventoryReview.snapshot),
        selectinload(Shift.inventory_review).selectinload(ShiftInventoryReview.observations),
    )
    return session.scalar(stmt)


def list_shifts_by_register(
    session: Session, *, register_id: UUID, offset: int = 0, limit: int = 50
) -> tuple[list[Shift], int]:
    """Return a bounded, newest-first history page for one cash register."""
    total = session.scalar(select(func.count()).select_from(Shift).where(Shift.cash_register_id == register_id)) or 0
    stmt = (
        select(Shift)
        .where(Shift.cash_register_id == register_id)
        .order_by(Shift.opened_at.desc(), Shift.id.desc())
        .offset(offset)
        .limit(limit)
        .options(
            selectinload(Shift.inventory_review).joinedload(ShiftInventoryReview.snapshot),
            selectinload(Shift.inventory_review).selectinload(ShiftInventoryReview.observations),
        )
    )
    return list(session.scalars(stmt).all()), total


def to_payment_terminal_dto(terminal: PaymentTerminal) -> PaymentTerminalDTO:
    """Convert PaymentTerminal model to PaymentTerminalDTO."""
    return PaymentTerminalDTO.model_validate(terminal)


def to_cash_register_dto(
    register: CashRegister,
    has_open_shift: bool = False,
    last_closed_shift_id: UUID | None = None,
    expected_opening_cash_minor: int | None = None,
) -> CashRegisterDTO:
    """Convert CashRegister model to CashRegisterDTO."""
    dto = CashRegisterDTO.model_validate(register)
    dto.has_open_shift = has_open_shift
    dto.last_closed_shift_id = str(last_closed_shift_id) if last_closed_shift_id is not None else None
    dto.expected_opening_cash_minor = expected_opening_cash_minor
    return dto


def to_shift_dto(shift: Shift, session: Session | None = None) -> ShiftDTO:
    """Convert Shift model to ShiftDTO."""
    expected_opening: int | None = None
    opening_diff: int | None = None
    if session is not None:
        expected_opening, opening_diff = expected_opening_cash_for_shift(session, shift)

    dto = ShiftDTO.model_validate({
        "id": shift.id,
        "cash_register_id": shift.cash_register_id,
        "opened_by": shift.opened_by,
        "closed_by": shift.closed_by,
        "opened_at": shift.opened_at,
        "closed_at": shift.closed_at,
        "status": shift.status,
        "opening_cash_minor": shift.opening_cash_minor,
        "denomination_counts": shift.denomination_counts,
        "closing_denomination_counts": shift.closing_denomination_counts,
        "expected_cash_at_close_minor": shift.expected_cash_at_close_minor,
        "current_expected_cash_minor": (
            expected_cash_for_shift(session, shift) if session is not None and shift.status == "open" else None
        ),
        "expected_opening_cash_minor": expected_opening,
        "opening_difference_minor": opening_diff,
        "counted_cash_minor": shift.counted_cash_minor,
        "difference_minor": shift.difference_minor,
        "notes": shift.closing_notes,
        "closing_notes": shift.closing_notes,
        "closing_draft": shift.closing_draft,
    })
    review = shift.inventory_review
    if review is not None:
        dto.inventory_review = ShiftInventoryReviewDTO.model_validate({
            "snapshot_id": review.snapshot_id,
            "confirmed_by": review.confirmed_by,
            "confirmed_at": review.confirmed_at,
            "mode": review.mode,
            "source_state": review.snapshot.source_state,
            "item_count": review.snapshot.item_count,
            "missing_count": review.snapshot.missing_count,
            "observations": [
                {
                    "product_id": observation.snapshot_item.product_id,
                    "code": observation.snapshot_item.code,
                    "name": observation.snapshot_item.name,
                    "unit": observation.snapshot_item.unit,
                    "physical_quantity": observation.physical_quantity,
                    "reason": observation.reason,
                    "expected_quantity": observation.snapshot_item.expected_quantity,
                    "initialized": observation.snapshot_item.initialized,
                }
                for observation in review.observations
            ],
        })
    return dto
