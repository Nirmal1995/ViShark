#!/usr/bin/env bash
# CI stage "WordPress image" (ADR-056): builds the public site's image, scans
# it, and tests it the way Fargate runs it: a fresh MySQL, a first start that
# installs WordPress, the pages and the security rules over HTTP, a sign-in
# with the generated administrator password, then a restart.
#
#   bash scripts/ci/wordpress-image.sh            (IMAGE_ARCHIVE=... to save it)
#
# Runs on an ARM64 runner in CI, because Fargate runs the image on ARM64
# (Graviton). It also works on x86_64 for a local check.
# Test credentials are random per run and never printed.
# shellcheck source=../lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
require_cmd docker
require_cmd trivy
require_cmd curl
require_cmd openssl

revision="$(git rev-parse --short=12 HEAD)"
image="streamhub-wordpress:${revision}"
out="reports/security"
mkdir -p "$out"
[ "$(uname -m)" = "aarch64" ] || warn "building on $(uname -m); Fargate runs this image on ARM64"

info "building $image"
docker build --pull -t "$image" -t streamhub-wordpress:ci \
  --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
  --label "org.opencontainers.image.created=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --label "org.opencontainers.image.source=streamhub" \
  wordpress
docker image ls "$image" --format 'size: {{.Size}}'

info "trivy image: OS packages, PHP, WP-CLI"
if trivy image --cache-dir "${TRIVY_CACHE_DIR:-$HOME/.cache/trivy}" --no-progress \
  --severity HIGH,CRITICAL --ignore-unfixed --ignorefile .trivyignore \
  --scanners vuln,secret --format json --output "$out/trivy-wordpress-image.json" --exit-code 1 "$image"; then
  ok "trivy image: nothing high or critical"
else
  trivy convert --format table "$out/trivy-wordpress-image.json" || true
  die "trivy image: findings (see $out/trivy-wordpress-image.json)"
fi

# Smoke test --------------------------------------------------------------------

run_id="wp-ci-$$"
net="$run_id-net"
db="$run_id-db"
wp="$run_id-wp"
port=18080
base="http://127.0.0.1:${port}"
secrets="$(mktemp -d)"
cleanup() {
  docker rm -f "$wp" "$db" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  rm -rf "$secrets"
}
trap cleanup EXIT

# Random per run, passed to Docker through the environment (-e NAME without a
# value), so they are never on a command line or in the log.
export MYSQL_PASSWORD WORDPRESS_DB_PASSWORD WORDPRESS_AUTH_SALT WORDPRESS_ADMIN_PASSWORD
MYSQL_PASSWORD="$(openssl rand -hex 16)"
WORDPRESS_DB_PASSWORD="$MYSQL_PASSWORD"
WORDPRESS_AUTH_SALT="$(openssl rand -hex 32)"
WORDPRESS_ADMIN_PASSWORD="$(openssl rand -base64 24)"
printf '%s' "$WORDPRESS_ADMIN_PASSWORD" > "$secrets/admin-password"

docker network create "$net" >/dev/null
info "starting MySQL 8.4 (as RDS runs)"
docker run -d --name "$db" --network "$net" \
  -e MYSQL_DATABASE=wordpress -e MYSQL_USER=wordpress -e MYSQL_PASSWORD -e MYSQL_RANDOM_ROOT_PASSWORD=yes \
  mysql:8.4 >/dev/null

start_wordpress() {
  docker run -d --name "$wp" --network "$net" -p "127.0.0.1:${port}:8080" \
    -e WORDPRESS_DB_HOST="$db:3306" -e WORDPRESS_DB_NAME=wordpress -e WORDPRESS_DB_USER=wordpress \
    -e WORDPRESS_DB_PASSWORD -e WORDPRESS_AUTH_SALT \
    -e WORDPRESS_HOME="$base" \
    -e STREAMHUB_APP_URL="https://app.streamhub.invalid" \
    -e WORDPRESS_ADMIN_EMAIL=admin@example.com -e WORDPRESS_ADMIN_PASSWORD \
    "$image" >/dev/null
}

wait_ready() {
  for _ in $(seq 1 60); do
    if curl -fsS -o /dev/null "$base/wp-includes/images/blank.gif" 2>/dev/null; then
      return 0
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$wp")" != "true" ]; then
      docker logs "$wp" | tail -40
      die "the WordPress container stopped"
    fi
    sleep 3
  done
  docker logs "$wp" | tail -40
  die "WordPress did not answer within 3 minutes"
}

info "first start: the entrypoint waits for MySQL and installs WordPress"
start_wordpress
wait_ready
docker logs "$wp" 2>&1 | grep -q "first start: installing WordPress" || die "the first start did not install WordPress"
ok "installed on first start"

failures=0
check() { # description, expected, actual
  if [ "$2" = "$3" ]; then
    ok "$1"
  else
    fail "$1: expected $2, got $3"
    failures=$((failures + 1))
  fi
}
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

info "the home page"
start_ms=$(date +%s%3N)
curl -sS -D "$secrets/home.headers" -o "$secrets/home.html" "$base/"
took=$(($(date +%s%3N) - start_ms))
check "home page answers" 200 "$(awk 'NR==1 {print $2}' "$secrets/home.headers")"
check "StreamHub theme renders the copybook page" yes "$(grep -q 'class="wp-block-group sheet"' "$secrets/home.html" && echo yes || echo no)"
check "the headline is there" yes "$(grep -q 'Lessons every week' "$secrets/home.html" && echo yes || echo no)"
check "course list falls back to a note when the app cannot be reached" yes \
  "$(grep -q 'catalogue-note' "$secrets/home.html" && echo yes || echo no)"
