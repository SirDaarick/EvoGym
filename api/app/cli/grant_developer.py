"""Operator-run: give (or remove) the developer profile. Never exposed over HTTP.

    python -m app.cli.grant_developer --login someone@example.com            existing administrator account
    python -m app.cli.grant_developer --login someone@example.com --create   new account with only this profile
    python -m app.cli.grant_developer --login someone@example.com --revoke

`--create` asks for the password on the terminal; the new account has no access to the gym's data until the owner
assigns it permissions.
"""
import argparse
from datetime import datetime, timezone
import getpass

from sqlalchemy import create_engine, select

from app.auth.owner import has_business_access, owner_configured, validate_owner_password
from app.auth.passwords import hash_admin_password
from app.auth.queries import deactivate_admin_access, lock_admin_grant
from app.db.models import AdminPasswordCredential, RoleGrant, StaffUser
from app.db.session import create_session_factory
from app.settings import get_settings


def set_developer(factory, login: str, enabled: bool) -> bool:
    """Returns True when the account had no other use, so its Admin login was closed too."""
    with factory.begin() as session:
        credential = session.scalar(
            select(AdminPasswordCredential).join(StaffUser, StaffUser.id == AdminPasswordCredential.staff_id)
            .where(StaffUser.login_identifier == login.strip().casefold()).with_for_update())
        if credential is None:
            raise ValueError("No administrator account uses that login. Add --create to make one.")
        credential.is_developer = enabled
        if enabled or not owner_configured(session) or has_business_access(session, credential.staff_id):
            return False
        grant = lock_admin_grant(session, credential.staff_id)
        if grant is not None:
            grant.is_active = False
        deactivate_admin_access(session, credential.staff_id, datetime.now(timezone.utc))
        return True


def create_developer(factory, login: str, password: str) -> None:
    login = login.strip().casefold()
    if "@" not in login or len(login) > 320:
        raise ValueError("The login must be an email address.")
    validate_owner_password(password)
    encoded = hash_admin_password(password)
    with factory.begin() as session:
        if session.scalar(select(StaffUser.id).where(StaffUser.login_identifier == login)) is not None:
            raise ValueError("That login already exists. Run again without --create.")
        staff = StaffUser(login_identifier=login)
        session.add(staff)
        session.flush()
        session.add_all([
            AdminPasswordCredential(staff_id=staff.id, password_hash=encoded, recovery_email=login,
                                    recovery_email_verified_at=datetime.now(timezone.utc), is_developer=True),
            RoleGrant(staff_id=staff.id, role="admin", scope_kind="organization", branch_id=None),
        ])


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--login", required=True)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--create", action="store_true")
    action.add_argument("--revoke", action="store_true")
    args = parser.parse_args(argv)
    engine = create_engine(get_settings().require_database_url(), hide_parameters=True)
    factory = create_session_factory(engine)
    closed = False
    try:
        if args.create:
            password = getpass.getpass("Password: ")
            if password != getpass.getpass("Confirm password: "):
                raise SystemExit("Password confirmation did not match.")
            create_developer(factory, args.login, password)
        else:
            closed = set_developer(factory, args.login, not args.revoke)
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
    finally:
        engine.dispose()
    if args.revoke:
        print("Developer profile removed. " + ("Its Admin login is closed." if closed else "Its Admin login stays active."))
    else:
        print("Developer profile ready.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
