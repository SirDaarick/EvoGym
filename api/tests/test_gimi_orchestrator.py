from datetime import date, datetime, timedelta, timezone
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.base import Base
from app.db.models import (
    Branch,
    CashRegister,
    Expense,
    Member,
    MembershipPeriod,
    Order,
    OrderItem,
    Plan,
    PlanVersion,
    RoleGrant,
    Shift,
    StaffUser,
)
from app.gimi import domain_tools, orchestrator as orchestrator_module
from app.gimi.dispatcher import DispatchStatus, GimiActor
from app.gimi.jev_router import JevRouteDecision
from app.gimi.orchestrator import GimiOrchestrator
from app.gimi.tool_definitions import GimiRole
from app.settings import Settings


@pytest.fixture
def db_session():
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine)
    with factory() as sess:
        branch = Branch(code="central", name="Sucursal Centro", timezone="America/Mexico_City", is_active=True)
        sess.add(branch)
        sess.flush()

        staff = StaffUser(login_identifier="coach_test", is_active=True)
        sess.add(staff)
        sess.flush()

        member = Member(
            member_number="1001",
            full_name="Carlos Martinez",
            phone="+525511223344",
            status="active",
        )
        sess.add(member)
        sess.flush()

        plan = Plan(code="gym_m", name="Gym Mes", kind="membership", status="active")
        sess.add(plan)
        sess.flush()

        pv = PlanVersion(
            plan_id=plan.id,
            version_number=1,
            name="Gym Mes v1",
            price_minor=65000,
            currency="MXN",
            duration_value=1,
            duration_unit="month",
            entitlement_mode="period",
            is_active=True,
        )
        sess.add(pv)
        sess.flush()

        now_utc = datetime.now(timezone.utc)
        register = CashRegister(
            branch_id=branch.id,
            code="caja-test",
            name="Caja 1",
            status="active",
        )
        sess.add(register)
        sess.flush()

        shift = Shift(
            cash_register_id=register.id,
            opened_by=staff.id,
            opened_at=now_utc - timedelta(hours=2),
            status="open",
            opening_cash_minor=50000,
            expected_cash_at_close_minor=50000,
        )
        sess.add(shift)
        sess.flush()

        order = Order(
            id=uuid4(),
            branch_id=branch.id,
            register_id=register.id,
            shift_id=shift.id,
            member_id=member.id,
            order_kind="membership",
            seller_id=staff.id,
            currency="MXN",
            total_minor=65000,
            origin="online",
            idempotency_key="ord_01",
            request_fingerprint="a" * 64,
            created_at=now_utc,
        )
        sess.add(order)
        sess.flush()

        order_item = OrderItem(
            order_id=order.id,
            line_number=1,
            item_kind="membership",
            description_snapshot="Gym Mes",
            quantity=1,
            unit_amount_minor=65000,
            line_total_minor=65000,
            plan_version_id=pv.id,
            duration_value=1,
            duration_unit="month",
            entitlement_mode="period",
        )
        sess.add(order_item)
        sess.flush()

        period = MembershipPeriod(
            member_id=member.id,
            order_item_id=order_item.id,
            plan_version_id=pv.id,
            starts_on=date.today() - timedelta(days=5),
            ends_on=date.today() + timedelta(days=25),
            activated_by=staff.id,
            created_at=now_utc,
        )
        sess.add(period)
        sess.commit()
        yield sess
    engine.dispose()


def staff_actor(session) -> GimiActor:
    """Reception writes carry the real person, so every test that writes names one with the role."""
    staff, branch = session.query(StaffUser).filter_by(login_identifier="coach_test").one(), session.query(Branch).first()
    if not session.query(RoleGrant).filter_by(staff_id=staff.id).count():
        session.add(RoleGrant(staff_id=staff.id, role="receptionist", scope_kind="branch", branch_id=branch.id))
        session.commit()
    return GimiActor(role=GimiRole.STAFF, staff_user_id=staff.id, branch_id=branch.id)


def test_orchestrator_member_query_deterministic_fallback(db_session):
    orchestrator = GimiOrchestrator(settings=Settings(environment="test"))
    member = db_session.query(Member).filter_by(member_number="1001").one()
    actor = GimiActor(role=GimiRole.MEMBER, member_id=member.id)

    res = orchestrator.interact(db_session, actor, "¿Cuándo vence mi membresía?")
    assert res.status == DispatchStatus.SUCCESS
    assert res.tool_called == "member_membership_status"
    assert "vigente hasta el" in res.reply_text


def test_orchestrator_ambiguity_handles_clarification(db_session):
    orchestrator = GimiOrchestrator(settings=Settings(environment="test", openrouter_api_key=None))
    actor = GimiActor(role=GimiRole.MEMBER)

    res = orchestrator.interact(db_session, actor, "hola como estas el clima de hoy")
    assert res.status == DispatchStatus.AMBIGUOUS
    assert "No logré identificar con claridad tu solicitud" in res.reply_text


