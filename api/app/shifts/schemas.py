"""DTOs and schemas for payment terminals, cash registers, and shifts."""
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_serializer, field_validator, model_validator

MAX_MINOR_UNITS = 2**63 - 1


def _serialize_datetime(value: datetime | str | None) -> str | None:
    if not isinstance(value, datetime):
        return value
    if value.tzinfo is None or value.utcoffset() is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


class PaymentTerminalDTO(BaseModel):
    """Payment terminal DTO."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    branch_id: str
    code: str
    name: str
    provider: str
    device_id: str
    mp_store_id: str | None = None
    mp_pos_id: str | None = None
    status: str
    created_at: datetime | str
    updated_at: datetime | str

    @field_validator("id", "branch_id", mode="before")
    @classmethod
    def _coerce_uuid(cls, value: object) -> str:
        return str(value)


class CreatePaymentTerminalDTO(BaseModel):
    """Payload to create a payment terminal."""

    branch_id: str = Field(..., description="UUID of the branch.")
    code: str = Field(..., min_length=1, max_length=32, description="Unique code within branch.")
    name: str = Field(..., min_length=1, max_length=160, description="Display name for terminal.")
    device_id: str = Field(..., min_length=1, max_length=64, description="Point serial or device ID.")
    provider: str = Field("mercado_pago", max_length=32, description="Payment provider identifier.")
    mp_store_id: str | None = Field(None, max_length=64, description="Mercado Pago store ID.")
    mp_pos_id: str | None = Field(None, max_length=64, description="Mercado Pago POS ID.")


class CashRegisterDTO(BaseModel):
    """Cash register DTO representation."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    branch_id: str
    code: str
    name: str
    default_terminal_id: str | None = None
    status: str
    has_open_shift: bool = False
    last_closed_shift_id: str | None = None
    expected_opening_cash_minor: int | None = None
    created_at: datetime | str
    updated_at: datetime | str

    @field_validator("id", "branch_id", mode="before")
    @classmethod
    def _coerce_uuid(cls, value: object) -> str:
        return str(value)

    @field_validator("default_terminal_id", "last_closed_shift_id", mode="before")
    @classmethod
    def _coerce_optional_uuid(cls, value: object) -> str | None:
        return str(value) if value is not None else None


class CreateCashRegisterDTO(BaseModel):
    """Payload to create a cash register."""

    branch_id: str = Field(..., description="UUID of the branch.")
    code: str = Field(..., min_length=1, max_length=32, description="Unique code within branch.")
    name: str = Field(..., min_length=1, max_length=160, description="Display name for cash register.")
    default_terminal_id: str | None = Field(None, description="Optional default payment terminal UUID.")


