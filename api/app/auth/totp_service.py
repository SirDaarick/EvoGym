"""Admin/Owner TOTP enrollment, status, confirmation, and deactivation service."""

from __future__ import annotations

from datetime import timedelta, timezone
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.auth.admin import _utc, utc_now
from app.auth.passwords import verify_admin_password
from app.auth.totp import (
    build_otpauth_uri,
    decrypt_secret,
    encrypt_secret,
    generate_backup_codes,
    generate_secret,
    hash_backup_code,
    verify_totp_code,
)
from app.db.models import (
    AdminAccessSettings, AdminAuthEvent, AdminLoginApproval, AdminPasswordCredential, AdminTotpBackupCode, RoleGrant, StaffUser,
)
from app.errors import HttpStatusError


def _lock_admin_for_totp(session: Session, staff_id: UUID) -> tuple[StaffUser, AdminPasswordCredential]:
    staff = session.scalar(
        select(StaffUser).where(StaffUser.id == staff_id).execution_options(populate_existing=True).with_for_update()
    )
    credential = session.scalar(
        select(AdminPasswordCredential)
        .where(AdminPasswordCredential.staff_id == staff_id)
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    grants = session.scalars(
        select(RoleGrant).where(RoleGrant.staff_id == staff_id).execution_options(populate_existing=True).with_for_update()
    ).all()
    if (
        staff is None
        or not staff.is_active
        or credential is None
        or not any(
            g.is_active and g.role == "admin" and g.scope_kind == "organization" and g.branch_id is None
            for g in grants
        )
    ):
        raise HttpStatusError(403)
    return staff, credential


def _record_failed_attempt(credential: AdminPasswordCredential, now, lockout_attempts: int, lockout_seconds: int) -> None:
    credential.failed_attempts = min(credential.failed_attempts + 1, lockout_attempts)
    if credential.failed_attempts >= lockout_attempts:
        credential.failed_attempts = lockout_attempts
        credential.locked_until = now + timedelta(seconds=lockout_seconds)


def is_totp_required(session: Session) -> bool:
    """The panel asks for the setup on entry. Mandatory until a developer decides otherwise."""
    required = session.scalar(select(AdminAccessSettings.totp_required))
    return True if required is None else required


def set_totp_required(factory: sessionmaker[Session], staff_id: UUID, required: bool) -> None:
    with factory.begin() as session:
        session.merge(AdminAccessSettings(id=1, totp_required=required, updated_by=staff_id, updated_at=utc_now()))


def get_totp_status(factory: sessionmaker[Session], staff_id: UUID) -> dict:
    with factory.begin() as session:
        credential = session.scalar(
            select(AdminPasswordCredential).where(AdminPasswordCredential.staff_id == staff_id)
        )
        if credential is None:
            raise HttpStatusError(404)
        enabled = credential.totp_enabled_at is not None and credential.totp_secret_encrypted is not None
        remaining = 0
        if enabled:
            remaining = session.scalar(
                select(func.count(AdminTotpBackupCode.id)).where(
                    AdminTotpBackupCode.staff_id == staff_id,
                    AdminTotpBackupCode.used_at.is_(None),
                )
            ) or 0
        return {
            "enabled": enabled,
            "enabled_at": credential.totp_enabled_at.astimezone(timezone.utc).isoformat()
            if credential.totp_enabled_at is not None
            else None,
            "backup_codes_remaining": int(remaining),
            "required": is_totp_required(session),
        }


def start_totp_setup(
    factory: sessionmaker[Session],
    staff_id: UUID,
    password: str,
    signing_secret: str,
    *,
    lockout_attempts: int = 5,
    lockout_seconds: int = 900,
    clock=utc_now,
) -> dict:
    """Needs the password: a borrowed open session must not bind someone else's second factor."""
    now = _utc(clock())
    with factory.begin() as session:
        staff, credential = _lock_admin_for_totp(session, staff_id)
        if credential.totp_enabled_at is not None and credential.totp_secret_encrypted is not None:
            raise HttpStatusError(409)
        if credential.locked_until is not None and now < _utc(credential.locked_until):
            raise HttpStatusError(403)
        if credential.locked_until is not None:
            credential.failed_attempts = 0
            credential.locked_until = None
        matches = verify_admin_password(password, credential.password_hash)
        if not matches:
            _record_failed_attempt(credential, now, lockout_attempts, lockout_seconds)
    if not matches:  # outside the transaction, so the failed attempt is kept
        raise HttpStatusError(403)
    with factory.begin() as session:
        staff, credential = _lock_admin_for_totp(session, staff_id)
        if credential.totp_enabled_at is not None and credential.totp_secret_encrypted is not None:
            raise HttpStatusError(409)
        credential.failed_attempts = 0
        secret = generate_secret()
        credential.totp_pending_secret_encrypted = encrypt_secret(secret, signing_secret)
        account_name = staff.login_identifier
        return {
            "secret": secret,
            "otpauth_uri": build_otpauth_uri(secret, account_name),
            "issuer": "EvoGym",
            "account_name": account_name,
        }


def confirm_totp_setup(
    factory: sessionmaker[Session],
    staff_id: UUID,
    code: str,
    signing_secret: str,
    request_id: UUID,
    *,
    lockout_attempts: int = 5,
    lockout_seconds: int = 900,
    clock=utc_now,
) -> dict:
    now = _utc(clock())
    error_status: int | None = None
    result: dict | None = None
    with factory.begin() as session:
        staff, credential = _lock_admin_for_totp(session, staff_id)
        if credential.totp_enabled_at is not None and credential.totp_secret_encrypted is not None:
            error_status = 409
        elif credential.locked_until is not None and now < _utc(credential.locked_until):
            error_status = 401
        else:
            if credential.locked_until is not None and now >= _utc(credential.locked_until):
                credential.failed_attempts = 0
                credential.locked_until = None
            if not credential.totp_pending_secret_encrypted:
                error_status = 400
            else:
                try:
                    secret = decrypt_secret(credential.totp_pending_secret_encrypted, signing_secret)
                except ValueError:
                    error_status = 400
                else:
                    step = verify_totp_code(secret, code, now=now)
                    if step is None:
                        _record_failed_attempt(credential, now, lockout_attempts, lockout_seconds)
                        error_status = 400
                    else:
                        credential.failed_attempts = 0
                        credential.locked_until = None
                        credential.totp_secret_encrypted = encrypt_secret(secret, signing_secret)
                        credential.totp_pending_secret_encrypted = None
                        credential.totp_enabled_at = now
                        credential.totp_last_used_step = step
                        # A login that was waiting for an email approval must start again and give a code.
                        session.execute(update(AdminLoginApproval).where(
                            AdminLoginApproval.staff_id == staff.id, AdminLoginApproval.consumed_at.is_(None),
                            AdminLoginApproval.revoked_at.is_(None)).values(revoked_at=now))

                        session.execute(delete(AdminTotpBackupCode).where(AdminTotpBackupCode.staff_id == staff.id))
                        backup_codes = generate_backup_codes()
                        for raw_code in backup_codes:
                            digest = hash_backup_code(raw_code)
                            assert digest is not None
                            session.add(
                                AdminTotpBackupCode(
                                    staff_id=staff.id,
                                    code_digest=digest,
                                    created_at=now,
                                )
                            )
                        session.add(
                            AdminAuthEvent(
                                actor_id=staff.id,
                                subject_staff_id=staff.id,
                                action="admin_totp_enabled",
                                request_id=request_id,
                                occurred_at=now,
                            )
                        )
                        result = {
                            "enabled": True,
                            "enabled_at": now.astimezone(timezone.utc).isoformat(),
                            "backup_codes": backup_codes,
                            "backup_codes_remaining": len(backup_codes),
                        }
    if error_status is not None:
        raise HttpStatusError(error_status)
    assert result is not None
    return result


def disable_totp(
    factory: sessionmaker[Session],
    staff_id: UUID,
    password: str,
    code: str,
    signing_secret: str,
    request_id: UUID,
    *,
    lockout_attempts: int = 5,
    lockout_seconds: int = 900,
    clock=utc_now,
) -> dict:
    now = _utc(clock())
    error_status: int | None = None
    result: dict | None = None
    with factory.begin() as session:
        staff, credential = _lock_admin_for_totp(session, staff_id)
        if credential.totp_enabled_at is None or credential.totp_secret_encrypted is None:
            error_status = 409
        elif credential.locked_until is not None and now < _utc(credential.locked_until):
            error_status = 401
        else:
            if credential.locked_until is not None and now >= _utc(credential.locked_until):
                credential.failed_attempts = 0
                credential.locked_until = None
            if not verify_admin_password(password, credential.password_hash):
                _record_failed_attempt(credential, now, lockout_attempts, lockout_seconds)
                error_status = 401
            else:
                try:
                    secret = decrypt_secret(credential.totp_secret_encrypted, signing_secret)
                except ValueError:
                    error_status = 400
                else:
                    verified = False
                    matched_step = verify_totp_code(
                        secret, code, now=now, last_used_step=credential.totp_last_used_step
                    )
                    if matched_step is not None:
                        verified = True
                    else:
                        backup_digest = hash_backup_code(code)
                        if backup_digest is not None:
                            backup = session.scalar(
                                select(AdminTotpBackupCode).where(
                                    AdminTotpBackupCode.staff_id == staff.id,
                                    AdminTotpBackupCode.code_digest == backup_digest,
                                    AdminTotpBackupCode.used_at.is_(None),
                                )
                            )
                            if backup is not None:
                                verified = True

                    if not verified:
                        _record_failed_attempt(credential, now, lockout_attempts, lockout_seconds)
                        error_status = 401
                    else:
                        credential.failed_attempts = 0
                        credential.locked_until = None
                        credential.totp_secret_encrypted = None
                        credential.totp_pending_secret_encrypted = None
                        credential.totp_enabled_at = None
                        credential.totp_last_used_step = None
                        session.execute(delete(AdminTotpBackupCode).where(AdminTotpBackupCode.staff_id == staff.id))
                        session.add(
                            AdminAuthEvent(
                                actor_id=staff.id,
                                subject_staff_id=staff.id,
                                action="admin_totp_disabled",
                                request_id=request_id,
                                occurred_at=now,
                            )
                        )
                        result = {"enabled": False, "enabled_at": None, "backup_codes_remaining": 0}
    if error_status is not None:
        raise HttpStatusError(error_status)
    assert result is not None
    return result
