from sqlalchemy import create_engine, select, func
import pytest
from pydantic import ValidationError

from app.api.admin_auth import RecoveryCompleteBody
from app.auth.owner import bootstrap_owner, validate_owner_password
from app.auth.passwords import verify_admin_password
from app.db.base import Base
from app.db.models import AdminPasswordCredential, OrganizationOwner, RoleGrant, StaffUser
from app.db.session import create_session_factory


def _store(tmp_path):
    engine = create_engine(f"sqlite+pysqlite:///{tmp_path / 'owner-bootstrap.db'}")
    Base.metadata.create_all(engine)
    factory = create_session_factory(engine)
    with factory.begin() as session:
        session.add(OrganizationOwner(id=1, staff_id=None))
    return engine, factory


def test_bootstrap_claims_single_owner_and_creates_one_new_admin_identity(tmp_path):
    engine, factory = _store(tmp_path)
    try:
        staff_id = bootstrap_owner(factory, "Owner@Example.Test", "Recovery@Example.Test", "A-long-Owner!Password42")
        with factory() as session:
            owner = session.get(OrganizationOwner, 1)
            staff = session.get(StaffUser, staff_id)
            credential = session.scalar(select(AdminPasswordCredential).where(AdminPasswordCredential.staff_id == staff_id))
            grant = session.scalar(select(RoleGrant).where(RoleGrant.staff_id == staff_id))
            assert owner.staff_id == staff_id
            assert staff.login_identifier == "owner@example.test"
            assert credential.recovery_email == "recovery@example.test"
            assert credential.recovery_email_verified_at is None
            assert credential.is_owner is True
            assert verify_admin_password("A-long-Owner!Password42", credential.password_hash)
            assert grant.role == "admin" and grant.scope_kind == "organization"
    finally:
        engine.dispose()


def test_bootstrap_is_one_time_and_failure_leaves_no_second_identity(tmp_path):
    engine, factory = _store(tmp_path)
    try:
        first = bootstrap_owner(factory, "owner@example.test", "recovery@example.test", "A-long-Owner!Password42")
        with pytest.raises(RuntimeError, match="already been bootstrapped"):
            bootstrap_owner(factory, "second@example.test", "other@example.test", "Another-long!Password42")
        with factory() as session:
            assert session.scalar(select(func.count()).select_from(StaffUser)) == 1
            assert session.get(OrganizationOwner, 1).staff_id == first
    finally:
        engine.dispose()


def test_administrator_passwords_need_ten_characters_and_three_kinds():
    validate_owner_password("Synthetic1")
    RecoveryCompleteBody(token="a" * 43, new_password="Synthetic1")
    with pytest.raises(ValueError, match="at least 10 characters"):
        validate_owner_password("Syntheti1")
    for weak in ("Syntheti1", "synthetic-only", "SYNTHETIC1"):
        with pytest.raises(ValidationError):
            RecoveryCompleteBody(token="a" * 43, new_password=weak)


def test_bootstrap_requires_migration_slot_and_secure_password(tmp_path):
    engine, factory = _store(tmp_path)
    try:
        with pytest.raises(ValueError, match="at least 10 characters"):
            bootstrap_owner(factory, "owner@example.test", "recovery@example.test", "weak")
        with factory.begin() as session:
            session.query(OrganizationOwner).delete()
        with pytest.raises(RuntimeError, match="migration"):
            bootstrap_owner(factory, "owner@example.test", "recovery@example.test", "A-long-Owner!Password42")
        with factory() as session:
            assert session.scalar(select(func.count()).select_from(StaffUser)) == 0
    finally:
        engine.dispose()


def test_production_cli_requires_explicit_production_env_and_postgres(monkeypatch):
    from app.cli import bootstrap_owner as cli
    monkeypatch.setenv("EVOGYM_ENV", "development")
    with pytest.raises(SystemExit, match="EVOGYM_ENV=production"):
        cli.main(["--production"])
    monkeypatch.setenv("EVOGYM_ENV", "production")
    monkeypatch.setenv("EVOGYM_DATABASE_URL", "sqlite+pysqlite:///prod.db")
    with pytest.raises(SystemExit, match="PostgreSQL"):
        cli.main(["--production"])


def test_production_cli_attests_recovery_email_after_typed_confirmation(tmp_path, monkeypatch):
    from app.cli import bootstrap_owner as cli
    engine, factory = _store(tmp_path)
    engine.dispose()
    monkeypatch.setattr(cli, "_production_database_url", lambda: f"sqlite+pysqlite:///{tmp_path / 'owner-bootstrap.db'}")
    answers = iter(["owner@example.test", "recovery@example.test", "recovery@example.test", "CREAR DUENO"])
    monkeypatch.setattr("builtins.input", lambda _prompt="": next(answers))
    monkeypatch.setattr(cli.getpass, "getpass", lambda _prompt="": "A-long-Owner!Password42")
    assert cli.main(["--production"]) == 0
    with factory() as session:
        credential = session.scalar(select(AdminPasswordCredential))
        assert credential.recovery_email_verified_at is not None

    answers = iter(["other@example.test", "a@example.test", "b@example.test"])
    with pytest.raises(SystemExit, match="did not match"):
        cli.main(["--production"])


