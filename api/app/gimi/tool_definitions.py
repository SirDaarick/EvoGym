"""Typed tool definitions and RBAC metadata for Gimi Assistant.

Provides strict Pydantic schemas for domain queries and commands, role-based
filtering for Jev router choice evaluation, and confirmation requirements.
"""
from datetime import date
from enum import Enum
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class GimiRole(str, Enum):
    MEMBER = "member"
    STAFF = "staff"
    OWNER = "owner"


class ToolKind(str, Enum):
    QUERY = "query"        # Safe, read-only lookup
    COMMAND = "command"    # State mutation, potential side-effects


# ---------------------------------------------------------------------------
# Parameter Schemas for Queries and Commands
# ---------------------------------------------------------------------------

class MemberSelfStatusParams(BaseModel):
    """Scoped automatically to the authenticated member session or verified phone."""
    model_config = ConfigDict(extra="forbid")


class GymFaqRulesParams(BaseModel):
    """Semantic question regarding gym schedules, tariffs, promotions, or regulations."""
    query: str = Field(min_length=2, max_length=500, description="User question or topic to search in regulations.")


class StaffMemberLookupParams(BaseModel):
    """Search for a specific member profile, debt, or access history."""
    query: str = Field(min_length=1, max_length=160, description="Member full name, phone number or member number.")


class StaffInventoryStockParams(BaseModel):
    """Query current on-hand stock and low stock warnings."""
    product_query: str | None = Field(default=None, max_length=100, description="Optional product name or code filter.")


class StaffLockerStatusParams(BaseModel):
    """Query locker occupancy, rental status, or assignments."""
    locker_number: int | None = Field(default=None, ge=1, le=200, description="Specific locker number or None for overview.")


class RecordCheckInParams(BaseModel):
    """Register attendance check-in for an arriving member."""
    member_identifier: str = Field(min_length=1, max_length=160, description="Member number, phone, or name.")


class RecordExpenseParams(BaseModel):
    """Register an operating cash expense from current shift drawer."""
    amount_minor: int = Field(gt=0, description="Amount in minor units (cents, e.g. 5000 = $50.00 MXN).")
    concept: str = Field(min_length=3, max_length=255, description="Description of the expense.")
    category: str = Field(
        default="general",
        pattern="^(consumibles|limpieza|mantenimiento_piso|mantenimiento_peso|mantenimiento_cardio|mantenimiento_box|servicios|general)$",
        description="Allowed business expense category.",
    )
    payee_name: str = Field(default="Sin especificar", min_length=2, max_length=160, description="Vendor or person paid.")
    payment_method: Literal["cash", "transfer", "card"] = Field(default="cash")


class RecordShrinkageParams(BaseModel):
    """Record damaged, expired or lost stock item (merma)."""
    product_name_or_code: str = Field(min_length=1, max_length=160, description="Product code or name.")
    quantity: int = Field(gt=0, description="Quantity to register as waste.")
    reason: str = Field(min_length=3, max_length=255, description="Explanation for the shrinkage.")


class RestockProductParams(BaseModel):
    """Add incoming inventory units to branch stock."""
    product_name_or_code: str = Field(min_length=1, max_length=160, description="Product code or name.")
    quantity: int = Field(gt=0, description="Quantity received.")
    reason: str = Field(default="Reabastecimiento regular", min_length=3, max_length=255)


class OwnerFinancialOverviewParams(BaseModel):
    """Query revenue, shifts, and cash reconciliation summary."""
    from_date: date | None = Field(default=None, description="Start date (inclusive, YYYY-MM-DD).")
    to_date: date | None = Field(default=None, description="End date (inclusive, YYYY-MM-DD).")


class OwnerAttendanceAnalyticsParams(BaseModel):
    """Query how many visits were registered in a period."""
    period: Literal["today", "yesterday", "7d", "30d"] = Field(default="today", description="Time window for attendance aggregation.")


class OwnerActiveAlertsParams(BaseModel):
    """Query operational alerts (shift discrepancies, debt thresholds, stock shortages)."""
    severity: Literal["all", "high", "critical"] = Field(default="all")


class ReportProblemParams(BaseModel):
    """Send a problem with the system to support."""
    description: str = Field(min_length=10, max_length=2000, description="What happened, in the person's words.")


class ExpiringMembersParams(BaseModel):
    """Members whose membership ends soon, or ended in the last month."""
    when: Literal["expiring", "expired"] = Field(default="expiring")
    days: int = Field(default=7, ge=1, le=60, description="Days ahead to look.")


