"""Assistant tools for reception and the owner.

Reads reuse the queries behind the screens, so an answer always matches what the person sees there. Every write has a
`draft_*` (validates and explains what will be saved) and an `apply_*` that goes through the same service as the screen.
"""
from collections import defaultdict
from contextlib import nullcontext
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from types import SimpleNamespace
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select

from app.db.models import (
    Branch, CashRegister, Expense, Member, MemberCheckIn, MembershipPeriod, Rental, RentalAsset, Shift,
)
from app.db.models.catalog import Plan, PlanVersion
from app.errors import HttpStatusError, PublicDomainError
from app.expenses.schemas import BusinessExpenseInput, ExpenseInput
from app.expenses.service import add_business_expense, add_shift_movement
from app.finance import queries as fq
from app.finance.overview import owner_overview
from app.gimi.guide import guide_for
from app.gimi.text import day_label, fold, money, words
from app.gimi.tool_definitions import GimiRole
from app.inventory import queries as iq
from app.members.queries import get_member_pending_balance_minor, list_members
from app.memberships.eligibility import MembershipAccessStatus, evaluate_membership_access
from app.memberships.service import _open_branch, apply_member_check_in
from app.observability.developer import create_report
from app.rentals.service import require_receptionist
from app.shifts.queries import expected_cash_for_shift

LOW_STOCK = 5  # same limit as the owner dashboard
_STATUS = {"active": "activa", "expired": "vencida", "inactive": "inactiva", "suspended": "suspendida", "pending": "pendiente"}
CATEGORIES = {
    "consumibles": "Consumibles", "limpieza": "Limpieza", "mantenimiento_piso": "Mantenimiento de piso",
    "mantenimiento_peso": "Mantenimiento de peso", "mantenimiento_cardio": "Mantenimiento de cardio",
    "mantenimiento_box": "Mantenimiento de box", "servicios": "Servicios", "general": "General",
}
_METHODS = {"cash": "Efectivo", "card": "Tarjeta", "transfer": "Transferencia"}


class Refusal(Exception):
    """The request cannot be done; the message is written for the person."""


class MissingDetail(Exception):
    """One more detail is needed; `field` is dropped from the draft so the next message can fill it."""

    def __init__(self, text: str, field_name: str) -> None:
        super().__init__(text)
        self.field_name = field_name


@dataclass
class Answer:
    text: str
    data: dict[str, Any] = field(default_factory=dict)


@dataclass
class Draft:
    text: str
    params: dict[str, Any]
    details: list[tuple[str, str]]


# --- shared --------------------------------------------------------------------------------------

def branch_of(session, actor, *, writing: bool = False) -> Branch:
    if actor.branch_id is not None:
        branch = session.get(Branch, actor.branch_id)
        if branch is None or not branch.is_active:
            raise Refusal("Tu sucursal no está activa. Avisa al administrador.")
        return branch
    branches = fq.active_branches(session)
    if not branches:
        raise Refusal("Todavía no hay una sucursal activa.")
    if writing and len(branches) > 1:
        raise Refusal("Tienes varias sucursales. Para no equivocarnos, haz este registro desde la pantalla de la sucursal.")
    return branches[0]


def today_at(branch: Branch) -> date:
    return datetime.now(ZoneInfo(branch.timezone or "America/Mexico_City")).date()


def _principal(actor):
    if actor.staff_user_id is None:
        raise Refusal("No pude confirmar quién eres. Vuelve a iniciar sesión.")
    return SimpleNamespace(staff_id=actor.staff_user_id, is_admin=actor.role == GimiRole.OWNER, branch_id=actor.branch_id)


def _finance_principal(actor, *, admin: bool):
    return SimpleNamespace(staff_id=_principal(actor).staff_id, organization_admin=admin, branch_id=None if admin else actor.branch_id)


def _writer(session, actor):
    """Branch and principal for a write; reception also needs its role in that branch."""
    principal = _principal(actor)
    branch = branch_of(session, actor, writing=True)
    try:
        require_receptionist(session, branch.id, principal)
    except HttpStatusError:
        raise Refusal("No tienes permiso para registrar esto en la sucursal.") from None
    return branch, principal


def _lines(items: list[str]) -> str:
    return "\n".join(f"• {item}" for item in items)


# --- members -------------------------------------------------------------------------------------

