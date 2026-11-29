#!/usr/bin/env bash
# One-time bootstrap, run in AWS CloudShell (eu-west-1) as an administrator:
#
#   git clone https://github.com/Nirmal1995/ViShark.git && cd ViShark/streamhub
#   bash infra/terraform/bootstrap/bootstrap.sh
#
# 1. installs Terraform (signature checked)
# 2. creates the state bucket and the two Terraform roles, imports the OIDC provider
# 3. moves this stack's own state into the new bucket (key bootstrap/)
#
# Safe to run again: later runs use the state in the bucket and only apply
# what Terraform shows and you confirm.
set -euo pipefail
trap 'echo "bootstrap.sh: failed at line $LINENO" >&2' ERR
cd "$(dirname "$0")"
here="$PWD"

bash ../../../scripts/ci/install-terraform.sh
export PATH="$HOME/.local/bin:$PATH"

account_id="$(aws sts get-caller-identity --query Account --output text)"
bucket="streamhub-tfstate-${account_id}"

if ! aws s3api head-bucket --bucket "$bucket" 2>/dev/null; then
  # First run: the state bucket does not exist yet. Apply with local state
  # (backend.tf set aside), then move the state into the new bucket.
  mv backend.tf backend.tf.off
  trap 'mv -f backend.tf.off backend.tf 2>/dev/null || true' EXIT
  terraform init -input=false
  terraform apply -input=false
  mv backend.tf.off backend.tf
  trap - EXIT
  terraform init -input=false -migrate-state -force-copy -backend-config="bucket=${bucket}"
  rm -f terraform.tfstate terraform.tfstate.backup
  echo "state moved to s3://${bucket}/bootstrap/terraform.tfstate"
else
  terraform init -input=false -reconfigure -backend-config="bucket=${bucket}"
  terraform apply -input=false
fi

echo
echo "Add these as GitHub repository variables (Settings > Secrets and variables > Actions):"
echo "  AWS_TF_PLAN_ROLE_ARN  = $(terraform -chdir="$here" output -raw plan_role_arn)"
echo "  AWS_TF_APPLY_ROLE_ARN = $(terraform -chdir="$here" output -raw apply_role_arn)"
