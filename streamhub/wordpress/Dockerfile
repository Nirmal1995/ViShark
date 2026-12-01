# StreamHub WordPress image (ADR-056): the official image, with WordPress,
# the theme and the hardening plugin baked in. The image is the code; EFS
# holds uploads only and RDS the content. Built for ARM64 (Fargate Graviton)
# by CI on an ARM runner.
#
#   docker build -t streamhub-wordpress wordpress/
FROM wordpress:7.1.5-php8.3-apache

# Debian security fixes published since the official image was built (as in
# the API and worker images): CI's Trivy scan fails on any fixed HIGH or
# CRITICAL finding, and the official image is rebuilt less often than Debian
# ships fixes.
RUN set -eux; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get -y upgrade --no-install-recommends; \
    rm -rf /var/lib/apt/lists/*

# WP-CLI, pinned and checked against the release's SHA-512. Retried, because
# GitHub's download host now and then answers with a transient error.
ARG WP_CLI_VERSION=2.12.0
ARG WP_CLI_SHA512=be928f6b8ca1e8dfb9d2f4b75a13aa4aee0896f8a9a0a1c45cd5d2c98605e6172e6d014dda2e27f88c98befc16c040cbb2bd1bfa121510ea5cdf5f6a30fe8832
RUN set -eux; \
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 -o /usr/local/bin/wp \
      "https://github.com/wp-cli/wp-cli/releases/download/v${WP_CLI_VERSION}/wp-cli-${WP_CLI_VERSION}.phar"; \
    echo "${WP_CLI_SHA512}  /usr/local/bin/wp" | sha512sum -c -; \
    chmod 0755 /usr/local/bin/wp

# Apache: rewrite rules and limits in the image instead of .htaccess, the
# visitor's address from Cloudflare, security headers.
# Apache runs as www-data, not root, so it listens on 8080 (a port below
# 1024 needs root). The cloudflared sidecar connects to localhost:8080.
COPY apache/streamhub.conf /etc/apache2/conf-available/streamhub.conf
COPY php/streamhub.ini /usr/local/etc/php/conf.d/zz-streamhub.ini
RUN set -eux; \
    a2enmod rewrite headers remoteip >/dev/null; \
    a2enconf streamhub >/dev/null; \
    sed -ri 's/^Listen 80$/Listen 8080/' /etc/apache2/ports.conf; \
    sed -ri 's/<VirtualHost \*:80>/<VirtualHost *:8080>/' /etc/apache2/sites-available/000-default.conf; \
    grep -q '^Listen 8080$' /etc/apache2/ports.conf; \
    grep -q '<VirtualHost \*:8080>' /etc/apache2/sites-available/000-default.conf

# WordPress itself, copied into its own web root at build time (the stock
# image copies it into /var/www/html on every first start instead; that path
# is a VOLUME in the stock image, so the site lives in /srv/wordpress).
# Only what the site uses: the bundled themes, sample plugins and files that
# reveal the version go.
WORKDIR /srv/wordpress
RUN set -eux; \
    sed -ri 's#/var/www/html#/srv/wordpress#g' /etc/apache2/sites-available/*.conf; \
    cp -a /usr/src/wordpress/. /srv/wordpress/; \
    rm -rf /srv/wordpress/wp-content/themes/* \
      /srv/wordpress/wp-content/plugins/akismet \
      /srv/wordpress/wp-content/plugins/hello.php \
      /srv/wordpress/readme.html \
      /srv/wordpress/license.txt \
      /srv/wordpress/wp-config-sample.php \
      /srv/wordpress/wp-config-docker.php \
      /srv/wordpress/.htaccess

COPY wp-config.php /srv/wordpress/wp-config.php
COPY mu-plugins/ /srv/wordpress/wp-content/mu-plugins/
COPY themes/ /srv/wordpress/wp-content/themes/
COPY --chmod=0755 bin/streamhub-entrypoint.sh /usr/local/bin/streamhub-entrypoint

# Code belongs to root and is read-only to the web server (www-data); only
# uploads are writable, and that is where EFS is mounted on Fargate.
RUN set -eux; \
    chown -R root:root /srv/wordpress; \
    find /srv/wordpress -type d -exec chmod 0755 {} +; \
    find /srv/wordpress -type f -exec chmod 0644 {} +; \
    chown root:www-data /srv/wordpress/wp-config.php; \
    chmod 0640 /srv/wordpress/wp-config.php; \
    install -d -o www-data -g www-data -m 0755 /srv/wordpress/wp-content/uploads; \
    php -l /srv/wordpress/wp-config.php; \
    find /srv/wordpress/wp-content/themes /srv/wordpress/wp-content/mu-plugins -name '*.php' -print0 | \
      xargs -0 -n1 php -l >/dev/null; \
    apache2ctl -t

USER www-data
EXPOSE 8080

LABEL org.opencontainers.image.title="streamhub-wordpress" \
      org.opencontainers.image.licenses="GPL-2.0-or-later"

ENTRYPOINT ["streamhub-entrypoint"]
CMD ["apache2-foreground"]