def test_orchestrator_draft_and_confirm_flow(db_session):
    orchestrator = GimiOrchestrator(settings=Settings(environment="test", openrouter_api_key=None))
    actor = staff_actor(db_session)

    # 1. First prompt triggers draft
    res1 = orchestrator.interact(db_session, actor, "Registra un gasto de 300 pesos de articulos de limpieza")
    assert res1.status == DispatchStatus.NEEDS_CONFIRMATION
    assert res1.needs_confirmation is True
    assert "¿Guardo este gasto de $300.00 MXN?" in res1.reply_text

    # 2. User confirms with "Sí"
    draft = res1.draft_action
    res2 = orchestrator.interact(
        db_session,
        actor,
        "Sí, confirmo",
        cached_draft=draft,
        cached_tool=res1.tool_called,
    )
    assert res2.status == DispatchStatus.SUCCESS
    assert res2.needs_confirmation is False
    assert "guardé el gasto de $300.00 MXN" in res2.reply_text


def test_orchestrator_with_openrouter_mock(db_session):
    mock_settings = Settings(
        environment="test",
        openrouter_api_key="sk-or-v1-fake-test-key",
    )
    orchestrator = GimiOrchestrator(settings=mock_settings)
    member = db_session.query(Member).filter_by(member_number="1001").one()
    actor = GimiActor(role=GimiRole.MEMBER, member_id=member.id)

    mock_llm_response = {
        "choices": [
            {
                "message": {
                    "content": "¡Hola Carlos! Tu membresía de Gym Mes está activa y vence el próximo 30 de noviembre. ¡Te esperamos en tu entrenamiento!",
                }
            }
        ]
    }

    with patch("httpx.Client.post") as mock_post:
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = mock_llm_response
        mock_post.return_value = mock_response

        res = orchestrator.interact(db_session, actor, "¿Cuándo vence mi membresía?")
        assert res.status == DispatchStatus.SUCCESS
        assert "¡Hola Carlos!" in res.reply_text
        assert mock_post.called

        # Verify call headers and payload
        args, kwargs = mock_post.call_args
        assert kwargs["headers"]["Authorization"] == "Bearer sk-or-v1-fake-test-key"
        assert kwargs["json"]["model"] == "google/gemini-2.5-flash"


def test_orchestrator_slot_filling_for_missing_expense_amount(db_session):
    orchestrator = GimiOrchestrator(settings=Settings(environment="test", openrouter_api_key=None))
    actor = GimiActor(role=GimiRole.STAFF)

    # Prompt with missing amount
    res = orchestrator.interact(db_session, actor, "Registra un gasto de cloro")
    assert res.status == DispatchStatus.NEEDS_PARAMETERS
    assert "monto" in res.reply_text.lower()


def test_orchestrator_answers_unrouted_question_from_knowledge_vault(db_session, monkeypatch):
    from app.gimi.rag.ingest import Rule, ingest_rules

    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    ingest_rules(db_session, [Rule("mascotas", "regulations", "Politica de mascotas",
                                   "No se permiten mascotas dentro de las instalaciones.")])
    orchestrator = GimiOrchestrator(settings=Settings(environment="test", openrouter_api_key=None))

    res = orchestrator.interact(db_session, GimiActor(role=GimiRole.MEMBER), "¿Se permiten mascotas?")
    assert res.status == DispatchStatus.SUCCESS
    assert res.tool_called == "gym_faq_and_rules"
    assert "No se permiten mascotas" in res.reply_text

    # A question the vault does not cover still asks for clarification instead of inventing an answer.
    res = orchestrator.interact(db_session, GimiActor(role=GimiRole.MEMBER), "hola como estas el clima de hoy")
    assert res.status == DispatchStatus.AMBIGUOUS


def test_orchestrator_vault_answers_are_constrained_to_vault_in_llm_prompt(db_session):
    from app.gimi.rag.ingest import Rule, ingest_rules

    ingest_rules(db_session, [Rule("toalla", "regulations", "Uso de toalla", "Es obligatorio usar toalla.")])
    orchestrator = GimiOrchestrator(settings=Settings(environment="test", openrouter_api_key="sk-or-v1-fake"))
    with patch.object(orchestrator.router, "route_intent", return_value=MagicMock(
            tool_name="gym_faq_and_rules", confidence=0.9, is_ambiguous=False, required_threshold=0.68)), \
         patch.object(orchestrator, "_extract_parameters", return_value={"query": "toalla"}), \
         patch("httpx.Client.post") as mock_post:
        mock_post.return_value = MagicMock(status_code=200, json=lambda: {"choices": [{"message": {"content": "ok"}}]})
        orchestrator.interact(db_session, GimiActor(role=GimiRole.MEMBER), "¿Es obligatoria la toalla?")

    prompt = mock_post.call_args.kwargs["json"]["messages"][1]["content"]
    assert "Es obligatorio usar toalla." in prompt
    assert "ÚNICAMENTE la información de la bóveda" in prompt


