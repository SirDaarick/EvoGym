from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.auth.passwords import verify_admin_password
from app.db.base import Base
from app.db.models import AdminAuthEvent, AdminLoginApproval, AdminPasswordCredential, AdminRecoveryToken
from app.main import create_app
from tests.test_admin_auth import FakeRecoveryDelivery, complete_device_login, configured_settings, seed_admin

LOGIN = "owner@example.invalid"
OLD = "synthetic-admin-password"
NEW = "Synthetic-new-1"
PATH = "/api/v1/admin/password"


@pytest.fixture
def setup(tmp_path):
    url = f"sqlite+pysqlite:///{(tmp_path / 'password.db').as_posix()}"
    engine = create_engine(url)
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    staff_id = seed_admin(factory, login=LOGIN, password=OLD, is_owner=True)
    delivery = FakeRecoveryDelivery()
    yield create_app(configured_settings(url, admin_lockout_attempts=3), recovery_delivery=delivery), factory, delivery, staff_id
    engine.dispose()


def _login(client, delivery, category="computer"):
    response = complete_device_login(client, delivery, LOGIN, OLD, category)
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _body(current=OLD, new=NEW):
    return {"current_password": current, "new_password": new}


def _credential(factory, staff_id):
    with factory() as session:
        return session.scalar(select(AdminPasswordCredential).where(AdminPasswordCredential.staff_id == staff_id))


def test_change_keeps_this_session_and_ends_every_other_way_in(setup):
    app, factory, delivery, staff_id = setup
    with TestClient(app) as here, TestClient(app) as other, TestClient(app) as waiting:
        mine, theirs = _login(here, delivery), _login(other, delivery, "phone")
        assert waiting.post("/api/v1/auth/sessions", json={
            "login_identifier": LOGIN, "password": OLD, "category": "computer"}).status_code == 202
        assert here.post("/api/v1/auth/recovery/start", json={"login_identifier": LOGIN}).status_code == 202

        changed = here.post(PATH, headers=mine, json=_body())
        assert changed.status_code == 204
        assert changed.headers["cache-control"] == "no-store"

        assert here.get("/api/v1/admin/sessions", headers=mine).status_code == 200
        assert here.post("/api/v1/auth/refresh", json={"category": "computer"}).status_code == 200
        assert other.get("/api/v1/admin/sessions", headers=theirs).status_code == 401
        assert other.post("/api/v1/auth/refresh", json={"category": "phone"}).status_code == 401

        login = {"login_identifier": LOGIN, "category": "phone"}
        assert other.post("/api/v1/auth/sessions", json={**login, "password": OLD}).status_code == 401
        assert other.post("/api/v1/auth/sessions", json={**login, "password": NEW}).status_code == 201
    with factory() as session:
        assert session.scalars(select(AdminLoginApproval).where(
            AdminLoginApproval.consumed_at.is_(None), AdminLoginApproval.revoked_at.is_(None))).all() == []
        tokens = session.scalars(select(AdminRecoveryToken)).all()
        assert tokens and all(token.revoked_at is not None for token in tokens)
        event = session.scalars(select(AdminAuthEvent).where(AdminAuthEvent.action == "admin_password_changed")).one()
        assert event.actor_id == event.subject_staff_id == staff_id


def test_wrong_current_password_counts_towards_the_lockout(setup):
    app, factory, delivery, staff_id = setup
    with TestClient(app) as client:
        headers = _login(client, delivery)
        for attempt in range(1, 4):
            assert client.post(PATH, headers=headers, json=_body(current="wrong")).status_code == 403
            assert _credential(factory, staff_id).failed_attempts == attempt
        # Locked: not even the right password works.
        assert client.post(PATH, headers=headers, json=_body()).status_code == 403
        assert verify_admin_password(OLD, _credential(factory, staff_id).password_hash)
        with factory.begin() as session:
            session.scalar(select(AdminPasswordCredential)).locked_until = datetime.now(timezone.utc) - timedelta(seconds=1)
        assert client.post(PATH, headers=headers, json=_body()).status_code == 204
        assert _credential(factory, staff_id).failed_attempts == 0


def test_right_password_does_not_refill_the_second_factor_guesses(setup):
    app, factory, delivery, staff_id = setup
    with TestClient(app) as client:
        headers = _login(client, delivery)
        with factory.begin() as session:
            credential = session.scalar(select(AdminPasswordCredential))
            credential.failed_attempts = 2
            credential.totp_secret_encrypted = "synthetic"
            credential.totp_enabled_at = datetime.now(timezone.utc)
        assert client.post(PATH, headers=headers, json=_body()).status_code == 204
        assert _credential(factory, staff_id).failed_attempts == 2


def test_weak_password_missing_session_and_non_json_are_rejected(setup):
    app, factory, delivery, staff_id = setup
    with TestClient(app) as client:
        headers = _login(client, delivery)
        weak = client.post(PATH, headers=headers, json=_body(new="onlylowercase"))
        assert weak.status_code == 422 and "onlylowercase" not in weak.text
        assert client.post(PATH, json=_body()).status_code == 401
        assert client.post(PATH, headers=headers, data=_body()).status_code == 415
        assert client.post(PATH, headers=headers, json=_body(current="x" * 9000)).status_code == 413
        assert verify_admin_password(OLD, _credential(factory, staff_id).password_hash)