def find_members(session, text: str, branch: Branch, limit: int = 6) -> list[Member]:
    text = text.strip().lstrip("#")
    zone = branch.timezone or "America/Mexico_City"
    if len(text) < 1:
        return []
    found = list_members(session, search=text, limit=limit, branch_timezone=zone).items
    exact = [m for m in found if m.member_number.lower() == text.lower() or fold(m.full_name) == fold(text)]
    if exact:
        return exact
    if found:
        return found
    # Accents and word order: "jose perez" must find "José Luis Pérez".
    # shortcut: reads every name of the gym, add a search column if it passes ~20,000 members.
    wanted = [w for w in words(text) if len(w) > 2 or w.isdigit()]
    if not wanted:
        return []
    matches = [name for (name,) in session.execute(select(Member.full_name))
               if all(any(part.startswith(w) for part in words(name)) for w in wanted)][:limit]
    result = {}
    for name in matches:
        for member in list_members(session, search=name, limit=limit, branch_timezone=zone).items:
            result[member.id] = member
    return list(result.values())[:limit]


def _membership_text(member, today: date) -> str:
    ends = member.membership_ends_on
    if ends is None:
        return "sin membresía registrada"
    status = _STATUS.get(member.membership_status, "sin datos")
    return f"membresía {status}, {'vence' if ends > today else 'venció'} el {day_label(ends, today)}"


def _one_member(session, text: str, branch: Branch) -> Member:
    found = find_members(session, text, branch)
    if not found:
        raise MissingDetail(f"No encontré a «{text}». Dime el nombre completo, el teléfono o el número de socio.", "member_identifier")
    if len(found) > 1:
        names = _lines([f"{m.full_name} (socio {m.member_number})" for m in found[:5]])
        raise MissingDetail(f"Hay varias personas que coinciden:\n{names}\n¿Cuál es su número de socio?", "member_identifier")
    return found[0]


def lookup_member(session, actor, params) -> Answer:
    branch = branch_of(session, actor)
    today = today_at(branch)
    found = find_members(session, params.query, branch)
    if not found:
        return Answer(f"No encontré a «{params.query}». Prueba con el nombre completo, el teléfono o el número de socio.", {"found": 0})
    data = {"found": len(found), "members": [{"name": m.full_name, "number": m.member_number,
            "status": m.membership_status, "ends_on": m.membership_ends_on} for m in found]}
    if len(found) > 1:
        return Answer("Encontré estas personas:\n" + _lines([
            f"{m.full_name} (socio {m.member_number}): {_membership_text(m, today)}" for m in found[:5]]), data)
    member = found[0]
    facts = [_membership_text(member, today).capitalize()]
    debt = get_member_pending_balance_minor(session, member.id)
    facts.append(f"Debe {money(debt)}" if debt else "Sin adeudos de membresía")
    facts.append(f"Teléfono: {member.phone}" if member.phone else "Sin teléfono registrado")
    last = session.scalar(select(func.max(MemberCheckIn.occurred_at)).where(MemberCheckIn.member_id == member.id))
    if last is not None:
        local = _utc(last).astimezone(ZoneInfo(branch.timezone))
        facts.append(f"Última entrada: {day_label(local.date(), today)} a las {local:%H:%M}")
    lockers = session.scalars(select(RentalAsset.locker_number).join(Rental, Rental.asset_id == RentalAsset.id).where(
        Rental.member_id == member.id, Rental.status == "active", RentalAsset.kind == "locker")).all()
    if lockers:
        facts.append("Casillero: " + ", ".join(str(n) for n in lockers))
    return Answer(f"**{member.full_name}** (socio {member.member_number})\n" + _lines(facts), data)


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def expiring_members(session, actor, params) -> Answer:
    branch = branch_of(session, actor)
    today = today_at(branch)
    expired = params.when == "expired"
    rows = list_members(session, membership_status="expired" if expired else "active", sort_by="membership_ends_on",
                        sort_dir="desc" if expired else "asc", limit=100, branch_timezone=branch.timezone).items
    if expired:
        chosen, label = [m for m in rows if m.membership_ends_on], "vencieron en el último mes"
    else:
        limit = today + timedelta(days=params.days)
        chosen = [m for m in rows if m.membership_ends_on and m.membership_ends_on <= limit]
        label = "vencen mañana" if params.days == 1 else f"vencen en los próximos {params.days} días"
    if not chosen:
        return Answer(f"No hay membresías que {'hayan vencido en el último mes' if expired else label.replace('vencen', 'venzan')}.", {"count": 0})
    listed = _lines([f"{m.full_name} (socio {m.member_number}): {day_label(m.membership_ends_on, today)}"
                     + (f", tel. {m.phone}" if m.phone else "") for m in chosen[:10]])
    more = f"\nY {len(chosen) - 10} más. La lista completa está en Socios." if len(chosen) > 10 else ""
    total = "100 o más" if len(chosen) == 100 else str(len(chosen))
    return Answer(f"Membresías que {label}: {total}.\n{listed}{more}", {"count": len(chosen)})


