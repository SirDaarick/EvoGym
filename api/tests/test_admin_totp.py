from datetime import datetime, timezone
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.auth.totp import (
    build_otpauth_uri,
    current_step,
    decrypt_secret,
    encrypt_secret,
    generate_secret,
    hash_backup_code,
    totp_code,
    verify_totp_code,
)
from app.db.base import Base
from app.db.models import AdminPasswordCredential, AdminTotpBackupCode
from app.main import create_app
from tests.test_admin_auth import FakeRecoveryDelivery, complete_device_login, configured_settings, seed_admin


def _make_app(tmp_path, *, with_delivery=True):
    url = f"sqlite+pysqlite:///{tmp_path / 'totp.db'}"
    engine = create_engine(url, future=True)

    @event.listens_for(engine, "connect")
    def _fk(conn, _):
        conn.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    seed_admin(factory, login="owner@example.invalid", password="synthetic-admin-password", is_owner=True)
    delivery = FakeRecoveryDelivery() if with_delivery else None
    app = create_app(configured_settings(url, admin_lockout_attempts=3), recovery_delivery=delivery)
    return app, factory, delivery


def test_totp_crypto_and_rfc6238_helpers():
    now = datetime(2026, 12, 11, 6, 0, 0, tzinfo=timezone.utc)
    secret = generate_secret()
    uri = build_otpauth_uri(secret, "owner@example.invalid")
    parsed = urlsplit(uri)
    params = parse_qs(parsed.query)
    assert parsed.scheme == "otpauth"
    assert parsed.netloc == "totp"
    assert params["secret"] == [secret]
    assert params["issuer"] == ["EvoGym"]

    step = current_step(now)
    code = totp_code(secret, step)
    assert len(code) == 6 and code.isdigit()
    assert verify_totp_code(secret, code, now=now) == step
    assert verify_totp_code(secret, code, now=now, last_used_step=step) is None
    assert verify_totp_code(secret, totp_code(secret, step - 1), now=now) == step - 1
    assert verify_totp_code(secret, totp_code(secret, step - 3), now=now) is None

    # RFC 6238 Appendix B SHA-1 test vectors (6-digit truncation of official 8-digit vectors)
    import base64 as _b64
    rfc_secret = _b64.b32encode(b"12345678901234567890").decode("ascii").rstrip("=")
    for ts, expected in [(59, "287082"), (1111111109, "081804"), (1111111111, "050471"), (1234567890, "005924"), (2000000000, "279037")]:
        assert totp_code(rfc_secret, ts // 30) == expected

    key = "synthetic-test-signing-secret-at-least-32-bytes"
    enc = encrypt_secret(secret, key)
    assert secret not in enc
    assert decrypt_secret(enc, key) == secret
    tampered = enc[:-2] + ("AA" if not enc.endswith("AA") else "BB")
    try:
        decrypt_secret(tampered, key)
        raise AssertionError("Expected tampered payload to fail")
    except ValueError:
        pass


def test_admin_totp_enrollment_login_backup_and_disable_lifecycle(tmp_path):
    app, _factory, delivery = _make_app(tmp_path, with_delivery=True)

    with TestClient(app) as client:
        # 1. Initial login uses email link flow
        login_resp = complete_device_login(client, delivery, "owner@example.invalid", "synthetic-admin-password")
        assert login_resp.status_code == 200
        token = login_resp.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        # 2. Status starts disabled
        st = client.get("/api/v1/admin/totp/status", headers=headers)
        assert st.status_code == 200
        assert st.json() == {"enabled": False, "enabled_at": None, "backup_codes_remaining": 0, "required": True}

        # 3. Start setup -> returns secret + otpauth_uri
        setup = client.post("/api/v1/admin/totp/setup", headers=headers, json={"password": "synthetic-admin-password"})
        assert setup.status_code == 200
        secret = setup.json()["secret"]
        assert setup.json()["otpauth_uri"].startswith("otpauth://totp/")

        # 4. Invalid code rejected on confirm
        bad_confirm = client.post("/api/v1/admin/totp/confirm", headers=headers, json={"code": "000000"})
        assert bad_confirm.status_code == 400

        # 5. Valid code enables TOTP and returns 8 backup codes
        now_step = current_step(datetime.now(timezone.utc))
        valid_code = totp_code(secret, now_step)
        confirm = client.post("/api/v1/admin/totp/confirm", headers=headers, json={"code": valid_code})
        assert confirm.status_code == 200
        confirm_body = confirm.json()
        assert confirm_body["enabled"] is True
        assert confirm_body["backup_codes_remaining"] == 8
        backup_codes = confirm_body["backup_codes"]
        assert len(backup_codes) == 8

        # 6. New untrusted browser client logs in -> gets method="totp" with NO email sent
        email_count_before = len(delivery.approval_links)
        new_client = TestClient(app)
        if True:
            pending = new_client.post("/api/v1/auth/sessions", json={
                "login_identifier": "owner@example.invalid",
                "password": "synthetic-admin-password",
                "category": "computer",
            })
            assert pending.status_code == 202
            p_body = pending.json()
            assert p_body["status"] == "approval_required"
            assert p_body["method"] == "totp"
            assert len(delivery.approval_links) == email_count_before

            # 7. Wrong TOTP code fails (401), replay of setup step fails (401), next step succeeds (200)
            wrong = new_client.post(f"/api/v1/auth/devices/approval/{p_body['approval_id']}/totp", json={
                "poll_token": p_body["poll_token"],
                "code": "123456" if valid_code != "123456" else "654321",
            })
            assert wrong.status_code == 401

            replay = new_client.post(f"/api/v1/auth/devices/approval/{p_body['approval_id']}/totp", json={
                "poll_token": p_body["poll_token"],
                "code": valid_code,
            })
            assert replay.status_code == 401

            next_code = totp_code(secret, now_step + 1)
            ok = new_client.post(f"/api/v1/auth/devices/approval/{p_body['approval_id']}/totp", json={
                "poll_token": p_body["poll_token"],
                "code": next_code,
            })
            assert ok.status_code == 200
            assert "access_token" in ok.json()
            assert "admin_device_computer" in new_client.cookies
            assert "admin_refresh_computer" in new_client.cookies

        # 8. Another untrusted browser can use a backup code once, and not twice
        backup_client = TestClient(app)
        if True:
            pending2 = backup_client.post("/api/v1/auth/sessions", json={
                "login_identifier": "owner@example.invalid",
                "password": "synthetic-admin-password",
                "category": "phone",
            })
            assert pending2.status_code == 202
            p2 = pending2.json()
            ok2 = backup_client.post(f"/api/v1/auth/devices/approval/{p2['approval_id']}/totp", json={
                "poll_token": p2["poll_token"],
                "code": backup_codes[0],
            })
            assert ok2.status_code == 200

            backup_client2 = TestClient(app)
            if True:
                pending3 = backup_client2.post("/api/v1/auth/sessions", json={
                    "login_identifier": "owner@example.invalid",
                    "password": "synthetic-admin-password",
                    "category": "phone",
                })
                p3 = pending3.json()
                reused_backup = backup_client2.post(f"/api/v1/auth/devices/approval/{p3['approval_id']}/totp", json={
                    "poll_token": p3["poll_token"],
                    "code": backup_codes[0],
                })
                assert reused_backup.status_code == 401

            # 9. Disable TOTP requires valid password + code
            new_headers = {"Authorization": f"Bearer {ok2.json()['access_token']}"}
            bad_disable = backup_client.post("/api/v1/admin/totp/disable", headers=new_headers, json={
                "password": "wrong-password",
                "code": backup_codes[1],
            })
            assert bad_disable.status_code == 401

            good_disable = backup_client.post("/api/v1/admin/totp/disable", headers=new_headers, json={
                "password": "synthetic-admin-password",
                "code": backup_codes[1],
            })
            assert good_disable.status_code == 200
            assert good_disable.json()["enabled"] is False


def test_admin_totp_rate_limit_body_limit_and_lockout(tmp_path):
    app, _factory, delivery = _make_app(tmp_path, with_delivery=True)
    with TestClient(app) as client:
        login_resp = complete_device_login(client, delivery, "owner@example.invalid", "synthetic-admin-password")
        headers = {"Authorization": f"Bearer {login_resp.json()['access_token']}"}

        # Oversized body on /confirm returns 413
        oversized = client.post("/api/v1/admin/totp/confirm", headers=headers, json={"code": "1" * 9000})
        assert oversized.status_code == 413

        setup = client.post("/api/v1/admin/totp/setup", headers=headers, json={"password": "synthetic-admin-password"})
        secret = setup.json()["secret"]
        code = totp_code(secret, current_step(datetime.now(timezone.utc)))
        assert client.post("/api/v1/admin/totp/confirm", headers=headers, json={"code": code}).status_code == 200

        # 3 bad attempts on /disable trigger lockout (admin_lockout_attempts=3)
        for _ in range(3):
            r = client.post("/api/v1/admin/totp/disable", headers=headers, json={"password": "wrong", "code": "000000"})
            assert r.status_code == 401

        # Even valid password + code is now blocked by lockout
        next_code = totp_code(secret, current_step(datetime.now(timezone.utc)) + 1)
        locked = client.post("/api/v1/admin/totp/disable", headers=headers, json={
            "password": "synthetic-admin-password",
            "code": next_code,
        })
        assert locked.status_code == 401


def test_backup_code_still_works_when_the_stored_secret_cannot_be_decrypted(tmp_path):
    app, factory, _ = _make_app(tmp_path)
    with factory.begin() as session:
        credential = session.scalar(select(AdminPasswordCredential))
        credential.totp_secret_encrypted = encrypt_secret("JBSWY3DPEHPK3PXP", "a-previous-signing-secret-of-32-bytes-or-more")
        credential.totp_enabled_at = datetime.now(timezone.utc)
        session.add(AdminTotpBackupCode(staff_id=credential.staff_id, code_digest=hash_backup_code("ABCD-EFGH"),
                                        created_at=datetime.now(timezone.utc)))
    with TestClient(app) as client:
        pending = client.post("/api/v1/auth/sessions", json={
            "login_identifier": "owner@example.invalid", "password": "synthetic-admin-password", "category": "computer",
        }).json()
        path = f"/api/v1/auth/devices/approval/{pending['approval_id']}/totp"
        assert client.post(path, json={"poll_token": pending["poll_token"], "code": "000000"}).status_code == 401
        assert client.post(path, json={"poll_token": pending["poll_token"], "code": "ABCD-EFGH"}).status_code == 200


def test_retyping_the_password_does_not_clear_wrong_codes(tmp_path):
    app, factory, _ = _make_app(tmp_path)  # locks after 3 attempts
    with factory.begin() as session:
        credential = session.scalar(select(AdminPasswordCredential))
        credential.totp_secret_encrypted = "unreadable"
        credential.totp_enabled_at = datetime.now(timezone.utc)
    body = {"login_identifier": "owner@example.invalid", "password": "synthetic-admin-password", "category": "computer"}
    with TestClient(app) as client:
        for _ in range(3):
            pending = client.post("/api/v1/auth/sessions", json=body)
            assert pending.status_code == 202
            assert client.post(f"/api/v1/auth/devices/approval/{pending.json()['approval_id']}/totp", json={
                "poll_token": pending.json()["poll_token"], "code": "000000"}).status_code == 401
        assert client.post("/api/v1/auth/sessions", json=body).status_code == 401
