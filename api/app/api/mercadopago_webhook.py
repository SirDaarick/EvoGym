"""Public Mercado Pago notification transport: delegate to `app.payments.mercadopago_webhook`."""
from fastapi import APIRouter, Query, Request
from starlette.concurrency import run_in_threadpool

from app.payments import mercadopago_webhook

router = APIRouter(prefix="/api/v1/payments/mercadopago", tags=["payments"])


@router.post("/webhook")
async def receive(
    request: Request,
    data_id: str | None = Query(default=None, alias="data.id", max_length=64),
    topic: str | None = Query(default=None, alias="type", max_length=32),
) -> dict:
    return await run_in_threadpool(
        mercadopago_webhook.handle_notification, request.app.state.settings, request.app.state.session_factory,
        topic=topic, data_id=data_id, request_id=request.headers.get("x-request-id"),
        signature=request.headers.get("x-signature"))
