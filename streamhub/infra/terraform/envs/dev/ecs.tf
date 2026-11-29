# The cluster that runs the transcoding worker (runbook step 11) and
# WordPress. Task definition revisions of the worker are registered by the
# deploy workflow with the tested image, so Terraform does not manage them.

resource "aws_ecs_cluster" "dev" {
  name = "streamhub-dev"
  setting {
    name  = "containerInsights"
    value = "disabled"
  }
}

resource "aws_ecs_cluster_capacity_providers" "dev" {
  cluster_name       = aws_ecs_cluster.dev.name
  capacity_providers = ["FARGATE", "FARGATE_SPOT"]
  default_capacity_provider_strategy {
    capacity_provider = "FARGATE_SPOT"
    weight            = 1
  }
}

resource "aws_cloudwatch_log_group" "worker" {
  name              = "/streamhub/dev/worker"
  retention_in_days = 14
}
