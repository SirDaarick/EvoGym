"""Developer profile: who can sign in as Admin, recovery links, email test, installed version and last backup."""
from datetime import datetime, timedelta, timezone
import smtplib

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from admin_session_helpers import approved_admin_headers
from app.cli.grant_developer import create_developer
from app.db.models import AdminRecoveryToken, OrganizationOwner, StaffUser, SystemEvent
from app.main import create_app
from test_admin_auth import FakeRecoveryDelivery, configured_settings, seed_admin
from test_shifts import _seed_branch, _seed_receptionist, _setup_db

BASE = "/api/v1/developer/access"
OWNER, DEVELOPER, PASSWORD = "duena@example.invalid", "dev@example.invalid", "Synthetic-Dev-Password-1"


class SmtpDelivery(FakeRecoveryDelivery):
    failure: Exception | None = None

    def __init__(self):
        super().__init__()
        self.tests = []

    def enqueue_recovery_link(self, email, link):
        if self.failure:
            raise self.failure
        super().enqueue_recovery_link(email, link)

    def send_test_email(self, email):
        if self.failure:
            raise self.failure
        self.tests.append(email)


class Gym:
    def __init__(self, url, factory, delivery, **settings):
        self.factory, self.delivery = factory, delivery
        self.owner = seed_admin(factory, login=OWNER, is_owner=True)
        with factory.begin() as session:
            session.add(OrganizationOwner(id=1, staff_id=self.owner))
        create_developer(factory, DEVELOPER, PASSWORD)
        self.client = TestClient(create_app(configured_settings(url, **settings), recovery_delivery=delivery))
        self.client.__enter__()  # runs the app startup; the fixture closes it
        self.headers = approved_admin_headers(self.client, delivery, login=DEVELOPER, password=PASSWORD)

    def access(self):
        response = self.client.get(BASE, headers=self.headers)
        assert response.status_code == 200, response.text
        return response.json()

    def recover(self, staff_id):
        return self.client.post(f"{BASE}/{staff_id}/recovery", headers=self.headers)


@pytest.fixture
def make_gym(tmp_path):
    url, engine, factory = _setup_db(tmp_path)
    opened = []

    def make(delivery, **settings):
        opened.append(Gym(url, factory, delivery, **settings))
        return opened[-1]

    yield make
    for gym in opened:
        gym.client.__exit__(None, None, None)
    engine.dispose()


SMTP = {"admin_approval_delivery": "smtp", "smtp_host": "smtp.example.invalid", "smtp_from": "no-reply@example.invalid"}


def test_lists_accounts_without_secrets(make_gym):
    gym = make_gym(SmtpDelivery(), version="abc1234", **SMTP)
    body = gym.access()
    accounts = {row["login"]: row for row in body["accounts"]}
    assert list(accounts) == [OWNER, DEVELOPER]
    owner, developer = accounts[OWNER], accounts[DEVELOPER]
    assert (owner["is_owner"], owner["is_developer"], owner["active"], owner["can_recover"]) == (True, False, True, True)
    assert owner["recovery_email"] == "d***@example.invalid" and owner["last_login_at"] is None
    assert developer["is_developer"] is True and developer["last_login_at"]
    assert (body["version"], body["email_delivery"], body["last_backup_at"], body["recoveries"]) == ("abc1234", "smtp", None, [])
    assert "hash" not in str(body)


def test_only_a_developer_reaches_the_access_section(make_gym):
    gym = make_gym(SmtpDelivery(), **SMTP)
    _, token = _seed_receptionist(gym.factory, _seed_branch(gym.factory))
    owner = approved_admin_headers(gym.client, gym.delivery, login=OWNER)
    for headers, status in ((owner, 403), ({"Authorization": f"Bearer {token}"}, 401), ({}, 401)):
        assert gym.client.get(BASE, headers=headers).status_code == status
        assert gym.client.post(f"{BASE}/{gym.owner}/recovery", headers=headers).status_code == status
        assert gym.client.post(f"{BASE}/email-test", headers=headers).status_code == status
    assert gym.delivery.recovery_links == [] and gym.delivery.tests == []


def test_recovery_link_goes_to_the_account_address_and_never_to_the_response(make_gym):
    gym = make_gym(SmtpDelivery(), **SMTP)
    response = gym.recover(gym.owner)
    assert (response.status_code, response.json()) == (200, {"result": "sent"})
    (email, link), = gym.delivery.recovery_links
    assert email == OWNER
    assert gym.recover(gym.owner).json() == {"result": "recent"}  # the first link still works
    assert len(gym.delivery.recovery_links) == 1
    body = gym.access()
    assert [(row["login"], row["state"]) for row in body["recoveries"]] == [(OWNER, "waiting")]
    assert link.split("token=", 1)[1] not in str(body) + response.text

    with gym.factory.begin() as session:
        token = session.scalar(select(AdminRecoveryToken))
        token.created_at, token.expires_at = (value - timedelta(hours=2) for value in (token.created_at, token.expires_at))
    assert gym.access()["recoveries"][0]["state"] == "expired"


