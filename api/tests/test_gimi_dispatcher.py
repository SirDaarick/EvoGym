from datetime import date, datetime, timedelta, timezone
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.base import Base
from app.db.models import (
    Branch,
    CashRegister,
    Expense,
    Member,
    MemberCheckIn,
    MembershipPeriod,
    Order,
    OrderItem,
    Payment,
    Plan,
    PlanVersion,
    Product,
    Rental,
    RentalAsset,
    RoleGrant,
    Shift,
    StaffUser,
)
from app.db.models.member_check_ins import MemberCheckInVisit
from app.gimi import dispatcher as dispatcher_module
from app.gimi.dispatcher import DispatchStatus, GimiActor, GimiDispatcher
from app.gimi.jev_router import JevRouteDecision
from app.gimi.tool_definitions import GimiRole, OwnerAttendanceAnalyticsParams


@pytest.fixture
def db_session():
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine)
    with factory() as sess:
        # Seed basic branch & staff
        branch = Branch(code="central", name="Sucursal Centro", timezone="America/Mexico_City", is_active=True)
        sess.add(branch)
        sess.flush()

        staff = StaffUser(login_identifier="coach_test", is_active=True)
        sess.add(staff)
        sess.flush()

        # Seed member
        member = Member(
            member_number="1001",
            full_name="Carlos Martinez",
            phone="+525511223344",
            status="active",
        )
        sess.add(member)
        sess.flush()

        # Seed plan & period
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

        # Seed locker
        locker = RentalAsset(
            branch_id=branch.id,
            kind="locker",
            code="l-05",
            locker_number=5,
            price_minor=10000,
            status="available",
            created_by=staff.id,
        )
        sess.add(locker)
        sess.flush()

        rental = Rental(
            branch_id=branch.id,
            asset_id=locker.id,
            member_id=member.id,
            kind="locker",
            status="active",
            starts_on=date.today() - timedelta(days=5),
            ends_on=date.today() + timedelta(days=25),
            actor_id=staff.id,
            idempotency_key="rent_01",
            request_fingerprint="b" * 64,
        )
        sess.add(rental)

        # Seed Product
        prod = Product(
            code="agua-15",
            name="Agua 1.5L",
            category="Bebidas",
            price_minor=1500,
            cost_minor=700,
            unit="piece",
            is_active=True,
            created_by=staff.id,
        )
        sess.add(prod)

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


def confirm_payment(session) -> None:
    order = session.query(Order).one()
    session.add(Payment(order_id=order.id, register_id=order.register_id, shift_id=order.shift_id, method="cash", status="confirmed",
                        amount_minor=65000, received_by=order.seller_id, received_at=datetime.now(timezone.utc)))
    session.commit()


def test_dispatcher_handles_ambiguous_decision(db_session):
    dispatcher = GimiDispatcher()
    decision = JevRouteDecision(tool_name="unrecognized_intent", confidence=0.40, is_ambiguous=True, required_threshold=0.68)
    actor = GimiActor(role=GimiRole.MEMBER)

    res = dispatcher.dispatch(db_session, decision, actor)
    assert res.status == DispatchStatus.AMBIGUOUS
    assert "no tiene suficiente certeza" in res.summary_for_llm


def test_dispatcher_rbac_blocking(db_session):
    dispatcher = GimiDispatcher()
    decision = JevRouteDecision(tool_name="staff_record_expense", confidence=0.95, is_ambiguous=False, required_threshold=0.85)
    # A Member cannot record expenses
    actor = GimiActor(role=GimiRole.MEMBER)

    res = dispatcher.dispatch(db_session, decision, actor)
    assert res.status == DispatchStatus.PERMISSION_DENIED
    assert "no está disponible en tu perfil" in res.summary_for_llm


def test_dispatcher_draft_and_confirm_lifecycle(db_session):
    dispatcher = GimiDispatcher()
    decision = JevRouteDecision(tool_name="staff_record_expense", confidence=0.95, is_ambiguous=False, required_threshold=0.85)
    actor = staff_actor(db_session)
    params = {
        "amount_minor": 25000,
        "concept": "Compra de desinfectante",
        "category": "limpieza",
    }

    # Step 1: Without confirmation -> creates draft
    draft_res = dispatcher.dispatch(db_session, decision, actor, raw_params=params, confirmed=False)
    assert draft_res.status == DispatchStatus.NEEDS_CONFIRMATION
    assert draft_res.draft_action["amount_minor"] == 25000
    assert "¿Guardo este gasto de $250.00 MXN?" in draft_res.summary_for_llm
    assert {"label": "Categoría", "value": "Limpieza"} in draft_res.data["details"]
    assert db_session.query(Expense).count() == 0

    # Step 2: With confirmation -> commits transaction
    exec_res = dispatcher.dispatch(db_session, decision, actor, raw_params=params, confirmed=True)
    assert exec_res.status == DispatchStatus.SUCCESS
    assert "guardé el gasto de $250.00 MXN" in exec_res.summary_for_llm
    expense = db_session.query(Expense).one()
    assert (expense.recorded_by_id, expense.payment_method, expense.shift_id) == (actor.staff_user_id, "cash", db_session.query(Shift).one().id)


