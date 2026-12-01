# Backups, restores and office hours

Phase 8 operations (ADR-057): what is backed up, how to restore it, and the nightly stop.

## What is backed up

| Data                                                      | Where it lives                                   | Backup                                                                                                                                                                          | Kept                                                  |
| --------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Application database (users, courses, coursework records) | MongoDB Atlas M0 (no snapshots on the free tier) | Daily export by the dev server to `s3://streamhub-dev-backups-<account>/mongo/<time>/`, gzipped Extended JSON, one file per collection, plus a manifest with counts and SHA-256 | 30 days; an overwritten copy 7 more days (versioning) |
| WordPress content                                         | RDS MySQL                                        | RDS automated backups, point-in-time restore                                                                                                                                    | 7 days                                                |
| WordPress uploads                                         | EFS                                              | AWS Backup default plan                                                                                                                                                         | 35 days                                               |
| Videos, coursework files                                  | S3 uploads and media buckets                     | Not copied: S3 keeps 11 nines of durability; deletes are the risk, and only the API deletes                                                                                     |                                                       |
| Queues                                                    | Redis on the dev server                          | None: jobs can be re-queued                                                                                                                                                     |                                                       |
| Sign-in sessions                                          | MongoDB `sessions`                               | Deliberately not backed up (a copy of everyone's sign-ins); everyone signs in again after a restore                                                                             |                                                       |

The dev server can add backups but never delete them (its role has no `s3:DeleteObject` on that bucket).

**Alert:** `DatabaseBackupMissing` emails you if no backup has succeeded for 36 hours.

## Run a backup now

On the dev server (Session Manager):

```bash
sudo systemctl start streamhub-db-backup
journalctl -u streamhub-db-backup -n 20
```

## Restore drill (do this once a month)

The restore only writes into empty collections, so it can never overwrite live data. Restore into a separate database, compare, drop it.

```bash
cd /opt/streamhub/release
C="docker compose --project-directory . -f compose.yaml --env-file release.env"
# 1. List the backups, newest first
sudo $C run --rm --no-deps api node apps/api/dist/cli/restore-db.js
# 2. Restore one into a scratch database on the same cluster
sudo $C run --rm --no-deps api node apps/api/dist/cli/restore-db.js 2026-12-01T123000Z streamhub_restore_check
```

It prints the documents per collection. Compare them with the live counts (Atlas Data Explorer), then drop `streamhub_restore_check` in Atlas.

The Atlas database user needs read and write on that scratch database. If it only has `readWrite@streamhub`, add a role for `streamhub_restore_check` in Atlas (Database Access) for the drill and remove it afterwards.

## Recover for real

1. Restore the latest backup into a new database, for example `streamhub_restored`, as above.
2. In SSM, change `MONGO_URL` to point at `streamhub_restored` (same cluster, new database name).
3. Run Deploy (dev) by hand. The deploy runs `db:migrate`, which recreates the indexes, and starts the API on the restored data.
4. Everyone signs in again (sessions are not in backups).

**WordPress database:** RDS console, `streamhub-wordpress`, Actions, Restore to point in time, as a new instance. Then point the task definition's `WORDPRESS_DB_HOST` at it (DEPLOY_CONFIG in SSM is written by Terraform, so import the new instance into Terraform or rename it to replace the old one).

**WordPress uploads:** AWS Backup console, Protected resources, the EFS file system, restore to a new directory in the same file system, then move the files back under `/uploads`.

## Office hours

EventBridge Scheduler (Terraform, `schedule.tf`) stops and starts, Europe/London time:

| When  | What                                                             |
| ----- | ---------------------------------------------------------------- |
| 00:30 | WordPress task to 0, the WordPress database, the dev server stop |
| 08:00 | The dev server and the WordPress database start                  |
| 08:15 | WordPress task back to 1                                         |

Change the times with the Terraform variables `office_hours_start` and `office_hours_stop` (HH:MM), or turn it off with `office_hours = false`. Working late? Start things by hand as before; the next stop still happens at the set time.

The daily backup runs at 12:30, while the server is on. If the server was off at 12:30, it runs a few minutes after the next start.
