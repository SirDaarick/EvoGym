"""Sync device provisioning, bearer-token authentication and revocation."""

import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import SessionDep
from app.db.models import Branch, ReceptionStation, RoleGrant, StaffSession, StaffUser
from app.db.models.sync import SyncDevice
from app.errors import PublicDomainError

_STATION_CODE = re.compile(r"^[A-Z0-9]{2,8}$")
_bearer = HTTPBearer(auto_error=False)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def provision_device(
    session: Session,
    *,
    branch_id: UUID,
    station_code: str,
    reception_station_id: UUID | None,
    provisioned_by: UUID,
    ttl_days: int,
    rotate: bool = False,
    now: datetime | None = None,
) -> tuple[SyncDevice, str]:
    """Issue a new device token; the raw token is returned once and only its sha256 digest is stored.

    Re-provisioning a station (rotate or not: the raw token is unrecoverable) revokes the previous active device
    with the same prefix in this branch and continues its sequence (next seq = last_ingested_seq + 1).
    """
    code = station_code.strip().upper()
    if not _STATION_CODE.match(code):
        raise ValueError("station_code must be 2-8 characters of A-Z and 0-9")
    prefix = f"REC-{code}"
    issued_at = now or _now()
    active = session.scalars(
        select(SyncDevice).where(SyncDevice.device_prefix == prefix, SyncDevice.revoked_at.is_(None)).with_for_update()
    ).all()
    if any(device.branch_id != branch_id for device in active):
        raise ValueError("station_code is already in use by another branch")
    last_seq = 0
    for device in active:
        device.revoked_at = issued_at
        last_seq = max(last_seq, device.last_ingested_seq)
    if active:
        session.flush()  # free the partial-unique prefix slot before inserting the replacement
    # Sequence continuity covers earlier revoked devices of this prefix in ANY branch (event_id is globally unique).
    previous = session.scalars(
        select(SyncDevice.last_ingested_seq).where(SyncDevice.device_prefix == prefix)
    ).all()
    last_seq = max([last_seq, *previous])
    raw_token = secrets.token_urlsafe(32)
    device = SyncDevice(
        branch_id=branch_id,
        reception_station_id=reception_station_id,
        device_prefix=prefix,
        token_digest=token_digest(raw_token),
        provisioned_by=provisioned_by,
        issued_at=issued_at,
        expires_at=issued_at + timedelta(days=ttl_days),
        last_ingested_seq=last_seq,
    )
    session.add(device)
    session.flush()
    return device, raw_token


def next_seq(device: SyncDevice) -> int:
    return device.last_ingested_seq + 1


def revoke_device(session: Session, device_id: UUID, *, now: datetime | None = None) -> SyncDevice | None:
    device = session.get(SyncDevice, device_id)
    if device is not None and device.revoked_at is None:
        device.revoked_at = now or _now()
        session.flush()
    return device


def check_staff_branch_authorization(session: Session, staff_id: UUID, branch_id: UUID) -> bool:
    staff = session.get(StaffUser, staff_id)
    if staff is None or not staff.is_active:
        return False
    grants = session.scalars(
        select(RoleGrant).where(RoleGrant.staff_id == staff_id, RoleGrant.is_active.is_(True))
    ).all()
    for g in grants:
        if g.scope_kind == "organization" or g.branch_id == branch_id:
            return True
    return False


def signed_in_around(session: Session, staff_id: UUID, branch_id: UUID, moment: datetime) -> bool:
    """Offline work needs an online sign-in in the previous 24 hours, so the server must know a session for it."""
    earliest = moment - timedelta(hours=24)
    return session.scalar(select(StaffSession.id).where(
        StaffSession.staff_id == staff_id,
        or_(StaffSession.branch_id == branch_id, StaffSession.scope_kind == "organization"),
        StaffSession.issued_at <= moment, StaffSession.expires_at >= earliest,
        or_(StaffSession.revoked_at.is_(None), StaffSession.revoked_at >= earliest)).limit(1)) is not None


def first_issued_at(session: Session, device: SyncDevice) -> datetime:
    """When this station was first provisioned: events queued before a token rotation are still legitimate."""
    return _aware(session.scalar(select(func.min(SyncDevice.issued_at)).where(
        SyncDevice.device_prefix == device.device_prefix, SyncDevice.branch_id == device.branch_id)) or device.issued_at)


def _still_trusted(session: Session, device: SyncDevice) -> bool:
    """The trust given at provisioning ends with the branch, the station or the staff member who gave it."""
    branch = session.get(Branch, device.branch_id)
    if branch is None or not branch.is_active:
        return False
    if device.reception_station_id is not None:
        station = session.get(ReceptionStation, device.reception_station_id)
        if station is None or station.revoked_at is not None:
            return False
    return check_staff_branch_authorization(session, device.provisioned_by, device.branch_id)


def authenticate_device_token(session: Session, token: str, *, now: datetime | None = None) -> SyncDevice:
    device = session.scalar(select(SyncDevice).where(SyncDevice.token_digest == token_digest(token)))
    if device is None:
        raise HTTPException(401, "Authentication failed.")
    if device.revoked_at is not None or not _still_trusted(session, device):
        raise PublicDomainError("sync_device_revoked")
    if _aware(device.expires_at) <= (now or _now()):
        raise PublicDomainError("sync_device_expired")
    return device


def get_sync_device(
    session: SessionDep,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> SyncDevice:
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(401, "Authentication failed.")
    # last_seen_at is intentionally not updated here: this is a read path and a write would need its own transaction.
    return authenticate_device_token(session, credentials.credentials)


SyncDeviceDep = Annotated[SyncDevice, Depends(get_sync_device)]
