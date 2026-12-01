#!/usr/bin/env bash
# Prepares the new version WITHOUT touching the running one:
#   1. secrets from SSM Parameter Store -> /etc/streamhub (root only, mode 600)
#   2. pull the images (the API image by digest, from ECR)
#   3. run database migrations (index creation, idempotent)
# If any step fails, the deployment stops here and the old version keeps
# serving. Migrations must therefore stay backward compatible: the old version
# still runs against the migrated database until the new one starts.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_release
region="$(instance_region)"
log "release ${GIT_COMMIT:0:12}, region $region"

# 1. Secrets and account-specific settings. Required: MONGO_URL, SESSION_SECRET,
#    MFA_ENCRYPTION_KEY, REDIS_PASSWORD, S3_BUCKET_UPLOADS (not secret, but it
#    contains the account ID, and the repository is public).
umask 077
mkdir -p "$RUNTIME_DIR"
chmod 0700 "$RUNTIME_DIR"
declare -A params=()
while IFS=$'\t' read -r name value; do
  params["${name#"$PARAMETER_PATH"}"]="$value"
done < <(aws ssm get-parameters-by-path --region "$region" --path "$PARAMETER_PATH" \
  --with-decryption --query 'Parameters[].[Name,Value]' --output text)

secrets_tmp="$(mktemp "$RUNTIME_DIR/secrets.XXXXXX")"
trap 'rm -f "$secrets_tmp"' EXIT
for key in MONGO_URL SESSION_SECRET MFA_ENCRYPTION_KEY REDIS_PASSWORD S3_BUCKET_UPLOADS; do
  value="${params[$key]:-}"
  [ -n "$value" ] || die "SSM parameter ${PARAMETER_PATH}${key} is missing or empty"
  # Values are written single-quoted (taken literally by Compose), so a value
  # must not contain a single quote or a line break.
  [[ "$value" != *"'"* && "$value" != *$'\n'* ]] || die "${key} contains a quote or newline"
  [ "$key" = REDIS_PASSWORD ] && continue
  printf "%s='%s'\n" "$key" "$value" >> "$secrets_tmp"
done
# Optional settings, written only when the parameter exists: the media bucket
# and the ECS worker launcher (Phase 6b, runbook step 11), the backups bucket
# (ADR-057), the coursework virus scan mode (ADR-058).
for key in S3_BUCKET_MEDIA S3_BUCKET_BACKUPS COURSEWORK_MALWARE_SCAN WORKER_LAUNCHER ECS_CLUSTER ECS_TASK_FAMILY ECS_SUBNETS ECS_SECURITY_GROUPS; do
  value="${params[$key]:-}"
  [ -n "$value" ] || continue
  [[ "$value" =~ ^[A-Za-z0-9.,_-]+$ ]] || die "${key} contains unexpected characters"
  printf "%s='%s'\n" "$key" "$value" >> "$secrets_tmp"
