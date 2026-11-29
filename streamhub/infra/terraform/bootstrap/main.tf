# One-time bootstrap (ADR-051): what Terraform in GitHub Actions needs before
# it can run at all. Applied by hand from AWS CloudShell with bootstrap.sh;
# its state then moves into the bucket it creates.
#
#   - the state bucket (versioned, encrypted, private, TLS only)
#   - the GitHub OIDC provider (imported: it already exists, ADR-043)
#   - two roles for the Terraform workflow:
#       streamhub-terraform-plan   read-only, for pull requests and the plan step
#       streamhub-terraform-apply  changes infrastructure; only the "infra"
#                                  environment (required reviewer, main branch)

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Application = "streamhub"
      ManagedBy   = "terraform-bootstrap"
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  account_id   = data.aws_caller_identity.current.account_id
  state_bucket = "streamhub-tfstate-${local.account_id}"
  oidc_arn     = "arn:aws:iam::${local.account_id}:oidc-provider/token.actions.githubusercontent.com"
}

# State bucket ----------------------------------------------------------------

resource "aws_s3_bucket" "state" {
  bucket = local.state_bucket
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

# Accepted (trivy AWS-0132, customer managed KMS key): SSE-S3 encrypts at
# rest with AWS-managed keys; a CMK adds cost and key management without a
# requirement for it in the dev environment (ADR-051). Revisit for production.
#trivy:ignore:AVD-AWS-0132 trivy:ignore:AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    id     = "expire-old-state-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "TlsOnly"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# GitHub OIDC provider (created by hand in runbook step 4a) -------------------

import {
  to = aws_iam_openid_connect_provider.github
  id = local.oidc_arn
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
  lifecycle {
    prevent_destroy = true
  }
}

# Terraform roles --------------------------------------------------------------

data "aws_iam_policy_document" "trust" {
  for_each = {
    plan  = "infra-plan"
    apply = "infra"
  }
  statement {
    sid     = "GitHubEnvironment${title(each.key)}Only"
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    # Same immutable owner and repository IDs as the deploy role (runbook 4b).
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${var.github_subject_prefix}:environment:${each.value}"]
    }
  }
}

resource "aws_iam_role" "plan" {
  name                 = "streamhub-terraform-plan"
  description          = "Terraform plan from GitHub Actions (environment infra-plan). Read only."
  assume_role_policy   = data.aws_iam_policy_document.trust["plan"].json
  max_session_duration = 3600
}

resource "aws_iam_role" "apply" {
  name                 = "streamhub-terraform-apply"
  description          = "Terraform apply from GitHub Actions (environment infra, reviewed, main only)."
  assume_role_policy   = data.aws_iam_policy_document.trust["apply"].json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "plan_read_only" {
  role       = aws_iam_role.plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_iam_role_policy_attachment" "apply_power_user" {
  role       = aws_iam_role.apply.name
  policy_arn = "arn:aws:iam::aws:policy/PowerUserAccess"
}

# Both roles read the state; the plan role also takes the state lock (the
# lock is an object next to the state file, S3 native locking).
data "aws_iam_policy_document" "state" {
  statement {
    sid       = "ListStateBucket"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]
  }
  statement {
    sid       = "ReadWriteStateAndLock"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.state.arn}/dev/*"]
  }
}

resource "aws_iam_role_policy" "plan_state" {
  name   = "terraform-state"
  role   = aws_iam_role.plan.id
  policy = data.aws_iam_policy_document.state.json
}

resource "aws_iam_role_policy" "apply_state" {
  name   = "terraform-state"
  role   = aws_iam_role.apply.id
  policy = data.aws_iam_policy_document.state.json
}

# PowerUserAccess has no IAM. The stack manages streamhub-* roles, so the
# apply role may manage exactly those, and never the Terraform roles or the
# OIDC provider themselves (they belong to this bootstrap stack).
data "aws_iam_policy_document" "apply_iam" {
  statement {
    sid = "ManageStreamhubRolesAndProfiles"
    actions = [
      "iam:CreateRole", "iam:DeleteRole", "iam:UpdateRole", "iam:UpdateRoleDescription",
      "iam:UpdateAssumeRolePolicy", "iam:TagRole", "iam:UntagRole",
      "iam:PutRolePolicy", "iam:DeleteRolePolicy",
      "iam:AttachRolePolicy", "iam:DetachRolePolicy",
      "iam:CreateInstanceProfile", "iam:DeleteInstanceProfile",
      "iam:AddRoleToInstanceProfile", "iam:RemoveRoleFromInstanceProfile",
      "iam:TagInstanceProfile", "iam:UntagInstanceProfile",
      "iam:PassRole",
    ]
    resources = [
      "arn:aws:iam::${local.account_id}:role/streamhub-*",
      "arn:aws:iam::${local.account_id}:instance-profile/streamhub-*",
      # The deploy workflow's role, created by hand before the naming scheme.
      "arn:aws:iam::${local.account_id}:role/deploy-dev",
    ]
  }
  statement {
    sid       = "ReadIam"
    actions   = ["iam:Get*", "iam:List*"]
    resources = ["*"]
  }
  statement {
    sid         = "NeverTouchTheTerraformRolesOrOidc"
    effect      = "Deny"
    not_actions = ["iam:Get*", "iam:List*"]
    resources = [
      "arn:aws:iam::${local.account_id}:role/streamhub-terraform-*",
      "arn:aws:iam::${local.account_id}:oidc-provider/*",
    ]
  }
  statement {
    sid       = "NeverLoosenTheStateBucket"
    effect    = "Deny"
    actions   = ["s3:DeleteBucket", "s3:PutBucketPolicy", "s3:DeleteBucketPolicy", "s3:PutBucketVersioning"]
    resources = [aws_s3_bucket.state.arn]
  }
}

resource "aws_iam_role_policy" "apply_iam" {
  name   = "manage-streamhub-iam"
  role   = aws_iam_role.apply.id
  policy = data.aws_iam_policy_document.apply_iam.json
}
