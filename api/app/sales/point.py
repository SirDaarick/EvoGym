"""Mercado Pago Point terminal integration (Decision D08) - Port and Adapters."""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
import json
import re
from typing import Any, Protocol
import urllib.error
from urllib.parse import quote
import urllib.request
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

from app.settings import Settings


class PointPaymentIntentDTO(BaseModel):
    """Normalized DTO representing a payment intent on a Point terminal."""

    model_config = ConfigDict(extra="ignore")

    id: str
    device_id: str
    amount_minor: int
    status: str  # 'OPEN' | 'ON_TERMINAL' | 'PROCESSING' | 'PROCESSED' | 'CANCELED' | 'ABANDONED'
    authorization_code: str | None = None
    card_brand: str | None = None
    last_four_digits: str | None = None


class PointNotFound(ValueError):
    """The provider answered that the resource does not exist."""


class PointRejected(RuntimeError):
    """The provider refused the request, so nothing was charged. Any other failure leaves the outcome unknown."""


class PointTerminalClient(Protocol):
    """Port for Point terminal interactions."""

    def create_payment_intent(
        self, device_id: str, amount_minor: int, external_reference: str, idempotency_key: str | None = None
    ) -> PointPaymentIntentDTO:
        """Create a payment intent; repeating a call with the same key returns the first intent."""
        ...

    def get_payment_intent_status(
        self, device_id: str, payment_intent_id: str
    ) -> PointPaymentIntentDTO:
        """Retrieve the status and authorization details of a payment intent."""
        ...

    def cancel_payment_intent(
        self, device_id: str, payment_intent_id: str
    ) -> bool:
        """Cancel a pending payment intent on the device."""
        ...

    def get_account_info(self) -> dict[str, Any]:
        """Query authenticated user account info to verify access token validity."""
        ...

    def list_devices(self) -> list[dict[str, Any]]:
        """List Point terminals registered under the authenticated Mercado Pago account."""
        ...


class MockPointTerminalClient:
    """In-memory emulator of Mercado Pago Point terminal for dev and test environments."""

    def __init__(self, auto_process: bool = True) -> None:
        self._intents: dict[str, PointPaymentIntentDTO] = {}
        self._by_key: dict[str, str] = {}
        self.auto_process = auto_process

    def reset(self) -> None:
        """Clear all stored intents in the emulator."""
        self._intents.clear()
        self._by_key.clear()

    def create_payment_intent(
        self, device_id: str, amount_minor: int, external_reference: str, idempotency_key: str | None = None
    ) -> PointPaymentIntentDTO:
        if idempotency_key in self._by_key:
            return self._intents[self._by_key[idempotency_key]]
        intent_id = f"mock-intent-{uuid4().hex[:12]}"
        dto = PointPaymentIntentDTO(
            id=intent_id,
            device_id=device_id.strip(),
            amount_minor=amount_minor,
            status="ON_TERMINAL",
            authorization_code=None,
            card_brand=None,
            last_four_digits=None,
        )
        self._intents[intent_id] = dto
        if idempotency_key:
            self._by_key[idempotency_key] = intent_id
        return dto

    def get_payment_intent_status(
        self, device_id: str, payment_intent_id: str
    ) -> PointPaymentIntentDTO:
        dto = self._intents.get(payment_intent_id)
        if dto is None:
            raise ValueError(f"Payment intent {payment_intent_id} not found on mock terminal.")
        if dto.status == "ON_TERMINAL" and self.auto_process:
            # Simulate terminal payment authorization
            dto = PointPaymentIntentDTO(
                id=dto.id,
                device_id=dto.device_id,
                amount_minor=dto.amount_minor,
                status="PROCESSED",
                authorization_code="AUTH-841203",
                card_brand="VISA",
                last_four_digits="4242",
            )
            self._intents[payment_intent_id] = dto
        return dto

    def cancel_payment_intent(
        self, device_id: str, payment_intent_id: str
    ) -> bool:
        dto = self._intents.get(payment_intent_id)
        if dto is None:
            return False
        if dto.status != "PROCESSED":
            updated = PointPaymentIntentDTO(
                id=dto.id,
                device_id=dto.device_id,
                amount_minor=dto.amount_minor,
                status="CANCELED",
                authorization_code=None,
                card_brand=None,
                last_four_digits=None,
            )
            self._intents[payment_intent_id] = updated
            return True
        return False

    def get_account_info(self) -> dict[str, Any]:
        return {
            "id": 999999999,
            "nickname": "EVOGYM_MOCK_ACCOUNT",
            "email": "dev@evogym.internal",
            "site_id": "MLM",
        }

    def list_devices(self) -> list[dict[str, Any]]:
        return [
            {
                "id": "MOCK-POINT-DEVICE-01",
                "operating_mode": "PDV",
                "pos_id": 1001,
                "store_id": 2001,
                "external_pos_id": "caja-1",
            }
        ]