class PricesParams(BaseModel):
    """Price of a membership plan or a product."""
    query: str | None = Field(default=None, max_length=160, description="Plan or product name; null for every plan.")


class HowToParams(BaseModel):
    """How to do something in the system."""
    query: str = Field(min_length=2, max_length=500)


class NoParams(BaseModel):
    """Takes no input."""


class TopProductsParams(BaseModel):
    """Best sellers in a period."""
    from_date: date | None = None
    to_date: date | None = None


class HumanSupportRequestParams(BaseModel):
    """Request escalation or transfer to a human receptionist / staff member."""
    reason: str | None = Field(default="Atención personalizada solicitada en recepción", max_length=255)


class GeneratePaymentLinkParams(BaseModel):
    """Generate a secure, single-use Mercado Pago payment link for renewal or debt."""
    purpose: Literal["renewal", "debt", "general"] = Field(default="renewal", description="Purpose of payment.")
    plan_code: str | None = Field(default=None, max_length=50, description="Specific plan code.")


class OwnerMembersSummaryParams(BaseModel):
    """Query overall gym membership numbers: active, expired, retention and member base count."""
    status_filter: Literal["all", "active", "expired", "inactive"] = Field(default="all", description="Optional status filter.")



# ---------------------------------------------------------------------------
# Tool Definition Metadata
# ---------------------------------------------------------------------------

class ToolDefinition(BaseModel):
    name: str
    description: str
    kind: ToolKind
    allowed_roles: set[GimiRole]
    requires_confirmation: bool
    params_schema: type[BaseModel] | None = None


# ---------------------------------------------------------------------------
# Central Tool Registry
# ---------------------------------------------------------------------------

