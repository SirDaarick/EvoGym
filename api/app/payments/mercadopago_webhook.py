"""Mercado Pago payment notifications for Checkout Pro links.

The notification body is never trusted: the `x-signature` HMAC is checked first, then the payment is
re-read from Mercado Pago. An approved payment becomes one idempotent owner notice in the outbox;
reception still confirms and records the renewal (no automatic membership change).
"""
import hashlib
import hmac
import re
from uuid import UUID

from sqlalchemy import select

from app.db.models import Member
from app.errors import HttpStatusError
from app.notifications.outbox import enqueue
from app.payments.checkout_pro import MercadoPagoCheckoutClient

_PAYMENT_ID = re.compile(r"^[0-9]{1,24}$")
_LINK_REF = re.compile(r"^(?:renew|debt)_([0-9a-f-]{36})_[0-9a-f]{8}$")


def signature_valid(secret: str, data_id: str, request_id: str | None, header: str | None) -> bool:
    """Mercado Pago manifest: `id:{data.id};request-id:{x-request-id};ts:{ts};`, HMAC-SHA256 hex in `v1`."""
    if not header or not request_id:
        return False
    parts = dict(item.split("=", 1) for item in header.split(",") if "=" in item)
    ts, v1 = parts.get("ts", "").strip(), parts.get("v1", "").strip().lower()
    if not ts or not v1:
        return False
    manifest = f"id:{data_id.lower()};request-id:{request_id};ts:{ts};"
    expected = hmac.new(secret.encode(), manifest.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, v1)


def _member_label(session, external_reference: str) -> str:
    match = _LINK_REF.match(external_reference or "")
    if not match:
        return "socio sin identificar"
    try:
        member = session.scalar(select(Member).where(Member.id == UUID(match.group(1))))
    except ValueError:
        return "socio sin identificar"
    return f"{member.full_name} (#{member.member_number})" if member else "socio sin identificar"


def handle_notification(settings, factory, *, topic: str | None, data_id: str | None,
                        request_id: str | None, signature: str | None, client=None) -> dict:
    if not settings.mercado_pago_configured or settings.mercado_pago_webhook_secret is None:
        raise HttpStatusError(503)
    if not data_id or not signature_valid(settings.mercado_pago_webhook_secret.get_secret_value(),
                                          data_id, request_id, signature):
        raise HttpStatusError(401)
    if topic != "payment" or not _PAYMENT_ID.match(data_id):
        return {"status": "ignored"}
    if factory is None:
        raise HttpStatusError(503)
    client = client or MercadoPagoCheckoutClient(settings.mercado_pago_access_token.get_secret_value())
    try:
        payment = client.get_payment(data_id)
    except RuntimeError as exc:
        raise HttpStatusError(502) from exc  # Mercado Pago retries the notification later.
    if payment.get("status") != "approved":
        return {"status": "ignored"}
    amount = payment.get("transaction_amount") or 0
    reference = str(payment.get("external_reference") or "")
    task = "abona el pago a su adeudo" if reference.startswith("debt_") else "registra la renovación"
    with factory.begin() as session:
        body = (f"Pago en línea aprobado en Mercado Pago (#{data_id}) por ${amount:,.2f} MXN de "
                f"{_member_label(session, reference)}. Confirma el pago y {task} en recepción.")
        enqueue(session, idempotency_key=f"mp-payment:{data_id}", channel="email", kind="online_payment_received",
                recipient="owner", body=body)
    return {"status": "recorded"}
