"""Questions the way reception and the owner type them: right tool, right data, and right rows in the database."""
from datetime import date, timedelta

import pytest

from app.db.models import Branch, Expense, Member, MemberCheckIn, Plan, PlanVersion, Product, RoleGrant, Shift, StaffUser
from app.db.models.monitoring import ProblemReport
from app.gimi.dispatcher import DispatchStatus, GimiActor
from app.gimi.extract import extract
from app.gimi.jev_router import JevRouter
from app.gimi.orchestrator import GimiOrchestrator
from app.gimi.text import period
from app.gimi.tool_definitions import GimiRole
from app.settings import Settings
from test_gimi_dispatcher import confirm_payment, db_session, staff_actor  # noqa: F401 (fixture)

STAFF, OWNER = GimiRole.STAFF, GimiRole.OWNER
TODAY = date(2026, 12, 19)  # Saturday


@pytest.mark.parametrize(("role", "message", "tool"), [
    (STAFF, "¿Cuándo vence la membresía de Carlos Martínez?", "staff_lookup_member"),
    (STAFF, "busca a Ana López", "staff_lookup_member"),
    (STAFF, "¿cuánto debe Ana López?", "staff_lookup_member"),
    (STAFF, "¿Quién debe dinero?", "staff_debtors"),
    (STAFF, "socios con membresía por vencer", "staff_expiring_members"),
    (STAFF, "¿quiénes vencen esta semana?", "staff_expiring_members"),
    (STAFF, "¿Cuántos casilleros libres hay?", "staff_locker_overview"),
    (STAFF, "¿Cuánta agua queda?", "staff_inventory_stock"),
    (STAFF, "¿qué está por agotarse?", "staff_inventory_stock"),
    (STAFF, "¿Cuánto cuesta la mensualidad?", "gym_prices"),
    (STAFF, "¿Cómo registro un gasto?", "app_how_to"),
    (STAFF, "¿cómo cierro el turno?", "app_how_to"),
    (STAFF, "¿Cómo le cobro a un socio?", "app_how_to"),
    (STAFF, "registra un gasto de 200 pesos de cloro", "staff_record_expense"),
    (STAFF, "registra la entrada de Carlos", "staff_record_checkin"),
    (STAFF, "llegaron 12 aguas", "staff_restock_product"),
    (STAFF, "se rompieron 2 aguas", "staff_record_shrinkage"),
    (STAFF, "¿Cuál es el horario?", "gym_faq_and_rules"),
    (STAFF, "el botón de cobrar no funciona en la pantalla de inicio", "report_problem"),
    (OWNER, "¿Cuánto vendimos este mes?", "owner_financial_overview"),
    (OWNER, "¿cuánto gastamos ayer?", "owner_financial_overview"),
    (OWNER, "¿Cuántas visitas hubo hoy?", "owner_attendance_analytics"),
    (OWNER, "¿a qué hora se llena?", "owner_attendance_analytics"),
    (OWNER, "¿cuántos socios activos tenemos?", "owner_members_summary"),
    (OWNER, "¿qué producto se vende más?", "owner_top_products"),
    (OWNER, "¿Qué necesita mi atención?", "owner_active_alerts"),
    (OWNER, "¿hay alertas?", "owner_active_alerts"),
])
def test_everyday_questions_reach_the_right_tool_without_ai(role, message, tool):
    assert JevRouter().keyword_tool(message, role)[0] == tool


