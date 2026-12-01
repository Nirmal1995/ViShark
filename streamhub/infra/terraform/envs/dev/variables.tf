variable "region" {
  type    = string
  default = "eu-west-1"
}

# Set as GitHub variables (TF_VAR_*), so nothing account- or person-specific
# is committed to this public repository.

variable "domain" {
  description = "The bought domain, for example example.ie (TF_VAR_domain)."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9-]+(\\.[a-z0-9-]+)+$", var.domain))
    error_message = "Use the bare domain, like example.ie."
  }
}

variable "cloudflare_account_id" {
  description = "Cloudflare account ID (dashboard > Account home > the account's menu > Copy account ID)."
  type        = string
}

variable "cloudflare_zone_id" {
  description = "Only if the domain was already added to Cloudflare by hand: its zone ID (Terraform then uses that zone instead of creating one)."
  type        = string
  default     = ""
}

variable "github_deploy_role_arn" {
  description = "ARN of the role the deploy workflow assumes (GitHub variable AWS_DEPLOY_ROLE_ARN), so the import uses its real name."
  type        = string
}

variable "access_emails" {
  description = "Emails allowed through Cloudflare Access (WordPress admin, API docs). A secret, TF_VAR_access_emails, as a JSON list."
  type        = list(string)
  sensitive   = true
}

variable "mail_transport" {
  description = "smtp (Mailpit on the server) until SES is verified and out of the sandbox, then ses."
  type        = string
  default     = "smtp"
  validation {
    condition     = contains(["smtp", "ses"], var.mail_transport)
    error_message = "smtp or ses."
  }
}

variable "enable_access" {
  description = "Cloudflare Access applications. Needs the Zero Trust organisation (team name) to exist: open Zero Trust once and pick the Free plan."
  type        = bool
  default     = true
}

variable "wordpress_enabled" {
  description = "Run the WordPress task (desired count 1) or pause it (0). The database keeps running either way."
  type        = bool
  default     = true
}

variable "office_hours" {
  description = "Stop the dev server, the WordPress database and the WordPress task at night and start them in the morning (ADR-057). false: leave them as they are."
  type        = bool
  default     = true
}

variable "office_hours_start" {
  description = "When everything starts, Europe/London time, as HH:MM."
  type        = string
  default     = "08:00"
  validation {
    condition     = can(regex("^([01][0-9]|2[0-3]):[0-5][0-9]$", var.office_hours_start))
    error_message = "Use HH:MM, for example 08:00."
  }
}

variable "office_hours_stop" {
  description = "When everything stops, Europe/London time, as HH:MM."
  type        = string
  default     = "00:30"
  validation {
    condition     = can(regex("^([01][0-9]|2[0-3]):[0-5][0-9]$", var.office_hours_stop))
    error_message = "Use HH:MM, for example 00:30."
  }
}
