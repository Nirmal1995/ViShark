# Alert delivery (ADR-057) ------------------------------------------------------
#
# Alertmanager on the dev server publishes to this topic with the instance
# role (no SMTP password, no SES production access needed); SNS emails the
# subscriber. The first Access email gets the alerts; SNS sends it a
# confirmation link first, and nothing is delivered until it is clicked.

# Accepted (trivy AWS-0136, customer managed key): alert texts carry no user
# data, and the AWS-managed SNS key already encrypts them at rest. A CMK adds
# cost and key management for no gain here, as for the buckets (s3.tf).
#trivy:ignore:AVD-AWS-0136 trivy:ignore:AWS-0136
resource "aws_sns_topic" "alerts" {
  name              = "streamhub-dev-alerts"
  kms_master_key_id = "alias/aws/sns"
}

resource "aws_sns_topic_subscription" "alerts_email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.access_emails[0]
}
