# Observability

## Logs

Structured JSON via Pino, one line per event, written to stdout (the container runtime ships stdout to CloudWatch Logs in AWS).

Every request produces one line with `req.id`, `correlationId`, method, path (query string removed), status and `responseTime`. Level: `info` for 2xx/3xx, `warn` for 4xx, `error` for 5xx. Health probe requests are not logged; failed readiness checks are logged by the health service with the underlying error.

```json
{
  "level": "info",
  "time": "2026-11-10T00:12:58.325Z",
  "service": "streamhub-api",
  "env": "development",
  "req": { "id": "a508b12c-...", "method": "GET", "path": "/api/v1" },
  "correlationId": "a508b12c-...",
  "res": { "statusCode": 200 },
  "responseTime": 3,
  "msg": "GET /api/v1 200 3ms"
}
```

Never logged (redacted at serialization time even if logged by mistake): cookies, `Authorization`, CSRF tokens, `Set-Cookie`, and any field named `password`, `currentPassword`, `newPassword`, `token`, `sessionId`, `secret`, `accessKeyId`, `secretAccessKey`. MongoDB connection strings are logged with credentials replaced by `***`.

Local development: set `LOG_PRETTY=true` for colourised output (pino-pretty). Production must use JSON (`LOG_PRETTY=true` is rejected when `NODE_ENV=production`).

## Security events

Authentication events carry an `event` field for filtering (CloudWatch Logs Insights: `filter event like /^auth\./`):

| Event                                                                                                                                                                                     | Level      | Fields                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------- |
| `auth.register` / `auth.register.duplicate`                                                                                                                                               | info       | `userId` or `email` fingerprint                                                         |
| `auth.login.succeeded`                                                                                                                                                                    | info       | `userId`                                                                                |
| `auth.login.failed`                                                                                                                                                                       | warn       | `email` fingerprint (truncated SHA-256)                                                 |
| `auth.login.blocked`                                                                                                                                                                      | info/warn  | `userId`, `reason` (`unverified`, `deactivated`, `pending`)                             |
| `auth.logout`, `auth.session.revoked`, `auth.session.revoked_others`                                                                                                                      | info       | `userId`, `revoked`                                                                     |
| `auth.password.rehashed`                                                                                                                                                                  | info       | `userId`                                                                                |
| `admin.created`, `admin.promoted`                                                                                                                                                         | info       | `userId`, `via: cli`                                                                    |
| `auth.email.verified`                                                                                                                                                                     | info       | `userId`                                                                                |
| `auth.password.reset_requested` / `auth.password.reset_requested_unknown`                                                                                                                 | info       | `userId` or `email` fingerprint                                                         |
| `auth.password.reset`, `auth.password.changed`                                                                                                                                            | info       | `userId`, `revokedSessions`                                                             |
| `auth.account.deactivated`                                                                                                                                                                | info       | `userId`, `revokedSessions`                                                             |
| `auth.email.limited`                                                                                                                                                                      | warn       | `kind`, `email` fingerprint                                                             |
| `auth.email.<kind>.sent` / `auth.email.<kind>.failed`                                                                                                                                     | info/error | kind: `verification`, `duplicate`, `reset`, `password_changed`, `deactivated`, `mfa_*`  |
| `auth.mfa.setup_started`, `auth.mfa.enabled`, `auth.mfa.recovery_regenerated`                                                                                                             | info       | `userId`                                                                                |
| `auth.mfa.challenged`                                                                                                                                                                     | info       | `userId` (password ok, second factor needed)                                            |
| `auth.mfa.failed`                                                                                                                                                                         | warn       | `userId`, `reason` (`wrong_code`, `replayed_code`, `wrong_recovery_code`, ...)          |
| `auth.mfa.locked`                                                                                                                                                                         | warn       | `userId` (account-wide wrong-code limit reached)                                        |
| `auth.mfa.recovery_used`, `auth.mfa.disabled`                                                                                                                                             | warn       | `userId`, `remaining`                                                                   |
| `auth.mfa.decrypt_failed`                                                                                                                                                                 | error      | `userId` (wrong `MFA_ENCRYPTION_KEY` or tampered seed)                                  |
| `category.created`, `category.updated`, `category.deleted`, `video.created`, `video.updated`, `video.deleted`, `video.published`, `video.unpublished`, `video.archived`, `video.restored` | info       | `targetId`, `actorId`; also written to the `auditLogs` collection                       |
| `coursework.submitted`, `coursework.graded`, `coursework.assignment.published`, `coursework.file.rejected`                                                                                | info/warn  | `assignmentId`, `userId` or `submissionId`; a rejected file was not the type it claimed |
| `db.migrated`                                                                                                                                                                             | info       | `durationMs` (deployment migration step)                                                |
| `admin.mfa_reset`                                                                                                                                                                         | warn       | `userId`, `revokedSessions`, `via: cli`                                                 |