ALL_TOOLS: list[ToolDefinition] = [
    # --- MEMBER TOOLS ---
    ToolDefinition(
        name="member_membership_status",
        description="Consultar vigencia de membresía, fecha de corte y estatus de renovación del socio.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.MEMBER},
        requires_confirmation=False,
        params_schema=MemberSelfStatusParams,
    ),
    ToolDefinition(
        name="member_pending_balance",
        description="Consultar adeudos pendientes, transferencias por validar y saldo a favor del socio.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.MEMBER},
        requires_confirmation=False,
        params_schema=MemberSelfStatusParams,
    ),
    ToolDefinition(
        name="member_locker_status",
        description="Consultar asignación de casillero propio, fecha de vigencia de renta y número de locker.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.MEMBER},
        requires_confirmation=False,
        params_schema=MemberSelfStatusParams,
    ),
    ToolDefinition(
        name="gym_faq_and_rules",
        description="Responder dudas generales del gimnasio: precios, planes, promociones, horarios de clases y reglamento interno.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.MEMBER, GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=GymFaqRulesParams,
    ),
    ToolDefinition(
        name="member_request_human_support",
        description="Transferir la conversación a recepción para hablar con una persona del staff ante dudas complejas o quejas.",
        kind=ToolKind.COMMAND,
        allowed_roles={GimiRole.MEMBER},
        requires_confirmation=False,
        params_schema=HumanSupportRequestParams,
    ),
    ToolDefinition(
        name="member_generate_payment_link",
        description="Generar un link de pago seguro y único de Mercado Pago (Checkout Pro) para renovar membresía o pagar adeudos.",
        kind=ToolKind.COMMAND,
        allowed_roles={GimiRole.MEMBER},
        requires_confirmation=False,
        params_schema=GeneratePaymentLinkParams,
    ),

    ToolDefinition(
        name="gym_prices",
        description="Precio vigente de una membresía, una visita o un producto.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.MEMBER, GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=PricesParams,
    ),

    # --- STAFF TOOLS ---
    ToolDefinition(
        name="app_how_to",
        description="Explicar paso a paso cómo hacer algo en el sistema (abrir turno, cobrar, rentar, devolver).",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=HowToParams,
    ),
    ToolDefinition(
        name="staff_expiring_members",
        description="Lista de socios cuya membresía está por vencer o venció hace poco.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=ExpiringMembersParams,
    ),
    ToolDefinition(
        name="staff_debtors",
        description="Lista de socios que deben dinero y cuánto debe cada uno.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=NoParams,
    ),
    ToolDefinition(
        name="staff_lookup_member",
        description="Buscar el expediente de un socio por nombre, teléfono o número para ver su estatus, deudas y notas.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=StaffMemberLookupParams,
    ),
    ToolDefinition(
        name="staff_inventory_stock",
        description="Consultar existencias de productos en piso, bebidas, suplementos y advertencias de stock bajo.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=StaffInventoryStockParams,
    ),
    ToolDefinition(
        name="staff_locker_overview",
        description="Consultar casilleros disponibles, asignados y casilleros por vencer.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=StaffLockerStatusParams,
    ),
    ToolDefinition(
        name="staff_record_checkin",
        description="Registrar la entrada / acceso de asistencia de un socio en recepción.",
        kind=ToolKind.COMMAND,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=True,   # An entry cannot be undone and names repeat: Draft & Confirm
        params_schema=RecordCheckInParams,
    ),
    ToolDefinition(
        name="staff_record_expense",
        description="Registrar una salida de efectivo de caja por gastos de operación (limpieza, insumos, mantenimiento).",
        kind=ToolKind.COMMAND,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=True,   # Financial action: Draft & Confirm
        params_schema=RecordExpenseParams,
    ),
    ToolDefinition(
        name="staff_record_shrinkage",
        description="Registrar merma o pérdida de inventario por producto dañado, abierto o caducado.",
        kind=ToolKind.COMMAND,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=True,   # Stock impact: Draft & Confirm
        params_schema=RecordShrinkageParams,
    ),
    ToolDefinition(
        name="staff_restock_product",
        description="Registrar entrada de mercancía o reabastecimiento de productos al inventario.",
        kind=ToolKind.COMMAND,
        allowed_roles={GimiRole.STAFF, GimiRole.OWNER},
        requires_confirmation=True,   # Stock impact: Draft & Confirm
        params_schema=RestockProductParams,
    ),

    # --- OWNER TOOLS ---
    ToolDefinition(
        name="owner_top_products",
        description="Productos más vendidos en un periodo.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=TopProductsParams,
    ),
    ToolDefinition(
        name="owner_members_summary",
        description="Consultar estadísticas y métricas generales de socios: total de socios registrados, activos, vencidos, inactivos y retención.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.OWNER, GimiRole.STAFF},
        requires_confirmation=False,
        params_schema=OwnerMembersSummaryParams,
    ),
    ToolDefinition(
        name="owner_financial_overview",
        description="Consultar el resumen ejecutivo del negocio: ingresos confirmados por método, cobros de mostrador y nómina.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=OwnerFinancialOverviewParams,
    ),
    ToolDefinition(
        name="owner_attendance_analytics",
        description="Consultar visitas registradas hoy, en los últimos 7 días o en los últimos 30 días. No hay registro de salidas: no informa cuántas personas hay ahora.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=OwnerAttendanceAnalyticsParams,
    ),
    ToolDefinition(
        name="owner_active_alerts",
        description="Consultar alertas operativas abiertas, discrepancias de cortes de caja o socios en riesgo.",
        kind=ToolKind.QUERY,
        allowed_roles={GimiRole.OWNER},
        requires_confirmation=False,
        params_schema=OwnerActiveAlertsParams,
    ),
    ToolDefinition(
        name="report_problem",
        description="Enviar a soporte un reporte de algo que falla en el sistema.",
        kind=ToolKind.COMMAND,
        allowed_roles={GimiRole.OWNER, GimiRole.STAFF},
        requires_confirmation=True,
        params_schema=ReportProblemParams,
    ),
]

TOOL_REGISTRY: dict[str, ToolDefinition] = {t.name: t for t in ALL_TOOLS}


# ---------------------------------------------------------------------------
# Router & RBAC Helpers
# ---------------------------------------------------------------------------

def get_tools_for_role(role: GimiRole) -> list[ToolDefinition]:
    """Return all tools accessible by the specified role."""
    return [t for t in ALL_TOOLS if role in t.allowed_roles]


def get_jev_choices_for_role(role: GimiRole) -> list[dict[str, str]]:
    """Format allowed tools as categorical choices for Jev Decision Model.

    Returns a list of options with exact tool keys and concise operational
    descriptions for Jev's System 1 calibrated classification.
    """
    tools = get_tools_for_role(role)
    choices = [
        {"value": t.name, "description": t.description}
        for t in tools
    ]
    # Always include a fallback option when the user intent is not a tool call
    choices.append({
        "value": "unrecognized_intent",
        "description": "El mensaje no corresponde a ninguna acción o consulta de gimnasio conocida.",
    })
    return choices


def validate_tool_params(tool_name: str, raw_params: dict) -> BaseModel:
    """Validate raw extracted parameters against the tool's registered Pydantic schema."""
    tool = TOOL_REGISTRY.get(tool_name)
    if not tool:
        raise ValueError(f"Unknown tool: '{tool_name}'")
    if not tool.params_schema:
        return BaseModel()
    return tool.params_schema.model_validate(raw_params)