def debtors(session, actor, _params) -> Answer:
    branch = branch_of(session, actor)
    owed, people = defaultdict(int), {}
    for debt, _order, member, paid in fq.open_debts(session, [branch.id]):
        owed[member.id] += debt.principal_minor - paid
        people[member.id] = member
    if not owed:
        return Answer("Nadie debe pagos de membresía.", {"count": 0, "total_minor": 0})
    ranked = sorted(owed.items(), key=lambda item: -item[1])
    listed = _lines([f"{people[mid].full_name} (socio {people[mid].member_number}): {money(amount)}" for mid, amount in ranked[:10]])
    more = f"\nY {len(ranked) - 10} más." if len(ranked) > 10 else ""
    total = sum(owed.values())
    return Answer(f"{len(ranked)} {'socio debe' if len(ranked) == 1 else 'socios deben'} {money(total)} en total.\n{listed}{more}",
                  {"count": len(ranked), "total_minor": total})


def members_summary(session, actor, _params) -> Answer:
    if actor.role == GimiRole.OWNER:
        m = overview(session, actor)["members"]
        return Answer(
            f"Hay {m['active_members']} socios con membresía vigente de {m['total_members']} que han comprado una ({m['active_percent']:g}%).\n"
            + _lines([f"Por vencer en 7 días: {m['expiring_soon_count']}", f"Con la membresía vencida: {m['expired_count']}",
                      f"Con adeudo: {m['debtors_count']} ({money(m['debt_minor'])})"]),
            {"active": m["active_members"], "total": m["total_members"], "expired": m["expired_count"]})
    branch = branch_of(session, actor)
    count = {status: list_members(session, membership_status=status, limit=1, branch_timezone=branch.timezone).total
             for status in ("active", "expired", "inactive")}
    return Answer(f"Socios activos: {count['active']}. Vencidos en el último mes: {count['expired']}. Inactivos: {count['inactive']}.", count)


# --- check-in ------------------------------------------------------------------------------------

_DENIED = {
    MembershipAccessStatus.EXPIRED: "su membresía ya venció. Renuévala en Socios para que pueda entrar.",
    MembershipAccessStatus.NOT_YET_VALID: "su membresía todavía no empieza.",
    MembershipAccessStatus.WRONG_BRANCH: "su membresía es de otra sucursal.",
    MembershipAccessStatus.BLOCKED_MISSING_FUNDS: "su acceso está bloqueado por un pago pendiente. Revisa sus pagos en Socios.",
}


def _entry_period(session, member, branch, today):
    """The period that allows entry today, else the latest one so its denial can be explained."""
    periods = session.scalars(select(MembershipPeriod).where(MembershipPeriod.member_id == member.id)
                              .order_by(MembershipPeriod.ends_on.desc())).all()
    if not periods:
        raise Refusal(f"{member.full_name} no tiene membresía. Véndele una en Socios para registrar su entrada.")
    checked = [(period, evaluate_membership_access(session, period.id, today, branch.id)) for period in periods[:5]]
    allowed = next((item for item in checked if item[1].allowed), None)
    if allowed is None:
        raise Refusal(f"{member.full_name} no puede entrar: {_DENIED.get(checked[0][1].status, 'su membresía no está activa.')}")
    return allowed[0]


def draft_checkin(session, actor, params) -> Draft:
    branch, _ = _writer(session, actor)
    today = today_at(branch)
    member = _one_member(session, params.member_identifier, branch)
    period = _entry_period(session, member, branch, today)
    debt = get_member_pending_balance_minor(session, member.id)
    details = [("Socio", f"{member.full_name} ({member.member_number})"), ("Membresía", f"Vence el {day_label(period.ends_on, today)}")]
    if debt:
        details.append(("Adeudo", money(debt)))
    last = session.scalar(select(func.max(MemberCheckIn.occurred_at)).where(MemberCheckIn.member_id == member.id))
    if last is not None and (local := _utc(last).astimezone(ZoneInfo(branch.timezone))).date() == today:
        details.append(("Ya entró hoy", f"a las {local:%H:%M}"))
    text = f"¿Registro la entrada de {member.full_name}?" + (f" Debe {money(debt)}." if debt else "")
    return Draft(text, {"member_identifier": member.member_number, "_accept_debt": bool(debt)}, details)


