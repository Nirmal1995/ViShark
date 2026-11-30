# Cloudflare: the zone, two tunnels, DNS and Access (ADR-050).
#
#   app.<domain>          -> tunnel "streamhub-app"       -> http://api:4000 (dev server)
#   <domain>, www.<domain> -> tunnel "streamhub-wordpress" -> http://localhost:80 (ECS task)

# Created here, unless the domain was already added to Cloudflare by hand:
# then TF_VAR_cloudflare_zone_id points at it and Terraform only uses it.
resource "cloudflare_zone" "this" {
  count = var.cloudflare_zone_id == "" ? 1 : 0
  account = {
    id = var.cloudflare_account_id
  }
  name = var.domain
  type = "full"
  lifecycle {
    prevent_destroy = true
  }
}

locals {
  zone_id = var.cloudflare_zone_id != "" ? var.cloudflare_zone_id : cloudflare_zone.this[0].id
}

data "cloudflare_zone" "this" {
  zone_id = local.zone_id
}

resource "cloudflare_zone_setting" "always_use_https" {
  zone_id    = local.zone_id
  setting_id = "always_use_https"
  value      = "on"
}

resource "cloudflare_zone_setting" "min_tls_version" {
  zone_id    = local.zone_id
  setting_id = "min_tls_version"
  value      = "1.2"
}

locals {
  tunnels = {
    app = {
      name = "streamhub-app"
      routes = {
        "app.${var.domain}"     = "http://api:4000"
        "grafana.${var.domain}" = "http://grafana:3000"
      }
    }
    wordpress = {
      name = "streamhub-wordpress"
      routes = {
        (var.domain)        = "http://localhost:80"
        "www.${var.domain}" = "http://localhost:80"
      }
    }
  }
  tunnel_hostnames = merge([
    for key, tunnel in local.tunnels : { for host, _ in tunnel.routes : host => key }
  ]...)
}

# Remotely managed tunnels: the routes live in Cloudflare, the connector
# only needs its token.
resource "cloudflare_zero_trust_tunnel_cloudflared" "this" {
  for_each   = local.tunnels
  account_id = var.cloudflare_account_id
  name       = each.value.name
  config_src = "cloudflare"
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "this" {
  for_each   = local.tunnels
  account_id = var.cloudflare_account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.this[each.key].id
  config = {
    ingress = concat(
      [for host, service in each.value.routes : { hostname = host, service = service }],
      [{ service = "http_status:404" }],
    )
  }
}

data "cloudflare_zero_trust_tunnel_cloudflared_token" "this" {
  for_each   = local.tunnels
  account_id = var.cloudflare_account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.this[each.key].id
}

resource "cloudflare_dns_record" "tunnel" {
  for_each = local.tunnel_hostnames
  zone_id  = local.zone_id
  name     = each.key
  type     = "CNAME"
  content  = "${cloudflare_zero_trust_tunnel_cloudflared.this[each.value].id}.cfargotunnel.com"
  proxied  = true
  ttl      = 1
}

# Access: a sign-in (one-time code by email) in front of WordPress's
# installer and login, and the API's Swagger UI.
resource "cloudflare_zero_trust_access_policy" "owners" {
  count      = var.enable_access ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = "StreamHub owners"
  decision   = "allow"
  include    = [for email in var.access_emails : { email = { email = email } }]
}

locals {
  access_apps = var.enable_access ? {
    wp_admin = { name = "WordPress admin", domain = "${var.domain}/wp-admin" }
    wp_login = { name = "WordPress login", domain = "${var.domain}/wp-login.php" }
    api_docs = { name = "StreamHub API docs", domain = "app.${var.domain}/api/docs" }
    grafana  = { name = "Grafana", domain = "grafana.${var.domain}" }
  } : {}
}

resource "cloudflare_zero_trust_access_application" "this" {
  for_each         = local.access_apps
  account_id       = var.cloudflare_account_id
  type             = "self_hosted"
  name             = each.value.name
  domain           = each.value.domain
  session_duration = "24h"
  policies = [{
    id         = cloudflare_zero_trust_access_policy.owners[0].id
    precedence = 1
  }]
}
