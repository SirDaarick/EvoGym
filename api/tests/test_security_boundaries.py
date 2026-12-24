"""Who may do what once an owner exists, and which limits hold before and around authentication."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import hashlib
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from fastapi.testclient import TestClient

from app.auth.authorization import AuthorizationDenied, Permission
from app.cli.grant_developer import create_developer, set_developer
from app.auth.sessions import issue_reception_session
from app.auth.owner import admin_scope, can_operate_reception, outranks
from app.db.models import (
    AdminLoginApproval, AdminTrustedDevice, CashRegister, Expense, Member, OrganizationOwner, Product, ReceptionStation,
    StaffCredential, StockInitialization, StockMovement, RoleBundle, RoleBundleAssignment, RoleBundlePermission, RoleGrant,
    StaffRosterProfile, StaffUser,
)
from app.db.models.staff_attendance import StaffAttendanceRecord
from app.errors import HttpStatusError, PublicDomainError
from app.finance import owner_alerts
from app.finance.service import _authorize
from app.main import create_app
from app.inventory.queries import capture_register_inventory_snapshot
from app.observability.monitor import Monitor
from app.sales.schemas import CardProductSaleRequest
from app.staff.attendance import record_staff_attendance_correction
from app.auth.totp import current_step, totp_code
from app.gimi.whatsapp import match_member
from app.sync.devices import authenticate_device_token, provision_device
from test_admin_auth import FakeRecoveryDelivery, complete_device_login, configured_settings, seed_admin
from test_members import _seed_branch, _seed_receptionist, _setup_db

PASSWORD = "synthetic-admin-password"


def _assign(session, staff_id, permissions, branch_id=None):
    bundle = RoleBundle(name=f"b-{uuid4()}", normalized_name=f"b-{uuid4()}")
    session.add(bundle)
    session.flush()
    session.add_all([RoleBundlePermission(bundle_id=bundle.id, permission=item.value) for item in permissions])
    session.add(RoleBundleAssignment(staff_id=staff_id, bundle_id=bundle.id, branch_id=branch_id,
                                     scope_kind="organization" if branch_id is None else "branch"))


@pytest.fixture
def gym(tmp_path):
    """An owner, an Admin login without any role, two branches and one receptionist."""
    url, engine, factory = _setup_db(tmp_path)
    owner_id = seed_admin(factory, is_owner=True)
    admin_id = seed_admin(factory, "manager@example.invalid")
    branch_id, other_id = _seed_branch(factory), _seed_branch(factory, "north", "North")
    desk_id, desk_token = _seed_receptionist(factory, branch_id)
    with factory.begin() as session:
        session.add(OrganizationOwner(id=1, staff_id=owner_id))
    delivery = FakeRecoveryDelivery()
    with TestClient(create_app(configured_settings(url), recovery_delivery=delivery)) as client:
        def login(name):
            token = complete_device_login(client, delivery, name, PASSWORD).json()["access_token"]
            return {"Authorization": f"Bearer {token}"}
        yield SimpleNamespace(client=client, factory=factory, login=login, owner=owner_id, admin=admin_id,
                              desk=desk_id, desk_headers={"Authorization": f"Bearer {desk_token}"},
                              branch=branch_id, other=other_id)
    engine.dispose()


def test_an_admin_login_gets_only_the_scope_of_its_roles(gym):
    with gym.factory.begin() as session:
        assert admin_scope(session, gym.owner) == (True, None)
        with pytest.raises(AuthorizationDenied):
            admin_scope(session, gym.admin)
        _assign(session, gym.admin, [Permission.FINANCE_READ], gym.branch)
        assert admin_scope(session, gym.admin) == (False, gym.branch)
        with pytest.raises(AuthorizationDenied):
            admin_scope(session, gym.admin, (Permission.MEMBER_OPERATIONAL_READ,))
        _assign(session, gym.admin, [Permission.FINANCE_READ], gym.other)
        with pytest.raises(AuthorizationDenied):
            admin_scope(session, gym.admin)
        _assign(session, gym.admin, [Permission.MEMBER_OPERATIONAL_READ])
        assert admin_scope(session, gym.admin, (Permission.MEMBER_OPERATIONAL_READ,)) == (True, None)


def test_an_admin_login_without_a_role_cannot_use_the_business_modules(gym):
    headers = gym.login("manager@example.invalid")
    owner = gym.login("owner@example.invalid")
    for path in ("/api/v1/members", "/api/v1/registers", "/api/v1/catalog/plans", "/api/v1/owner/gimi/overview"):
        assert gym.client.get(path, headers=headers).status_code == 403, path
        assert gym.client.get(path, headers=owner).status_code == 200, path
    assert gym.client.post("/api/v1/documents?title=a&category=b&file_name=c.pdf", headers=headers,
                           content=b"x").status_code == 403
    assert len(gym.client.get("/api/v1/admin/profile-access/choices", headers=headers).json()["identities"]) == 1


def test_consulting_members_does_not_allow_writing(gym):
    with gym.factory.begin() as session:
        assert can_operate_reception(session, gym.desk, gym.branch)
        assert not can_operate_reception(session, gym.desk, gym.other)
        session.query(RoleGrant).filter_by(staff_id=gym.desk).update({"role": "admin", "is_active": False})
        _assign(session, gym.desk, [Permission.MEMBER_OPERATIONAL_READ], gym.branch)
    assert gym.client.get("/api/v1/members", headers=gym.desk_headers).status_code == 200
    body = {"full_name": "Ana Prueba", "phone": "+525512345678"}
    assert gym.client.post("/api/v1/members", headers=gym.desk_headers, json=body).status_code == 403


def test_a_manager_does_not_control_the_owner_other_admins_or_their_own_branches(gym):
    with gym.factory.begin() as session:
        _assign(session, gym.admin, [Permission.STAFF_EMPLOYEE_MANAGE])
        second = StaffUser(login_identifier="second@example.invalid")
        session.add(second)
        session.flush()
        session.add(RoleGrant(staff_id=second.id, role="admin", scope_kind="organization"))
        second_id = second.id
        assert outranks(session, gym.owner, gym.admin) and outranks(session, second_id, gym.admin)
        assert not outranks(session, gym.desk, gym.admin) and not outranks(session, second_id, gym.owner)
    headers = gym.login("manager@example.invalid")
    body = {"branch_ids": [str(gym.branch)]}
    for target in (gym.admin, second_id):
        assert gym.client.put(f"/api/v1/admin/staff-accounts/{target}/branches", headers=headers,
                              json=body).status_code == 403


def test_owner_alerts_and_debt_alerts_need_finance_in_that_branch(gym):
    principal = SimpleNamespace(staff_id=gym.admin, organization_admin=True, is_admin=True, branch_id=None)
    with pytest.raises(HttpStatusError) as error:
        owner_alerts.list_debt_alerts(gym.factory, principal, gym.branch)
    assert error.value.status == 403
    with gym.factory.begin() as session:
        _assign(session, gym.admin, [Permission.FINANCE_READ], gym.branch)
    assert owner_alerts.list_debt_alerts(gym.factory, principal, gym.branch) == []
    with pytest.raises(HttpStatusError):
        owner_alerts.list_debt_alerts(gym.factory, principal, gym.other)


def test_second_factor_setup_asks_for_the_password(gym):
    headers = gym.login("owner@example.invalid")
    url = "/api/v1/admin/totp/setup"
    assert gym.client.post(url, headers=headers, json={}).status_code == 422
    assert gym.client.post(url, headers=headers, json={"password": "wrong-password"}).status_code == 403
    assert gym.client.post(url, headers=headers, json={"password": PASSWORD}).status_code == 200


def test_a_device_token_ends_with_the_trust_of_whoever_authorized_it(gym):
    with gym.factory.begin() as session:
        _device, token = provision_device(session, branch_id=gym.branch, station_code="SUR1",
                                          reception_station_id=None, provisioned_by=gym.desk, ttl_days=30)
    with gym.factory() as session:
        assert authenticate_device_token(session, token).branch_id == gym.branch
    with gym.factory.begin() as session:
        session.get(StaffUser, gym.desk).is_active = False
    with gym.factory() as session, pytest.raises(PublicDomainError) as error:
        authenticate_device_token(session, token)
    assert error.value.code == "sync_device_revoked"


def test_deactivating_a_roster_profile_ends_its_open_sessions(gym):
    with gym.factory.begin() as session:
        profile = session.query(StaffRosterProfile).filter_by(staff_user_id=gym.desk).one_or_none()
        if profile is None:
            profile = StaffRosterProfile(branch_id=gym.branch, staff_user_id=gym.desk, full_name="Desk", position="Desk")
            session.add(profile)
            session.flush()
        profile_id = profile.id
    owner = gym.login("owner@example.invalid")
    assert gym.client.get("/api/v1/members", headers=gym.desk_headers).status_code == 200
    changed = gym.client.patch(f"/api/v1/staff-roster/{profile_id}", headers=owner, json={"is_active": False})
    assert changed.status_code == 200, changed.text
    assert gym.client.get("/api/v1/members", headers=gym.desk_headers).status_code == 401


def test_bodies_are_limited_before_authentication(gym):
    big = b"x" * (1024 * 1024 + 1)
    for path in ("/api/v1/members", "/api/v1/orders", "/api/v1/not-a-route"):
        assert gym.client.post(path, content=big).status_code == 413, path
    small = gym.client.app.state.settings.auth_request_max_bytes + 1
    assert gym.client.post("/api/v1/auth/new-route", content=b"x" * small).status_code == 413


def test_pairing_guesses_are_capped_for_all_addresses_together(gym):
    state = gym.client.app.state
    state.settings.cors_allowed_origins = "https://app.example.test"
    headers = {"Origin": "https://app.example.test"}
    path, body = "/api/v1/auth/profile-access/pair", {"pairing_code": "000000"}
    assert gym.client.post(path, json=body, headers=headers).status_code == 401
    while state.auth_rate_limiter.allow("profile-pairing", 60, 900):
        pass
    assert gym.client.post(path, json=body, headers=headers).status_code == 429


def test_monitoring_accepts_text_that_the_database_refuses():
    monitor = Monitor()
    monitor.error("web", "bad\x00kind", "here\ud800", "a\x00b")
    [row] = monitor._errors.values()
    assert (row["kind"], row["location"], row["trace"]) == ("badkind", "here?", "ab")


def test_payroll_needs_the_compensation_permission(gym):
    principal = SimpleNamespace(staff_id=gym.admin, organization_admin=True, is_admin=True, branch_id=None)
    with gym.factory.begin() as session:
        _assign(session, gym.admin, [Permission.FINANCE_READ])
        with pytest.raises(HttpStatusError) as error:
            _authorize(session, principal, gym.branch)
        assert error.value.status == 403
        _assign(session, gym.admin, [Permission.STAFF_COMPENSATION_READ])
        _authorize(session, principal, gym.branch)


def test_only_the_admin_reads_voided_notes(gym):
    owner = gym.login("owner@example.invalid")
    with gym.factory.begin() as session:
        member = Member(member_number="1001", full_name="Ana Prueba", phone="+525512345678", status="active")
        session.add(member)
        session.flush()
        url = f"/api/v1/members/{member.id}/notes"
    note = gym.client.post(url, headers=owner, json={"body": "retirar"}).json()
    assert gym.client.post(f"{url}/{note['id']}/void", headers=owner).status_code == 200
    assert gym.client.get(f"{url}?include_voided=true", headers=gym.desk_headers).json() == []
    assert len(gym.client.get(f"{url}?include_voided=true", headers=owner).json()) == 1


def _payroll_expense(gym):
    with gym.factory.begin() as session:
        row = Expense(branch_id=gym.branch, shift_id=None, category="general", concept="Payroll", payee_name="Luis Real",
                      amount_minor=5000, payment_method="transfer", recorded_by_id=gym.owner,
                      idempotency_key="payroll-" + "a" * 64, request_fingerprint="b" * 64)
        session.add(row)
        session.flush()
        return row.id


def test_payroll_expenses_hide_the_payee_and_are_not_voided_here(gym):
    expense_id = _payroll_expense(gym)
    with gym.factory.begin() as session:
        _assign(session, gym.admin, [Permission.FINANCE_READ])
    owner, manager = gym.login("owner@example.invalid"), gym.login("manager@example.invalid")
    today = datetime.now(timezone.utc).date()
    url = f"/api/v1/admin/expenses?branch_id={gym.branch}&from={today - timedelta(days=2)}&to={today}"
    assert [row["payee_name"] for row in gym.client.get(url, headers=manager).json()["items"]] == ["Personal"]
    assert [row["payee_name"] for row in gym.client.get(url, headers=owner).json()["items"]] == ["Luis Real"]
    voided = gym.client.post(f"/api/v1/expenses/{expense_id}/void", headers=owner, json={"reason": "Duplicate"})
    assert voided.status_code == 409


def test_a_client_cannot_use_the_payroll_key_prefix(gym):
    response = gym.client.post(f"/api/v1/registers/{uuid4()}/expenses", headers={
        **gym.desk_headers, "Idempotency-Key": "payroll-mine"}, json={
        "category": "general", "concept": "Agua", "payee_name": "Tienda", "amount_minor": 100})
    assert response.status_code == 422


def test_an_admin_corrects_attendance_only_with_roster_management(gym):
    principal = SimpleNamespace(staff_id=gym.admin, organization_admin=True, is_admin=True, branch_id=None)
    with gym.factory.begin() as session:
        profile = StaffRosterProfile(branch_id=gym.branch, full_name="Ana", position="Desk")
        session.add(profile)
        session.flush()
        now = datetime.now(timezone.utc)
        record = StaffAttendanceRecord(profile_id=profile.id, branch_id=gym.branch, business_date=now.date(),
                                       occurred_at=now, recorded_by=gym.desk)
        session.add(record)
        session.flush()
        record_id = record.id
        _assign(session, gym.admin, [Permission.FINANCE_READ])
    # The reason is too short on purpose: 403 means refused by role, 422 means the role was enough.
    payload = SimpleNamespace(reason="x")
    for expected, permission in ((403, Permission.STAFF_ROSTER_MANAGE), (422, None)):
        with pytest.raises(HttpStatusError) as error:
            record_staff_attendance_correction(gym.factory, principal, record_id, payload)
        assert error.value.status == expected
        if permission:
            with gym.factory.begin() as session:
                _assign(session, gym.admin, [permission])


@pytest.mark.parametrize("intent", ["../payments/1", "ORD1?x=1", "ORD1/", "ORD1 "])
def test_a_card_intent_id_cannot_change_the_provider_path(intent):
    body = {"items": [{"product_id": str(uuid4()), "quantity": 1}], "expected_total_minor": 100, "card_intent_id": intent}
    with pytest.raises(ValidationError) as error:
        CardProductSaleRequest.model_validate(body)
    assert "card_intent_id" in str(error.value)


def test_deactivating_an_admin_ends_the_trust_of_their_computers(gym):
    gym.login("manager@example.invalid")
    owner = gym.login("owner@example.invalid")
    response = gym.client.post(f"/api/v1/admin/staff-accounts/deactivate/{gym.admin}", headers=owner)
    assert response.status_code == 204, response.text
    with gym.factory() as session:
        devices = session.query(AdminTrustedDevice).filter_by(staff_id=gym.admin).all()
        assert devices and all(row.revoked_at is not None for row in devices)


def test_a_revoked_branch_is_not_offered_again_as_assigned(gym):
    with gym.factory.begin() as session:
        session.add(StaffRosterProfile(branch_id=gym.branch, staff_user_id=gym.desk, full_name="Ana", position="Desk"))
    owner = gym.login("owner@example.invalid")
    url = f"/api/v1/admin/staff-accounts/{gym.desk}/branches"
    assert gym.client.get(url, headers=owner).json()["branch_ids"] == [str(gym.branch)]
    with gym.factory.begin() as session:
        session.query(RoleGrant).filter_by(staff_id=gym.desk).update({"is_active": False})
    assert gym.client.get(url, headers=owner).json()["branch_ids"] == []


def test_enabling_the_second_factor_cancels_logins_waiting_for_an_email(gym):
    owner = gym.login("owner@example.invalid")
    waiting = gym.client.post("/api/v1/auth/sessions", json={
        "login_identifier": "owner@example.invalid", "password": PASSWORD, "category": "phone"})
    assert waiting.status_code == 202, waiting.text
    secret = gym.client.post("/api/v1/admin/totp/setup", headers=owner, json={"password": PASSWORD}).json()["secret"]
    code = totp_code(secret, current_step(datetime.now(timezone.utc)))
    assert gym.client.post("/api/v1/admin/totp/confirm", headers=owner, json={"code": code}).status_code == 200
    with gym.factory() as session:
        rows = session.query(AdminLoginApproval).filter_by(staff_id=gym.owner, consumed_at=None).all()
        assert rows and all(row.revoked_at is not None for row in rows)


def test_a_number_stored_twice_in_different_formats_identifies_nobody(gym):
    with gym.factory.begin() as session:
        session.add(Member(member_number="1", full_name="Ana", phone="+525512345678", phone_key="525512345678",
                           status="active"))
        session.flush()
        assert match_member(session, "+525512345678").full_name == "Ana"
        session.add(Member(member_number="2", full_name="Luis", phone="55 1234 5678", phone_key="5512345678",
                           status="active"))
        session.flush()
        assert match_member(session, "+525512345678") is None


def test_admin_approval_routes_refuse_a_cross_site_form(gym):
    for path in (f"/api/v1/auth/devices/approval/{uuid4()}/totp",
                 f"/api/v1/auth/devices/approval/{uuid4()}/poll"):
        assert gym.client.post(path, content=b"{}", headers={"Content-Type": "text/plain"}).status_code == 415, path


def test_a_station_does_not_count_pin_failures_of_an_employee_without_access(gym):
    raw = "s" * 43
    now = datetime.now(timezone.utc)
    with gym.factory.begin() as session:
        profile = StaffRosterProfile(branch_id=gym.branch, staff_user_id=gym.desk, full_name="Ana", position="Desk")
        session.add_all([profile, ReceptionStation(
            branch_id=gym.branch, created_by=gym.owner, credential_digest=hashlib.sha256(raw.encode()).hexdigest(),
            created_at=now, expires_at=now + timedelta(days=1))])
        session.query(RoleGrant).filter_by(staff_id=gym.desk).update({"is_active": False})
        session.flush()
        profile_id = profile.id
    with pytest.raises(AuthorizationDenied):
        issue_reception_session(gym.factory, raw, profile_id, "9999")
    with gym.factory() as session:
        assert session.query(StaffCredential).filter_by(staff_id=gym.desk).one().failed_attempts == 0


def test_an_offline_oversell_does_not_stop_the_next_opening(gym):
    with gym.factory.begin() as session:
        register = CashRegister(branch_id=gym.branch, name="Caja", code="caja", status="active")
        product = Product(code="agua", name="Agua", unit="piece", price_minor=1500, is_active=True, created_by=gym.owner)
        session.add_all([register, product])
        session.flush()
        session.add(StockInitialization(branch_id=gym.branch, product_id=product.id, quantity=1, initialized_by=gym.owner))
        session.add(StockMovement(branch_id=gym.branch, product_id=product.id, kind="waste", quantity=3, reason="Test",
                                  recorded_by=gym.desk, idempotency_key="oversell"))
        session.flush()
        snapshot = capture_register_inventory_snapshot(session, register_id=register.id, actor_id=gym.desk)
        assert [item.expected_quantity for item in snapshot.items] == [0]


def test_consulting_members_does_not_allow_deposits_entries_or_cash_figures(gym):
    with gym.factory.begin() as session:
        register = CashRegister(branch_id=gym.branch, name="Caja", code="caja", status="active")
        session.add(register)
        session.flush()
        register_id = register.id
        session.query(RoleGrant).filter_by(staff_id=gym.desk).update({"is_active": False})
        _assign(session, gym.desk, [Permission.MEMBER_OPERATIONAL_READ], gym.branch)
    keyed = {**gym.desk_headers, "Idempotency-Key": "consult-1"}
    deposit = gym.client.post(f"/api/v1/registers/{register_id}/member-credit-deposits", headers=keyed,
                              json={"member_id": str(uuid4()), "amount_minor": 100})
    entry = gym.client.post(f"/api/v1/member-check-ins/branches/{gym.branch}/periods/{uuid4()}", headers=keyed)
    history = f"/api/v1/shifts?register_id={register_id}"
    assert (deposit.status_code, entry.status_code) == (403, 403), (deposit.text, entry.text)
    assert gym.client.get(history, headers=gym.desk_headers).status_code == 403
    with gym.factory.begin() as session:
        _assign(session, gym.desk, [Permission.FINANCE_READ], gym.branch)
    assert gym.client.get(history, headers=gym.desk_headers).status_code == 200


def test_removing_the_developer_profile_closes_a_login_without_other_use(gym):
    create_developer(gym.factory, "dev@example.invalid", "Synthetic-Pass-2026")
    assert set_developer(gym.factory, "dev@example.invalid", False) is True
    with gym.factory.begin() as session:
        staff = session.query(StaffUser).filter_by(login_identifier="dev@example.invalid").one()
        assert not session.query(RoleGrant).filter_by(staff_id=staff.id, is_active=True).count()
        _assign(session, gym.admin, [Permission.FINANCE_READ])
    assert set_developer(gym.factory, "manager@example.invalid", False) is False
    assert set_developer(gym.factory, "owner@example.invalid", False) is False


def test_recovery_refuses_a_short_password(gym):
    body = {"token": "a" * 43, "new_password": "short"}
    assert gym.client.post("/api/v1/auth/recovery/complete", json=body).status_code == 422


def test_approving_a_device_needs_the_code_of_the_browser_that_asked(gym):
    from app.auth.admin import approval_code, approve_admin_login
    now = datetime.now(timezone.utc)
    raw = {"good": "g" * 43, "bad": "b" * 43}
    with gym.factory.begin() as session:
        rows = {name: AdminLoginApproval(
            staff_id=gym.admin, category=category, approval_token_digest=hashlib.sha256(token.encode()).hexdigest(),
            poll_token_digest=hashlib.sha256((token + "poll").encode()).hexdigest(), created_at=now,
            expires_at=now + timedelta(minutes=5))
            for (name, token), category in zip(raw.items(), ("computer", "phone"))}
        session.add_all(rows.values())
        session.flush()
        codes = {name: approval_code(row.id) for name, row in rows.items()}
    wrong = "0000" if codes["bad"] != "0000" else "1111"
    assert gym.client.post("/api/v1/auth/devices/approve", json={"token": raw["good"]}).status_code == 422
    assert not approve_admin_login(gym.factory, raw["bad"], uuid4(), code=wrong)
    assert not approve_admin_login(gym.factory, raw["bad"], uuid4(), code=codes["bad"]), "one try per link"
    assert approve_admin_login(gym.factory, raw["good"], uuid4(), code=codes["good"].lower())


def test_a_whatsapp_sender_over_the_hourly_limit_gets_no_reply(gym, monkeypatch):
    from app.db.models.notifications import WhatsappInboxMessage
    from app.gimi import whatsapp
    monkeypatch.setattr(whatsapp, "MESSAGES_PER_HOUR", 2)
    for number, sender in enumerate(["5215511112222"] * 3 + ["5215533334444"]):
        whatsapp._process(gym.factory, {"id": f"wamid.{number}", "from": sender, "type": "text", "text": {"body": "hola"}})
    with gym.factory() as session:
        rows = session.query(WhatsappInboxMessage).order_by(WhatsappInboxMessage.provider_message_id).all()
        assert [row.reply_outbox_id is not None for row in rows] == [True, True, False, True]


def test_offline_actor_needs_a_recent_sign_in_in_the_branch(gym):
    from app.sync.devices import signed_in_around
    now = datetime.now(timezone.utc)
    with gym.factory() as session:
        assert signed_in_around(session, gym.desk, gym.branch, now)
        assert not signed_in_around(session, gym.desk, gym.other, now)
        assert not signed_in_around(session, gym.desk, gym.branch, now - timedelta(days=2))
        assert not signed_in_around(session, uuid4(), gym.branch, now)


def test_salary_changes_need_the_compensation_permission(gym):
    from app.errors import HttpStatusError
    from app.staff.roster import update_staff_profile
    from app.staff.schemas import StaffRosterUpdate
    with gym.factory.begin() as session:
        profile = StaffRosterProfile(branch_id=gym.branch, full_name="Ana", position="Desk")
        session.add(profile)
        session.flush()
        profile_id = profile.id
        _assign(session, gym.admin, [Permission.STAFF_ROSTER_READ, Permission.STAFF_ROSTER_MANAGE, Permission.FINANCE_READ])
    actor = SimpleNamespace(staff_id=gym.admin, is_admin=True, branch_id=None)
    change = StaffRosterUpdate(monthly_salary_minor=500000)
    with pytest.raises(HttpStatusError):
        update_staff_profile(gym.factory, actor, profile_id, change)
    with gym.factory.begin() as session:
        _assign(session, gym.admin, [Permission.STAFF_COMPENSATION_READ])
    assert update_staff_profile(gym.factory, actor, profile_id, change).monthly_salary_minor == 500000


def test_only_the_owner_voids_expenses(gym):
    with gym.factory.begin() as session:
        _assign(session, gym.admin, [Permission.FINANCE_READ])
        row = Expense(branch_id=gym.branch, shift_id=None, category="general", concept="Agua", payee_name="Tienda",
                      amount_minor=5000, payment_method="transfer", recorded_by_id=gym.owner,
                      idempotency_key="water-1", request_fingerprint="b" * 64)
        session.add(row)
        session.flush()
        url = f"/api/v1/expenses/{row.id}/void"
    owner, manager = gym.login("owner@example.invalid"), gym.login("manager@example.invalid")
    assert gym.client.post(url, headers=manager, json={"reason": "Duplicate"}).status_code == 403
    assert gym.client.post(url, headers=owner, json={"reason": "Duplicate"}).status_code == 200


def test_reception_edits_a_member_but_not_its_status(gym):
    created = gym.client.post("/api/v1/members", headers=gym.desk_headers, json={
        "member_number": "SOC-STATUS", "full_name": "Eva Sol", "phone": "5550001111"})
    assert created.status_code == 201, created.text
    url, status = f"/api/v1/members/{created.json()['id']}", created.json()["status"]
    assert gym.client.patch(url, headers=gym.desk_headers, json={"full_name": "Eva Luna", "status": status}).status_code == 200
    assert gym.client.patch(url, headers=gym.desk_headers, json={"status": "suspended"}).status_code == 403
    owner = gym.login("owner@example.invalid")
    assert gym.client.patch(url, headers=owner, json={"status": "suspended"}).status_code == 200