def apply_checkin(session, actor, params, meta) -> Answer:
    branch, principal = _writer(session, actor)
    member = _one_member(session, params.member_identifier, branch)
    period = _entry_period(session, member, branch, today_at(branch))
    accept_debt = meta.get("_accept_debt") is True
    try:
        _open_branch(session, principal, branch.id)
        apply_member_check_in(
            session, branch_id=branch.id, period_id=period.id, actor_id=principal.staff_id,
            occurred_at=datetime.now(timezone.utc), idempotency_key=meta["key"],
            request_fingerprint=sha256(f"{branch.id}\n{period.id}\n{principal.staff_id}\n{accept_debt}".encode()).hexdigest(),
            confirm_outstanding_balance=accept_debt)
    except PublicDomainError as exc:
        if exc.code == "debt_confirmation_required":
            raise Refusal(f"{member.full_name} tiene un adeudo. Pídeme de nuevo registrar su entrada para revisarlo.") from None
        raise Refusal(f"{member.full_name} no puede entrar con su membresía actual. Revísala en Socios.") from None
    return Answer(f"Listo, registré la entrada de {member.full_name}.", {"member_number": member.member_number})


# --- money ---------------------------------------------------------------------------------------

def _drawer(session, branch, principal):
    """The open shift and its drawer; with several open it must be the reception person's own."""
    rows = session.execute(select(Shift, CashRegister).join(CashRegister, CashRegister.id == Shift.cash_register_id).where(
        CashRegister.branch_id == branch.id, Shift.status == "open")).all()
    own = [row for row in rows if row[0].opened_by == principal.staff_id]
    if not rows:
        raise Refusal("No hay un turno abierto. Ábrelo en Turno y vuelve a pedírmelo.")
    if len(rows) > 1 and len(own) != 1:
        raise Refusal("Hay varias cajas abiertas. Registra el gasto desde Inicio, en el botón Gasto.")
    return (own or rows)[0]


def draft_expense(session, actor, params) -> Draft:
    branch, principal = _writer(session, actor)
    method = "cash" if actor.role == GimiRole.STAFF else params.payment_method
    where, notice = "Gasto del negocio, no sale de la caja del turno", ""
    if actor.role == GimiRole.STAFF:
        shift, register = _drawer(session, branch, principal)
        where, cash = f"Sale de la caja {register.name}", expected_cash_for_shift(session, shift)
        if params.amount_minor > cash:
            notice = f" Ojo: según el sistema la caja tiene {money(cash)}."
    values = {**params.model_dump(), "payment_method": method}
    return Draft(f"¿Guardo este gasto de {money(params.amount_minor)}?{notice}", values, [
        ("Monto", money(params.amount_minor)), ("Concepto", params.concept), ("Categoría", CATEGORIES[params.category]),
        ("Pagado a", params.payee_name), ("Forma de pago", _METHODS[method]), ("Registro", where)])


def apply_expense(session, actor, params, meta) -> Answer:
    branch, principal = _writer(session, actor)
    values = params.model_dump(exclude={"payment_method"})
    try:
        if actor.role == GimiRole.STAFF:
            row = add_shift_movement(session, None, _drawer(session, branch, principal)[1].id, principal,
                                     ExpenseInput(**values), meta["key"], Expense)
        else:
            row = add_business_expense(session, None, _finance_principal(actor, admin=True),
                                       BusinessExpenseInput(**values, branch_id=branch.id, payment_method=params.payment_method), meta["key"])
    except HttpStatusError as exc:
        if exc.status == 403:
            raise Refusal("No tienes permiso para registrar gastos en esta sucursal.") from None
        raise Refusal("No pude guardar el gasto. Revisa que el turno siga abierto.") from None
    return Answer(f"Listo, guardé el gasto de {money(row.amount_minor)} por {row.concept}.",
                  {"expense_id": str(row.id), "amount_minor": row.amount_minor})


