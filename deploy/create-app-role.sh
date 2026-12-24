#!/bin/sh
# Creates (or updates) the non-superuser role the API connects with.
# Run from the repository root after the first migration: sh deploy/create-app-role.sh
# Safe to re-run: it resets the password and re-applies the grants.
set -eu
env_value() { grep -E "^$1=" .env.production | tail -1 | cut -d= -f2-; }

owner=$(env_value POSTGRES_USER); owner=${owner:-evogym}
db=$(env_value POSTGRES_DB); db=${db:-evogym_prod}
app=$(env_value EVOGYM_APP_DB_USER)
password=$(env_value EVOGYM_APP_DB_PASSWORD)
if [ -z "$app" ] || [ -z "$password" ] || [ "$password" = "change-me-hex-secret" ]; then
  echo "Set EVOGYM_APP_DB_USER and EVOGYM_APP_DB_PASSWORD in .env.production first." >&2
  exit 1
fi

case $password in *[!A-Za-z0-9_-]*) echo "EVOGYM_APP_DB_PASSWORD may only have letters, digits, - and _." >&2; exit 1;; esac

# The password goes through standard input: arguments are visible in the process list.
{ printf '%s\n' "\\set password '$password'"; cat <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'app')
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app') \gexec
ALTER ROLE :"app" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'password';
GRANT CONNECT ON DATABASE :"db" TO :"app";
GRANT USAGE ON SCHEMA public TO :"app";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app";
-- Only migrations (owner role) may move the schema revision.
REVOKE INSERT, UPDATE, DELETE ON alembic_version FROM :"app";
-- Tables created by future migrations (run as the owner) get the same grants.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO :"app";
SQL
} | docker exec -i evogym-postgres-prod psql -v ON_ERROR_STOP=1 -U "$owner" -d "$db" \
  -v app="$app" -v owner="$owner" -v db="$db"
echo "Role $app ready on $db."