def test_dispatcher_member_locker_status(db_session):
    dispatcher = GimiDispatcher()
    decision = JevRouteDecision(tool_name="member_locker_status", confidence=0.92, is_ambiguous=False, required_threshold=0.68)
    member = db_session.query(Member).filter_by(member_number="1001").one()
    actor = GimiActor(role=GimiRole.MEMBER, member_id=member.id)

    res = dispatcher.dispatch(db_session, decision, actor)
    assert res.status == DispatchStatus.SUCCESS
    assert "Casillero #5" in res.summary_for_llm
    assert res.data["has_locker"] is True


def test_dispatcher_staff_record_checkin(db_session):
    dispatcher = GimiDispatcher()
    decision = JevRouteDecision(tool_name="staff_record_checkin", confidence=0.96, is_ambiguous=False, required_threshold=0.85)
    actor = staff_actor(db_session)
    confirm_payment(db_session)

    draft = dispatcher.dispatch(db_session, decision, actor, raw_params={"member_identifier": "1001"})
    assert draft.status == DispatchStatus.NEEDS_CONFIRMATION
    assert db_session.query(MemberCheckIn).count() == 0
    res = dispatcher.dispatch(db_session, decision, actor, raw_params=draft.draft_action, confirmed=True)
    assert res.status == DispatchStatus.SUCCESS
    assert "registré la entrada de Carlos Martinez" in res.summary_for_llm
    # A double tap on the confirm button must not add a second entry.
    dispatcher.dispatch(db_session, decision, actor, raw_params=draft.draft_action, confirmed=True)
    assert db_session.query(MemberCheckIn).one().recorded_by == actor.staff_user_id


def test_dispatcher_staff_record_shrinkage(db_session):
    dispatcher = GimiDispatcher()
    decision = JevRouteDecision(tool_name="staff_record_shrinkage", confidence=0.93, is_ambiguous=False, required_threshold=0.85)
    actor = staff_actor(db_session)
    params = {"product_name_or_code": "Agua 1.5L", "quantity": 2, "reason": "Botella perforada"}

    # Nothing in stock: refused before asking for confirmation
    empty = dispatcher.dispatch(db_session, decision, actor, raw_params=params, confirmed=False)
    assert empty.status == DispatchStatus.REFUSED
    assert "Solo hay 0" in empty.summary_for_llm
    restock = JevRouteDecision(tool_name="staff_restock_product", confidence=0.95, is_ambiguous=False, required_threshold=0.85)
    added = dispatcher.dispatch(db_session, restock, actor, raw_params={"product_name_or_code": "agua", "quantity": 10}, confirmed=True)
    assert "Quedan 10" in added.summary_for_llm

    # Must need confirmation
    draft_res = dispatcher.dispatch(db_session, decision, actor, raw_params=params, confirmed=False)
    assert draft_res.status == DispatchStatus.NEEDS_CONFIRMATION

    # Executed when confirmed
    exec_res = dispatcher.dispatch(db_session, decision, actor, raw_params=params, confirmed=True)
    assert exec_res.status == DispatchStatus.SUCCESS
    assert "guardé la merma de 2 de Agua 1.5L. Quedan 8." in exec_res.summary_for_llm


def test_dispatcher_owner_financial_overview(db_session):
    dispatcher = GimiDispatcher()
    decision = JevRouteDecision(tool_name="owner_financial_overview", confidence=0.94, is_ambiguous=False, required_threshold=0.68)
    actor = GimiActor(role=GimiRole.OWNER)

    res = dispatcher.dispatch(db_session, decision, actor)
    assert res.status == DispatchStatus.SUCCESS
    assert "Cobros desde el inicio" in res.summary_for_llm


