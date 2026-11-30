# Cloudflare: the zone, two tunnels, DNS and Access (ADR-050).
#
#   app.<domain>          -> tunnel "streamhub-app"       -> http://api:4000 (dev server)
#   <domain>, www.<domain> -> tunnel "streamhub-wordpress" -> http://localhost:8080 (ECS task)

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
        # Apache runs as a non-root user on 8080 (ADR-056).
        (var.domain)        = "http://localhost:8080"
        "www.${var.domain}" = "http://localhost:8080"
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

# Edge rules for the WordPress site (ADR-056) --------------------------------
#
# The Cloudflare API token needs two more zone permissions for these:
# Zone > Zone WAF: Edit and Zone > Cache Rules: Edit.

locals {
  wordpress_hosts = "{\"${var.domain}\" \"www.${var.domain}\"}"
}

# Custom firewall rules (the free plan allows five).
resource "cloudflare_ruleset" "wordpress_firewall" {
  zone_id     = local.zone_id
  name        = "StreamHub WordPress firewall"
  description = "Blocks WordPress paths that attacks use and the site does not"
  kind        = "zone"
  phase       = "http_request_firewall_custom"
  rules = [
    {
      ref         = "wordpress_block_xmlrpc"
      description = "XML-RPC: unused, and the usual target of password guessing"
      expression  = "(http.host in ${local.wordpress_hosts} and http.request.uri.path eq \"/xmlrpc.php\")"
      action      = "block"
      enabled     = true
    },
    {
      ref         = "wordpress_block_php_in_uploads"
      description = "Never run a script from the uploads folder"
      expression  = "(http.host in ${local.wordpress_hosts} and starts_with(http.request.uri.path, \"/wp-content/uploads/\") and ends_with(lower(http.request.uri.path), \".php\"))"
      action      = "block"
      enabled     = true
    },
  ]
}

# Cache the public pages at the edge for visitors who are not signed in, so
# most requests never reach the one Fargate task. Five minutes, so an edit
# shows up quickly without a purge.
resource "cloudflare_ruleset" "wordpress_cache" {
  zone_id     = local.zone_id
  name        = "StreamHub WordPress cache"
  description = "Edge cache for anonymous WordPress pages"
  kind        = "zone"
  phase       = "http_request_cache_settings"
  rules = [
    {
      ref         = "wordpress_cache_anonymous_pages"
      description = "Public pages, not the admin, login, REST API, previews or signed-in visitors"
      expression = join(" and ", [
        "(http.host in ${local.wordpress_hosts})",
        "not starts_with(http.request.uri.path, \"/wp-admin\")",
        "not starts_with(http.request.uri.path, \"/wp-json\")",
        "http.request.uri.path ne \"/wp-login.php\"",
        "http.request.uri.path ne \"/wp-cron.php\"",
        "not http.request.uri.query contains \"preview=\"",
        "not http.cookie contains \"wordpress_logged_in_\"",
        "not http.cookie contains \"wp-postpass_\"",
        "not http.cookie contains \"comment_author_\"",
      ])
      action  = "set_cache_settings"
      enabled = true
      action_parameters = {
        cache = true
        edge_ttl = {
          mode    = "override_origin"
          default = 300
        }
        browser_ttl = {
          mode = "respect_origin"
        }
      }
    },
  ]
}
