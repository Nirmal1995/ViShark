#!/usr/bin/env bash
# Deploy step for the worker (ADR-048): registers a new revision of the
# worker's ECS task definition that runs the image CI just built and tested.
#
#   IMAGE_URI=<repo@sha256:...> bash scripts/cd/register-worker.sh
#
# Everything account-specific (roles, Redis address, buckets, log group) lives
# in the task definition in AWS, created once from
# infra/aws/ecs/worker-task-definition.json (runbook step 11). This script only
# swaps the image: it copies the latest revision, changes the worker
# container's image to the tested digest, and registers that as the next
# revision. The API starts tasks by family name, so the next task it starts
# runs the new image; tasks already running finish their job on the old one.
#
# Needs: AWS credentials (the deploy role), AWS_REGION, WORKER_TASK_FAMILY,
# IMAGE_URI (from publish-image.sh).
# Backticks inside single quotes below are Markdown, not shell.
# shellcheck disable=SC2016
# shellcheck source=../lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
require_cmd aws
require_cmd jq

: "${AWS_REGION:?AWS_REGION is not set}" "${WORKER_TASK_FAMILY:?WORKER_TASK_FAMILY is not set}"
: "${IMAGE_URI:?IMAGE_URI is not set}"
[[ "$IMAGE_URI" =~ @sha256:[0-9a-f]{64}$ ]] || die "IMAGE_URI must be an image digest reference"

current="$(aws ecs describe-task-definition --region "$AWS_REGION" \
  --task-definition "$WORKER_TASK_FAMILY" --query taskDefinition --output json)" ||
  die "task definition $WORKER_TASK_FAMILY not found (create it once: runbook step 11)"
info "current revision: $(jq -r '.revision' <<<"$current")"

# Keep only the fields RegisterTaskDefinition accepts; set the new image.
next="$(jq --arg image "$IMAGE_URI" '
  (.containerDefinitions[] | select(.name == "worker") | .image) |= $image
  | {family, taskRoleArn, executionRoleArn, networkMode, containerDefinitions, volumes,
     requiresCompatibilities, cpu, memory, runtimePlatform, ephemeralStorage}
  | with_entries(select(.value != null))
' <<<"$current")"
[ "$(jq -r '.containerDefinitions[] | select(.name == "worker") | .image' <<<"$next")" = "$IMAGE_URI" ] ||
  die "no container named \"worker\" in $WORKER_TASK_FAMILY"

arn="$(aws ecs register-task-definition --region "$AWS_REGION" \
  --cli-input-json "$next" --query taskDefinition.taskDefinitionArn --output text)"
ok "registered $arn"

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  printf '### Worker task definition\n`%s`\n\nImage `%s`\n' "$arn" "$IMAGE_URI" >> "$GITHUB_STEP_SUMMARY"
fi
