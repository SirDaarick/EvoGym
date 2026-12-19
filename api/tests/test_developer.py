"""Monitoring store, developer profile access and problem reports."""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from admin_session_helpers import approved_admin_headers
from app.cli.grant_developer import create_developer, set_developer
from app.db.models import ErrorGroup, OrganizationOwner, RequestStat, StaffUser, SystemEvent, SystemSample
from app.main import create_app
from app.observability import monitor as monitor_module
from app.observability.developer import status as read_status
from app.observability.monitor import Monitor
from test_admin_auth import FakeRecoveryDelivery, configured_settings, seed_admin
from test_shifts import _seed_branch, _seed_receptionist, _setup_db

NOW = datetime(2026, 12, 19, 15, 30, 20, tzinfo=timezone.utc)
BASE = "/api/v1/developer"


class _Clock:
    now = NOW

    def __call__(self):
        return self.now


@pytest.fixture
def database(tmp_path):
    url, engine, factory = _setup_db(tmp_path)
    yield url, engine, factory
    engine.dispose()


def test_requests_accumulate_across_flushes_and_survive_a_failed_write(database):
    _url, engine, factory = database
    monitor = Monitor(clock=_Clock())
    monitor.request("GET", "/api/v1/members", 200, 50, "a")
    monitor.flush(engine)
    monitor.request("GET", "/api/v1/members", 200, 2500, "b")
    monitor.request("GET", "/api/v1/members", 500, 10, "c")
    monitor.request("GET", "/health/ready", 200, 1, "ignored")

    class Broken:
        def begin(self):
            raise RuntimeError("database down")

    with pytest.raises(RuntimeError):
        monitor.flush(Broken())
    monitor.request("GET", "/api/v1/members", 200, 250, "d")
    monitor.flush(engine)

    with factory() as session:
        rows = {row.status_class: row for row in session.scalars(select(RequestStat))}
        assert (rows["2xx"].requests, rows["2xx"].duration_ms_total, rows["2xx"].duration_ms_max) == (3, 2800, 2500)
        assert (rows["2xx"].le_100, rows["2xx"].le_300, rows["2xx"].le_3000) == (1, 2, 3)
        assert rows["5xx"].requests == 1
        assert [(row.kind, row.status) for row in session.scalars(select(SystemEvent).order_by(SystemEvent.id))] \
            == [("slow", 200), ("failed", 500)]
        assert session.query(SystemSample).count() == 1


def test_exceptions_group_without_their_message_and_reopen_when_they_return(database):
    _url, engine, factory = database
    monitor = Monitor(clock=_Clock())

    def fail(secret):
        try:
            raise ValueError(secret)
        except ValueError as exc:
            monitor.exception(exc, "POST", "/api/v1/sales", "req-1")

    fail("phone 5550001111")
    fail("phone 5550002222")
    monitor.flush(engine)
    with factory.begin() as session:
        row = session.scalars(select(ErrorGroup)).one()
        assert (row.kind, row.location, row.occurrences) == ("ValueError", "POST /api/v1/sales", 2)
        assert "555" not in row.trace and "test_developer.py" in row.trace
        row.resolved_at = NOW
    fail("again")
    monitor.flush(engine)
    with factory() as session:
        row = session.scalars(select(ErrorGroup)).one()
        assert row.occurrences == 3 and row.resolved_at is None


def test_uptime_counts_the_missing_minutes(database):
    url, engine, factory = database
    clock = _Clock()
    monitor = Monitor(clock=clock)
    for minute in [*range(0, 30), *range(50, 100)]:  # 20 minutes without heartbeat
        clock.now = NOW + timedelta(minutes=minute)
        monitor.flush(engine)
    result = read_status(factory, configured_settings(url), 24, now=clock.now + timedelta(seconds=10))
    assert result["uptime"]["minutes_down"] == 20
    assert [row["minutes"] for row in result["uptime"]["outages"]] == [20]
    assert result["uptime"]["percent"] == pytest.approx(79.8, abs=0.1)


def test_prune_removes_only_old_rows(database):
    _url, engine, factory = database
    clock = _Clock()
    monitor = Monitor(clock=clock)
    clock.now = NOW - timedelta(days=40)
    monitor.event("started")
    monitor.flush(engine)
    clock.now = NOW
    monitor.event("started")
    monitor.flush(engine)
    monitor.prune(engine)
    with factory() as session:
        assert session.query(SystemSample).count() == 1
        assert session.query(SystemEvent).count() == 1


