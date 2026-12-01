# Office hours (ADR-057) ------------------------------------------------------
#
# EventBridge Scheduler stops the dev server, the WordPress task and its
# database every night and starts them every morning, Europe/London time
# (summer time included). It calls the AWS APIs directly with its own role,
# which may only start and stop these three things.
#
# Starting order: server and database first, WordPress 15 minutes later, when
# the database accepts connections. Stopping: WordPress first.

locals {
  office_hours = var.office_hours ? 1 : 0
  start        = split(":", var.office_hours_start)
  stop         = split(":", var.office_hours_stop)
  # cron(minutes hours day-of-month month day-of-week year)
  start_cron           = "cron(${tonumber(local.start[1])} ${tonumber(local.start[0])} * * ? *)"
  start_wordpress_cron = "cron(${(tonumber(local.start[1]) + 15) % 60} ${(tonumber(local.start[0]) + floor((tonumber(local.start[1]) + 15) / 60)) % 24} * * ? *)"
  stop_cron            = "cron(${tonumber(local.stop[1])} ${tonumber(local.stop[0])} * * ? *)"
}

resource "aws_iam_role" "office_hours" {
  count = local.office_hours
  name  = "streamhub-dev-office-hours"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "scheduler.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = { StringEquals = { "aws:SourceAccount" = local.account_id } }
    }]
  })
}

resource "aws_iam_role_policy" "office_hours" {
  count = local.office_hours
  name  = "start-and-stop"
  role  = aws_iam_role.office_hours[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "StartAndStopTheDevServerOnly"
        Effect   = "Allow"
        Action   = ["ec2:StartInstances", "ec2:StopInstances"]
        Resource = aws_instance.dev.arn
      },
      {
        Sid      = "StartAndStopTheWordPressDatabaseOnly"
        Effect   = "Allow"
        Action   = ["rds:StartDBInstance", "rds:StopDBInstance"]
        Resource = aws_db_instance.wordpress.arn
      },
      {
        Sid      = "ScaleTheWordPressServiceOnly"
        Effect   = "Allow"
        Action   = "ecs:UpdateService"
        Resource = aws_ecs_service.wordpress.id
      },
    ]
  })
}

# Inputs are JSON strings, so every job has the same shape.
locals {
  office_hours_jobs = var.office_hours ? {
    stop-wordpress = {
      cron   = local.stop_cron
      target = "arn:aws:scheduler:::aws-sdk:ecs:updateService"
      input  = jsonencode({ Cluster = aws_ecs_cluster.dev.name, Service = aws_ecs_service.wordpress.name, DesiredCount = 0 })
    }
    stop-database = {
      cron   = local.stop_cron
      target = "arn:aws:scheduler:::aws-sdk:rds:stopDBInstance"
      input  = jsonencode({ DbInstanceIdentifier = aws_db_instance.wordpress.identifier })
    }
    stop-server = {
      cron   = local.stop_cron
      target = "arn:aws:scheduler:::aws-sdk:ec2:stopInstances"
      input  = jsonencode({ InstanceIds = [aws_instance.dev.id] })
    }
    start-server = {
      cron   = local.start_cron
      target = "arn:aws:scheduler:::aws-sdk:ec2:startInstances"
      input  = jsonencode({ InstanceIds = [aws_instance.dev.id] })
    }
    start-database = {
      cron   = local.start_cron
      target = "arn:aws:scheduler:::aws-sdk:rds:startDBInstance"
      input  = jsonencode({ DbInstanceIdentifier = aws_db_instance.wordpress.identifier })
    }
    start-wordpress = {
      cron   = local.start_wordpress_cron
      target = "arn:aws:scheduler:::aws-sdk:ecs:updateService"
      input  = jsonencode({ Cluster = aws_ecs_cluster.dev.name, Service = aws_ecs_service.wordpress.name, DesiredCount = var.wordpress_enabled ? 1 : 0 })
    }
  } : {}
}

resource "aws_scheduler_schedule" "office_hours" {
  for_each                     = local.office_hours_jobs
  name                         = "streamhub-dev-${each.key}"
  description                  = "Office hours (ADR-057): ${each.key}"
  schedule_expression          = each.value.cron
  schedule_expression_timezone = "Europe/London"
  flexible_time_window {
    mode = "OFF"
  }
  target {
    arn      = each.value.target
    role_arn = aws_iam_role.office_hours[0].arn
    input    = each.value.input
    retry_policy {
      maximum_retry_attempts       = 3
      maximum_event_age_in_seconds = 3600
    }
  }
}