class MercadoPagoPointHttpClient:
    """Production adapter for Mercado Pago Point through the Orders API (`/v1/orders`, type `point`).

    The terminal must be in PDV operating mode. The port keeps "payment intent" naming; the
    provider identifier returned and polled here is the Mercado Pago order id.
    """

    # Orders give up on the terminal after this window, which bounds the reception polling loop.
    ORDER_EXPIRATION = "PT3M"

    def __init__(self, access_token: str, base_url: str = "https://api.mercadopago.com") -> None:
        self.access_token = access_token.strip()
        self.base_url = base_url.rstrip("/")

    def _headers(self, idempotency_key: str | None = None, **extra: str) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {self.access_token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            **extra,
        }
        if idempotency_key:
            headers["X-Idempotency-Key"] = idempotency_key
        return headers

    def _call(self, method: str, path: str, *, body: dict[str, Any] | None = None,
              headers: dict[str, str] | None = None) -> tuple[int, dict[str, Any]]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self.base_url}{path}", data=data,
                                     headers=headers or self._headers(), method=method)
        try:
            with urllib.request.urlopen(req, timeout=15.0) as resp:
                raw = resp.read()
                return resp.status, json.loads(raw.decode("utf-8")) if raw else {}
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")
            if exc.code == 404:
                raise PointNotFound(f"Mercado Pago resource not found: {path}") from exc
            # A conflict about the idempotency key says nothing about the first request; the other 4xx are refusals.
            refused = exc.code in (400, 401, 403, 422) or (exc.code == 409 and "idempotency" not in err_body.lower())
            raise (PointRejected if refused else RuntimeError)(
                f"Mercado Pago API error ({exc.code}): {err_body}") from exc

    @staticmethod
    def _external_reference(value: str) -> str:
        # Orders accept only letters, digits, '-' and '_' (max 64).
        return (re.sub(r"[^A-Za-z0-9_-]", "-", value) or "evogym")[:64]

    @staticmethod
    def _to_minor(amount: Any) -> int:
        return int((Decimal(str(amount or "0")) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))

    def _to_dto(self, order: dict[str, Any], device_id: str, fallback_id: str = "",
                fallback_amount_minor: int = 0) -> PointPaymentIntentDTO:
        payments = (order.get("transactions") or {}).get("payments") or [{}]
        payment = payments[0] or {}
        order_status = str(order.get("status") or "").lower()
        payment_status = str(payment.get("status") or "").lower()
        if order_status == "processed" and payment_status in ("", "processed"):
            status = "PROCESSED"
        elif order_status in ("canceled", "cancelled", "expired", "failed", "refunded"):
            status = "CANCELED"
        else:
            status = "ON_TERMINAL"
        method = payment.get("payment_method") or {}
        card = payment.get("card") or {}
        amount = payment.get("amount") if payment.get("amount") is not None else order.get("total_amount")
        brand = method.get("id")
        return PointPaymentIntentDTO(
            id=str(order.get("id") or fallback_id),
            device_id=device_id,
            amount_minor=self._to_minor(amount) if amount is not None else fallback_amount_minor,
            status=status,
            authorization_code=payment.get("authorization_code") or None,
            card_brand=str(brand).upper() if brand else None,
            last_four_digits=card.get("last_digits") or card.get("last_four_digits") or None,
        )

    def create_payment_intent(
        self, device_id: str, amount_minor: int, external_reference: str, idempotency_key: str | None = None
    ) -> PointPaymentIntentDTO:
        payload = {
            "type": "point",
            "external_reference": self._external_reference(external_reference),
            "expiration_time": self.ORDER_EXPIRATION,
            "transactions": {"payments": [{"amount": f"{Decimal(int(amount_minor)) / 100:.2f}"}]},
            "config": {"point": {"terminal_id": device_id, "print_on_terminal": "no_ticket"}},
            "description": "EvoGym",
        }
        # Without a caller key, use a fresh one: a retried cart reuses its external reference, which must not replay
        # a failed order. A lost reply is asked for once more with the same key, which cannot charge twice.
        headers = self._headers(idempotency_key or uuid4().hex)
        for last in (False, True):
            try:
                _status, order = self._call("POST", "/v1/orders", body=payload, headers=headers)
                if not order.get("id"):
                    raise RuntimeError("Mercado Pago returned an order without an id.")
                return self._to_dto(order, device_id, fallback_amount_minor=amount_minor)
            except (PointNotFound, PointRejected) as exc:
                if last:  # the first request may still have gone through
                    raise RuntimeError("Mercado Pago did not confirm the order.") from exc
                raise
            except Exception:
                if last:
                    raise
        raise AssertionError("unreachable")

    def get_payment_intent_status(
        self, device_id: str, payment_intent_id: str
    ) -> PointPaymentIntentDTO:
        _status, order = self._call("GET", f"/v1/orders/{quote(payment_intent_id, safe='')}")
        return self._to_dto(order, device_id, fallback_id=payment_intent_id)

    def cancel_payment_intent(
        self, device_id: str, payment_intent_id: str
    ) -> bool:
        """True when the cancellation was applied (200) or requested on the terminal (202)."""
        headers = self._headers(uuid4().hex, **{"x-allow-cancelable-status": "at_terminal"})
        try:
            status, _order = self._call("POST", f"/v1/orders/{quote(payment_intent_id, safe='')}/cancel", body={}, headers=headers)
        except ValueError:
            return False
        except RuntimeError as exc:
            if "(409)" in str(exc):  # already processed, expired or otherwise not cancelable
                return False
            raise
        return status in (200, 202)

    def get_account_info(self) -> dict[str, Any]:
        """Query authenticated user account info to verify access token validity."""
        return self._call("GET", "/users/me")[1]

    def list_devices(self) -> list[dict[str, Any]]:
        """List Point terminals registered under the authenticated Mercado Pago account."""
        data = self._call("GET", "/terminals/v1/list")[1]
        return (data.get("data") or {}).get("terminals", [])


_global_mock_client: MockPointTerminalClient | None = None


class PointTerminalUnavailable(RuntimeError):
    """Raised when no real Point terminal is configured and the mock is not allowed."""


def get_point_client(settings: Settings | None = None) -> PointTerminalClient:
    """Factory resolving the active Point terminal client.

    The in-memory mock is only returned in development/test environments; anywhere
    else (or without settings) a missing Mercado Pago configuration is an error.
    """
    global _global_mock_client
    if settings is not None and settings.mercado_pago_configured:
        token = settings.mercado_pago_access_token.get_secret_value()  # type: ignore[union-attr]
        return MercadoPagoPointHttpClient(access_token=token)
    if settings is None or not settings.point_mock_allowed:
        raise PointTerminalUnavailable("Point terminal is not configured.")
    if _global_mock_client is None:
        _global_mock_client = MockPointTerminalClient()
    return _global_mock_client


def get_mock_point_client() -> MockPointTerminalClient:
    """Helper for testing to inspect or mutate mock terminal state."""
    global _global_mock_client
    if _global_mock_client is None:
        _global_mock_client = MockPointTerminalClient()
    return _global_mock_client