A spike in `auth.login.failed` across many fingerprints from few IPs suggests credential stuffing; the same fingerprint repeatedly suggests a targeted guess.

Many `auth.email.limited` or `auth.password.reset_requested_unknown` events suggest someone probing addresses or trying to flood inboxes. `auth.mfa.locked`, `auth.mfa.recovery_used` and `auth.mfa.disabled` on an admin account deserve a look every time; `auth.mfa.decrypt_failed` usually means the encryption key changed. Any `auth.email.*.failed` means SMTP (Mailpit locally, SES in AWS) is unreachable: users are not receiving their links.

## Health checks

| Endpoint            | Meaning                         | Depends on                                                              |
| ------------------- | ------------------------------- | ----------------------------------------------------------------------- |
| `GET /health/live`  | process is running              | nothing                                                                 |
| `GET /health/ready` | instance should receive traffic | MongoDB and Redis pings (2 s timeout each); `false` while shutting down |

Liveness deliberately ignores dependencies: if it checked MongoDB, a database blip would make ECS restart every API task at once.

The API starts listening before MongoDB is connected. Until the first connection succeeds, `/health/ready` returns 503 and the API retries with exponential backoff (1 s, 2 s, 4 s ... capped at 30 s).

## Metrics

Prometheus format on a separate port: `http://127.0.0.1:4001/metrics` (`API_METRICS_HOST`/`API_METRICS_PORT`). It is not reachable through the public API port.

| Metric                                                                             | Type      | Labels                           |
| ---------------------------------------------------------------------------------- | --------- | -------------------------------- |
| `http_requests_total`                                                              | counter   | `method`, `route`, `status_code` |
| `http_request_duration_seconds`                                                    | histogram | `method`, `route`, `status_code` |
| `dependency_up`                                                                    | gauge     | `dependency`                     |
| `bullmq_queue_jobs`                                                                | gauge     | `queue`, `state`                 |
| Node.js defaults (`process_cpu_*`, `nodejs_heap_*`, `nodejs_eventloop_lag_*`, ...) | various   | none                             |

`route` is the matched route pattern (`/api/v1/videos/:id`), or `unmatched` for 404s, so label cardinality stays bounded.

`bullmq_queue_jobs` is read from Redis when Prometheus scrapes (states `waiting`, `prioritized`, `active`, `delayed`, `failed`); while Redis is down the series is simply missing.

### Useful queries (PromQL)

```promql
# error rate (5xx) over 5 minutes
sum(rate(http_requests_total{status_code=~"5.."}[5m])) / sum(rate(http_requests_total[5m]))

# p95 latency per route
histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[5m])))
```

## Graceful shutdown

On `SIGTERM` (sent by ECS or `docker stop`): readiness flips to 503, the HTTP server stops accepting connections and closes idle keep-alive sockets, in-flight requests finish, MongoDB disconnects, the process exits 0. If that takes longer than `API_SHUTDOWN_TIMEOUT_MS` (10 s) it exits 1. ECS removes the task from the ALB target group before sending `SIGTERM`, and the ALB deregistration delay covers in-flight requests.

## Prometheus and Grafana on the dev server (ADR-052)

Everything is in `deploy/dev/observability` and ships with each deploy. It runs once Terraform has created `/streamhub/dev/GRAFANA_ADMIN_PASSWORD` (Compose profile `observability`).

| Container           | Image                              | Scrapes or does                                                                   |
| ------------------- | ---------------------------------- | --------------------------------------------------------------------------------- |
| `prometheus`        | `prom/prometheus:v3.16.0`          | everything below, every 30 s; 15 days or 2 GB                                     |
| `grafana`           | `grafana/grafana:13.3.2`           | dashboards and alert list, at `grafana.<domain>`                                  |
| `node-exporter`     | `prom/node-exporter:v1.13.1`       | the server: CPU, memory, disk, load                                               |
| `cadvisor`          | `ghcr.io/google/cadvisor:v0.61.1`  | each container: CPU, memory against its limit, network                            |
| `redis-exporter`    | `oliver006/redis_exporter:v1.99.0` | Redis memory, clients, commands                                                   |
| `blackbox-exporter` | `prom/blackbox-exporter:v0.29.1`   | `https://app.<domain>/health/ready` and `/login`, from outside through Cloudflare |
| `alertmanager`      | `prom/alertmanager:v0.35.1`        | emails warning and critical alerts through SNS (ADR-057)                          |

