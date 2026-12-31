"""Developer profile: Admin accounts, recovery links, email test, installed version and last backup.

Recovery links and addresses are never returned: a developer account has no business access, and a visible link
would let it take over the owner's account.
"""
import smtplib
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import exists, func, select

from app.auth.recovery import start_recovery
from app.auth.totp_service import is_totp_required
from app.db.models import AdminAuthEvent, AdminPasswordCredential, AdminRecoveryToken, RoleGrant, StaffUser
from app.db.models.monitoring import SystemEvent
from app.errors import HttpStatusError, session_factory
from app.observability.monitor import utc_now

BACKUP_EVENT = "backup"  # Written by deploy/evogym-backup.sh after each successful dump.
_LOGIN_ACTIONS = ("admin_password_login_succeeded", "admin_session_replaced")


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _masked(email: str) -> str:
    return f"{email[:1]}***@{email.rpartition('@')[2]}"


def _accounts(session):
    can_sign_in = exists().where(RoleGrant.staff_id == StaffUser.id, RoleGrant.role == "admin", RoleGrant.is_active,
                                 RoleGrant.scope_kind == "organization", RoleGrant.branch_id.is_(None))
    last_login = select(func.max(AdminAuthEvent.occurred_at)).where(
        AdminAuthEvent.subject_staff_id == StaffUser.id, AdminAuthEvent.action.in_(_LOGIN_ACTIONS)).scalar_subquery()
    return session.execute(
        select(StaffUser, AdminPasswordCredential, can_sign_in.label("can_sign_in"), last_login.label("last_login_at"))
        .join(AdminPasswordCredential, AdminPasswordCredential.staff_id == StaffUser.id)
        .order_by(AdminPasswordCredential.is_owner.desc(), StaffUser.login_identifier)).all()


def _can_recover(row) -> bool:
    staff, credential = row[0], row[1]
    return staff.is_active and row.can_sign_in and credential.recovery_email_verified_at is not None


def _state(token: AdminRecoveryToken, now: datetime) -> str:
    if token.used_at is not None:
        return "used"
    if token.delivery_status == "failed":
        return "failed"
    if token.revoked_at is not None:
        return "replaced"
    return "expired" if _utc(token.expires_at) <= now else "waiting"


def access(factory, settings) -> dict:
    now = utc_now()
    with session_factory(factory)() as session:
        accounts = _accounts(session)
        recoveries = session.execute(
            select(AdminRecoveryToken, StaffUser.login_identifier)
            .join(StaffUser, StaffUser.id == AdminRecoveryToken.staff_id)
            .order_by(AdminRecoveryToken.created_at.desc()).limit(5)).all()
        return {
            "accounts": [{
                "id": staff.id, "login": staff.login_identifier, "is_owner": credential.is_owner,
                "is_developer": credential.is_developer, "active": staff.is_active and row.can_sign_in,
                "locked": credential.locked_until is not None and _utc(credential.locked_until) > now,
                "last_login_at": row.last_login_at, "recovery_email": _masked(credential.recovery_email),
                "can_recover": settings.admin_recovery_configured and _can_recover(row),
            } for row in accounts for staff, credential in [row[:2]]],
            "recoveries": [{"id": token.id, "login": login, "created_at": token.created_at, "state": _state(token, now)}
                           for token, login in recoveries],
            "email_delivery": settings.admin_approval_delivery,
            "totp_required": is_totp_required(session),
            "version": settings.version or None,
            "last_backup_at": session.scalar(select(func.max(SystemEvent.occurred_at))
                                             .where(SystemEvent.kind == BACKUP_EVENT)),
        }


def send_recovery(factory, settings, delivery, staff_id: UUID) -> dict:
    """Same link the person would get from the sign-in page; the result says what happened, never the link."""
    if not settings.admin_recovery_configured or delivery is None:
        raise HttpStatusError(503)
    maker = session_factory(factory)
    with maker() as session:
        row = next((row for row in _accounts(session) if row[0].id == staff_id), None)
        if row is None:
            raise HttpStatusError(404)
        if not _can_recover(row):
            raise HttpStatusError(409)
        login = row[0].login_identifier
    asked_at = utc_now()
    start_recovery(maker, login, settings.admin_recovery_ttl_seconds, settings.admin_recovery_base_url, delivery)
    with maker() as session:
        token = session.scalar(select(AdminRecoveryToken).where(AdminRecoveryToken.staff_id == staff_id)
                               .order_by(AdminRecoveryToken.created_at.desc()).limit(1))
        if token is None:
            raise HttpStatusError(409)
        if _utc(token.created_at) < asked_at:
            return {"result": "recent"}
        if token.delivery_status != "sent":
            return {"result": "failed"}
    return {"result": "sent" if settings.admin_approval_delivery == "smtp" else "logged"}


def send_test_email(factory, settings, delivery, staff_id: UUID) -> dict:
    """Sends only to the recovery address of whoever asks. The cause is a category: SMTP replies may carry details."""
    if settings.admin_approval_delivery != "smtp" or delivery is None:
        raise HttpStatusError(409)
    with session_factory(factory)() as session:
        email = session.scalar(select(AdminPasswordCredential.recovery_email)
                               .where(AdminPasswordCredential.staff_id == staff_id))
    try:
        delivery.send_test_email(email)
        result = "sent"
    except smtplib.SMTPAuthenticationError:
        result = "auth"
    except (smtplib.SMTPServerDisconnected, smtplib.SMTPConnectError):
        result = "connection"
    except smtplib.SMTPException:  # An OSError too, so it goes before it.
        result = "rejected"
    except OSError:
        result = "connection"
    return {"result": result, "recovery_email": _masked(email)}
