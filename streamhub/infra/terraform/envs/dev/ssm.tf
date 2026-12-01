# Settings the deploy hook reads from /streamhub/dev/ (runbook steps 10 to 14).
# STAFF_EMAIL_DOMAIN: staff sign in with an address on it (ADR-053).
# GRAFANA_ROOT_URL: Grafana's public address behind the tunnel (ADR-052).
# SITE_ORIGIN, ALERTS_TOPIC_ARN, S3_BUCKET_BACKUPS: probes of the public site,
# alert delivery and database backups (ADR-057).
# COURSEWORK_MALWARE_SCAN: coursework downloads need a clean scan (ADR-058).
# Secrets the team creates by hand (MONGO_URL, SESSION_SECRET,
# MFA_ENCRYPTION_KEY, REDIS_PASSWORD) are deliberately NOT here: Terraform
# would copy them into its state.

locals {
  ssm_strings = {
    S3_BUCKET_UPLOADS       = local.buckets.uploads
    S3_BUCKET_MEDIA         = local.buckets.media
    WORKER_LAUNCHER         = "ecs"
    ECS_CLUSTER             = aws_ecs_cluster.dev.name
    ECS_TASK_FAMILY         = "streamhub-worker"
    ECS_SUBNETS             = join(",", local.subnet_ids)
    ECS_SECURITY_GROUPS     = aws_security_group.worker.id
    WEB_ORIGIN              = local.web_origin
    MAIL_TRANSPORT          = var.mail_transport
    MAIL_FROM               = "StreamHub <no-reply@${var.domain}>"
    STAFF_EMAIL_DOMAIN      = var.domain
    GRAFANA_ROOT_URL        = "https://grafana.${var.domain}"
    SITE_ORIGIN             = "https://${var.domain}"
    ALERTS_TOPIC_ARN        = aws_sns_topic.alerts.arn
    S3_BUCKET_BACKUPS       = local.backups_bucket
    COURSEWORK_MALWARE_SCAN = "required"
  }
}

resource "aws_ssm_parameter" "setting" {
  for_each = local.ssm_strings
  name     = "/streamhub/dev/${each.key}"
  type     = "String"
  value    = each.value
}

# The app tunnel's token. The deploy hook writes it to a root-only file and
# starts cloudflared (ADR-050). It is also in the Terraform state, which is
# private and encrypted (ADR-051).
resource "aws_ssm_parameter" "app_tunnel_token" {
  name  = "/streamhub/dev/CLOUDFLARE_TUNNEL_TOKEN"
  type  = "SecureString"
  value = data.cloudflare_zero_trust_tunnel_cloudflared_token.this["app"].token
}

# Grafana's admin password (ADR-052): generated during apply and written only
# to SSM (write-only argument), never to the Terraform state. The deploy hook
# gives it to the Grafana container alone. Bump the version to rotate it.
ephemeral "random_password" "grafana_admin" {
  length  = 32
  special = false
}

resource "aws_ssm_parameter" "grafana_admin_password" {
  name             = "/streamhub/dev/GRAFANA_ADMIN_PASSWORD"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.grafana_admin.result
  value_wo_version = 1
}
