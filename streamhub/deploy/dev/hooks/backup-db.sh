#!/usr/bin/env bash
# Daily database backup on the dev server (ADR-057), run by the systemd timer
# streamhub-db-backup.timer (installed by after-install.sh). Exports MongoDB
# to the backups bucket with the API image, then records the time of the last
# successful backup for Prometheus (node-exporter's textfile collector), so a
# missed or failing backup raises the DatabaseBackupMissing alert.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_release

textfile_dir=/var/lib/node_exporter/textfile
"${COMPOSE[@]}" run --rm --no-deps api node apps/api/dist/cli/backup-db.js
log "database backup written"

mkdir -p "$textfile_dir"
tmp="$(mktemp "$textfile_dir/.db_backup.XXXXXX")"
{
  echo '# HELP streamhub_db_backup_last_success_timestamp_seconds When the last database backup finished.'
  echo '# TYPE streamhub_db_backup_last_success_timestamp_seconds gauge'
  echo "streamhub_db_backup_last_success_timestamp_seconds $(date +%s)"
} > "$tmp"
chmod 0644 "$tmp"
mv "$tmp" "$textfile_dir/db_backup.prom"