def test_failed_llm_never_shows_model_instructions_to_the_user(db_session):
    orchestrator = GimiOrchestrator(settings=Settings(environment="test", openrouter_api_key="sk-or-v1-fake-test-key"))
    with patch("httpx.Client.post", side_effect=RuntimeError("offline")):
        unclear = orchestrator.interact(db_session, GimiActor(role=GimiRole.MEMBER), "hola como estas el clima de hoy")
        draft = orchestrator.interact(db_session, staff_actor(db_session),
                                      "Registra un gasto de 300 pesos de articulos de limpieza")
    assert "No logré identificar" in unclear.reply_text
    assert "¿Guardo este gasto" in draft.reply_text
    assert "Presenta los detalles" not in draft.reply_text


@pytest.mark.parametrize("answer", ["así no", "no, todavía no está correcto", "necesito revisarlo", "cancelar"])
def test_a_draft_is_not_executed_without_a_clear_yes(db_session, answer):
    orchestrator = GimiOrchestrator(settings=Settings(environment="test", openrouter_api_key=None))
    actor = staff_actor(db_session)
    draft = orchestrator.interact(db_session, actor, "Registra un gasto de 300 pesos de articulos de limpieza")
    result = orchestrator.interact(db_session, actor, answer, cached_draft=draft.draft_action, cached_tool=draft.tool_called)
    assert draft.needs_confirmation
    assert db_session.query(Expense).count() == 0
    assert result.status != DispatchStatus.SUCCESS or result.tool_called != draft.tool_called


@pytest.mark.parametrize(("question", "start", "end"), [
    ("¿Cuánto vendimos hoy?", "2026-10-31", "2026-10-31"),
    ("¿Cuánto vendimos ayer?", "2026-10-30", "2026-10-30"),
    ("¿Cuánto vendimos este mes?", "2026-10-01", "2026-10-31"),
])
def test_orchestrator_money_dates_follow_the_branch_day(db_session, monkeypatch, question, start, end):
    # 02:00 UTC on November 1st is still the evening of October 31st at the gym.
    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 11, 1, 2, 0, tzinfo=timezone.utc).astimezone(tz)

    monkeypatch.setattr(orchestrator_module, "datetime", FrozenDatetime, raising=False)
    orchestrator = GimiOrchestrator(settings=Settings(environment="test", openrouter_api_key=None))
    monkeypatch.setattr(orchestrator.router, "route_intent", lambda *_a, **_k: JevRouteDecision(
        tool_name="owner_financial_overview", confidence=1.0, is_ambiguous=False, required_threshold=0.5))
    actor = GimiActor(role=GimiRole.OWNER, branch_id=db_session.query(Branch).first().id)

    result = orchestrator.interact(db_session, actor, question)
    assert (result.data["from_date"], result.data["to_date"]) == (start, end)

    # The LLM extractor must get the same reference day.
    prompts = []

    class FakeClient:
        def __init__(self, **_kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *_args): return False
        def post(self, _url, json, headers):
            prompts.append(json["messages"][0]["content"])
            raise RuntimeError("offline")

    monkeypatch.setattr(orchestrator_module.httpx, "Client", FakeClient)
    monkeypatch.setattr(orchestrator, "_resolve_openrouter_key", lambda: "fake")
    orchestrator.interact(db_session, actor, "¿Cuánto vendimos del 3 al 9?")  # only dates the fixed rules cannot read
    assert "Today's reference date is: 2026-10-31 (sábado)." in prompts[0]


@pytest.mark.parametrize(("branch_timezone", "now", "expected"), [
    # The membership ends on October 31st; reception already denies access that day.
    ("America/Mexico_City", datetime(2026, 10, 31, 5, 30, tzinfo=timezone.utc), "vigente"),  # 30th, 23:30 local
    ("America/Mexico_City", datetime(2026, 10, 31, 6, 30, tzinfo=timezone.utc), "venció"),  # 31st, 00:30 local
    ("America/Tijuana", datetime(2026, 10, 31, 6, 30, tzinfo=timezone.utc), "vigente"),  # 30th, 23:30 local
])
def test_membership_status_matches_reception_on_the_branch_day(db_session, monkeypatch, branch_timezone, now, expected):
    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz)

    monkeypatch.setattr(domain_tools, "datetime", FrozenDatetime, raising=False)
    period = db_session.query(MembershipPeriod).one()
    period.starts_on, period.ends_on = date(2026, 10, 1), date(2026, 10, 31)
    db_session.query(Branch).one().timezone = branch_timezone
    db_session.flush()
    assert expected in domain_tools.member_membership_status(db_session, period.member_id)