# --- inventory -----------------------------------------------------------------------------------

_PRODUCT_FILLERS = frozenset("de del la el los las un una con para por".split())


def stock_rows(session, branch) -> list[dict]:
    items, offset = [], 0
    while True:
        rows, total = iq.list_branch_stock(session, branch_id=branch.id, offset=offset, limit=100)
        for product, initial, added, wasted, sold in rows:
            if product.is_active:
                stock = None if initial is None else int(initial.quantity) + int(added) - int(wasted) - int(sold)
                items.append({"id": product.id, "code": product.code, "name": product.name, "price_minor": product.price_minor, "stock": stock})
        offset += 100
        if offset >= total:
            return items


def match_products(items: list[dict], text: str) -> list[dict]:
    wanted = [w for w in words(text) if w not in _PRODUCT_FILLERS]
    if not wanted:
        return []
    exact = [i for i in items if fold(text.strip()) in (fold(i["name"]), fold(i["code"]))]
    return exact or [i for i in items if all(any(part.startswith(w) for part in words(f"{i['name']} {i['code']}")) for w in wanted)]


def _one_product(session, branch, text: str) -> dict:
    found = match_products(stock_rows(session, branch), text)
    if not found:
        raise MissingDetail(f"No encontré «{text}» en el inventario. ¿Cómo se llama el producto?", "product_name_or_code")
    if len(found) > 1:
        raise MissingDetail("Hay varios productos que coinciden:\n" + _lines([i["name"] for i in found[:6]]) + "\n¿Cuál es?", "product_name_or_code")
    return found[0]


def _stock_text(item: dict) -> str:
    if item["stock"] is None:
        return f"{item['name']}: sin conteo inicial, se vende en {money(item['price_minor'])}"
    return f"{item['name']}: {item['stock']} disponibles, se vende en {money(item['price_minor'])}"


def inventory(session, actor, params) -> Answer:
    branch = branch_of(session, actor)
    items = stock_rows(session, branch)
    if params.product_query:
        found = match_products(items, params.product_query)
        if not found:
            return Answer(f"No encontré «{params.product_query}» en el inventario.", {"products": []})
        more = f"\nY {len(found) - 10} más." if len(found) > 10 else ""
        return Answer(_lines([_stock_text(i) for i in found[:10]]) + more, {"products": [
            {"name": i["name"], "stock": i["stock"]} for i in found[:10]]})
    counted = [i for i in items if i["stock"] is not None]
    low = sorted((i for i in counted if i["stock"] <= LOW_STOCK), key=lambda i: (i["stock"], i["name"]))
    data = {"products": [], "low_stock": [{"name": i["name"], "stock": i["stock"]} for i in low[:10]]}
    if not items:
        return Answer("Todavía no hay productos en el inventario.", data)
    if not low:
        return Answer(f"Hay {len(items)} productos y ninguno está por agotarse.", data)
    more = f"\nY {len(low) - 10} más." if len(low) > 10 else ""
    return Answer(f"Hay {len(items)} productos. Por agotarse ({LOW_STOCK} piezas o menos): {len(low)}.\n"
                  + _lines([f"{i['name']}: {i['stock']}" for i in low[:10]]) + more, data)


def _draft_movement(session, actor, params, kind: str) -> Draft:
    branch, _ = _writer(session, actor)
    item = _one_product(session, branch, params.product_name_or_code)
    waste, stock = kind == "waste", item["stock"] or 0
    if waste and params.quantity > stock:
        raise Refusal(f"Solo hay {stock} de {item['name']}; no puedo registrar una merma de {params.quantity}.")
    after = stock - params.quantity if waste else stock + params.quantity
    title = "¿Guardo esta merma?" if waste else "¿Sumo esta mercancía al inventario?"
    return Draft(title, {"product_name_or_code": item["code"], "quantity": params.quantity, "reason": params.reason}, [
        ("Producto", item["name"]), ("Cantidad", str(params.quantity)), ("Motivo", params.reason),
        ("Existencia", f"De {stock} pasa a {after}")])


def draft_waste(session, actor, params) -> Draft:
    return _draft_movement(session, actor, params, "waste")


def draft_restock(session, actor, params) -> Draft:
    return _draft_movement(session, actor, params, "restock")


