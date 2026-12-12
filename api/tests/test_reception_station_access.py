"""A computer an Admin authorized as the reception of one branch (cookie-bound station)."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.auth.authorization import AuthorizationDenied, Permission
from app.auth.hashing import hash_pin
from app.auth.devices import issue_device_pairing_code
from app.auth.profile_access import issue_profile_session, paired_profile_choices
from app.auth.sessions import validate_session
from app.db.base import Base
from app.db.models import Branch, OrganizationOwner, ReceptionStation, RoleGrant, StaffCredential, StaffUser
from app.main import create_app
from test_admin_auth import FakeRecoveryDelivery, complete_device_login, configured_settings, seed_admin
from test_profile_access import _add_profile, _seed_employee

ORIGIN = {"Origin": "https://trusted.example"}
COOKIE = "evogym_profile_access"
BASE = "/api/v1/auth/profile-access"
AUTHORIZE = "/api/v1/auth/profile-access/station"
STATIONS = "/api/v1/admin/staff-accounts/reception-stations"


@contextmanager
def _gym(tmp_path):
    url = f"sqlite+pysqlite:///{(tmp_path / 'station.db').as_posix()}"
    engine = create_engine(url)
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine)
    delivery = FakeRecoveryDelivery()
    try:
        admin_id = seed_admin(factory, is_owner=True)
        with factory.begin() as session:
            session.add(OrganizationOwner(id=1, staff_id=admin_id))
        ana, branch = _seed_employee(factory, "ana@example.invalid", "centro")
        ana_profile = _add_profile(factory, ana, branch, "Ana")
        with factory.begin() as session:
            beto_user = StaffUser(login_identifier="beto@example.invalid")
            session.add(beto_user)
            session.flush()
            session.add(RoleGrant(staff_id=beto_user.id, role="receptionist", scope_kind="branch", branch_id=branch))
            beto = beto_user.id
        beto_profile = _add_profile(factory, beto, branch, "Beto", pin="135791")
        other, other_branch = _seed_employee(factory, "carla@example.invalid", "norte")
        other_profile = _add_profile(factory, other, other_branch, "Carla")
        app = create_app(configured_settings(url, cors_allowed_origins="https://trusted.example"),
                         recovery_delivery=delivery)
        with TestClient(app) as client:
            yield SimpleNamespace(client=client, factory=factory, delivery=delivery, admin=admin_id, branch=branch,
                                  ana=ana, ana_profile=ana_profile, beto=beto, beto_profile=beto_profile,
                                  other_branch=other_branch, other_profile=other_profile)
    finally:
        engine.dispose()


def _authorize(gym):
    login = complete_device_login(gym.client, gym.delivery, "owner@example.invalid", "synthetic-admin-password")
    bearer = {"Authorization": f"Bearer {login.json()['access_token']}"}
    response = gym.client.post(AUTHORIZE, json={"branch_id": str(gym.branch)}, headers={**ORIGIN, **bearer})
    assert response.status_code == 201, response.text
    return bearer, response


def _enter(gym, profile, pin, branch=None):
    return gym.client.post(f"{BASE}/sessions", headers=ORIGIN, json={
        "profile_id": str(profile), "branch_id": str(branch or gym.branch), "pin": pin})


def _valid(gym, response):
    validate_session(gym.factory, response.json()["access_token"], Permission.MEMBER_OPERATIONAL_READ)


def test_admin_login_alone_does_not_link_the_computer(tmp_path):
    with _gym(tmp_path) as gym:
        complete_device_login(gym.client, gym.delivery, "owner@example.invalid", "synthetic-admin-password")
        assert gym.client.cookies.get(COOKIE) is None
        assert gym.client.get(f"{BASE}/context").status_code == 401


def test_authorized_computer_lists_only_its_branch_and_ends_the_admin_session(tmp_path):
    with _gym(tmp_path) as gym:
        bearer, response = _authorize(gym)
        credential = gym.client.cookies.get(COOKIE)
        assert credential and credential not in response.text
        cookie = response.headers["set-cookie"].lower()
        assert "httponly" in cookie and "samesite=strict" in cookie and f"path={BASE}" in cookie
        assert response.headers["cache-control"] == "no-store"
        assert gym.client.get("/api/v1/admin/profile-access/choices", headers=bearer).status_code == 401
        assert gym.client.post("/api/v1/auth/refresh", json={"category": "computer"}).status_code == 401

        context = gym.client.get(f"{BASE}/context")
        assert context.status_code == 200
        body = context.json()
        assert [row["display_name"] for row in body["identities"]] == ["Ana", "Beto"]
        assert all([b["branch_id"] for b in row["branch_profiles"]] == [str(gym.branch)] for row in body["identities"])
        assert body["device"] == {"kind": "station", "branch_id": str(gym.branch), "branch_name": "Centro Branch"}


def test_authorizing_requires_an_admin_and_the_exact_origin(tmp_path):
    with _gym(tmp_path) as gym:
        payload = {"branch_id": str(gym.branch)}
        assert gym.client.post(AUTHORIZE, json=payload, headers=ORIGIN).status_code == 401
        login = complete_device_login(gym.client, gym.delivery, "owner@example.invalid", "synthetic-admin-password")
        bearer = {"Authorization": f"Bearer {login.json()['access_token']}"}
        assert gym.client.post(AUTHORIZE, json=payload, headers=bearer).status_code == 403
        assert gym.client.cookies.get(COOKIE) is None


def test_each_employee_enters_with_their_own_pin_and_replaces_the_previous_session(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        assert _enter(gym, gym.ana_profile, "135791").status_code == 401
        ana = _enter(gym, gym.ana_profile, "246810")
        assert ana.status_code == 201, ana.text
        assert ana.json()["purpose"] == "reception"
        assert "max-age=7776000" in ana.headers["set-cookie"].lower()
        _valid(gym, ana)

        # A wrong PIN must not throw out whoever is working.
        assert _enter(gym, gym.beto_profile, "000000").status_code == 401
        _valid(gym, ana)

        beto = _enter(gym, gym.beto_profile, "135791")
        assert beto.status_code == 201
        _valid(gym, beto)
        with pytest.raises(AuthorizationDenied):
            _valid(gym, ana)


def test_station_cannot_open_profiles_of_another_branch(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        assert _enter(gym, gym.other_profile, "246810", gym.other_branch).status_code == 401


def test_station_session_does_not_touch_the_employee_phone(tmp_path):
    with _gym(tmp_path) as gym:
        from app.auth.profile_access import bind_profile_access
        phone = bind_profile_access(gym.factory, issue_device_pairing_code(gym.factory, gym.admin, gym.ana).raw_code)
        on_phone = issue_profile_session(gym.factory, gym.ana_profile, gym.branch, "246810",
                                         paired_credential=phone.credential)
        _authorize(gym)
        assert _enter(gym, gym.ana_profile, "246810").status_code == 201
        validate_session(gym.factory, on_phone.access_token, Permission.MEMBER_OPERATIONAL_READ)


def test_only_a_correct_pin_renews_the_station_for_ninety_days(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        credential = gym.client.cookies.get(COOKIE)
        start = datetime.now(timezone.utc)

        def expiry():
            with gym.factory() as session:
                return session.scalar(select(ReceptionStation)).expires_at.replace(tzinfo=timezone.utc)

        def enter(day, pin="246810"):
            return issue_profile_session(gym.factory, gym.ana_profile, gym.branch, pin, paired_credential=credential,
                                         clock=lambda: start + timedelta(days=day))

        original = expiry()
        paired_profile_choices(gym.factory, credential, clock=lambda: start + timedelta(days=40))
        with pytest.raises(AuthorizationDenied):
            enter(40, "000000")
        assert expiry() == original
        for day in (80, 160, 240):
            enter(day)
            assert expiry() == start + timedelta(days=day + 90)
        with pytest.raises(AuthorizationDenied):
            enter(331)
        with pytest.raises(AuthorizationDenied):
            paired_profile_choices(gym.factory, credential, clock=lambda: start + timedelta(days=331))


def test_employee_cannot_unlink_or_replace_the_station(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        credential = gym.client.cookies.get(COOKIE)
        code = issue_device_pairing_code(gym.factory, gym.admin, gym.ana).raw_code
        paired = gym.client.post(f"{BASE}/pair", json={"pairing_code": code}, headers=ORIGIN)
        assert paired.status_code == 409
        unlinked = gym.client.post(f"{BASE}/logout", json={}, headers=ORIGIN)
        assert unlinked.status_code == 403
        assert gym.client.cookies.get(COOKIE) == credential
        assert _enter(gym, gym.ana_profile, "246810").status_code == 201


def test_admin_revocation_closes_the_station_and_its_session(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        ana = _enter(gym, gym.ana_profile, "246810")
        device = gym.client.post("/api/v1/auth/sessions", json={
            "login_identifier": "owner@example.invalid", "password": "synthetic-admin-password", "category": "computer"})
        assert device.status_code == 201, device.text
        bearer = {"Authorization": f"Bearer {device.json()['access_token']}"}
        listed = gym.client.get(f"{STATIONS}?branch_id={gym.branch}", headers=bearer).json()["stations"]
        assert gym.client.post(f"{STATIONS}/{listed[0]['id']}/revoke?branch_id={gym.branch}",
                               headers=bearer).status_code == 204
        with pytest.raises(AuthorizationDenied):
            _valid(gym, ana)
        assert gym.client.get(f"{BASE}/context").status_code == 401
        assert _enter(gym, gym.ana_profile, "246810").status_code == 401
        # The dead credential no longer blocks linking this device again.
        code = issue_device_pairing_code(gym.factory, gym.admin, gym.ana).raw_code
        assert gym.client.post(f"{BASE}/pair", json={"pairing_code": code}, headers=ORIGIN).status_code == 200


def test_linking_the_same_computer_again_replaces_its_previous_station(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        first = gym.client.cookies.get(COOKIE)
        login = gym.client.post("/api/v1/auth/sessions", json={
            "login_identifier": "owner@example.invalid", "password": "synthetic-admin-password", "category": "computer"})
        bearer = {"Authorization": f"Bearer {login.json()['access_token']}"}
        moved = gym.client.post(AUTHORIZE, json={"branch_id": str(gym.other_branch)}, headers={**ORIGIN, **bearer})
        assert moved.status_code == 201
        with pytest.raises(AuthorizationDenied):
            paired_profile_choices(gym.factory, first)
        assert [row["display_name"] for row in gym.client.get(f"{BASE}/context").json()["identities"]] == ["Carla"]


def test_admin_can_revoke_a_station_from_a_phone_but_not_create_one(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        login = complete_device_login(gym.client, gym.delivery, "owner@example.invalid",
                                      "synthetic-admin-password", "phone")
        bearer = {"Authorization": f"Bearer {login.json()['access_token']}"}
        assert gym.client.post(AUTHORIZE, json={"branch_id": str(gym.branch)},
                               headers={**ORIGIN, **bearer}).status_code == 401
        listed = gym.client.get(f"{STATIONS}?branch_id={gym.branch}", headers=bearer)
        assert listed.status_code == 200
        assert gym.client.post(f"{STATIONS}/{listed.json()['stations'][0]['id']}/revoke?branch_id={gym.branch}",
                               headers=bearer).status_code == 204
        assert gym.client.get(f"{BASE}/context").status_code == 401


def test_profile_entry_is_rate_limited_and_bounded(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        oversized = gym.client.post(f"{BASE}/sessions", content=b"{" + b" " * 9000 + b"}",
                                    headers={**ORIGIN, "Content-Type": "application/json"})
        assert oversized.status_code == 413
        statuses = [gym.client.get(f"{BASE}/context").status_code for _ in range(101)]
        assert statuses[0] == 200 and statuses[-1] == 429


def test_admin_password_recovery_keeps_the_station_working(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        ana = _enter(gym, gym.ana_profile, "246810")
        assert gym.client.post("/api/v1/auth/recovery/start",
                               json={"login_identifier": "owner@example.invalid"}).status_code == 202
        token = gym.delivery.recovery_links[-1][1].split("token=", 1)[1]
        with gym.factory.begin() as session:
            from app.db.models import AdminRecoveryToken
            session.scalar(select(AdminRecoveryToken)).delivery_status = "sent"
        assert gym.client.post("/api/v1/auth/recovery/complete",
                               json={"token": token, "new_password": "another-synthetic-password"}).status_code == 204
        _valid(gym, ana)
        assert _enter(gym, gym.beto_profile, "135791").status_code == 201


def test_deactivated_people_and_branches_lose_the_station(tmp_path):
    with _gym(tmp_path) as gym:
        _authorize(gym)
        with gym.factory.begin() as session:
            session.get(StaffUser, gym.beto).is_active = False
        names = [row["display_name"] for row in gym.client.get(f"{BASE}/context").json()["identities"]]
        assert names == ["Ana"]
        assert _enter(gym, gym.beto_profile, "135791").status_code == 401
        with gym.factory.begin() as session:
            session.get(Branch, gym.branch).is_active = False
        assert _enter(gym, gym.ana_profile, "246810").status_code == 401


def test_first_pin_is_set_on_the_station_without_an_admin(tmp_path):
    with _gym(tmp_path) as gym:
        with gym.factory.begin() as session:
            credential = session.scalar(select(StaffCredential).where(StaffCredential.staff_id == gym.ana))
            credential.secret_hash = hash_pin("314159")
            credential.pin_change_required = True
            credential.initial_pin_expires_at = datetime.now(timezone.utc) + timedelta(days=7)
        _authorize(gym)
        pin = "314159"
        setup = _enter(gym, gym.ana_profile, pin)
        assert setup.json()["status"] == "setup_required"
        body = {"profile_id": str(gym.ana_profile), "branch_id": str(gym.branch)}
        changed = gym.client.post(f"{BASE}/first-pin-change", headers=ORIGIN,
                                  json={**body, "current_pin": pin, "new_pin": "975310"})
        assert changed.status_code == 204, changed.text
        assert _enter(gym, gym.ana_profile, "975310").status_code == 201


def test_pin_attempts_without_an_authorized_device_never_reach_the_pin_counter(tmp_path):
    with _gym(tmp_path) as gym:
        gym.client.cookies.set(COOKIE, "x" * 43)
        for _ in range(6):
            assert _enter(gym, gym.ana_profile, "000000").status_code == 401
        with gym.factory() as session:
            row = session.scalar(select(StaffCredential).where(StaffCredential.staff_id == gym.ana))
            assert row.failed_attempts == 0 and row.locked_until is None


def test_pin_login_without_a_device_check_is_gone(tmp_path):
    with _gym(tmp_path) as gym:
        response = gym.client.post("/api/v1/auth/staff/sessions", json={
            "login_identifier": "ana@example.invalid", "pin": "246810", "branch_id": str(gym.branch)})
        assert response.status_code in (404, 405)


def test_a_device_cannot_lock_the_pin_of_people_it_could_never_let_in(tmp_path):
    with _gym(tmp_path) as gym:
        code = issue_device_pairing_code(gym.factory, gym.admin, gym.ana, ttl_seconds=600).raw_code
        phone = TestClient(gym.client.app)  # shares the running app; its own lifespan would shut it down
        assert phone.post(f"{BASE}/pair", json={"pairing_code": code}, headers=ORIGIN).status_code in (200, 201)
        assert phone.post(f"{BASE}/sessions", headers=ORIGIN, json={
            "profile_id": str(gym.beto_profile), "branch_id": str(gym.branch), "pin": "000000"}).status_code == 401
        _authorize(gym)
        assert _enter(gym, gym.other_profile, "000000", gym.other_branch).status_code == 401
        with gym.factory() as session:
            assert set(session.scalars(select(StaffCredential.failed_attempts))) == {0}


def test_first_pin_change_without_an_authorized_device_is_unauthorized(tmp_path):
    with _gym(tmp_path) as gym:
        gym.client.cookies.set(COOKIE, "x" * 43, path=BASE)
        response = gym.client.post(f"{BASE}/first-pin-change", headers=ORIGIN, json={
            "profile_id": str(gym.ana_profile), "branch_id": str(gym.branch), "current_pin": "246810", "new_pin": "975310"})
        assert response.status_code == 401