@pytest.mark.parametrize(("tool", "message", "expected"), [
    ("staff_record_expense", "registra un gasto de $1,250.50 en garrafones de agua",
     {"amount_minor": 125050, "concept": "Garrafones de agua", "category": "consumibles"}),
    ("staff_record_expense", "compramos 3 escobas por 180 pesos", {"amount_minor": 18000, "concept": "3 escobas", "category": "limpieza"}),
    ("staff_record_expense", "registra un gasto de 300", {"amount_minor": 30000}),
    ("staff_record_expense", "registra un gasto de 38 pesos en jabón a Farmacia Luz",
     {"amount_minor": 3800, "concept": "Jabón", "category": "limpieza", "payee_name": "Farmacia Luz"}),
    ("staff_record_expense", "gasto de 90 pesos en recarga a extintores", {"amount_minor": 9000, "concept": "Recarga a extintores", "category": "general"}),
    ("staff_record_shrinkage", "se rompieron 2 aguas de 1.5L", {"product_name_or_code": "1.5L", "quantity": 2, "reason": "Producto roto"}),
    ("staff_restock_product", "llegaron doce proteínas", {"product_name_or_code": "doce proteínas"}),
    ("staff_lookup_member", "¿Cuándo vence la membresía de Carlos Martínez?", {"query": "Carlos Martínez"}),
    ("staff_record_checkin", "Registra la entrada de María José", {"member_identifier": "María José"}),
    ("staff_inventory_stock", "¿Cuánta agua queda?", {"product_query": "agua"}),
    ("staff_inventory_stock", "¿qué está por agotarse?", {}),
    ("staff_locker_overview", "¿de quién es el casillero 12?", {"locker_number": 12}),
    ("owner_attendance_analytics", "¿a qué hora viene más gente?", {"period": "30d"}),
    ("owner_attendance_analytics", "¿qué día hay más gente?", {"period": "30d"}),
    ("owner_attendance_analytics", "¿a qué hora vino más gente hoy?", {"period": "today"}),
    ("owner_attendance_analytics", "¿cuánta gente hay ahora?", {"period": "today"}),
    ("staff_expiring_members", "¿quién vence mañana?", {"when": "expiring", "days": 1}),
    ("staff_expiring_members", "socios con membresía vencida", {"when": "expired", "days": 7}),
])
def test_parameters_are_read_from_plain_sentences(tool, message, expected):
    if message.startswith("se rompieron 2 aguas"):
        expected = {**expected, "product_name_or_code": "aguas 1.5L"}
    assert extract(tool, message, TODAY) == expected


@pytest.mark.parametrize(("text", "expected"), [
    ("hoy", (TODAY, TODAY)), ("ayer", (date(2026, 12, 18),) * 2), ("antier", (date(2026, 12, 17),) * 2),
    ("esta semana", (date(2026, 12, 14), TODAY)), ("la semana pasada", (date(2026, 12, 7), date(2026, 12, 13))),
    ("este mes", (date(2026, 12, 1), TODAY)), ("el mes pasado", (date(2026, 11, 1), date(2026, 11, 30))),
    ("en febrero", (date(2026, 2, 1), date(2026, 2, 28))), ("últimos 7 días", (date(2026, 12, 13), TODAY)),
    ("del 3 al 9", None), ("el 5 de marzo", None),
])
def test_periods(text, expected):
    assert period(text, TODAY) == expected


@pytest.fixture
def chat(db_session):  # noqa: F811
    """One conversation: remembers the draft between messages, like the screen does."""
    orchestrator = GimiOrchestrator(settings=Settings(environment="test", openrouter_api_key=None))
    pending = {}

    def say(message, actor=None, **kwargs):
        result = orchestrator.interact(db_session, actor or staff_actor(db_session), message, **pending, **kwargs)
        pending.clear()
        if result.draft_action is not None:
            pending.update(cached_draft=result.draft_action, cached_tool=result.tool_called)
        return result

    return say


def owner(session):
    boss = StaffUser(login_identifier="owner_test", is_active=True)
    session.add(boss)
    session.flush()
    session.add(RoleGrant(staff_id=boss.id, role="admin", scope_kind="organization"))
    session.commit()
    return GimiActor(role=OWNER, staff_user_id=boss.id)


