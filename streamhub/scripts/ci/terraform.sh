#!/usr/bin/env bash
# Terraform for the dev environment (ADR-051), used by the Terraform workflow.
#
#   terraform.sh plan    init, format and validate checks, plan to tfplan,
#                        summary for the run page, destroy guard
#   terraform.sh apply   the same plan again, guard, then apply exactly that plan
#
# Needs: AWS credentials (OIDC role), CLOUDFLARE_API_TOKEN, AWS_ACCOUNT_ID
# (for the state bucket's name) and the TF_VAR_* inputs. ALLOW_DESTROY=true
# lets a plan that deletes or replaces resources through (workflow_dispatch).
# shellcheck source=../lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
require_cmd terraform
require_cmd jq

mode="${1:?usage: terraform.sh plan|apply}"
stack="infra/terraform/envs/dev"
: "${AWS_ACCOUNT_ID:?AWS_ACCOUNT_ID is required (state bucket name)}"
export TF_IN_AUTOMATION=1 TF_INPUT=0

tf() { terraform -chdir="$stack" "$@"; }

info "init"
tf init -input=false -backend-config="bucket=streamhub-tfstate-${AWS_ACCOUNT_ID}"
if ! git ls-files --error-unmatch "$stack/.terraform.lock.hcl" >/dev/null 2>&1; then
  warn "no committed .terraform.lock.hcl: commit the one below so every run uses the same provider builds"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    { echo '### Provider lock file to commit'; echo "Save as \`streamhub/$stack/.terraform.lock.hcl\`:"
      echo '```hcl'; cat "$stack/.terraform.lock.hcl"; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
  fi
fi

info "format and validate"
terraform fmt -check -recursive -diff infra/terraform
tf validate -no-color

info "plan"
tf plan -input=false -lock-timeout=5m -no-color -out=tfplan | tee .logs/terraform-plan.txt
tf show -json tfplan > .logs/terraform-plan.json

# Summary: counts, then the plan text (Terraform already hides sensitive values).
summary() {
  jq -r '
    [.resource_changes[]? | select(.change.actions != ["no-op"])] as $c |
    "| Action | Count |\n|---|---|\n" +
    "| import | \([.resource_changes[]? | select(.change.importing != null)] | length) |\n" +
    "| create | \([$c[] | select(.change.actions == ["create"])] | length) |\n" +
    "| update | \([$c[] | select(.change.actions == ["update"])] | length) |\n" +
    "| replace | \([$c[] | select(.change.actions | contains(["delete","create"]))] | length) |\n" +
    "| delete | \([$c[] | select(.change.actions == ["delete"])] | length) |\n" +
    "| forget (kept in AWS) | \([$c[] | select(.change.actions == ["forget"])] | length) |"
  ' .logs/terraform-plan.json
}
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  { echo "### Terraform plan (dev, ${mode})"; summary; echo
    echo '<details><summary>Plan output</summary>'; echo; echo '```'
    # Captured first: piping into head under pipefail fails on SIGPIPE.
    plan_text="$(sed -n '/Terraform will perform\|No changes\|Terraform used the selected/,$p' .logs/terraform-plan.txt)"
    printf '%s\n' "${plan_text:0:60000}"
    echo '```'; echo '</details>'; } >> "$GITHUB_STEP_SUMMARY"
fi

# Guard: nothing is deleted or replaced unless someone asked for it on purpose.
# An import that does not match the real resource closely enough would show
# up here as a replacement, long before it could destroy the dev server.
destructive="$(jq -r '.resource_changes[]? | select(.change.actions | index("delete")) | "\(.change.actions | join("+"))  \(.address)"' .logs/terraform-plan.json)"
if [ -n "$destructive" ]; then
  fail "the plan deletes or replaces:"
  printf '  %s\n' "$destructive"
  [ "${ALLOW_DESTROY:-false}" = "true" ] || die "refusing (run the workflow by hand with allow-destroy if this is intended)"
  warn "ALLOW_DESTROY=true: continuing"
fi
ok "plan checked"

if [ "$mode" = "apply" ]; then
  info "apply"
  tf apply -input=false -lock-timeout=5m -no-color tfplan
  ok "applied"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    { echo '### Outputs'; echo '```'; tf output -no-color; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
  fi
fi
