# WordPress for <domain> (ADR-050, ADR-056): Fargate Spot (ARM) with a
# cloudflared sidecar, uploads on EFS, MySQL on RDS. Nothing accepts inbound
# connections from the internet; the tunnel connects out.
#
# Who owns what (ADR-056): Terraform owns the infrastructure (network, files,
# database, roles, secrets, the service and how many tasks run). The deploy
# workflow owns the task definition: it builds the WordPress image (core,
# theme, plugins), registers a revision from
# infra/aws/ecs/wordpress-task-definition.json and rolls the service onto it.

resource "aws_cloudwatch_log_group" "wordpress" {
  name              = "/streamhub/dev/wordpress"
  retention_in_days = 14
}

# Security groups: separate rule resources, because the three groups refer
# to each other.
resource "aws_security_group" "wordpress" {
  name        = "streamhub-wordpress"
  description = "WordPress task: outbound only"
  vpc_id      = data.aws_vpc.default.id
}

resource "aws_security_group" "wordpress_efs" {
  name        = "streamhub-wordpress-efs"
  description = "EFS mount targets for WordPress"
  vpc_id      = data.aws_vpc.default.id
}

resource "aws_security_group" "wordpress_db" {
  name        = "streamhub-wordpress-db"
  description = "RDS MySQL for WordPress"
  vpc_id      = data.aws_vpc.default.id
}

