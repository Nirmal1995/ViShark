# Container registries (runbook steps 1 and 11.2).

resource "aws_ecr_repository" "this" {
  for_each             = toset(["streamhub-api", "streamhub-worker"])
  name                 = each.key
  image_tag_mutability = "IMMUTABLE"
  encryption_configuration {
    encryption_type = "AES256"
  }
  lifecycle {
    prevent_destroy = true
    # Basic scanning is configured at registry level; CI's Trivy scan is the gate.
    ignore_changes = [image_scanning_configuration]
  }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy     = jsonencode(jsondecode(file("${local.aws_files}/ecr-lifecycle-policy.json")))
}
