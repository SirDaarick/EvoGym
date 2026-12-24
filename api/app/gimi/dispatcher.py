"""Execution Dispatcher for Gimi Assistant.

Bridges Jev Router decisions to domain services, enforcing RBAC, parameter
validation, Draft & Confirm confirmation gates, and idempotent execution.
"""
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from enum import Enum
import logging
import re
from urllib.parse import urlsplit
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from pydantic import ValidationError
from sqlalchemy import and_, false, func, or_, select, update
from sqlalchemy.orm import Session

from app.db.models import Branch, Member, MemberCheckIn, MembershipPeriod, Rental, RentalAsset
from app.db.models.catalog import Plan, PlanVersion
from app.db.models.notifications import NotificationOutbox
from app.gimi import domain_tools, staff_tools
from app.gimi.jev_router import JevRouteDecision
from app.gimi.rag.search import search as rag_search
from app.expenses.queries import expenses_between
from app.gimi.text import day_label, money as _format_money
from app.gimi.tool_definitions import GimiRole, TOOL_REGISTRY, validate_tool_params
from app.observability.monitor import monitor, trace_locations
from app.payments.checkout_pro import MercadoPagoCheckoutClient
from app.settings import get_settings


class DispatchStatus(str, Enum):
    SUCCESS = "success"
    AMBIGUOUS = "ambiguous"
    NEEDS_CONFIRMATION = "needs_confirmation"
    NEEDS_PARAMETERS = "needs_parameters"
    PERMISSION_DENIED = "permission_denied"
    REFUSED = "refused"
    EXECUTION_ERROR = "execution_error"


@dataclass
class GimiActor:
    role: GimiRole
    member_id: UUID | None = None
    staff_user_id: UUID | None = None
    branch_id: UUID | None = None


@dataclass
class DispatchResult:
    status: DispatchStatus
    tool_name: str
    summary_for_llm: str
    data: dict[str, Any] = field(default_factory=dict)
    draft_action: dict[str, Any] | None = None


logger = logging.getLogger(__name__)

_WEEKDAY_NAMES = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")