def test_dispatcher_owner_financial_overview_date_filtering(db_session):
    dispatcher = GimiDispatcher()
    decision = JevRouteDecision(tool_name="owner_financial_overview", confidence=0.94, is_ambiguous=False, required_threshold=0.68)
    actor = GimiActor(role=GimiRole.OWNER)

    order = db_session.query(Order).first()
    staff = db_session.query(StaffUser).first()
    now_utc = datetime.now(timezone.utc)

    # Seed confirmed payment today
    payment = Payment(
        order_id=order.id,
        register_id=order.register_id,
        shift_id=order.shift_id,
        method="cash",
        status="confirmed",
        amount_minor=65000,
        received_by=staff.id,
        received_at=now_utc,
    )
    db_session.add(payment)
    db_session.commit()

    # All-time
    res_all = dispatcher.dispatch(db_session, decision, actor, raw_params={})
    assert res_all.status == DispatchStatus.SUCCESS
    assert res_all.data["total_sales_minor"] == 65000

    # Today filter includes it
    local_today = now_utc.astimezone(ZoneInfo("America/Mexico_City")).date().isoformat()
    res_today = dispatcher.dispatch(
        db_session,
        decision,
        actor,
        raw_params={"from_date": local_today, "to_date": local_today},
    )
    assert res_today.status == DispatchStatus.SUCCESS
    assert res_today.data["total_sales_minor"] == 65000

    # Past date range where no payments exist
    res_past = dispatcher.dispatch(
        db_session,
        decision,
        actor,
        raw_params={"from_date": "2020-01-01", "to_date": "2020-01-31"},
    )
    assert res_past.status == DispatchStatus.SUCCESS
    assert res_past.data["total_sales_minor"] == 0
    assert "del 1 de enero de 2020 al 31 de enero de 2020" in res_past.summary_for_llm


def test_dispatcher_slot_filling_needs_parameters(db_session):
    dispatcher = GimiDispatcher()
    decision = JevRouteDecision(tool_name="staff_record_expense", confidence=0.95, is_ambiguous=False, required_threshold=0.85)
    actor = GimiActor(role=GimiRole.STAFF)

    # Missing amount_minor and concept
    res = dispatcher.dispatch(db_session, decision, actor, raw_params={})
    assert res.status == DispatchStatus.NEEDS_PARAMETERS
    assert "monto" in res.summary_for_llm.lower()
    assert "amount_minor" in res.data["missing_fields"]


def test_dispatcher_owner_attendance_reports_visits_not_occupancy(db_session):
    result = GimiDispatcher()._handle_owner_attendance_analytics(
        db_session, GimiActor(role=GimiRole.OWNER), OwnerAttendanceAnalyticsParams(period="7d"))
    assert result.status == DispatchStatus.SUCCESS
    assert result.data == {"period": "7d", "visits_in_period": 0, "total_visits": 0}
    assert "No se registran salidas" in result.summary_for_llm
    assert "Aforo" not in result.summary_for_llm


def test_dispatcher_owner_attendance_today_follows_each_branch_timezone(db_session, monkeypatch):
    # 02:00 UTC on the 6th is 20:00 on the 5th in Mexico City.
    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 10, 6, 2, 0, tzinfo=timezone.utc).astimezone(tz)

    monkeypatch.setattr(dispatcher_module, "datetime", FrozenDatetime)
    period = db_session.query(MembershipPeriod).first()
    branch = db_session.query(Branch).first()
    other = Branch(code="north", name="Norte", timezone="America/Tijuana", is_active=True)
    db_session.add(other)
    db_session.flush()
    staff = db_session.query(StaffUser).first()
    for index, (day, hour, where) in enumerate([
        (5, 13, branch),  # today 07:00 local
        (6, 1, branch),   # today 19:00 local
        (5, 5, branch),   # yesterday 23:00 local
        (5, 14, other),   # today 07:00 local
        (5, 6, other),    # yesterday 23:00 local, already today in Mexico City
    ]):
        when = datetime(2026, 10, day, hour, tzinfo=timezone.utc)
        visit = MemberCheckInVisit(member_id=period.member_id, started_at=when)
        db_session.add(visit)
        db_session.flush()
        db_session.add(MemberCheckIn(visit_id=visit.id, member_id=period.member_id, period_id=period.id,
            branch_id=where.id, recorded_by=staff.id, idempotency_key=f"gimi-visit-{index}",
            request_fingerprint="d" * 64, access_reason="valid", access_warnings=[], occurred_at=when))
    db_session.commit()

    result = GimiDispatcher()._handle_owner_attendance_analytics(
        db_session, GimiActor(role=GimiRole.OWNER), OwnerAttendanceAnalyticsParams(period="today"))
    assert result.data == {"period": "today", "visits_in_period": 3, "total_visits": 5}
    assert "(hoy): 3." in result.summary_for_llm
    assert "de 7:00 a 8:00 (2 visitas)" in result.summary_for_llm  # each visit in its own branch's local hour
    month = GimiDispatcher()._handle_owner_attendance_analytics(
        db_session, GimiActor(role=GimiRole.OWNER), OwnerAttendanceAnalyticsParams(period="30d"))
    assert "El día con más gente es lunes." in month.summary_for_llm