**Opening Grafana.** `https://grafana.<domain>` goes through Cloudflare Access (your email must be in `TF_ACCESS_EMAILS`, with the one-time PIN login method on), then Grafana's login: user `admin`, password from SSM:

```bash
aws ssm get-parameter --name /streamhub/dev/GRAFANA_ADMIN_PASSWORD --with-decryption --query Parameter.Value --output text
```

Until Access lets you in, use SSM port forwarding to the server's loopback and open `http://localhost:3000`:

```bash
aws ssm start-session --target <instance-id> --document-name AWS-StartPortForwardingSession \
  --parameters '{"portNumber":["3000"],"localPortNumber":["3000"]}'
```

**Dashboards** (folder StreamHub, read-only; change the JSON and deploy): StreamHub API (rate, errors, duration, dependencies, transcode queue, event loop), StreamHub host and containers, StreamHub uptime and alerts.

**Alerts** (`prometheus/rules/streamhub.yml`, tested by `prometheus/tests/streamhub.test.yml`):

| Alert                                                                                                        | Fires when                                       | Severity |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ | -------- |
| `ApiDown`                                                                                                    | the API's metrics port does not answer for 2 min | critical |
| `DependencyDown`                                                                                             | MongoDB or Redis fails readiness for 2 min       | critical |
| `SiteUnreachable`                                                                                            | a probe through Cloudflare fails for 3 min       | critical |
| `RedisDown`                                                                                                  | the exporter cannot reach Redis for 2 min        | critical |
| `HighErrorRate`                                                                                              | over 5% 5xx for 10 min, with real traffic        | warning  |
| `SlowResponses`                                                                                              | p95 above 1 s for 10 min                         | warning  |
| `TranscodeBacklog`                                                                                           | more than 5 jobs waiting for 30 min              | warning  |
| `DiskAlmostFull`, `MemoryLow`, `CpuBusy`, `ContainerNearMemoryLimit`, `TargetDown`, `CertificateExpiresSoon` | host and platform limits                         | warning  |
| `DatabaseBackupMissing`                                                                                      | no successful database backup for 36 hours       | warning  |
| `AlertDeliveryFailing`                                                                                       | Alertmanager cannot publish to SNS               | critical |
| `TranscodeFailures`                                                                                          | a transcode job failed in the last hour          | info     |

They show on the uptime dashboard and at Prometheus's `/alerts`. Since ADR-057, Alertmanager also emails them: Prometheus sends firing alerts to Alertmanager, which publishes them to the SNS topic `streamhub-dev-alerts` with the instance role, and SNS emails the first address in `TF_ACCESS_EMAILS`.

- **Who gets what:** critical repeats every 3 hours while it lasts, warning every 12 hours; info stays in Grafana. A resolved alert sends one more email.
- **First time:** SNS emails a confirmation link to the address. Nothing arrives until you click it.
- **Test the path:** on the server, `docker compose ... exec alertmanager amtool alert add TestAlert severity=warning --annotation=summary="Test from the runbook" --alertmanager.url=http://localhost:9093`. The email comes within about a minute; the alert expires by itself.
- The blackbox exporter also probes the WordPress site: `https://<domain>/` and `/wp-json/` (never cached by Cloudflare, so it reaches PHP and the database).

**Checks before shipping:** `bash scripts/ci/observability-check.sh` (needs `promtool` and `amtool`; CI installs both, checksum verified). It also checks the alert routing: critical and warning go to email, info does not.

## Path to AWS and Grafana

| Signal  | Local           | AWS option A (managed)                                                                         | Option B (Prometheus stack)                      |
| ------- | --------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Logs    | stdout          | CloudWatch Logs (awslogs driver); Logs Insights queries on JSON fields                         | Loki + Grafana                                   |
| Metrics | `:4001/metrics` | CloudWatch agent sidecar scraping Prometheus format, or Amazon Managed Service for Prometheus  | Prometheus scraping the task, Grafana dashboards |
| Health  | `/health/*`     | ALB target group health check on `/health/ready`; ECS container health check on `/health/live` | same                                             |
| Alarms  | none            | CloudWatch Alarms on 5xx rate, p95 latency, unhealthy hosts                                    | Alertmanager                                     |

Details are designed in `docs/aws/monitoring-design.md` (Phase 10).