class GimiDispatcher:
    """Dispatches routed Gimi tools to authoritative domain models and services."""

    def dispatch(
        self,
        session: Session,
        decision: JevRouteDecision,
        actor: GimiActor,
        raw_params: dict[str, Any] | None = None,
        confirmed: bool = False,
    ) -> DispatchResult:
        # Keys starting with "_" travel with a draft (retry key, accepted debt) and are never tool parameters.
        meta = {k: v for k, v in (raw_params or {}).items() if k.startswith("_")}
        params_dict = {k: v for k, v in (raw_params or {}).items() if not k.startswith("_")}
        tool = TOOL_REGISTRY.get(decision.tool_name)

        # 1. Permissions come first: a recognized question of another role gets an honest answer, not "I did not understand".
        if tool and actor.role not in tool.allowed_roles:
            return DispatchResult(
                status=DispatchStatus.PERMISSION_DENIED,
                tool_name=tool.name,
                summary_for_llm="Esa información no está disponible en tu perfil. Pídesela al administrador.",
            )
        if decision.is_ambiguous or decision.tool_name == "unrecognized_intent":
            return DispatchResult(
                status=DispatchStatus.AMBIGUOUS,
                tool_name=decision.tool_name,
                summary_for_llm=(
                    "La solicitud no tiene suficiente certeza. Pide amablemente al usuario "
                    "que aclare su pregunta u objetivo."
                ),
                data={"confidence": decision.confidence, "explanation": decision.explanation},
            )
        if not tool:
            return self._failed(decision.tool_name)

        # 2. Parameters
        try:
            validated_params = validate_tool_params(tool.name, params_dict)
        except ValidationError as exc:
            wrong = {str(err["loc"][0]) for err in exc.errors() if err["loc"]}
            return DispatchResult(
                status=DispatchStatus.NEEDS_PARAMETERS,
                tool_name=tool.name,
                summary_for_llm=self._build_parameter_clarification(tool.name, wrong),
                data={"missing_fields": sorted(wrong)},
                draft_action={k: v for k, v in params_dict.items() if k not in wrong},
            )

        # 3. Run it. Refusals are written for people; anything unexpected is logged and stays out of the chat.
        try:
            with session.begin_nested():
                return self._run(session, actor, tool, validated_params, meta, confirmed)
        except staff_tools.MissingDetail as exc:
            return DispatchResult(
                status=DispatchStatus.NEEDS_PARAMETERS, tool_name=tool.name, summary_for_llm=str(exc),
                data={"missing_fields": [exc.field_name]},
                draft_action={k: v for k, v in params_dict.items() if k != exc.field_name},
            )
        except staff_tools.Refusal as exc:
            return DispatchResult(DispatchStatus.REFUSED, tool.name, str(exc))
        except Exception as exc:
            # The type is enough to find it; the message could carry personal data.
            logger.error("Assistant tool %s failed: %s", tool.name, type(exc).__name__)
            monitor.error("api", type(exc).__name__, f"Asistente: {tool.name}", trace_locations(exc))
            return self._failed(tool.name)

    def _run(self, session, actor, tool, validated_params, meta, confirmed) -> DispatchResult:
        if tool.name in staff_tools.WRITES:
            draft, apply = staff_tools.WRITES[tool.name]
            if not confirmed:
                made = draft(session, actor, validated_params)
                return DispatchResult(
                    status=DispatchStatus.NEEDS_CONFIRMATION, tool_name=tool.name, summary_for_llm=made.text,
                    draft_action={**made.params, "_key": uuid4().hex},
                    data={"details": [{"label": label, "value": value} for label, value in made.details]},
                )
            sent = str(meta.pop("_key", ""))
            meta["key"] = f"gimi-{sent if re.fullmatch('[0-9a-f]{32}', sent) else uuid4().hex}"
            answer = apply(session, actor, validated_params, meta)
            return DispatchResult(DispatchStatus.SUCCESS, tool.name, answer.text, answer.data)
        if tool.name in staff_tools.READS:
            answer = staff_tools.READS[tool.name](session, actor, validated_params)
            return DispatchResult(DispatchStatus.SUCCESS, tool.name, answer.text, answer.data)
        handler = getattr(self, f"_handle_{tool.name}", None)
        return handler(session, actor, validated_params) if handler else self._failed(tool.name)

    @staticmethod
    def _failed(tool_name: str) -> DispatchResult:
        return DispatchResult(DispatchStatus.EXECUTION_ERROR, tool_name,
                              "No pude completar la acción. Intenta de nuevo en un momento.")

    @staticmethod
    def _build_parameter_clarification(tool_name: str, missing: set[str]) -> str:
        if tool_name == "staff_record_expense":
            if {"amount_minor", "concept"} <= missing:
                return "Para registrar el gasto dime el monto y en qué se usó."
            if "amount_minor" in missing:
                return "¿De qué monto fue el gasto?"
            return "¿En qué se usó el dinero?"
        if tool_name in ("staff_record_shrinkage", "staff_restock_product"):
            if "product_name_or_code" in missing:
                return "¿De qué producto y cuántas piezas?"
            return "¿Cuántas piezas?" if "quantity" in missing else "¿Cuál fue el motivo?"
        return {
            "staff_record_checkin": "¿De quién es la entrada? Dime su nombre, teléfono o número de socio.",
            "staff_lookup_member": "¿A quién busco? Dime su nombre, teléfono o número de socio.",
            "report_problem": "Cuéntame qué estabas haciendo y qué falló, para enviarlo completo.",
        }.get(tool_name, "Me falta un dato para responderte. ¿Puedes darme más detalle?")

    # -----------------------------------------------------------------------
    # Member Handlers
    # -----------------------------------------------------------------------

    def _handle_member_membership_status(self, session: Session, actor: GimiActor, params) -> DispatchResult:
        if not actor.member_id:
            return DispatchResult(
                status=DispatchStatus.EXECUTION_ERROR,
                tool_name="member_membership_status",
                summary_for_llm="No se identificó el socio en la sesión activa.",
            )

        summary = domain_tools.member_membership_status(session, actor.member_id)
        return DispatchResult(
            status=DispatchStatus.SUCCESS,
            tool_name="member_membership_status",
            summary_for_llm=summary,
            data={"member_id": str(actor.member_id)},
        )

    def _handle_member_pending_balance(self, session: Session, actor: GimiActor, params) -> DispatchResult:
        if not actor.member_id:
            return DispatchResult(
                status=DispatchStatus.EXECUTION_ERROR,
                tool_name="member_pending_balance",
                summary_for_llm="No se identificó el socio en la sesión activa.",
            )

        summary = domain_tools.member_pending_balance(session, actor.member_id)
        return DispatchResult(
            status=DispatchStatus.SUCCESS,
            tool_name="member_pending_balance",
            summary_for_llm=summary,
            data={"member_id": str(actor.member_id)},
        )

    def _handle_member_locker_status(self, session: Session, actor: GimiActor, params) -> DispatchResult:
        if not actor.member_id:
            return DispatchResult(
                status=DispatchStatus.EXECUTION_ERROR,
                tool_name="member_locker_status",
                summary_for_llm="No se identificó el socio en la sesión activa.",
            )

        rental = session.scalar(
            select(Rental)
            .join(RentalAsset, Rental.asset_id == RentalAsset.id)
            .where(
                Rental.member_id == actor.member_id,
                RentalAsset.kind == "locker",
                Rental.status == "active",
            )
        )

        if not rental:
            return DispatchResult(
                status=DispatchStatus.SUCCESS,
                tool_name="member_locker_status",
                summary_for_llm="No tienes ningún casillero asignado actualmente.",
                data={"has_locker": False},
            )

        asset = session.get(RentalAsset, rental.asset_id)
        locker_no = asset.locker_number if asset else "?"
        return DispatchResult(
            status=DispatchStatus.SUCCESS,
            tool_name="member_locker_status",
            summary_for_llm=f"Tienes asignado el Casillero #{locker_no}. Tu renta está activa.",
            data={"has_locker": True, "locker_number": locker_no, "rental_id": str(rental.id)},
        )

    def _handle_gym_faq_and_rules(self, session: Session, actor: GimiActor, params) -> DispatchResult:
        query = params.query
        hits = rag_search(session, query, limit=3)
        if not hits:
            return DispatchResult(
                status=DispatchStatus.SUCCESS,
                tool_name="gym_faq_and_rules",
                summary_for_llm=(
                    "No encontré información sobre ese tema. "
                    + ("Te sugiero confirmarlo en recepción." if actor.role == GimiRole.MEMBER
                       else "El administrador puede agregarla en Gimi.")
                ),
                data={"hits_count": 0},
            )

        # Also the user-facing reply when no LLM is configured, so it reads as an answer, not a debug dump.
        formatted_context = "\n\n".join(f"**{h.title}**\n{h.content}" for h in hits)
        return DispatchResult(
            status=DispatchStatus.SUCCESS,
            tool_name="gym_faq_and_rules",
            summary_for_llm=f"Esto encontré:\n\n{formatted_context}",
            data={"hits": [{"title": h.title, "content": h.content, "score": h.score} for h in hits]},
        )

    def _handle_member_request_human_support(self, session: Session, actor: GimiActor, params) -> DispatchResult:
        ticket_code = uuid4().hex[:8].upper()
        reason = getattr(params, "reason", None) or "Atención personalizada solicitada en chat"

        if actor.member_id:
            member = session.get(Member, actor.member_id)
            member_desc = f"{member.full_name} (#{member.member_number}, tel: {member.phone})" if member else str(actor.member_id)
        else:
            member_desc = "Usuario o prospecto no registrado"

        outbox_entry = NotificationOutbox(
            id=uuid4(),
            idempotency_key=f"handoff_{ticket_code}",
            channel="whatsapp",
            kind="staff_human_handoff",
            recipient="reception_desk",
            body=f"SOLICITUD DE ATENCIÓN HUMANA (Ticket #{ticket_code})\nSocio: {member_desc}\nMotivo: {' '.join(reason.split())}",
            status="pending",
        )
        session.add(outbox_entry)
        session.flush()

        summary = (
            f"Solicitud transferida exitosamente al equipo de recepción (Ticket #{ticket_code}). "
            "Un recepcionista tomará el control de este chat a la brevedad para atenderte personalmente."
        )

        return DispatchResult(
            status=DispatchStatus.SUCCESS,
            tool_name="member_request_human_support",
            summary_for_llm=summary,
            data={"ticket_code": ticket_code, "escalated": True, "reason": reason},
        )

    def _handle_member_generate_payment_link(self, session: Session, actor: GimiActor, params) -> DispatchResult:
        if not actor.member_id:
            return DispatchResult(
                status=DispatchStatus.SUCCESS,
                tool_name="member_generate_payment_link",
                summary_for_llm=(
                    "Para generar tu link de pago seguro de renovación, por favor escribe desde el número de "
                    "WhatsApp registrado en tu membresía o acércate al mostrador de recepción."
                ),
                data={"link_generated": False},
            )

        member = session.get(Member, actor.member_id)
        if not member:
            return DispatchResult(
                status=DispatchStatus.EXECUTION_ERROR,
                tool_name="member_generate_payment_link",
                summary_for_llm="No se localizó el registro del socio en la base de datos.",
            )

        purpose = getattr(params, "purpose", "renewal")
        if purpose == "debt":
            from app.finance import queries as fq
            from app.rentals.payments import charge_collectable_minor, charges_for_rental

            branch_ids = [b.id for b in fq.active_branches(session)]
            total_debt = 0
            if branch_ids:
                total_debt += sum(p.amount_minor for p, _o, m in fq.pending_order_transfers(session, branch_ids) if m.id == actor.member_id)
                total_debt += sum(d.principal_minor - paid for d, _o, m, paid in fq.open_debts(session, branch_ids) if m.id == actor.member_id)
                for rental, m in fq.billable_rentals(session, branch_ids):
                    if m.id == actor.member_id:
                        total_debt += sum(charge_collectable_minor(session, c) for c in charges_for_rental(session, rental.id))
                total_debt += sum(p.amount_minor for p, _r, m in fq.pending_rental_transfers(session, branch_ids) if m.id == actor.member_id)

            if total_debt <= 0:
                return DispatchResult(
                    status=DispatchStatus.SUCCESS,
                    tool_name="member_generate_payment_link",
                    summary_for_llm=f"Hola {member.full_name}, no tienes ningún saldo pendiente por liquidar. ¡Tu cuenta está al corriente!",
                    data={"total_debt_minor": 0},
                )
            amount_minor = total_debt
            item_title = f"Liquidación de saldo pendiente - {member.full_name}"
        else:
            # Renewal
            last_period = session.scalar(
                select(MembershipPeriod)
                .where(MembershipPeriod.member_id == member.id)
                .order_by(MembershipPeriod.ends_on.desc())
                .limit(1)
            )
            plan_ver = session.get(PlanVersion, last_period.plan_version_id) if last_period else None
            plan = session.get(Plan, plan_ver.plan_id) if plan_ver else None

            if plan and plan_ver:
                plan_name = plan.name
                amount_minor = plan_ver.price_minor
            else:
                default_pv = session.scalar(select(PlanVersion).where(PlanVersion.is_active == True).limit(1))
                plan_name = default_pv.name if default_pv else "Membresía Mensual"
                amount_minor = default_pv.price_minor if default_pv else 65000

            item_title = f"Renovación {plan_name} - {member.full_name}"

        settings = get_settings()
        if not settings.mercado_pago_configured and not settings.point_mock_allowed:
            # Never hand a real member a placeholder link outside development/test.
            return DispatchResult(
                status=DispatchStatus.EXECUTION_ERROR,
                tool_name="member_generate_payment_link",
                summary_for_llm="Los pagos en línea no están disponibles por ahora. El socio puede renovar directamente en recepción.",
            )
        token = settings.mercado_pago_access_token.get_secret_value() if settings.mercado_pago_access_token else None
        client = MercadoPagoCheckoutClient(access_token=token)
        ext_ref = f"{'debt' if purpose == 'debt' else 'renew'}_{member.id}_{uuid4().hex[:8]}"

        # Payment notices reach the API through the public frontend origin (Pages proxies /api/*).
        public = urlsplit(settings.admin_recovery_base_url or "")
        webhook_url = (f"{public.scheme}://{public.netloc}/api/v1/payments/mercadopago/webhook"
                       if settings.mercado_pago_webhook_secret is not None and public.netloc else None)
        pref = client.create_preference(
            title=item_title,
            amount_minor=amount_minor,
            external_reference=ext_ref,
            payer_name=member.full_name,
            webhook_url=webhook_url,
        )

        summary = (
            f"Link de pago seguro de Mercado Pago generado por {_format_money(amount_minor)} para {item_title}. "
            f"Enlace de pago único (válido 24h): {pref.init_point}. "
            "Acepta tarjeta de crédito, débito y transferencia SPEI. Recepción confirma el pago y activa la renovación; "
            "conserva tu comprobante de Mercado Pago."
        )

        return DispatchResult(
            status=DispatchStatus.SUCCESS,
            tool_name="member_generate_payment_link",
            summary_for_llm=summary,
            data={
                "payment_url": pref.init_point,
                "amount_minor": amount_minor,
                "preference_id": pref.preference_id,
                "external_reference": ext_ref,
                "expires_at": pref.expires_at.isoformat(),
            },
        )

    # -----------------------------------------------------------------------
    # Owner Handlers
    # -----------------------------------------------------------------------

    def _handle_owner_financial_overview(self, session: Session, actor: GimiActor, params) -> DispatchResult:
        # Same branch-local windows and money rules as the owner overview endpoint (deposits excluded, refunds netted).
        from app.db.models import Branch
        from app.finance import queries as finance_queries
        from app.finance.overview import _by_method, branch_money

        from_date = getattr(params, "from_date", None)
        to_date = getattr(params, "to_date", None)
        date_label = "desde el inicio"
        if from_date and to_date:
            date_label = f"del {day_label(from_date)}" if from_date == to_date else f"del {day_label(from_date)} al {day_label(to_date)}"
        elif from_date:
            date_label = f"desde el {day_label(from_date)}"
        elif to_date:
            date_label = f"hasta el {day_label(to_date)}"

        if actor.branch_id is not None:
            branch = session.get(Branch, actor.branch_id)
            branches = [branch] if branch is not None and branch.is_active else []
        else:
            branches = finance_queries.active_branches(session)

        totals = {"cash": 0, "card": 0, "transfer": 0, "credit": 0}
        count = spent = 0
        for branch in branches:
            zone = ZoneInfo(branch.timezone or "America/Mexico_City")
            start = datetime.combine(from_date, time.min, zone).astimezone(timezone.utc) if from_date else datetime(2000, 1, 1, tzinfo=timezone.utc)
            end = (datetime.combine(to_date + timedelta(days=1), time.min, zone).astimezone(timezone.utc)
                   if to_date else datetime(2100, 1, 1, tzinfo=timezone.utc))
            _, payments, _, refunds = branch_money(session, branch, start, end)
            for row in _by_method(session, payments, refunds):
                totals[row["method"]] += row["amount_minor"]
            spent += sum(row.amount_minor for row in expenses_between(session, branch.id, start, end) if row.voided_at is None)
            count += sum(1 for row in payments if row["status"] == "confirmed" and row["amount_minor"] >= 0)
        total_sales = sum(totals.values())

        summary = (
            f"Cobros {date_label}: **{_format_money(total_sales)}** en {count} {'cobro' if count == 1 else 'cobros'}.\n"
            f"• Efectivo: {_format_money(totals['cash'])}\n• Tarjeta: {_format_money(totals['card'])}\n"
            f"• Transferencia: {_format_money(totals['transfer'])}\n"
            + (f"• Saldo a favor: {_format_money(totals['credit'])}\n" if totals["credit"] else "")
            + f"Gastos: {_format_money(spent)}. Queda: {_format_money(total_sales - spent)}."
        )

        return DispatchResult(
            status=DispatchStatus.SUCCESS,
            tool_name="owner_financial_overview",
            summary_for_llm=summary,
            data={
                "from_date": from_date.isoformat() if from_date else None,
                "to_date": to_date.isoformat() if to_date else None,
                "total_sales_minor": total_sales,
                "total_orders": count,
                "expenses_minor": spent,
                "cash_minor": totals["cash"],
                "card_minor": totals["card"],
                "transfer_minor": totals["transfer"],
                "credit_minor": totals["credit"],
            },
        )

    @staticmethod
    def _busiest_times(session: Session, period_filter) -> str:
        hours, days = Counter(), Counter()
        for moment, zone in session.execute(select(MemberCheckIn.occurred_at, Branch.timezone)
                                            .join(Branch, Branch.id == MemberCheckIn.branch_id).where(period_filter)):
            moment = moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)
            local = moment.astimezone(ZoneInfo(zone or "America/Mexico_City"))
            hours[local.hour] += 1
            days[local.date()] += 1
        if not hours:
            return ""
        hour, visits = min(hours.items(), key=lambda item: (-item[1], item[0]))
        text = f"La hora con más gente es de {hour}:00 a {(hour + 1) % 24}:00 ({visits} {'visita' if visits == 1 else 'visitas'}). "
        if len(days) > 1:
            weekdays = Counter()
            for day, count in days.items():
                weekdays[day.weekday()] += count
            text += f"El día con más gente es {_WEEKDAY_NAMES[min(weekdays, key=lambda day: (-weekdays[day], day))]}. "
        return text

    def _handle_owner_attendance_analytics(self, session: Session, actor: GimiActor, params) -> DispatchResult:
        now_utc = datetime.now(timezone.utc)
        period = getattr(params, "period", "today")

        if period in ("today", "yesterday"):
            period_label = "hoy" if period == "today" else "ayer"
            # Each branch starts its day at its own local midnight.
            starts = []
            for branch in session.scalars(select(Branch)):
                zone = ZoneInfo(branch.timezone or "America/Mexico_City")
                day = now_utc.astimezone(zone).date() - timedelta(days=period == "yesterday")
                begins, ends = (datetime.combine(moment, time.min, zone).astimezone(timezone.utc)
                                for moment in (day, day + timedelta(days=1)))
                starts.append(and_(MemberCheckIn.branch_id == branch.id,
                                   MemberCheckIn.occurred_at >= begins, MemberCheckIn.occurred_at < ends))
            period_filter = or_(false(), *starts)
        elif period == "7d":
            period_label = "últimos 7 días"
            period_filter = MemberCheckIn.occurred_at >= (now_utc - timedelta(days=7))
        elif period == "30d":
            period_label = "últimos 30 días"
            period_filter = MemberCheckIn.occurred_at >= (now_utc - timedelta(days=30))
        else:
            period_label = "histórico"
            period_filter = True

        visits_in_period = session.scalar(select(func.count(MemberCheckIn.id)).where(period_filter)) or 0
        all_time_visits = session.scalar(select(func.count(MemberCheckIn.id))) or 0

        summary = (
            f"Visitas registradas ({period_label}): {visits_in_period}. {self._busiest_times(session, period_filter)}"
            "No se registran salidas, así que no puedo saber cuántas personas hay ahora en el gimnasio."
        )

        return DispatchResult(
            status=DispatchStatus.SUCCESS,
            tool_name="owner_attendance_analytics",
            summary_for_llm=summary,
            data={
                "period": period,
                "visits_in_period": visits_in_period,
                "total_visits": all_time_visits,
            },
        )