def test_profile_requires_the_flag_and_shows_what_happened(database, monkeypatch):
    url, engine, factory = database
    fresh = Monitor()
    for target in ("app.observability.request_id.monitor", "app.api.developer.monitor"):
        monkeypatch.setattr(target, fresh)
    _, reception_token = _seed_receptionist(factory, _seed_branch(factory))
    reception = {"Authorization": f"Bearer {reception_token}"}
    seed_admin(factory)
    delivery = FakeRecoveryDelivery()
    with TestClient(create_app(configured_settings(url), recovery_delivery=delivery)) as client:
        admin = approved_admin_headers(client, delivery)
        for path in ("status", "events", "reports"):
            assert client.get(f"{BASE}/{path}", headers=admin).status_code == 403
            assert client.get(f"{BASE}/{path}", headers=reception).status_code == 401

        set_developer(factory, "owner@example.invalid", True)
        browser = {"kind": "TypeError", "page": "/reception/home", "trace": "at Home"}
        assert client.post("/api/v1/problems/browser-errors", json=browser, headers=reception).status_code == 204
        fresh.flush(engine)
        body = client.get(f"{BASE}/status", headers=admin).json()
        assert body["traffic"]["requests"] > 5 and body["traffic"]["failed"] == 0
        assert body["uptime"]["percent"] == 100
        error = body["errors"][0]
        assert (error["source"], error["kind"], error["location"]) == ("browser", "TypeError", "/reception/home")
        assert client.patch(f"{BASE}/errors/{error['id']}", json={"resolved": True}, headers=admin).status_code == 204
        assert client.get(f"{BASE}/status", headers=admin).json()["errors"][0]["resolved_at"]
        rejected = client.get(f"{BASE}/events?level=warning", headers=admin).json()["events"]
        assert {row["status"] for row in rejected} == {403}

        set_developer(factory, "owner@example.invalid", False)
        assert client.get(f"{BASE}/status", headers=admin).status_code == 403


def test_reports_reach_the_developer_and_the_answer_returns(database):
    url, _engine, factory = database
    _, reception_token = _seed_receptionist(factory, _seed_branch(factory))
    reception = {"Authorization": f"Bearer {reception_token}", "User-Agent": "Synthetic"}
    seed_admin(factory)
    set_developer(factory, "owner@example.invalid", True)
    delivery = FakeRecoveryDelivery()
    with TestClient(create_app(configured_settings(url), recovery_delivery=delivery)) as client:
        admin = approved_admin_headers(client, delivery)
        report = {"kind": "error", "page": "/reception/home", "description": "  No puedo cobrar  "}
        assert client.post("/api/v1/problems", json=report).status_code == 401
        assert client.post("/api/v1/problems", json={**report, "description": "no"}, headers=reception).status_code == 422
        assert client.post("/api/v1/problems", json=report, headers=reception).status_code == 201

        row = client.get(f"{BASE}/reports", headers=admin).json()["reports"][0]
        assert (row["description"], row["status"], row["reporter_role"], row["browser"]) \
            == ("No puedo cobrar", "new", "reception", "Synthetic")
        assert row["branch"]
        answer = {"status": "resolved", "reply": "Ya quedó, actualiza la página."}
        assert client.patch(f"{BASE}/reports/{row['id']}", json=answer, headers=admin).status_code == 204
        mine = client.get("/api/v1/problems/mine", headers=reception).json()["reports"]
        assert (mine[0]["status"], mine[0]["reply"]) == ("resolved", answer["reply"])
        assert client.get("/api/v1/problems/mine", headers=admin).json()["reports"] == []

        for _ in range(19):
            assert client.post("/api/v1/problems", json=report, headers=reception).status_code == 201
        assert client.post("/api/v1/problems", json=report, headers=reception).status_code == 429


def test_new_developer_account_has_no_access_to_the_business(database):
    url, _engine, factory = database
    owner = seed_admin(factory, login="duena@example.invalid", is_owner=True)
    with factory.begin() as session:
        session.add(OrganizationOwner(id=1, staff_id=owner))
    with pytest.raises(ValueError):
        create_developer(factory, "dev@example.invalid", "short")
    create_developer(factory, "dev@example.invalid", "Synthetic-Dev-Password-1")
    with pytest.raises(ValueError):
        create_developer(factory, "dev@example.invalid", "Synthetic-Dev-Password-1")
    with pytest.raises(ValueError):
        set_developer(factory, "nobody@example.invalid", True)
    delivery = FakeRecoveryDelivery()
    with TestClient(create_app(configured_settings(url), recovery_delivery=delivery)) as client:
        headers = approved_admin_headers(client, delivery, login="dev@example.invalid", password="Synthetic-Dev-Password-1")
        assert client.get(f"{BASE}/status", headers=headers).status_code == 200
        assert client.get("/api/v1/admin/role-management/staff", headers=headers).status_code == 403
        identities = client.get("/api/v1/admin/profile-access/choices", headers=headers).json()["identities"]
        assert identities[0]["is_developer"] is True and identities[0]["has_business_access"] is False
    with factory() as session:
        assert session.scalar(select(StaffUser).where(StaffUser.login_identifier == "dev@example.invalid")).is_active


def test_host_numbers_are_optional_off_linux(monkeypatch):
    monkeypatch.setattr(monitor_module.Path, "read_text", lambda *_a, **_k: (_ for _ in ()).throw(OSError()))
    assert monitor_module._meminfo_percent() is None
    assert monitor_module._process_memory_mb() is None
