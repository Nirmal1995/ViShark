# Resources built by hand from the runbook (steps 1 to 11), adopted by
# Terraform on the first apply (ADR-051). An import never changes the
# resource itself; the plan shows any difference between it and this code,
# and the workflow refuses a plan that would delete or replace anything.
# These blocks can be removed once the first apply has run.

import {
  for_each = toset(["streamhub-api", "streamhub-worker"])
  to       = aws_ecr_repository.this[each.key]
  id       = each.key
}

import {
  for_each = toset(["streamhub-api", "streamhub-worker"])
  to       = aws_ecr_lifecycle_policy.this[each.key]
  id       = each.key
}

import {
  for_each = local.buckets
  to       = aws_s3_bucket.this[each.key]
  id       = each.value
}

import {
  for_each = local.buckets
  to       = aws_s3_bucket_public_access_block.this[each.key]
  id       = each.value
}

import {
  for_each = local.buckets
  to       = aws_s3_bucket_ownership_controls.this[each.key]
  id       = each.value
}

import {
  for_each = local.buckets
  to       = aws_s3_bucket_server_side_encryption_configuration.this[each.key]
  id       = each.value
}

import {
  to = aws_s3_bucket_lifecycle_configuration.deploy
  id = local.buckets.deploy
}

import {
  to = aws_s3_bucket_lifecycle_configuration.uploads
  id = local.buckets.uploads
}

import {
  for_each = toset(["uploads", "media"])
  to       = aws_s3_bucket_cors_configuration.this[each.key]
  id       = local.buckets[each.key]
}

# IAM ---------------------------------------------------------------------------

import {
  to = aws_iam_role.github_deploy
  id = local.github_deploy_role_name
}

import {
  to = aws_iam_role_policy.github_deploy
  id = "${local.github_deploy_role_name}:deploy-devPolicy"
}

import {
  to = aws_iam_role.dev_server
  id = "streamhub-dev-server"
}

import {
  to = aws_iam_role_policy.dev_server
  id = "streamhub-dev-server:run-streamhub-dev"
}

import {
  to = aws_iam_role_policy_attachment.dev_server_ssm
  id = "streamhub-dev-server/arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

import {
  to = aws_iam_instance_profile.dev_server
  id = "streamhub-dev-server"
}

import {
  to = aws_iam_role.codedeploy
  id = "streamhub-codedeploy"
}

import {
  to = aws_iam_role_policy_attachment.codedeploy
  id = "streamhub-codedeploy/arn:aws:iam::aws:policy/service-role/AWSCodeDeployRole"
}

import {
  to = aws_iam_role.worker_execution
  id = "streamhub-worker-execution"
}

import {
  to = aws_iam_role_policy.worker_execution
  id = "streamhub-worker-execution:pull-and-log"
}

import {
  to = aws_iam_role.worker_task
  id = "streamhub-worker-task"
}

import {
  to = aws_iam_role_policy.worker_task
  id = "streamhub-worker-task:transcode"
}

# Server, network, CodeDeploy, ECS --------------------------------------------

# Looked up by name and instance, so no IDs need to be committed.
data "aws_security_group" "existing" {
  for_each = toset(["streamhub-dev-server", "streamhub-worker"])
  vpc_id   = data.aws_vpc.default.id
  name     = each.key
}

# By the tags CodeDeploy uses to find the server (deploys prove they exist).
data "aws_instance" "existing_dev" {
  filter {
    name   = "tag:Application"
    values = ["streamhub-dev"]
  }
  filter {
    name   = "tag:Enviroment"
    values = ["dev"]
  }
  filter {
    name   = "instance-state-name"
    values = ["running", "stopped"]
  }
}

data "aws_eip" "existing_dev" {
  filter {
    name   = "instance-id"
    values = [data.aws_instance.existing_dev.id]
  }
}

import {
  to = aws_security_group.dev_server
  id = data.aws_security_group.existing["streamhub-dev-server"].id
}

import {
  to = aws_security_group.worker
  id = data.aws_security_group.existing["streamhub-worker"].id
}

import {
  to = aws_instance.dev
  id = data.aws_instance.existing_dev.id
}

import {
  to = aws_eip.dev
  id = data.aws_eip.existing_dev.id
}

import {
  to = aws_codedeploy_app.streamhub
  id = "streamhub"
}

import {
  to = aws_codedeploy_deployment_group.dev
  id = "streamhub:streamhub-dev"
}

import {
  to = aws_ecs_cluster.dev
  id = "streamhub-dev"
}

import {
  to = aws_ecs_cluster_capacity_providers.dev
  id = "streamhub-dev"
}

import {
  to = aws_cloudwatch_log_group.worker
  id = "/streamhub/dev/worker"
}

# SSM settings that already exist (steps 10 and 11). The new ones (WEB_ORIGIN,
# MAIL_*) are created. If one of these was never created, delete its line.
import {
  for_each = toset([
    "S3_BUCKET_UPLOADS", "S3_BUCKET_MEDIA", "WORKER_LAUNCHER", "ECS_CLUSTER",
    "ECS_TASK_FAMILY", "ECS_SUBNETS", "ECS_SECURITY_GROUPS",
  ])
  to = aws_ssm_parameter.setting[each.key]
  id = "/streamhub/dev/${each.key}"
}
