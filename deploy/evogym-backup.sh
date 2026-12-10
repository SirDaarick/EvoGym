#!/bin/sh
# Hourly dump of the production database; keeps 7 days on this disk.
# Installed as /usr/local/bin/evogym-backup (see docs/deploy.md, section 6).
set -eu
umask 077
mkdir -p /opt/evogym-backups
target="/opt/evogym-backups/evogym-$(date +%F-%H%M).dump"
docker exec evogym-postgres-prod pg_dump -U evogym -Fc evogym_prod > "$target.tmp"
mv "$target.tmp" "$target"
find /opt/evogym-backups -name 'evogym-*.dump' -mmin +10080 -delete
echo "$(date -Is) ok $target"
