"""Password change by a signed-in Admin who knows the current one. HTTP transport in `app.api.admin_password`."""
from uuid import UUID

from sqlalchemy import update
from sqlalchemy.orm import Session, sessionmaker

from app.auth.admin import _utc, utc_now
from app.auth.passwords import hash_admin_password, verify_admin_password
from app.auth.totp_service import _lock_admin_for_totp, _record_failed_attempt
from app.db.models import AdminAuthEvent, AdminLoginApproval, AdminRecoveryToken, StaffSession


def change_password(factory: sessionmaker[Session], staff_id: UUID, session_id: UUID, current_password: str,
                    new_password: str, request_id: UUID, *, lockout_attempts: int, lockout_seconds: int,
                    clock=utc_now) -> bool:
    """Keeps only the calling session. False when locked out or the current password is wrong."""
    now = _utc(clock())
    with factory.begin() as session:
        _staff, credential = _lock_admin_for_totp(session, staff_id)
        if credential.locked_until is not None:
            if now < _utc(credential.locked_until):
                return False
            credential.failed_attempts = 0
            credential.locked_until = None
        if not verify_admin_password(current_password, credential.password_hash):
            _record_failed_attempt(credential, now, lockout_attempts, lockout_seconds)
            return False  # still commits, so the failed attempt is kept
        credential.password_hash = hash_admin_password(new_password)
        # As in recovery: only a valid code clears the second factor's failed guesses.
        if credential.totp_enabled_at is None:
            credential.failed_attempts = 0
        # Same lock order as recovery: sessions, approvals, then recovery tokens.
        session.execute(update(StaffSession).where(
            StaffSession.staff_id == staff_id, StaffSession.id != session_id,
            StaffSession.scope_kind == "organization", StaffSession.auth_method == "admin_password",
            StaffSession.revoked_at.is_(None)).values(revoked_at=now))
        session.execute(update(AdminLoginApproval).where(
            AdminLoginApproval.staff_id == staff_id, AdminLoginApproval.consumed_at.is_(None),
            AdminLoginApproval.revoked_at.is_(None)).values(revoked_at=now))
        session.execute(update(AdminRecoveryToken).where(
            AdminRecoveryToken.staff_id == staff_id, AdminRecoveryToken.used_at.is_(None),
            AdminRecoveryToken.revoked_at.is_(None)).values(revoked_at=now))
        session.add(AdminAuthEvent(actor_id=staff_id, subject_staff_id=staff_id, action="admin_password_changed",
                                   request_id=request_id, occurred_at=now))
    return True
