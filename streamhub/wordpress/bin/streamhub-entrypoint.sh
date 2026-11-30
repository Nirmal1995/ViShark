#!/usr/bin/env bash
# StreamHub WordPress container start (ADR-056), then Apache.
#
#   1. Wait for the database (RDS can take a moment after a restart).
#   2. First start only: install WordPress with the StreamHub theme, using the
#      administrator email and password ECS injected from SSM.
#   3. Every start: run database upgrades for the WordPress version in this
#      image (a no-op when nothing changed).
#   4. Drop the one-time secrets from the environment and start Apache.
#
# The site's code is in the image and read-only to WordPress; only uploads
# (EFS) and the database change at run time. Nothing secret is printed.
# The PHP snippets below are in single quotes on purpose: PHP reads the
# secrets from the environment, the shell never expands them.
# shellcheck disable=SC2016
set -euo pipefail

log() { printf '[streamhub] %s\n' "$*"; }
die() { log "error: $*"; exit 1; }

# The container runs as www-data (the image's USER). WP-CLI keeps its cache on
# scratch space.
wp() {
  HOME=/tmp WP_CLI_CACHE_DIR=/tmp/wp-cli-cache /usr/local/bin/wp --path=/srv/wordpress "$@"
}
[ "$(id -u)" != "0" ] || die "refusing to run as root"


for name in WORDPRESS_DB_HOST WORDPRESS_DB_NAME WORDPRESS_DB_USER WORDPRESS_DB_PASSWORD \
  WORDPRESS_AUTH_SALT WORDPRESS_HOME STREAMHUB_APP_URL; do
  [ -n "${!name:-}" ] || die "$name is not set"
done

log "waiting for the database"
# Credentials are read from the environment inside PHP, never put on a
# command line (where other processes could read them).
for attempt in $(seq 1 30); do
  if php -r '
    mysqli_report(MYSQLI_REPORT_OFF);
    $db = mysqli_init();
    [$host, $port] = array_pad(explode(":", getenv("WORDPRESS_DB_HOST"), 2), 2, "3306");
    $flags = getenv("WORDPRESS_DB_TLS") === "1" ? MYSQLI_CLIENT_SSL | MYSQLI_CLIENT_SSL_DONT_VERIFY_SERVER_CERT : 0;
    $ok = @mysqli_real_connect($db, $host, getenv("WORDPRESS_DB_USER"), getenv("WORDPRESS_DB_PASSWORD"),
      getenv("WORDPRESS_DB_NAME"), (int) $port, null, $flags);
    exit($ok ? 0 : 1);
  '; then
    log "database is reachable"
    break
  fi
  [ "$attempt" -lt 30 ] || die "database not reachable after 30 attempts"
  sleep 4
done

if wp core is-installed 2>/dev/null; then
  log "WordPress is installed"
else
  [ -n "${WORDPRESS_ADMIN_EMAIL:-}" ] || die "WORDPRESS_ADMIN_EMAIL is not set (first start)"
  [ -n "${WORDPRESS_ADMIN_PASSWORD:-}" ] || die "WORDPRESS_ADMIN_PASSWORD is not set (first start)"
  log "first start: installing WordPress"
  export WORDPRESS_ADMIN_USER="${WORDPRESS_ADMIN_USER:-streamhub-admin}"
  # WP-CLI makes up a password and prints it: that output goes nowhere. The
  # real password is then set from the environment inside PHP, so it is never
  # on a command line or in the log.
  wp core install \
    --url="$WORDPRESS_HOME" \
    --title="StreamHub" \
    --admin_user="$WORDPRESS_ADMIN_USER" \
    --admin_email="$WORDPRESS_ADMIN_EMAIL" \
    --skip-email >/dev/null
  wp eval '
    $user = get_user_by( "login", getenv( "WORDPRESS_ADMIN_USER" ) );
    if ( ! $user ) { exit( 1 ); }
    wp_set_password( getenv( "WORDPRESS_ADMIN_PASSWORD" ), $user->ID );
  ' || die "could not set the administrator password"
  wp theme activate streamhub-copybook --quiet
  wp option update blogdescription "Weekly lessons and marked homework for Junior Cycle and Leaving Cert" --quiet
  wp option update timezone_string "Europe/Dublin" --quiet
  wp option update permalink_structure "/%postname%/" --quiet
  # No comments or pings on a school's public site.
  wp option update default_comment_status closed --quiet
  wp option update default_ping_status closed --quiet
  # WordPress's sample post, sample page and draft privacy page.
  read -r -a samples <<<"$(wp post list --post_type=post,page --post_status=any --format=ids)"
  [ "${#samples[@]}" -eq 0 ] || wp post delete "${samples[@]}" --force --quiet
  log "installed; sign in at $WORDPRESS_HOME/wp-admin (password: SSM /streamhub/<env>/wordpress/ADMIN_PASSWORD)"
fi

wp core update-db --quiet
log "WordPress $(wp core version) ready"

# The installer's secrets are not needed by Apache or PHP from here on.
unset WORDPRESS_ADMIN_PASSWORD WORDPRESS_ADMIN_EMAIL WORDPRESS_ADMIN_USER

exec "$@"
