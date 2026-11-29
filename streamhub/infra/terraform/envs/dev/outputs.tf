output "cloudflare_name_servers" {
  description = "Set these at your domain registrar (replacing its own)."
  value       = data.cloudflare_zone.this.name_servers
}

output "app_url" {
  value = local.web_origin
}

output "wordpress_url" {
  value = "https://${var.domain}"
}

output "ses_identity_status" {
  description = "VERIFIED once DNS points at Cloudflare and the DKIM records resolve."
  value       = aws_sesv2_email_identity.domain.verified_for_sending_status
}