def test_operator_log_delivery_is_opt_in_outside_development(monkeypatch):
    from pydantic import SecretStr
    from app.main import create_app
    from app.settings import Settings
    base = dict(database_url=SecretStr("sqlite+pysqlite:///:memory:"), environment="test")
    assert create_app(Settings(**base)).state.recovery_delivery is None
    delivery = create_app(Settings(**base, admin_approval_delivery="operator_log")).state.recovery_delivery
    # Capture the log call directly: other tests reconfigure logging, which makes caplog order-dependent.
    logged = []
    monkeypatch.setattr(delivery._logger, "warning", lambda message, *args: logged.append(message % args))
    delivery.enqueue_admin_device_approval("owner@example.test", "https://app.example.test/?approval_token=x")
    assert any("approval_token=x" in line for line in logged)


def test_smtp_delivery_sends_approval_link_over_starttls(monkeypatch):
    import smtplib
    import ssl
    from pydantic import SecretStr
    from app.main import create_app
    from app.settings import Settings
    sent = []

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            sent.append(("connect", host, port))
        def __enter__(self):
            return self
        def __exit__(self, *exc):
            return False
        def starttls(self, context=None):
            # The certificate must be verified, or a network attacker could read the approval link.
            assert context is not None and context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
            sent.append(("starttls",))
        def login(self, user, password):
            sent.append(("login", user, password))
        def send_message(self, message):
            sent.append(("send", message["To"], message.get_content()))

    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    settings = Settings(database_url=SecretStr("sqlite+pysqlite:///:memory:"), environment="test",
                        admin_approval_delivery="smtp", smtp_host="smtp.example.test", smtp_from="no-reply@example.test",
                        smtp_username="mailer", smtp_password=SecretStr("pw"))
    delivery = create_app(settings).state.recovery_delivery
    delivery.enqueue_admin_device_approval("owner@example.test", "https://app.example.test/?approval_token=abc")
    assert sent[0] == ("connect", "smtp.example.test", 587)
    assert sent[1] == ("starttls",) and sent[2] == ("login", "mailer", "pw")
    assert sent[3][1] == "owner@example.test" and "approval_token=abc" in sent[3][2]
    delivery.send_test_email("dev@example.test")
    assert sent[-1][:2] == ("send", "dev@example.test")

    with pytest.raises(RuntimeError, match="EVOGYM_SMTP_HOST"):
        create_app(Settings(database_url=SecretStr("sqlite+pysqlite:///:memory:"), environment="test",
                            admin_approval_delivery="smtp"))


def test_transfer_replaces_the_owner_and_leaves_the_previous_one_as_developer(tmp_path, monkeypatch):
    from datetime import datetime, timedelta, timezone
    from app.auth.owner import has_business_access, is_owner
    from app.cli import bootstrap_owner as cli
    from app.db.models import AdminTrustedDevice, StaffSession
    engine, factory = _store(tmp_path)
    try:
        with pytest.raises(RuntimeError, match="no owner to replace"):
            bootstrap_owner(factory, "new@example.test", "new@example.test", "Another-long!Password42", transfer=True)
        first = bootstrap_owner(factory, "owner@example.test", "recovery@example.test", "A-long-Owner!Password42")
        now = datetime.now(timezone.utc)
        with factory.begin() as session:
            device = AdminTrustedDevice(staff_id=first, category="computer", cookie_digest="c" * 64, created_at=now, last_used_at=now)
            session.add(device)
            session.flush()
            session.add(StaffSession(staff_id=first, scope_kind="organization", auth_method="admin_password",
                                     token_digest="t" * 64, issued_at=now, expires_at=now + timedelta(hours=1),
                                     admin_category="computer", admin_trusted_device_id=device.id))
        # The same login is refused and nothing changes.
        with pytest.raises(ValueError, match="new individual identity"):
            bootstrap_owner(factory, "owner@example.test", "new@example.test", "Another-long!Password42", transfer=True)
        with factory() as session:
            assert is_owner(session, first)
            assert session.scalar(select(StaffSession)).revoked_at is None

        monkeypatch.setattr(cli, "_production_database_url", lambda: f"sqlite+pysqlite:///{tmp_path / 'owner-bootstrap.db'}")
        monkeypatch.setattr(cli.getpass, "getpass", lambda _prompt="": "Another-long!Password42")
        emails = ["new@example.test", "new@example.test", "new@example.test"]
        for phrase in ("CREAR DUENO", "PASAR PROPIEDAD"):
            answers = iter([*emails, phrase])
            monkeypatch.setattr("builtins.input", lambda _prompt="": next(answers))
            if phrase == "CREAR DUENO":
                with pytest.raises(SystemExit, match="cancelled"):
                    cli.main(["--production", "--transfer"])
            else:
                assert cli.main(["--production", "--transfer"]) == 0
        with factory() as session:
            second = session.get(OrganizationOwner, 1).staff_id
            credentials = {row.staff_id: (row.is_owner, row.is_developer) for row in session.scalars(select(AdminPasswordCredential))}
            assert second != first and credentials == {first: (False, True), second: (True, False)}
            assert has_business_access(session, second) and not has_business_access(session, first)
            assert session.scalar(select(StaffSession)).revoked_at is not None
            assert session.scalar(select(AdminTrustedDevice)).revoked_at is not None
    finally:
        engine.dispose()
