#!/usr/bin/env bash
# Installs the pinned security scanners (gitleaks, Trivy) and promtool into a directory,
# verifying each download against the SHA-256 in versions.sh. A mismatch stops
# the build: never install a file whose checksum does not match.
#
#   bash scripts/ci/install-tools.sh <install-dir>
#
# Linux x86_64 (GitHub-hosted runners, the Jenkins host) and ARM64 (the
# WordPress image job's ARM runner, ADR-056).
# shellcheck source=../lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
# shellcheck source=versions.sh
source "$(dirname "$0")/versions.sh"
require_cmd curl
require_cmd sha256sum

dest="${1:?usage: install-tools.sh <install-dir>}"
mkdir -p "$dest"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

fetch() { # url, expected sha256, path of the binary inside the archive
  local url="$1" sha="$2" member="$3" file bin
  bin="$(basename "$member")"
  file="$work/$(basename "$url")"
  curl -fsSL --retry 3 --retry-delay 2 -o "$file" "$url"
  echo "$sha  $file" | sha256sum --check --quiet || die "checksum mismatch for $(basename "$url")"
  tar -xzf "$file" -C "$work" "$member"
  install -m 0755 "$work/$member" "$dest/$bin"
  ok "$bin installed (checksum verified)"
}

case "$(uname -m)" in
  x86_64)
    gitleaks_arch=x64 gitleaks_sha="$CI_GITLEAKS_SHA256"
    trivy_arch=64bit trivy_sha="$CI_TRIVY_SHA256"
    prom_arch=amd64 prom_sha="$CI_PROMETHEUS_SHA256"
    am_sha="$CI_ALERTMANAGER_SHA256"
    ;;
  aarch64 | arm64)
    gitleaks_arch=arm64 gitleaks_sha="$CI_GITLEAKS_SHA256_ARM64"
    trivy_arch=ARM64 trivy_sha="$CI_TRIVY_SHA256_ARM64"
    prom_arch=arm64 prom_sha="$CI_PROMETHEUS_SHA256_ARM64"
    am_sha="$CI_ALERTMANAGER_SHA256_ARM64"
    ;;
  *) die "unsupported CPU architecture: $(uname -m)" ;;
esac

fetch "https://github.com/gitleaks/gitleaks/releases/download/v${CI_GITLEAKS_VERSION}/gitleaks_${CI_GITLEAKS_VERSION}_linux_${gitleaks_arch}.tar.gz" \
  "$gitleaks_sha" gitleaks
fetch "https://github.com/aquasecurity/trivy/releases/download/v${CI_TRIVY_VERSION}/trivy_${CI_TRIVY_VERSION}_Linux-${trivy_arch}.tar.gz" \
  "$trivy_sha" trivy
fetch "https://github.com/prometheus/prometheus/releases/download/v${CI_PROMETHEUS_VERSION}/prometheus-${CI_PROMETHEUS_VERSION}.linux-${prom_arch}.tar.gz" \
  "$prom_sha" "prometheus-${CI_PROMETHEUS_VERSION}.linux-${prom_arch}/promtool"
fetch "https://github.com/prometheus/alertmanager/releases/download/v${CI_ALERTMANAGER_VERSION}/alertmanager-${CI_ALERTMANAGER_VERSION}.linux-${prom_arch}.tar.gz" \
  "$am_sha" "alertmanager-${CI_ALERTMANAGER_VERSION}.linux-${prom_arch}/amtool"
