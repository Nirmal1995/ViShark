data "aws_caller_identity" "current" {}

data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
  filter {
    name   = "default-for-az"
    values = ["true"]
  }
}

locals {
  account_id = data.aws_caller_identity.current.account_id
  subnet_ids = sort(data.aws_subnets.default.ids)

  buckets = {
    deploy  = "streamhub-dev-deploy-${local.account_id}"
    uploads = "streamhub-dev-uploads-${local.account_id}"
    media   = "streamhub-dev-media-${local.account_id}"
  }

  web_origin = "https://app.${var.domain}"

  github_deploy_role_name = reverse(split("/", var.github_deploy_role_arn))[0]

  # The policy files in infra/aws stay the single source (the manual runbook
  # uses the same files); Terraform fills in their placeholders.
  aws_files = "${path.module}/../../../aws"
}

# Fills <ACCOUNT_ID> and <DOMAIN> in a policy file and normalises the JSON.
locals {
  policy = {
    for name in [
      "github-deploy-role.trust",
      "github-deploy-role.permissions",
      "dev-server-role.trust",
      "dev-server-role.permissions",
      "codedeploy-service-role.trust",
      "ecs-tasks.trust",
      "worker-task-role.permissions",
      "worker-execution-role.permissions",
      "wordpress-execution-role.permissions",
    ] :
    name => jsonencode(jsondecode(replace(replace(
      file("${local.aws_files}/iam/${name}.json"),
    "<ACCOUNT_ID>", local.account_id), "<DOMAIN>", var.domain)))
  }
}