check "an unreachable app does not slow the page down (under 6 s)" yes "$([ "$took" -lt 6000 ] && echo yes || echo no)"
check "no WordPress version in the page" no "$(grep -qi 'name="generator"' "$secrets/home.html" && echo yes || echo no)"

info "headers"
headers="$(tr -d '\r' < "$secrets/home.headers")"
check "content security policy" yes "$(grep -qi '^content-security-policy: default-src' <<<"$headers" && echo yes || echo no)"
check "nosniff" yes "$(grep -qi '^x-content-type-options: nosniff' <<<"$headers" && echo yes || echo no)"
check "Server header without a version" "Server: Apache" "$(grep -i '^server:' <<<"$headers")"
check "no X-Powered-By (PHP version)" no "$(grep -qi '^x-powered-by' <<<"$headers" && echo yes || echo no)"
check "no X-Pingback" no "$(grep -qi '^x-pingback' <<<"$headers" && echo yes || echo no)"

info "paths that must stay closed"
check "xmlrpc.php" 403 "$(status -X POST "$base/xmlrpc.php")"
check "wp-config.php" 403 "$(status "$base/wp-config.php")"
readme="$(status "$base/readme.html")"
check "readme.html (removed from the image, and denied)" yes "$([[ "$readme" =~ ^40[34]$ ]] && echo yes || echo no)"
check "user enumeration by ?author=1" 404 "$(status "$base/?author=1")"
check "REST users list for visitors" 404 "$(status "$base/wp-json/wp/v2/users")"
check "directory listing" 403 "$(status "$base/wp-content/themes/streamhub-copybook/assets/")"

info "file system: code read-only, scripts never run from uploads"
docker exec -u www-data "$wp" sh -c 'printf "<?php echo \"ran\";" > /srv/wordpress/wp-content/uploads/probe.php'
check "a PHP file in uploads is refused" 403 "$(status "$base/wp-content/uploads/probe.php")"
check "the web server user cannot change the code" no \
  "$(docker exec -u www-data "$wp" sh -c 'touch /srv/wordpress/wp-content/themes/probe 2>/dev/null' && echo yes || echo no)"
check "wp-config.php is not world-readable" "640 root www-data" \
  "$(docker exec "$wp" stat -c '%a %U %G' /srv/wordpress/wp-config.php)"
check "the container runs as www-data, not root" www-data "$(docker exec "$wp" id -un)"

info "sign-in with the administrator password from the environment"
login_status="$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' \
  -b 'wordpress_test_cookie=WP%20Cookie%20check' \
  --data-urlencode 'log=streamhub-admin' --data-urlencode "pwd@$secrets/admin-password" \
  "$base/wp-login.php")"
check "administrator can sign in" "302 $base/wp-admin/" "$login_status"
check "a wrong password is refused" 200 "$(status --data-urlencode 'log=streamhub-admin' --data-urlencode 'pwd=wrong' \
  -b 'wordpress_test_cookie=WP%20Cookie%20check' "$base/wp-login.php")"
check "theme is active" streamhub-copybook \
  "$(docker exec -u www-data -e HOME=/tmp "$wp" wp --path=/srv/wordpress option get stylesheet 2>/dev/null)"

info "secrets stay out of the log"
logs="$(docker logs "$wp" 2>&1)"
for secret in WORDPRESS_ADMIN_PASSWORD WORDPRESS_DB_PASSWORD WORDPRESS_AUTH_SALT; do
  check "$secret is not in the container log" no "$(grep -qF -- "${!secret}" <<<"$logs" && echo yes || echo no)"
done

info "restart: an installed site starts without installing again"
docker rm -f "$wp" >/dev/null
start_wordpress
wait_ready
check "second start sees the installed site" yes \
  "$(docker logs "$wp" 2>&1 | grep -q 'WordPress is installed' && echo yes || echo no)"
check "home page after the restart" 200 "$(status "$base/")"

[ "$failures" -eq 0 ] || die "$failures check(s) failed"
ok "image $image built, scanned and smoke tested"

if [ -n "${IMAGE_ARCHIVE:-}" ]; then
  info "saving $image to $IMAGE_ARCHIVE"
  mkdir -p "$(dirname "$IMAGE_ARCHIVE")"
  docker save "$image" | gzip -1 > "$IMAGE_ARCHIVE"
  echo "$image" > "${IMAGE_ARCHIVE%.tar.gz}.ref"
  ok "archive: $(du -h "$IMAGE_ARCHIVE" | cut -f1)"
fi

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### WordPress image"
    echo "| | |"; echo "|---|---|"
    echo "| Tag | \`$image\` |"
    echo "| Architecture | $(docker image inspect -f '{{.Architecture}}' "$image") |"
    echo "| Size | $(docker image ls "$image" --format '{{.Size}}') |"
    echo "| Trivy (high, critical) | none |"
    echo "| Smoke test | install, pages, closed paths, sign-in, restart |"
  } >> "$GITHUB_STEP_SUMMARY"
fi
