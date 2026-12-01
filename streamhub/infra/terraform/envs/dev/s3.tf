# Buckets (runbook steps 2, 10 and 11.3): private, owner-enforced, SSE-S3.

resource "aws_s3_bucket" "this" {
  for_each = local.buckets
  bucket   = each.value
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  for_each                = aws_s3_bucket.this
  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "this" {
  for_each = aws_s3_bucket.this
  bucket   = each.value.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# Accepted (trivy AWS-0132, customer managed KMS key): SSE-S3 encrypts at
# rest with AWS-managed keys; a CMK adds cost and key management without a
# requirement for it in the dev environment (ADR-051). Revisit for production.
#trivy:ignore:AVD-AWS-0132 trivy:ignore:AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  for_each = aws_s3_bucket.this
  bucket   = each.value.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Revisions: keep 90 days, enough to roll back.
resource "aws_s3_bucket_lifecycle_configuration" "deploy" {
  bucket = aws_s3_bucket.this["deploy"].id
  rule {
    id     = "90-days-expiry"
    status = "Enabled"
    filter {
      prefix = "streamhub-dev/"
    }
    expiration {
      days = 90
    }
  }
}

# Safety net for abandoned multipart uploads.
resource "aws_s3_bucket_lifecycle_configuration" "uploads" {
  bucket = aws_s3_bucket.this["uploads"].id
  rule {
    id     = "abort-incomplete-uploads"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
    expiration {
      expired_object_delete_marker = true
    }
  }
  # Coursework uploads that were never attached (ADR-058): the API moves an
  # attached file to coursework/files/, so what is left here is abandoned.
  rule {
    id     = "expire-unattached-coursework"
    status = "Enabled"
    filter {
      prefix = "coursework/pending/"
    }
    expiration {
      days = 2
    }
  }
}

# Browser access from the web app's origin (same files as the runbook).
resource "aws_s3_bucket_cors_configuration" "this" {
  for_each = {
    uploads = "uploads-bucket.cors.json"
    media   = "media-bucket.cors.json"
  }
  bucket = aws_s3_bucket.this[each.key].id

  dynamic "cors_rule" {
    for_each = jsondecode(replace(file("${local.aws_files}/s3/${each.value}"), "<DOMAIN>", var.domain))
    content {
      allowed_origins = cors_rule.value.AllowedOrigins
      allowed_methods = cors_rule.value.AllowedMethods
      allowed_headers = try(cors_rule.value.AllowedHeaders, null)
      expose_headers  = try(cors_rule.value.ExposeHeaders, null)
      max_age_seconds = try(cors_rule.value.MaxAgeSeconds, null)
    }
  }
}
