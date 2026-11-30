# Container registries (runbook steps 1 and 11.2).

resource "aws_ecr_repository" "this" {
  for_each             = toset(["streamhub-api", "streamhub-worker", "streamhub-wordpress"])
  name                 = each.key
  image_tag_mutability = "IMMUTABLE"
  encryption_configuration {
    encryption_type = "AES256"
  }
  # Basic scanning (free) on every push, on top of CI's Trivy image scan.
  image_scanning_configuration {
    scan_on_push = true
  }
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy     = jsonencode(jsondecode(file("${local.aws_files}/ecr-lifecycle-policy.json")))
}