def _apply_movement(session, actor, params, meta, kind: str) -> Answer:
    branch, principal = _writer(session, actor)
    item = _one_product(session, branch, params.product_name_or_code)
    try:
        _, on_hand, _ = iq.record_stock_movement(
            session, branch_id=branch.id, product_id=item["id"], kind=kind, quantity=params.quantity,
            actor_id=principal.staff_id, idempotency_key=meta["key"], reason=params.reason)
    except iq.InsufficientStockError:
        raise Refusal(f"Ya no hay suficientes piezas de {item['name']} para esa merma.") from None
    done = "la merma" if kind == "waste" else "la entrada"
    return Answer(f"Listo, guardé {done} de {params.quantity} de {item['name']}. Quedan {on_hand}.",
                  {"product_name": item["name"], "on_hand": on_hand})


def apply_waste(session, actor, params, meta) -> Answer:
    return _apply_movement(session, actor, params, meta, "waste")


def apply_restock(session, actor, params, meta) -> Answer:
    return _apply_movement(session, actor, params, meta, "restock")


# --- rentals, prices, help -----------------------------------------------------------------------

def rentals(session, actor, params) -> Answer:
    branch = branch_of(session, actor)
    today = today_at(branch)
    assets = session.scalars(select(RentalAsset).where(RentalAsset.branch_id == branch.id).order_by(RentalAsset.locker_number)).all()
    active = {rental.asset_id: (rental, member) for rental, member in session.execute(
        select(Rental, Member).join(Member, Member.id == Rental.member_id)
        .where(Rental.branch_id == branch.id, Rental.status == "active"))}
    if params.locker_number is not None:
        asset = next((a for a in assets if a.locker_number == params.locker_number), None)
        if asset is None:
            return Answer(f"No existe el casillero {params.locker_number}.", {})
        if asset.id in active:
            rental, member = active[asset.id]
            state = "venció" if rental.ends_on < today else "vence"
            return Answer(f"El casillero {params.locker_number} lo tiene {member.full_name} (socio {member.member_number}); "
                          f"{state} el {day_label(rental.ends_on, today)}.", {"occupied": True})
        free = asset.status == "available"
        return Answer(f"El casillero {params.locker_number} {'está libre' if free else 'no se puede rentar por ahora'}"
                      + (f"; cuesta {money(asset.price_minor)} al mes." if free else "."), {"occupied": False})
    lockers = [a for a in assets if a.kind == "locker"]
    gloves = [a for a in assets if a.kind == "glove"]
    free = [a for a in lockers if a.id not in active and a.status == "available"]
    free_gloves = [a for a in gloves if a.id not in active and a.status == "available"]
    overdue = [(active[a.id][0], active[a.id][1], a) for a in lockers if a.id in active and active[a.id][0].ends_on < today]
    facts = [f"Casilleros libres: {len(free)} de {len(lockers)}"
             + (f" (números {', '.join(str(a.locker_number) for a in free[:12])}{'…' if len(free) > 12 else ''})" if free else ""),
             f"Guantes disponibles: {len(free_gloves)} de {len(gloves)}"]
    if overdue:
        facts.append("Casilleros vencidos: " + ", ".join(f"{a.locker_number} ({m.full_name})" for _, m, a in overdue[:8]))
    return Answer(_lines(facts), {"total": len(lockers), "available": len(free), "gloves_available": len(free_gloves), "overdue": len(overdue)})


_SPANS = (("mensual", (1, "month")), ("trimestr", (3, "month")), ("semestr", (6, "month")), ("anual", (1, "year")), ("visita", (1, "day")))
_UNITS = {"day": ("día", "días"), "month": ("mes", "meses"), "year": ("año", "años")}