def test_a_missing_amount_is_asked_once_and_the_answer_completes_the_expense(db_session, chat):  # noqa: F811
    asked = chat("registra un gasto de cloro")
    assert (asked.status, asked.reply_text) == (DispatchStatus.NEEDS_PARAMETERS, "¿De qué monto fue el gasto?")
    draft = chat("200 pesos")
    assert draft.needs_confirmation and "$200.00" in draft.reply_text
    assert {"label": "Concepto", "value": "Cloro"} in draft.data["details"]
    changed = chat("no, fueron 250")
    assert "$250.00" in changed.reply_text
    assert db_session.query(Expense).count() == 0
    assert chat("sí").status == DispatchStatus.SUCCESS
    assert db_session.query(Expense).one().amount_minor == 25000


def test_cancelling_a_draft_saves_nothing(db_session, chat):  # noqa: F811
    chat("registra un gasto de 200 de cloro")
    assert chat("cancelar").reply_text == "De acuerdo, no guardé nada."
    assert chat("sí").tool_called != "staff_record_expense"
    assert db_session.query(Expense).count() == 0


def test_another_question_leaves_the_draft_behind(db_session, chat):  # noqa: F811
    chat("registra un gasto de 200 de cloro")
    assert chat("¿cuántos casilleros libres hay?").tool_called == "staff_locker_overview"
    assert db_session.query(Expense).count() == 0


def test_expense_warns_about_short_cash_and_needs_an_open_shift(db_session, chat):  # noqa: F811
    assert "la caja tiene $500.00 MXN" in chat("registra un gasto de 90000 pesos de una caminadora").reply_text
    chat("no")
    shift = db_session.query(Shift).one()
    shift.status, shift.closed_at, shift.closed_by = "closed", shift.opened_at + timedelta(hours=1), shift.opened_by
    shift.counted_closing_cash_minor, shift.difference_minor = 50000, 0
    db_session.commit()
    assert "No hay un turno abierto" in chat("registra un gasto de 20 de agua").reply_text
    assert db_session.query(Expense).count() == 0


def test_lookup_ignores_accents_and_word_order(db_session, chat):  # noqa: F811
    confirm_payment(db_session)
    answer = chat("¿Cuándo vence la membresía de Martínez Carlos?").reply_text
    assert "Carlos Martinez" in answer and "Membresía activa" in answer and "Casillero: 5" in answer
    assert "No encontré" in chat("busca a Pedro Páramo").reply_text


def test_people_with_the_same_name_are_never_guessed(db_session, chat):  # noqa: F811
    confirm_payment(db_session)
    db_session.add(Member(member_number="1002", full_name="Carlos Martinez Ruiz", phone="+525511223345", status="active"))
    db_session.commit()
    asked = chat("registra la entrada de Carlos")
    assert asked.status == DispatchStatus.NEEDS_PARAMETERS and "1002" in asked.reply_text
    assert "Carlos Martinez" in chat("1001").reply_text
    assert chat("sí").status == DispatchStatus.SUCCESS
    entry = db_session.query(MemberCheckIn).one()
    assert entry.member_id == db_session.query(Member).filter_by(member_number="1001").one().id


def test_entry_is_refused_without_a_membership(db_session, chat):  # noqa: F811
    db_session.add(Member(member_number="1003", full_name="Laura Gil", phone="+525511223346", status="active"))
    db_session.commit()
    denied = chat("registra la entrada de Laura Gil")
    assert denied.status == DispatchStatus.REFUSED and "no tiene membresía" in denied.reply_text
    assert db_session.query(MemberCheckIn).count() == 0


