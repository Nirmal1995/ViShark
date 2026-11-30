# The dev server, its network rules, CodeDeploy (runbook steps 5 and 6).

data "aws_ami" "al2023" {
  most_recent = true
  owners      = ["amazon"]
  filter {
    name   = "name"
    values = ["al2023-ami-2023.*-x86_64"]
  }
}

# No inbound from the internet: Session Manager for shells, the Cloudflare
# Tunnel (outbound) for the public, Redis only for the worker tasks.
# Accepted (trivy AWS-0104, open egress): the destinations have no fixed
# addresses (AWS APIs, ECR, GitHub, Docker Hub, MongoDB Atlas, Cloudflare's
# tunnel edge). Only the needed ports are open, and nothing inbound.
#trivy:ignore:AVD-AWS-0104 trivy:ignore:AWS-0104
resource "aws_security_group" "dev_server" {
  name   = "streamhub-dev-server"
  vpc_id = data.aws_vpc.default.id

  # Rules created by hand have no descriptions; adding one makes AWS revoke
  # and re-add the rule, so they stay as they are (comments say what they are).

  # Redis from the transcoding workers. The worker's group is looked up
  # (data source): referring to the resource from both groups would be a
  # dependency cycle.
  ingress {
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [data.aws_security_group.existing["streamhub-worker"].id]
  }
  # AWS APIs, ECR, GitHub, Docker Hub; Cloudflare Tunnel's HTTP/2 fallback.
  egress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  # MongoDB Atlas.
  egress {
    from_port   = 27017
    to_port     = 27017
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    description = "Cloudflare Tunnel (QUIC and HTTP/2)"
    from_port   = 7844
    to_port     = 7844
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    description = "Cloudflare Tunnel (QUIC)"
    from_port   = 7844
    to_port     = 7844
    protocol    = "udp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  lifecycle {
    # Set at creation in the console; changing it would replace the group.
    ignore_changes = [description]
  }
}

# Accepted (trivy AWS-0104, open egress): the destinations have no fixed
# addresses (AWS APIs, ECR, GitHub, Docker Hub, MongoDB Atlas, Cloudflare's
# tunnel edge). Only the needed ports are open, and nothing inbound.
#trivy:ignore:AVD-AWS-0104 trivy:ignore:AWS-0104
resource "aws_security_group" "worker" {
  name   = "streamhub-worker"
  vpc_id = data.aws_vpc.default.id

  # AWS APIs, ECR, S3.
  egress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    description     = "Redis Server on Dev Server"
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.dev_server.id]
  }

  lifecycle {
    ignore_changes = [description]
  }
}

resource "aws_instance" "dev" {
  ami                     = data.aws_ami.al2023.id
  instance_type           = "t3.small" # 2 GB: the API plus Prometheus and Grafana (ADR-052)
  iam_instance_profile    = aws_iam_instance_profile.dev_server.name
  vpc_security_group_ids  = [aws_security_group.dev_server.id]
  disable_api_termination = true

  # Set at launch (runbook step 5). Listed in ignore_changes below, so this
  # documents the volume and never replaces the server.
  root_block_device {
    encrypted = true
  }

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 2 # ADR-045: containers use the instance role
  }

  # CodeDeploy finds the server by Application and Enviroment (spelled that
  # way when the server was launched; the deployment group matches it). They
  # override the provider's default tags. Renaming them means changing the
  # deployment group in the same apply.
  tags = {
    Name        = "streamhub-dev"
    Application = "streamhub-dev"
    Enviroment  = "dev"
  }

  lifecycle {
    prevent_destroy = true
    # Launched by hand; a newer AMI or edited user data must never replace the
    # server. Rebuilding it is a deliberate, separate decision.
    ignore_changes = [ami, user_data, user_data_base64, associate_public_ip_address, root_block_device]
  }
}

resource "aws_eip" "dev" {
  domain   = "vpc"
  instance = aws_instance.dev.id
  tags = {
    Name = "streamhub-dev"
  }
  lifecycle {
    prevent_destroy = true # the Atlas access list allows only this address
  }
}

resource "aws_codedeploy_app" "streamhub" {
  name             = "streamhub"
  compute_platform = "Server"
}

resource "aws_codedeploy_deployment_group" "dev" {
  app_name               = aws_codedeploy_app.streamhub.name
  deployment_group_name  = "streamhub-dev"
  service_role_arn       = aws_iam_role.codedeploy.arn
  deployment_config_name = "CodeDeployDefault.AllAtOnce"

  deployment_style {
    deployment_type   = "IN_PLACE"
    deployment_option = "WITHOUT_TRAFFIC_CONTROL"
  }

  # Two tag sets: an instance must match both (AND). Same values as the
  # server's tags above.
  ec2_tag_set {
    ec2_tag_filter {
      key   = "Application"
      value = "streamhub-dev"
      type  = "KEY_AND_VALUE"
    }
  }
  ec2_tag_set {
    ec2_tag_filter {
      key   = "Enviroment"
      value = "dev"
      type  = "KEY_AND_VALUE"
    }
  }

  auto_rollback_configuration {
    enabled = true
    events  = ["DEPLOYMENT_FAILURE"]
  }
}
