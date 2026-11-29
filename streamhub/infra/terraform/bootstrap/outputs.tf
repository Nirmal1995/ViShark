output "state_bucket" {
  value = aws_s3_bucket.state.bucket
}

output "plan_role_arn" {
  description = "GitHub variable AWS_TF_PLAN_ROLE_ARN"
  value       = aws_iam_role.plan.arn
}

output "apply_role_arn" {
  description = "GitHub variable AWS_TF_APPLY_ROLE_ARN"
  value       = aws_iam_role.apply.arn
}
