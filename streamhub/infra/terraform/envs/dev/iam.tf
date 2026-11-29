# Roles for the pipeline, the dev server, CodeDeploy and the worker
# (runbook steps 4 and 11.5). Policies come from infra/aws/iam.

resource "aws_iam_role" "github_deploy" {
  name               = local.github_deploy_role_name
  assume_role_policy = local.policy["github-deploy-role.trust"]
  lifecycle {
    ignore_changes = [description]
  }
}

resource "aws_iam_role_policy" "github_deploy" {
  name   = "deploy-devPolicy" # named in the console
  role   = aws_iam_role.github_deploy.id
  policy = local.policy["github-deploy-role.permissions"]
}

resource "aws_iam_role" "dev_server" {
  name               = "streamhub-dev-server"
  assume_role_policy = local.policy["dev-server-role.trust"]
  lifecycle {
    ignore_changes = [description]
  }
}

resource "aws_iam_role_policy" "dev_server" {
  name   = "run-streamhub-dev"
  role   = aws_iam_role.dev_server.id
  policy = local.policy["dev-server-role.permissions"]
}

resource "aws_iam_role_policy_attachment" "dev_server_ssm" {
  role       = aws_iam_role.dev_server.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "dev_server" {
  name = "streamhub-dev-server"
  role = aws_iam_role.dev_server.name
}

resource "aws_iam_role" "codedeploy" {
  name               = "streamhub-codedeploy"
  assume_role_policy = local.policy["codedeploy-service-role.trust"]
  lifecycle {
    ignore_changes = [description]
  }
}

resource "aws_iam_role_policy_attachment" "codedeploy" {
  role       = aws_iam_role.codedeploy.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSCodeDeployRole"
}

resource "aws_iam_role" "worker_execution" {
  name               = "streamhub-worker-execution"
  assume_role_policy = local.policy["ecs-tasks.trust"]
  lifecycle {
    ignore_changes = [description]
  }
}

resource "aws_iam_role_policy" "worker_execution" {
  name   = "pull-and-log"
  role   = aws_iam_role.worker_execution.id
  policy = local.policy["worker-execution-role.permissions"]
}

resource "aws_iam_role" "worker_task" {
  name               = "streamhub-worker-task"
  assume_role_policy = local.policy["ecs-tasks.trust"]
  lifecycle {
    ignore_changes = [description]
  }
}

resource "aws_iam_role_policy" "worker_task" {
  name   = "transcode"
  role   = aws_iam_role.worker_task.id
  policy = local.policy["worker-task-role.permissions"]
}
