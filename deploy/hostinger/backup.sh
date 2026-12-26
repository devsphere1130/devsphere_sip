#!/usr/bin/env bash
# Saves the database and the encrypted PDFs, keeps 14 days, and copies them off the server when BACKUP_REMOTE is set.
set -euo pipefail
umask 077
cd /var/backups/mns
stamp=$(date -u +%Y%m%dT%H%M%SZ)
remote=$(sed -n 's/^BACKUP_REMOTE=//p' /opt/mns/backend/.env | tr -d '\r')

# A backup gets its final name only once it is complete.
pg_dump -Fc -f db.partial mns
tar -C /var/lib/mns/documents -cf documents.partial .
mv db.partial "db-$stamp.dump"
mv documents.partial "documents-$stamp.tar"

find /var/backups/mns -maxdepth 1 -type f \( -name 'db-*.dump' -o -name 'documents-*.tar' \) -mtime +14 -delete
if [ -n "$remote" ]; then
  rclone copy /var/backups/mns "$remote" --include 'db-*.dump' --include 'documents-*.tar'
  rclone delete "$remote" --min-age 15d --include 'db-*.dump' --include 'documents-*.tar'
else
  echo 'WARNING: BACKUP_REMOTE is not set, so this backup exists only on this server.' >&2
fi
echo "Backup $stamp saved in /var/backups/mns"