done
# Public address of the web app and the email settings (ADR-050). The web
# origin decides invitation links and the CSRF check; MAIL_TRANSPORT=ses sends
# through Amazon SES with the instance role (no SMTP password anywhere).
web_origin="${params[WEB_ORIGIN]:-}"
if [ -n "$web_origin" ]; then
  [[ "$web_origin" =~ ^https://[a-z0-9.-]+$ ]] || die "WEB_ORIGIN must look like https://app.example.com"
  printf "WEB_ORIGIN='%s'\n" "$web_origin" >> "$secrets_tmp"
fi
mail_transport="${params[MAIL_TRANSPORT]:-}"
if [ -n "$mail_transport" ]; then
  [[ "$mail_transport" =~ ^(smtp|ses)$ ]] || die "MAIL_TRANSPORT must be smtp or ses"
  printf "MAIL_TRANSPORT='%s'\n" "$mail_transport" >> "$secrets_tmp"
fi
mail_from="${params[MAIL_FROM]:-}"
if [ -n "$mail_from" ]; then
  [[ "$mail_from" =~ ^[A-Za-z0-9\ ._-]*\ ?\<?[A-Za-z0-9._%+-]+@[a-z0-9.-]+\>?$ ]] ||
    die "MAIL_FROM must look like: StreamHub <no-reply@example.com>"
  printf "MAIL_FROM='%s'\n" "$mail_from" >> "$secrets_tmp"
fi
# Sign-up (ADR-053): the staff address domain, and the optional Turnstile bot
# check (both keys or neither; the API refuses to start with only one).
staff_domain="${params[STAFF_EMAIL_DOMAIN]:-}"
if [ -n "$staff_domain" ]; then
  [[ "$staff_domain" =~ ^([a-z0-9-]+\.)+[a-z]{2,}$ ]] || die "STAFF_EMAIL_DOMAIN must be a domain name"
  printf "STAFF_EMAIL_DOMAIN='%s'\n" "$staff_domain" >> "$secrets_tmp"
fi
for key in TURNSTILE_SITE_KEY TURNSTILE_SECRET_KEY; do
  value="${params[$key]:-}"
  [ -n "$value" ] || continue
  [[ "$value" =~ ^[A-Za-z0-9._-]+$ ]] || die "${key} contains unexpected characters"
  printf "%s='%s'\n" "$key" "$value" >> "$secrets_tmp"
done
redis_password="${params[REDIS_PASSWORD]}"
[[ "$redis_password" =~ ^[A-Za-z0-9]{32,}$ ]] || die "REDIS_PASSWORD must be at least 32 letters or digits"
printf "REDIS_URL='redis://:%s@redis:6379/0'\n" "$redis_password" >> "$secrets_tmp"
mv "$secrets_tmp" "$RUNTIME_DIR/secrets.env"
trap - EXIT

# Redis reads its password from a config file, not the command line, so it
# never shows up in process listings. uid 999 is the redis user in the image.
cat > "$RUNTIME_DIR/redis.conf" <<CONF
requirepass $redis_password
maxmemory 64mb
maxmemory-policy noeviction
appendonly yes
CONF
chown 999:999 "$RUNTIME_DIR/redis.conf"
chmod 0400 "$RUNTIME_DIR/redis.conf"

# Cloudflare Tunnel token: its own file, read only by the cloudflared
# container. Present: the "tunnel" profile runs it (lib.sh). Removed from SSM:
# the file goes too, and the next start leaves the tunnel out.
tunnel_token="${params[CLOUDFLARE_TUNNEL_TOKEN]:-}"
if [ -n "$tunnel_token" ]; then
  [[ "$tunnel_token" =~ ^[A-Za-z0-9+/=_-]{40,}$ ]] || die "CLOUDFLARE_TUNNEL_TOKEN looks malformed"
  printf 'TUNNEL_TOKEN=%s\n' "$tunnel_token" > "$RUNTIME_DIR/tunnel.env"
  chmod 0400 "$RUNTIME_DIR/tunnel.env"
  COMPOSE+=(--profile tunnel)
  log "cloudflare tunnel enabled"
else
  rm -f "$RUNTIME_DIR/tunnel.env"
fi
unset tunnel_token

# Observability (ADR-052): runs once Terraform created GRAFANA_ADMIN_PASSWORD.
# Each container gets only its own secret, in its own file.
grafana_password="${params[GRAFANA_ADMIN_PASSWORD]:-}"
if [ -n "$grafana_password" ]; then
  [[ "$grafana_password" =~ ^[A-Za-z0-9]{24,}$ ]] || die "GRAFANA_ADMIN_PASSWORD must be 24+ letters or digits"
  # Grafana runs as uid 472 and reads the password from this file.
  printf '%s' "$grafana_password" > "$RUNTIME_DIR/grafana_admin_password"
  chown 472:0 "$RUNTIME_DIR/grafana_admin_password"
  chmod 0400 "$RUNTIME_DIR/grafana_admin_password"
  grafana_root_url="${params[GRAFANA_ROOT_URL]:-http://localhost:3000}"
  [[ "$grafana_root_url" =~ ^https?://[a-z0-9.:-]+$ ]] || die "GRAFANA_ROOT_URL must look like https://grafana.example.com"
  printf 'GF_SERVER_ROOT_URL=%s\n' "$grafana_root_url" > "$RUNTIME_DIR/grafana.env"
  # The exporter needs the Redis password; nothing else in that file.
  printf 'REDIS_ADDR=redis://redis:6379\nREDIS_PASSWORD=%s\n' "$redis_password" > "$RUNTIME_DIR/redis-exporter.env"
  chmod 0400 "$RUNTIME_DIR/redis-exporter.env"
  # Outside-in probes (blackbox exporter), through Cloudflare: the app, and
  # the WordPress site (ADR-057). For WordPress, the home page (which the edge
  # may serve from its cache) and the REST API index, which Cloudflare never
  # caches, so the probe reaches PHP and the database every time.
  mkdir -p "$RUNTIME_DIR/prometheus-targets"
  chmod 0755 "$RUNTIME_DIR/prometheus-targets"
  site_origin="${params[SITE_ORIGIN]:-}"
  [ -z "$site_origin" ] || [[ "$site_origin" =~ ^https://[a-z0-9.-]+$ ]] || die "SITE_ORIGIN must look like https://example.com"
  probe_groups=()
  [ -z "$web_origin" ] ||
    probe_groups+=("$(printf '{"targets": ["%s/health/ready", "%s/login"], "labels": {"site": "app"}}' "$web_origin" "$web_origin")")
  [ -z "$site_origin" ] ||
    probe_groups+=("$(printf '{"targets": ["%s/", "%s/wp-json/"], "labels": {"site": "wordpress"}}' "$site_origin" "$site_origin")")
  (IFS=,; printf '[%s]\n' "${probe_groups[*]}") > "$RUNTIME_DIR/prometheus-targets/probes.json"
  chmod 0644 "$RUNTIME_DIR/prometheus-targets/probes.json"
  # Alertmanager (ADR-057): alerts to the SNS topic, which emails them. Without
  # the topic, alerts stay in Grafana only.
  mkdir -p "$RUNTIME_DIR/alertmanager"
  chmod 0755 "$RUNTIME_DIR/alertmanager"
  alerts_topic="${params[ALERTS_TOPIC_ARN]:-}"
  if [ -n "$alerts_topic" ]; then
    [[ "$alerts_topic" =~ ^arn:aws:sns:[a-z0-9-]+:[0-9]{12}:[A-Za-z0-9_-]+$ ]] || die "ALERTS_TOPIC_ARN is not an SNS topic ARN"
    sed -e "s#<ALERTS_TOPIC_ARN>#${alerts_topic}#" -e "s#<GRAFANA_URL>#${grafana_root_url}#" \
      "$RELEASE_DIR/observability/alertmanager/alertmanager.yml" > "$RUNTIME_DIR/alertmanager/alertmanager.yml"
    log "alerts go to SNS"
  else
    printf 'route:\n  receiver: none\nreceivers:\n  - name: none\n' > "$RUNTIME_DIR/alertmanager/alertmanager.yml"
    log "no ALERTS_TOPIC_ARN: alerts are not sent anywhere"
  fi
  chmod 0644 "$RUNTIME_DIR/alertmanager/alertmanager.yml"
  # Where backup-db.sh leaves the last-backup time for node-exporter.
  mkdir -p /var/lib/node_exporter/textfile
  chmod 0755 /var/lib/node_exporter/textfile
  COMPOSE+=(--profile observability)
  log "observability enabled"
else
  rm -f "$RUNTIME_DIR/grafana_admin_password" "$RUNTIME_DIR/grafana.env" "$RUNTIME_DIR/redis-exporter.env"
fi
unset grafana_password
log "secrets written to $RUNTIME_DIR (root only)"

# Redis listens on the instance's private address too, so Fargate worker
# tasks in the VPC can reach the queues (the security group admits only the
# worker's group; ADR-048). Compose reads the address from release.env.
private_ip="$(instance_metadata local-ipv4)"
[[ "$private_ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "could not read the private IP"
grep -q '^PRIVATE_IP=' "$RELEASE_DIR/release.env" ||
  printf 'PRIVATE_IP=%s\n' "$private_ip" >> "$RELEASE_DIR/release.env"
log "redis also on ${private_ip}:6379 (VPC only)"

# 2. Images.
registry="${API_IMAGE%%/*}"
ecr_login "$registry" "$region"
trap 'docker logout "$registry" >/dev/null 2>&1 || true' EXIT
"${COMPOSE[@]}" pull --quiet
log "images pulled"

# 3. Migrations, with the new image, before it starts serving.
"${COMPOSE[@]}" run --rm --no-deps api node apps/api/dist/cli/migrate.js
log "migrations applied"

# 4. Daily database backup timer (ADR-057), once the backups bucket exists.
if [ -n "${params[S3_BUCKET_BACKUPS]:-}" ]; then
  install -m 0644 "$RELEASE_DIR/systemd/streamhub-db-backup.service" "$RELEASE_DIR/systemd/streamhub-db-backup.timer" /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now streamhub-db-backup.timer >/dev/null
  log "daily database backup timer enabled"
else
  systemctl disable --now streamhub-db-backup.timer >/dev/null 2>&1 || true
fi