# Accepted (trivy AWS-0104, open egress): the destinations have no fixed
# addresses (AWS APIs, ECR, GitHub, Docker Hub, MongoDB Atlas, Cloudflare's
# tunnel edge). Only the needed ports are open, and nothing inbound.
#trivy:ignore:AVD-AWS-0104 trivy:ignore:AWS-0104
resource "aws_vpc_security_group_egress_rule" "wordpress_https" {
  security_group_id = aws_security_group.wordpress.id
  description       = "Image pulls, SSM, logs, WordPress updates"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

# Accepted (trivy AWS-0104, open egress): the destinations have no fixed
# addresses (AWS APIs, ECR, GitHub, Docker Hub, MongoDB Atlas, Cloudflare's
# tunnel edge). Only the needed ports are open, and nothing inbound.
#trivy:ignore:AVD-AWS-0104 trivy:ignore:AWS-0104
resource "aws_vpc_security_group_egress_rule" "wordpress_tunnel" {
  for_each          = toset(["tcp", "udp"])
  security_group_id = aws_security_group.wordpress.id
  description       = "Cloudflare Tunnel"
  ip_protocol       = each.key
  from_port         = 7844
  to_port           = 7844
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_egress_rule" "wordpress_to_efs" {
  security_group_id            = aws_security_group.wordpress.id
  ip_protocol                  = "tcp"
  from_port                    = 2049
  to_port                      = 2049
  referenced_security_group_id = aws_security_group.wordpress_efs.id
}

resource "aws_vpc_security_group_egress_rule" "wordpress_to_db" {
  security_group_id            = aws_security_group.wordpress.id
  ip_protocol                  = "tcp"
  from_port                    = 3306
  to_port                      = 3306
  referenced_security_group_id = aws_security_group.wordpress_db.id
}

resource "aws_vpc_security_group_ingress_rule" "efs_from_wordpress" {
  security_group_id            = aws_security_group.wordpress_efs.id
  ip_protocol                  = "tcp"
  from_port                    = 2049
  to_port                      = 2049
  referenced_security_group_id = aws_security_group.wordpress.id
}

resource "aws_vpc_security_group_ingress_rule" "db_from_wordpress" {
  security_group_id            = aws_security_group.wordpress_db.id
  ip_protocol                  = "tcp"
  from_port                    = 3306
  to_port                      = 3306
  referenced_security_group_id = aws_security_group.wordpress.id
}

# Files ---------------------------------------------------------------------

resource "aws_efs_file_system" "wordpress" {
  encrypted        = true
  performance_mode = "generalPurpose"
  throughput_mode  = "elastic"
  tags = {
    Name = "streamhub-wordpress"
  }
  lifecycle {
    prevent_destroy = true # themes, plugins and uploads live here
  }
}

resource "aws_efs_mount_target" "wordpress" {
  for_each        = toset(local.subnet_ids)
  file_system_id  = aws_efs_file_system.wordpress.id
  subnet_id       = each.key
  security_groups = [aws_security_group.wordpress_efs.id]
}

resource "aws_efs_access_point" "wordpress" {
  file_system_id = aws_efs_file_system.wordpress.id
  posix_user {
    uid = 33 # www-data in the official image
    gid = 33
  }
  root_directory {
    path = "/wordpress"
    creation_info {
      owner_uid   = 33
      owner_gid   = 33
      permissions = "0755"
    }
  }
}

# Only uploads live on EFS since ADR-056; code comes from the image. The
# access point above (core files from the stock image) is no longer mounted
# and can be removed with an allow-destroy run once the new task is live.
resource "aws_efs_access_point" "wordpress_uploads" {
  file_system_id = aws_efs_file_system.wordpress.id
  posix_user {
    uid = 33
    gid = 33
  }
  root_directory {
    path = "/uploads"
    creation_info {
      owner_uid   = 33
      owner_gid   = 33
      permissions = "0755"
    }
  }
  tags = {
    Name = "streamhub-wordpress-uploads"
  }
}

# Database --------------------------------------------------------------------

# Generated during apply and written only to RDS and SSM (write-only
# arguments): never stored in the Terraform state or shown in a plan.
# Bump password_version to rotate it.
ephemeral "random_password" "db" {
  length  = 32
  special = false
}

locals {
  db_password_version = 1
}

resource "aws_db_subnet_group" "wordpress" {
  name       = "streamhub-wordpress"
  subnet_ids = local.subnet_ids
}

resource "aws_db_instance" "wordpress" {
  identifier             = "streamhub-wordpress"
  engine                 = "mysql"
  engine_version         = "8.4"
  instance_class         = "db.t4g.micro"
  allocated_storage      = 20
  storage_type           = "gp3"
  storage_encrypted      = true
  multi_az               = false
  publicly_accessible    = false
  db_subnet_group_name   = aws_db_subnet_group.wordpress.name
  vpc_security_group_ids = [aws_security_group.wordpress_db.id]

  db_name             = "wordpress"
  username            = "wordpress"
  password_wo         = ephemeral.random_password.db.result
  password_wo_version = local.db_password_version

  backup_retention_period    = 1
  auto_minor_version_upgrade = true
  deletion_protection        = true
  skip_final_snapshot        = false
  final_snapshot_identifier  = "streamhub-wordpress-final"
  apply_immediately          = true

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_ssm_parameter" "wordpress_db_password" {
  name             = "/streamhub/dev/wordpress/DB_PASSWORD"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.db.result
  value_wo_version = local.db_password_version
}

# Site secrets (ADR-056), generated like the database password: the first
# administrator's password (read it in CloudShell to sign in) and the single
# secret WordPress derives its eight keys and salts from. Bump the version
# to rotate (a new salt signs everyone out).
ephemeral "random_password" "wordpress_admin" {
  length = 32
}

ephemeral "random_password" "wordpress_salt" {
  length  = 64
  special = false
}

locals {
  wordpress_admin_password_version = 1
  wordpress_salt_version           = 1
}

resource "aws_ssm_parameter" "wordpress_admin_password" {
  name             = "/streamhub/dev/wordpress/ADMIN_PASSWORD"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.wordpress_admin.result
  value_wo_version = local.wordpress_admin_password_version
}

resource "aws_ssm_parameter" "wordpress_auth_salt" {
  name             = "/streamhub/dev/wordpress/AUTH_SALT"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.wordpress_salt.result
  value_wo_version = local.wordpress_salt_version
}

# The first Access email is the administrator's address (not committed).
resource "aws_ssm_parameter" "wordpress_admin_email" {
  name  = "/streamhub/dev/wordpress/ADMIN_EMAIL"
  type  = "SecureString"
  value = var.access_emails[0]
}

# Not secret: what the deploy workflow fills into the task definition
# template, so the IDs live in AWS and not in this public repository.
resource "aws_ssm_parameter" "wordpress_deploy_config" {
  name = "/streamhub/dev/wordpress/DEPLOY_CONFIG"
  type = "String"
  value = jsonencode({
    efsId            = aws_efs_file_system.wordpress.id
    efsAccessPointId = aws_efs_access_point.wordpress_uploads.id
    dbHost           = aws_db_instance.wordpress.address
    homeUrl          = "https://${var.domain}"
    appUrl           = "https://app.${var.domain}"
  })
}

resource "aws_ssm_parameter" "wordpress_tunnel_token" {
  name  = "/streamhub/dev/wordpress/TUNNEL_TOKEN"
  type  = "SecureString"
  value = data.cloudflare_zero_trust_tunnel_cloudflared_token.this["wordpress"].token
}

# Roles -------------------------------------------------------------------------

resource "aws_iam_role" "wordpress_execution" {
  name               = "streamhub-wordpress-execution"
  assume_role_policy = local.policy["ecs-tasks.trust"]
}

resource "aws_iam_role_policy" "wordpress_execution" {
  name   = "logs-and-secrets"
  role   = aws_iam_role.wordpress_execution.id
  policy = local.policy["wordpress-execution-role.permissions"]
}

resource "aws_iam_role" "wordpress_task" {
  name               = "streamhub-wordpress-task"
  assume_role_policy = local.policy["ecs-tasks.trust"]
}

resource "aws_iam_role_policy" "wordpress_task" {
  name = "mount-files"
  role = aws_iam_role.wordpress_task.id
  policy = jsonencode(jsondecode(replace(replace(replace(replace(
    file("${local.aws_files}/iam/wordpress-task-role.permissions.json"),
    "<ACCOUNT_ID>", local.account_id),
    "<EFS_ID>", aws_efs_file_system.wordpress.id),
    "<EFS_ACCESS_POINT_ID>", aws_efs_access_point.wordpress.id),
  "<EFS_UPLOADS_ACCESS_POINT_ID>", aws_efs_access_point.wordpress_uploads.id)))
}

# Task and service ----------------------------------------------------------

# The task definition moved to the deploy workflow (ADR-056). Terraform
# forgets the revision it registered without deregistering it, so the running
# task is not touched by this change.
removed {
  from = aws_ecs_task_definition.wordpress
  lifecycle {
    destroy = false
  }
}

resource "aws_ecs_service" "wordpress" {
  name            = "streamhub-wordpress"
  cluster         = aws_ecs_cluster.dev.id
  task_definition = "streamhub-wordpress"
  desired_count   = var.wordpress_enabled ? 1 : 0

  capacity_provider_strategy {
    capacity_provider = "FARGATE_SPOT"
    weight            = 1
  }

  network_configuration {
    subnets          = local.subnet_ids
    security_groups  = [aws_security_group.wordpress.id]
    assign_public_ip = true # outbound only, no NAT gateway needed
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  # task_definition names the family: its latest revision if the service is
  # ever created again. After that the deploy workflow moves the service to
  # each new revision, so Terraform leaves the field alone.
  lifecycle {
    ignore_changes = [task_definition]
  }

  depends_on = [
    aws_efs_mount_target.wordpress,
    aws_iam_role_policy.wordpress_execution,
    aws_iam_role_policy.wordpress_task,
    aws_ssm_parameter.wordpress_db_password,
    aws_ssm_parameter.wordpress_tunnel_token,
    aws_ssm_parameter.wordpress_admin_password,
    aws_ssm_parameter.wordpress_auth_salt,
    aws_ssm_parameter.wordpress_admin_email,
  ]
}