def test_recovery_reports_when_the_link_stayed_in_the_server_log(make_gym):
    gym = make_gym(FakeRecoveryDelivery(), admin_approval_delivery="operator_log")
    assert gym.recover(gym.owner).json() == {"result": "logged"}


def test_recovery_reports_a_failed_delivery_and_refuses_ineligible_accounts(make_gym):
    gym = make_gym(SmtpDelivery(), **SMTP)
    gym.delivery.failure = OSError("no route")
    assert gym.recover(gym.owner).json() == {"result": "failed"}
    assert gym.access()["recoveries"][0]["state"] == "failed"
    gym.delivery.failure = None
    with gym.factory.begin() as session:
        session.get(StaffUser, gym.owner).is_active = False
    assert gym.recover(gym.owner).status_code == 409
    assert gym.recover("123e4567-e89b-42d3-a456-426614174000").status_code == 404
    assert gym.delivery.recovery_links == []


def test_requests_that_send_messages_are_limited(make_gym):
    gym = make_gym(SmtpDelivery(), **SMTP)
    statuses = [gym.client.post(f"{BASE}/email-test", headers=gym.headers).status_code for _ in range(11)]
    assert statuses == [200] * 10 + [429]


@pytest.mark.parametrize(("failure", "result"), [
    (None, "sent"),
    (smtplib.SMTPAuthenticationError(535, b"secret detail"), "auth"),
    (smtplib.SMTPServerDisconnected("secret detail"), "connection"),
    (TimeoutError("secret detail"), "connection"),
    (smtplib.SMTPRecipientsRefused({}), "rejected"),
])
def test_email_test_goes_to_the_person_asking_and_names_the_cause(make_gym, failure, result):
    gym = make_gym(SmtpDelivery(), **SMTP)
    gym.delivery.failure = failure
    response = gym.client.post(f"{BASE}/email-test", headers=gym.headers)
    assert response.json() == {"result": result, "recovery_email": "d***@example.invalid"}
    assert "secret detail" not in response.text
    assert gym.delivery.tests == ([] if failure else [DEVELOPER])


def test_email_test_needs_an_email_provider(make_gym):
    gym = make_gym(FakeRecoveryDelivery(), admin_approval_delivery="operator_log")
    assert gym.client.post(f"{BASE}/email-test", headers=gym.headers).status_code == 409


def test_last_backup_is_shown_and_does_not_fill_the_event_log(make_gym):
    gym = make_gym(FakeRecoveryDelivery())
    now = datetime.now(timezone.utc)
    with gym.factory.begin() as session:
        session.add_all([SystemEvent(occurred_at=now - timedelta(hours=age), level="info", kind="backup") for age in (3, 1)])
        session.add(SystemEvent(occurred_at=now, level="info", kind="started"))
    assert datetime.fromisoformat(gym.access()["last_backup_at"]).replace(tzinfo=timezone.utc) == now - timedelta(hours=1)
    events = gym.client.get("/api/v1/developer/events", headers=gym.headers).json()["events"]
    assert "backup" not in {row["kind"] for row in events}


def test_a_developer_chooses_whether_the_authenticator_is_mandatory(make_gym):
    gym = make_gym(SmtpDelivery(), **SMTP)
    owner = approved_admin_headers(gym.client, gym.delivery, login=OWNER)

    def required():
        return gym.client.get("/api/v1/admin/totp/status", headers=owner).json()["required"]

    assert (gym.access()["totp_required"], required()) == (True, True)  # nobody has chosen yet
    for value in (False, True):
        response = gym.client.patch(BASE, headers=gym.headers, json={"totp_required": value})
        assert response.status_code == 204, response.text
        assert (gym.access()["totp_required"], required()) == (value, value)


def test_only_a_developer_changes_the_authenticator_rule(make_gym):
    gym = make_gym(SmtpDelivery(), **SMTP)
    _, token = _seed_receptionist(gym.factory, _seed_branch(gym.factory))
    owner = approved_admin_headers(gym.client, gym.delivery, login=OWNER)
    for headers, status in ((owner, 403), ({"Authorization": f"Bearer {token}"}, 401), ({}, 401)):
        assert gym.client.patch(BASE, headers=headers, json={"totp_required": False}).status_code == status
    for body in ({}, {"totp_required": None}, {"totp_required": False, "other": 1}):
        assert gym.client.patch(BASE, headers=gym.headers, json=body).status_code == 422
    assert gym.access()["totp_required"] is True
