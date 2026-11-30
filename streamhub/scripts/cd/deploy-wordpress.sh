#!/usr/bin/env bash
# Deploy step for the WordPress site (ADR-056): registers a task definition
# revision that runs the image CI just built and tested, rolls the ECS
# service onto it and waits until the new task is healthy. If the new task
# fails, ECS's circuit breaker rolls the service back to the last revision
# that worked, and this step fails.
#
#   IMAGE_URI=<repo@sha256:...> bash scripts/cd/deploy-wordpress.sh
#
# The task definition comes from infra/aws/ecs/wordpress-task-definition.json.
# Its placeholders are filled from SSM (/streamhub/dev/wordpress/DEPLOY_CONFIG,
# written by Terraform) and the caller's account, so no ID is in the repo.
#
# Needs: AWS credentials (the deploy role), AWS_REGION, IMAGE_URI (from
# publish-image.sh). Optional: WORDPRESS_CLUSTER, WORDPRESS_SERVICE.
# Backticks inside single quotes below are Markdown, not shell.
# shellcheck disable=SC2016
# shellcheck source=../lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
require_cmd aws
require_cmd jq
require_cmd curl

: "${AWS_REGION:?AWS_REGION is not set}" "${IMAGE_URI:?IMAGE_URI is not set}"
[[ "$IMAGE_URI" =~ @sha256:[0-9a-f]{64}$ ]] || die "IMAGE_URI must be an image digest reference"
cluster="${WORDPRESS_CLUSTER:-streamhub-dev}"
service="${WORDPRESS_SERVICE:-streamhub-wordpress}"
template="infra/aws/ecs/wordpress-task-definition.json"

config="$(aws ssm get-parameter --region "$AWS_REGION" --name /streamhub/dev/wordpress/DEPLOY_CONFIG \
  --query Parameter.Value --output text)" || die "DEPLOY_CONFIG not found in SSM (apply Terraform first)"
jq -e '.efsId and .efsAccessPointId and .dbHost and .homeUrl and .appUrl' <<<"$config" >/dev/null ||
  die "DEPLOY_CONFIG is missing a field"
account="$(aws sts get-caller-identity --query Account --output text)"

# Fill every placeholder in every string of the template.
next="$(jq --arg account "$account" --arg image "$IMAGE_URI" --argjson c "$config" '
  walk(if type == "string" then
      gsub("<ACCOUNT_ID>"; $account)
    | gsub("<IMAGE_URI>"; $image)
    | gsub("<EFS_ID>"; $c.efsId)
    | gsub("<EFS_ACCESS_POINT_ID>"; $c.efsAccessPointId)
    | gsub("<RDS_ENDPOINT>"; $c.dbHost)
    | gsub("<HOME_URL>"; $c.homeUrl)
    | gsub("<APP_URL>"; $c.appUrl)
  else . end)
' "$template")"
if left="$(grep -oE '<[A-Z_]+>' <<<"$next" | sort -u | paste -sd' ')" && [ -n "$left" ]; then
  die "placeholders left in the task definition: $left"
fi

arn="$(aws ecs register-task-definition --region "$AWS_REGION" \
  --cli-input-json "$next" --query taskDefinition.taskDefinitionArn --output text)"
ok "registered ${arn##*/}"

info "rolling $service onto it"
aws ecs update-service --region "$AWS_REGION" --cluster "$cluster" --service "$service" \
  --task-definition "$arn" --query 'service.serviceName' --output text >/dev/null

# Up to about 15 minutes: image pull, the entrypoint (database check, first
# install), the health check's start period, then the old task draining.
waited=0
while :; do
  svc="$(aws ecs describe-services --region "$AWS_REGION" --cluster "$cluster" --services "$service" \
    --query 'services[0]' --output json)"
  state="$(jq -r --arg arn "$arn" '[.deployments[] | select(.taskDefinition == $arn)][0].rolloutState // "GONE"' <<<"$svc")"
  case "$state" in
    COMPLETED) break ;;
    FAILED | GONE)
      jq -r '.events[:8][] | "  \(.createdAt) \(.message)"' <<<"$svc"
      die "the new task did not become healthy; ECS rolled back to the previous revision"
      ;;
  esac
  [ "$waited" -lt 900 ] || { jq -r '.events[:8][] | "  \(.message)"' <<<"$svc"; die "rollout still $state after 15 minutes"; }
  sleep 15
  waited=$((waited + 15))
  info "rollout $state (${waited}s)"
done
desired="$(jq -r '.desiredCount' <<<"$svc")"
ok "rollout completed ($desired task(s) running ${arn##*/})"

# Through Cloudflare, as a visitor. A query string the edge has not cached.
home="$(jq -r '.homeUrl' <<<"$config")"
if [ "$desired" -gt 0 ]; then
  code="000"
  for _ in $(seq 1 12); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "$home/?deploy-check=${GITHUB_RUN_ID:-local}")" || true
    [ "$code" = "200" ] && break
    sleep 10
  done
  [ "$code" = "200" ] || die "$home answers $code after the rollout"
  ok "$home answers 200"
else
  warn "the service is paused (desired count 0): nothing to check"
fi

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  printf '### WordPress\nTask definition `%s`\n\nImage `%s`\n' "${arn##*/}" "$IMAGE_URI" >> "$GITHUB_STEP_SUMMARY"
fi