class ShiftDTO(BaseModel):
    """Shift DTO representation."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    cash_register_id: str
    opened_by: str
    closed_by: str | None = None
    opened_at: datetime | str
    closed_at: datetime | str | None = None
    status: str
    opening_cash_minor: int
    denomination_counts: list["ShiftDenominationCountDTO"] = Field(
        default_factory=list,
        description="Recorded physical denomination breakdown; empty means no breakdown was recorded, not a known capture method."
    )
    closing_denomination_counts: list["ShiftClosingDenominationCountDTO"] = Field(default_factory=list)
    inventory_review: "ShiftInventoryReviewDTO | None" = None
    expected_cash_at_close_minor: int | None = None
    current_expected_cash_minor: int | None = None
    expected_opening_cash_minor: int | None = None
    opening_difference_minor: int | None = None
    counted_cash_minor: int | None = None
    difference_minor: int | None = None
    notes: str | None = None
    closing_notes: str | None = None
    closing_draft: "ShiftCloseDraftDTO | None" = None

    @field_serializer("opened_at", "closed_at")
    def _serialize_timestamps(self, value: datetime | str | None) -> str | None:
        return _serialize_datetime(value)

    @field_validator("id", "cash_register_id", "opened_by", mode="before")
    @classmethod
    def _coerce_uuid(cls, value: object) -> str:
        return str(value)

    @field_validator("closed_by", mode="before")
    @classmethod
    def _coerce_optional_uuid(cls, value: object) -> str | None:
        return str(value) if value is not None else None


class OpenShiftDTO(BaseModel):
    """Payload to open a new operational shift."""

    cash_register_id: str = Field(..., description="UUID of the cash register to open.")
    opening_cash_minor: StrictInt | None = Field(
        None, ge=0, le=MAX_MINOR_UNITS,
        description="Explicit total for manual entry, or a compatibility total that must match denomination counts."
    )
    denomination_counts: list["ShiftDenominationCountDTO"] | None = Field(
        None, min_length=1, max_length=64,
        description="Physical bill and coin counts; omit only when opening_cash_minor is an explicitly entered total."
    )
    inventory_snapshot_id: UUID
    inventory_observations: list["ShiftInventoryObservationInputDTO"] = Field(default_factory=list, max_length=10000)
    notes: str | None = Field(None, max_length=500, description="Optional opening comment; required when opening cash differs from expected baseline.")
    opening_notes: str | None = Field(None, max_length=500, description="Alias for notes.")

    @field_validator("notes", "opening_notes")
    @classmethod
    def _normalize_opening_notes(cls, value: str | None) -> str | None:
        return value.strip() or None if value is not None else None

    @model_validator(mode="after")
    def _validate_opening_total(self) -> "OpenShiftDTO":
        if self.denomination_counts is None:
            if self.opening_cash_minor is None:
                raise ValueError("Opening cash total is required when denomination counts are omitted.")
        elif not self.denomination_counts:
            raise ValueError("Omit denomination_counts for a manual total; an empty count list is invalid.")
        total = 0
        seen: set[int] = set()
        for item in self.denomination_counts or []:
            if item.denomination_minor in seen:
                raise ValueError("Opening denomination counts cannot contain duplicates.")
            seen.add(item.denomination_minor)
            value = item.denomination_minor * item.quantity
            if value > MAX_MINOR_UNITS or total > MAX_MINOR_UNITS - value:
                raise ValueError("Opening denomination total exceeds signed 64-bit minor units.")
            total += value
        if self.denomination_counts is not None:
            if self.opening_cash_minor is not None and self.opening_cash_minor != total:
                raise ValueError("Opening cash total must match denomination counts.")
            self.opening_cash_minor = total
        seen_products: set[UUID] = set()
        for observation in self.inventory_observations:
            if observation.product_id in seen_products:
                raise ValueError("Inventory observations cannot contain duplicate products.")
            seen_products.add(observation.product_id)
        return self


class ShiftDenominationCountDTO(BaseModel):
    """One denomination and its counted quantity."""

    model_config = ConfigDict(from_attributes=True, extra="forbid")

    denomination_minor: StrictInt = Field(..., gt=0, le=MAX_MINOR_UNITS)
    quantity: StrictInt = Field(..., ge=0, le=MAX_MINOR_UNITS)


class ShiftClosingDenominationCountDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="forbid")

    denomination_minor: StrictInt = Field(..., gt=0, le=MAX_MINOR_UNITS)
    quantity: StrictInt = Field(..., ge=0, le=MAX_MINOR_UNITS)


class ShiftCloseDraftInputDTO(BaseModel):
    """Progressive cash-cut draft persisted while a shift stays open."""

    model_config = ConfigDict(extra="forbid")

    mode: Literal["denominations", "manual"] = "denominations"
    entry_mode: Literal["units", "amount"] = "units"
    denomination_counts: list[ShiftClosingDenominationCountDTO] = Field(
        default_factory=list, max_length=64
    )
    manual_total: str = Field("", max_length=32)
    closing_notes: str = Field("", max_length=500)

    @field_validator("manual_total")
    @classmethod
    def _normalize_manual_total(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def _validate_denominations(self) -> "ShiftCloseDraftInputDTO":
        seen: set[int] = set()
        for item in self.denomination_counts:
            if item.denomination_minor in seen:
                raise ValueError("Closing denomination counts cannot contain duplicates.")
            seen.add(item.denomination_minor)
        return self


class ShiftCloseDraftDTO(ShiftCloseDraftInputDTO):
    """Persisted progressive cash-cut draft returned with ShiftDTO."""

    model_config = ConfigDict(from_attributes=True, extra="forbid")

    updated_at: datetime | str | None = None

    @field_serializer("updated_at")
    def _serialize_updated_at(self, value: datetime | str | None) -> str | None:
        return _serialize_datetime(value)


class CloseShiftDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    denomination_counts: list[ShiftClosingDenominationCountDTO] | None = Field(None, min_length=1, max_length=64)
    counted_cash_minor: StrictInt | None = Field(None, ge=0, le=MAX_MINOR_UNITS)
    closing_notes: str | None = Field(None, max_length=500)
    notes: str | None = Field(None, max_length=500, description="Alias for closing_notes.")

    @field_validator("closing_notes", "notes")
    @classmethod
    def _normalize_closing_notes(cls, value: str | None) -> str | None:
        return value.strip() or None if value is not None else None

    @model_validator(mode="after")
    def _validate_counts(self) -> "CloseShiftDTO":
        if self.closing_notes is None and self.notes is not None:
            self.closing_notes = self.notes
        if (self.denomination_counts is None) == (self.counted_cash_minor is None):
            raise ValueError("Provide either denomination counts or an explicit counted cash total.")
        seen: set[int] = set()
        total = 0
        for item in self.denomination_counts or []:
            if item.denomination_minor in seen:
                raise ValueError("Closing denomination counts cannot contain duplicates.")
            seen.add(item.denomination_minor)
            amount = item.denomination_minor * item.quantity
            if amount > MAX_MINOR_UNITS or total > MAX_MINOR_UNITS - amount:
                raise ValueError("Closing denomination total exceeds signed 64-bit minor units.")
            total += amount
        if self.denomination_counts is not None:
            self.counted_cash_minor = total
        return self


class ShiftPageDTO(BaseModel):
    items: list[ShiftDTO]
    total: int
    offset: int
    limit: int


class ShiftSummaryPaymentDTO(BaseModel):
    id: str
    description: str
    method: str
    status: str
    amount_minor: int
    recorded_at: datetime | str
    is_overtime: bool = False
    family: str | None = None

    @field_serializer("recorded_at")
    def _serialize_recorded_at(self, value: datetime | str) -> str:
        return _serialize_datetime(value)

    @field_validator("id", mode="before")
    @classmethod
    def _coerce_id(cls, value: object) -> str:
        return str(value)


class ShiftSummaryDTO(BaseModel):
    shift_id: str
    confirmed_minor: int
    confirmed_cash_minor: int
    pending_transfer_minor: int
    payment_methods: list[dict[str, int | str]]
    activities: list[dict[str, int | str]]
    payments: list[ShiftSummaryPaymentDTO]
    expected_cash_minor: int
    expense_minor: int
    expense_count: int
    extra_minor: int
    contingency_flags_count: int = 0

    @field_validator("shift_id", mode="before")
    @classmethod
    def _coerce_shift_id(cls, value: object) -> str:
        return str(value)


class ShiftInventoryObservationInputDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")
    product_id: UUID
    physical_quantity: StrictInt = Field(..., ge=0, le=MAX_MINOR_UNITS)
    reason: str | None = Field(None, max_length=500)

    @field_validator("reason")
    @classmethod
    def _normalize_reason(cls, value: str | None) -> str | None:
        return value.strip() or None if value is not None else None


class ShiftInventoryObservationDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    product_id: UUID
    code: str
    name: str
    unit: str
    physical_quantity: int
    reason: str | None = None
    expected_quantity: int | None = None
    initialized: bool | None = None


class ShiftInventoryReviewDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    snapshot_id: UUID
    confirmed_by: UUID
    confirmed_at: datetime
    mode: str
    source_state: str
    item_count: int
    missing_count: int
    observations: list[ShiftInventoryObservationDTO] = Field(default_factory=list)

    @field_serializer("confirmed_at")
    def _serialize_confirmed_at(self, value: datetime) -> str:
        return _serialize_datetime(value)


ShiftDTO.model_rebuild()
OpenShiftDTO.model_rebuild()
