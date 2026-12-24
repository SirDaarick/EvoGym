"""One-time, operator-run owner bootstrap. Never exposed as an HTTP endpoint.

Test databases: `EVOGYM_ENV=test` plus `EVOGYM_BOOTSTRAP_DATABASE_URL` naming a local test database.
Production: `python -m app.cli.bootstrap_owner --production` inside the API container, with
`EVOGYM_ENV=production` and the configured `EVOGYM_DATABASE_URL`. The operator attests the recovery
email by typing it twice, so device approvals can be delivered to it.

Add `--transfer` to replace the current owner: the new owner gets a new account and the previous one keeps only
the developer profile.
"""

import getpass
import os
import sys
from urllib.parse import urlsplit

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.auth.owner import bootstrap_owner
from app.db.session import create_session_factory


def _test_database_url() -> str:
    if os.environ.get("EVOGYM_ENV") != "test":
        raise SystemExit("Owner bootstrap is disabled unless EVOGYM_ENV=test is explicitly set (or use --production).")
    database_url = os.environ.get("EVOGYM_BOOTSTRAP_DATABASE_URL", "").strip()
    if not database_url:
        raise SystemExit("Provide EVOGYM_BOOTSTRAP_DATABASE_URL explicitly; ambient application settings are ignored.")
    parsed = make_url(database_url)
    if parsed.drivername.startswith("sqlite"):
        if parsed.database in {None, "", ":memory:"}:
            raise SystemExit("Use a named disposable test database for owner bootstrap.")
    elif parsed.drivername.startswith("postgresql"):
        if parsed.host not in {"localhost", "127.0.0.1", "::1"} or not parsed.database or "test" not in parsed.database.casefold():
            raise SystemExit("Synthetic bootstrap requires an explicitly named local test database.")
    else:
        raise SystemExit("Synthetic bootstrap supports only local SQLite or PostgreSQL test databases.")
    return database_url


def _production_database_url() -> str:
    if os.environ.get("EVOGYM_ENV") != "production":
        raise SystemExit("--production requires EVOGYM_ENV=production.")
    database_url = os.environ.get("EVOGYM_DATABASE_URL", "").strip()
    if not database_url or not make_url(database_url).drivername.startswith("postgresql"):
        raise SystemExit("--production requires EVOGYM_DATABASE_URL to point to PostgreSQL.")
    return database_url


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if any(arg not in {"--production", "--transfer"} for arg in args):
        raise SystemExit(f"Unknown arguments: {' '.join(args)}. Only --production and --transfer are accepted.")
    production, transfer = "--production" in args, "--transfer" in args
    phrase = "PASAR PROPIEDAD" if transfer else "CREAR DUENO"
    database_url = _production_database_url() if production else _test_database_url()
    login = input("New owner login email: ")
    recovery_email = input("Recovery email: ")
    if production:
        if input("Confirm recovery email: ").strip().casefold() != recovery_email.strip().casefold():
            raise SystemExit("Recovery email confirmation did not match.")
        host = urlsplit(make_url(database_url).render_as_string(hide_password=True)).hostname
        action = "Replace the current owner" if transfer else "Create the owner"
        if input(f"{action} in the PRODUCTION database on {host}? Type '{phrase}': ").strip() != phrase:
            raise SystemExit("Owner bootstrap cancelled.")
    password = getpass.getpass("New owner password: ")
    confirmation = getpass.getpass("Confirm owner password: ")
    if password != confirmation:
        raise SystemExit("Password confirmation did not match.")
    engine = create_engine(make_url(database_url), hide_parameters=True, pool_pre_ping=True)
    try:
        owner_id = bootstrap_owner(create_session_factory(engine), login, recovery_email, password,
                                   recovery_email_verified=production, transfer=transfer)
    except (RuntimeError, ValueError) as exc:
        raise SystemExit(str(exc)) from None
    finally:
        engine.dispose()
    print(f"Owner bootstrap completed for identity {owner_id}.")
    if transfer:
        print("The previous owner now has only the developer profile and must sign in again.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