def prices(session, actor, params) -> Answer:
    """Membership prices on sale; a question that names a product answers with that product instead."""
    if actor.role != GimiRole.MEMBER and params.query:
        found = match_products(stock_rows(session, branch_of(session, actor)), params.query)
        if found:
            return Answer(_lines([_stock_text(i) for i in found[:8]]), {"products": len(found)})
    plans = session.execute(select(Plan, PlanVersion).join(PlanVersion, PlanVersion.plan_id == Plan.id).where(
        Plan.status == "active", PlanVersion.is_active.is_(True)).order_by(PlanVersion.price_minor, Plan.name)).all()
    if not plans:
        return Answer("Todavía no hay planes a la venta.", {"plans": 0})
    plans = [row for row in plans if row[1].price_minor] or plans  # unpriced plans are imported history, not offers
    span = next((value for hint, value in _SPANS if hint in fold(params.query or "")), None)
    if span is not None and (matching := [row for row in plans if (row[1].duration_value, row[1].duration_unit) == span]):
        plans = matching
    named = [row for row in plans if params.query and (wanted := words(params.query))
             and all(any(part.startswith(w) for part in words(row[0].name)) for w in wanted)]
    rows = named or plans

    def line(plan, version):
        unit = _UNITS.get(version.duration_unit or "")
        lasts = f" por {version.duration_value} {unit[0] if version.duration_value == 1 else unit[1]}" if unit and version.duration_value else ""
        return f"{plan.name}: {money(version.price_minor)}{lasts}"

    more = f"\nY {len(rows) - 15} más." if len(rows) > 15 else ""
    return Answer("Precios vigentes:\n" + _lines([line(*row) for row in rows[:15]]) + more, {"plans": len(rows)})


def how_to(_session, actor, params) -> Answer:
    title, steps = guide_for(params.query, actor.role)
    return Answer(f"**{title}**\n" + "\n".join(f"{n}. {step}" for n, step in enumerate(steps, 1)), {"topic": title})


# --- owner ---------------------------------------------------------------------------------------

def overview(session, actor, first: date | None = None, last: date | None = None) -> dict:
    """The dashboard's own numbers, so the chat and the Resumen screen never disagree."""
    return owner_overview(lambda: nullcontext(session), _finance_principal(actor, admin=True), first, last, actor.branch_id)


def alerts(session, actor, _params) -> Answer:
    report = overview(session, actor)
    facts = [f"{row['category']}: {row['count']}" for row in report["alerts"]["category_counts"]]
    if report["finances"]["pending_transfer_count"]:
        facts.append(f"Transferencias por confirmar: {report['finances']['pending_transfer_count']} ({money(report['finances']['pending_transfer_minor'])})")
    if report["members"]["debtors_count"]:
        facts.append(f"Socios con adeudo: {report['members']['debtors_count']} ({money(report['members']['debt_minor'])})")
    data = {"count": report["alerts"]["total_count"], "open_shifts": report["operations"]["open_shifts_count"]}
    if not facts:
        return Answer("No hay nada pendiente de revisar en los últimos 30 días.", data)
    return Answer("Esto necesita tu atención (últimos 30 días):\n" + _lines(facts) + "\nEl detalle está en Alertas.", data)


def top_products(session, actor, params) -> Answer:
    branch = branch_of(session, actor)
    last = params.to_date or today_at(branch)
    first = params.from_date or last - timedelta(days=29)
    items = overview(session, actor, first, last)["inventory"]["top_products"]
    span = f"del {day_label(first, last)} al {day_label(last, last)}"
    if not items:
        return Answer(f"No hubo ventas de productos {span}.", {"products": []})
    return Answer(f"Lo más vendido {span}:\n" + _lines([f"{i['name']}: {i['units']} piezas, {money(i['amount_minor'])}" for i in items]),
                  {"products": [i["name"] for i in items]})


def draft_report(_session, _actor, params) -> Draft:
    return Draft("¿Envío este reporte a soporte?", params.model_dump(), [("Problema", params.description)])


def apply_report(session, actor, params, _meta) -> Answer:
    principal = _finance_principal(actor, admin=actor.role == GimiRole.OWNER)
    factory = SimpleNamespace(begin=lambda: nullcontext(session))
    try:
        create_report(factory, principal, kind="error", page="Asistente Gimi", description=params.description, browser="")
    except HttpStatusError:
        raise Refusal("Ya enviaste varios reportes en la última hora. Intenta más tarde.") from None
    return Answer("Listo, envié el reporte. La respuesta aparecerá en «Reportar un problema».", {})


READS = {
    "staff_lookup_member": lookup_member, "staff_expiring_members": expiring_members, "staff_debtors": debtors,
    "staff_inventory_stock": inventory, "staff_locker_overview": rentals, "gym_prices": prices, "app_how_to": how_to,
    "owner_members_summary": members_summary, "owner_active_alerts": alerts, "owner_top_products": top_products,
}
WRITES = {
    "staff_record_checkin": (draft_checkin, apply_checkin), "staff_record_expense": (draft_expense, apply_expense),
    "staff_record_shrinkage": (draft_waste, apply_waste), "staff_restock_product": (draft_restock, apply_restock),
    "report_problem": (draft_report, apply_report),
}
