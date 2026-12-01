# Backups (ADR-057) ------------------------------------------------------------
#
# - MongoDB (Atlas M0 has no snapshots): a daily logical export from the dev
#   server into this bucket (deploy/dev/systemd, apps/api/src/cli/backup-db.ts).
#   The server role can add objects, never delete them; versioning keeps any
#   overwritten copy for a week.
# - WordPress database: RDS automated backups, 7 days (wordpress.tf).
# - WordPress uploads: AWS Backup's default plan for EFS (daily, 35 days).
# - Redis holds queue state only and is not backed up.

locals {
  backups_bucket = "streamhub-dev-backups-${local.account_id}"
}

resource "aws_s3_bucket" "backups" {
  bucket = local.backups_bucket
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "backups" {
  bucket                  = aws_s3_bucket.backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# Accepted (trivy AWS-0132), as for the other buckets in s3.tf.
#trivy:ignore:AVD-AWS-0132 trivy:ignore:AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "backups" {
  bucket = aws_s3_bucket.backups.id
  versioning_configuration {
    status = "Enabled"
  }
}

# Thirty days of daily backups; an overwritten or deleted copy stays 7 more.
resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    id     = "keep-30-days"
    status = "Enabled"
    filter {
      prefix = "mongo/"
    }
    expiration {
      days = 30
    }
    noncurrent_version_expiration {
      noncurrent_days = 7
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
  depends_on = [aws_s3_bucket_versioning.backups]
}

# WordPress uploads: AWS Backup's default backup plan and vault.
resource "aws_efs_backup_policy" "wordpress" {
  file_system_id = aws_efs_file_system.wordpress.id
  backup_policy {
    status = "ENABLED"
  }
}