def test_stock_prices_and_lockers_come_from_the_database(db_session, chat):  # noqa: F811
    chat("llegaron 12 aguas")
    assert "Quedan 12" in chat("sí").reply_text
    assert "12 disponibles" in chat("¿cuánta agua queda?").reply_text
    assert "$15.00" in chat("¿cuánto cuesta el agua?").reply_text
    assert "Gym Mes: $650.00 MXN por 1 mes" in chat("¿cuánto cuesta la mensualidad?").reply_text
    free = Plan(code="old", name="Importado", kind="membership", status="active")
    db_session.add(free)
    db_session.flush()
    db_session.add(PlanVersion(plan_id=free.id, version_number=1, name="Importado", price_minor=0, currency="MXN", duration_value=1,
                               duration_unit="month", entitlement_mode="period", is_active=True))
    db_session.commit()
    assert "Importado" not in chat("¿cuánto cuesta la mensualidad?").reply_text
    assert "Carlos Martinez" in chat("¿de quién es el casillero 5?").reply_text
    assert "Casilleros libres: 0 de 1" in chat("¿cuántos casilleros libres hay?").reply_text


def test_owner_answers_use_the_dashboard_numbers(db_session, chat):  # noqa: F811
    confirm_payment(db_session)
    boss = owner(db_session)
    sales = chat("¿cuánto vendimos hoy?", boss)
    assert "$650.00" in sales.reply_text and sales.data["total_sales_minor"] == 65000
    assert "1 socios con membresía vigente de 1" in chat("¿cuántos socios activos tenemos?", boss).reply_text
    assert chat("¿qué producto se vende más?", boss).status == DispatchStatus.SUCCESS
    assert chat("¿qué necesita mi atención?", boss).status == DispatchStatus.SUCCESS
    assert "Nadie debe" in chat("¿quién debe dinero?", boss).reply_text


def test_owner_expense_does_not_touch_the_drawer(db_session, chat):  # noqa: F811
    boss = owner(db_session)
    chat("registra un gasto de 900 pesos de luz", boss)
    assert chat("sí", boss).status == DispatchStatus.SUCCESS
    row = db_session.query(Expense).one()
    assert (row.shift_id, row.category, row.recorded_by_id) == (None, "servicios", boss.staff_user_id)


def test_owner_with_several_branches_records_from_the_screen(db_session, chat):  # noqa: F811
    db_session.add(Branch(code="norte", name="Norte", timezone="America/Mexico_City", is_active=True))
    db_session.commit()
    result = chat("registra un gasto de 900 pesos de luz", owner(db_session))
    assert result.status == DispatchStatus.REFUSED and "varias sucursales" in result.reply_text


def test_how_to_and_small_talk(db_session, chat):  # noqa: F811
    assert "**Cerrar turno**" in chat("¿cómo cierro el turno?").reply_text
    assert "**Registrar un gasto**" in chat("¿cómo registro un gasto?").reply_text
    assert db_session.query(Expense).count() == 0
    assert "Puedo ayudarte con" in chat("hola").reply_text
    assert "No entendí bien" in chat("asdf qwerty").reply_text


def test_a_problem_report_reaches_the_developer_inbox(db_session, chat):  # noqa: F811
    draft = chat("el botón de cobrar no funciona en la pantalla de inicio")
    assert draft.needs_confirmation and db_session.query(ProblemReport).count() == 0
    chat("sí")
    report = db_session.query(ProblemReport).one()
    assert report.page == "Asistente Gimi" and "botón de cobrar" in report.description


def test_reception_cannot_see_the_business_numbers(db_session, chat):  # noqa: F811
    for question in ("¿cuánto vendimos hoy?", "¿cuántas visitas hubo hoy?", "¿qué producto se vende más?"):
        answer = chat(question)
        assert answer.status == DispatchStatus.PERMISSION_DENIED and "$" not in answer.reply_text


def test_an_unexpected_failure_never_reaches_the_chat(db_session, chat, monkeypatch):  # noqa: F811
    from app.gimi import staff_tools

    def broken(*_args):
        raise RuntimeError("password=secret host=db")

    monkeypatch.setitem(staff_tools.READS, "staff_inventory_stock", broken)
    answer = chat("¿cuánta agua queda?")
    assert answer.status == DispatchStatus.EXECUTION_ERROR
    assert answer.reply_text == "No pude completar la acción. Intenta de nuevo en un momento."
    assert db_session.query(Product).count() == 1  # the session is still usable
