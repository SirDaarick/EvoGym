"""Terminal decisions on pending order transfers."""

from datetime import datetime, timezone
from hashlib import sha256
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import MembershipDebt, Order, Payment, PaymentReviewEvent
from app.sales.queries import CashSaleConflictError, CashSaleNotFoundError


def review_product_transfer(
    session: Session,
    *,
    order: Order,
    payment_id: UUID,
    actor_id: UUID,
    status: str,
    received_amount_minor: int | None,
    idempotency_key: str,
) -> Order:
    """Finalize a product transfer after its register and member have been locked."""
    if status not in {"confirmed", "rejected"}:
        raise ValueError("A product transfer review must confirm or reject the payment.")
    if not idempotency_key or len(idempotency_key) > 128:
        raise ValueError("Idempotency key must contain between 1 and 128 characters.")
    if received_amount_minor is not None and (
        status != "confirmed" or type(received_amount_minor) is not int or received_amount_minor <= 0
    ):
        raise ValueError("An explicit received amount requires confirmation and must be positive.")

    payment = session.scalar(
        select(Payment).where(Payment.id == payment_id, Payment.order_id == order.id, Payment.method == "transfer")
        .execution_options(populate_existing=True).with_for_update()
    )
    if payment is None:
        raise CashSaleNotFoundError("Product transfer payment not found.")
    fingerprint = sha256(f"{payment_id}\n{actor_id}\n{status}\n{received_amount_minor}".encode("ascii")).hexdigest()
    prior = session.scalar(select(PaymentReviewEvent).where(
        PaymentReviewEvent.payment_id == payment.id, PaymentReviewEvent.idempotency_key == idempotency_key,
    ))
    if prior is not None:
        if prior.request_fingerprint != fingerprint:
            raise CashSaleConflictError("Review idempotency key was already used for a different decision.")
        return order

    if payment.status not in {"under_review", "pending"}:
        raise CashSaleConflictError("Transfer payment cannot be reviewed from its current state.")
    declared = payment.amount_minor
    received = 0 if status == "rejected" else received_amount_minor if received_amount_minor is not None else declared
    if received > declared:
        raise ValueError("Received amount cannot exceed the declared transfer amount.")
    if received < declared:
        if session.scalar(select(MembershipDebt.id).where(MembershipDebt.order_id == order.id)) is None:
            # The only principal for this debt comes from the finalized transfer.
            session.add(MembershipDebt(order_id=order.id, member_id=order.member_id, initial_outstanding_minor=0))
        payment.declared_transfer_minor = declared
        payment.amount_minor = received
    session.add(PaymentReviewEvent(
        payment_id=payment.id, actor_id=actor_id, from_status=payment.status, to_status=status,
        idempotency_key=idempotency_key, request_fingerprint=fingerprint, created_at=datetime.now(timezone.utc),
    ))
    payment.status = status
    session.flush()
    return order
