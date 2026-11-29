#!/usr/bin/env bash
# Installs a pinned Terraform release after checking HashiCorp's signature:
# the checksum file must be signed by HashiCorp's release key (fingerprint
# below, published at https://www.hashicorp.com/trust/security), and the zip
# must match the checksum. A tampered download or mirror fails here.
#
# Usage: install-terraform.sh [version] [install-dir]
# Used by the Terraform workflow and by bootstrap.sh in AWS CloudShell.
set -euo pipefail
trap 'echo "install-terraform.sh: failed at line $LINENO" >&2' ERR

VERSION="${1:-${TERRAFORM_VERSION:-1.17.2}}"
DEST="${2:-$HOME/.local/bin}"
HASHICORP_KEY_FINGERPRINT=C874011F0AB405110D02105534365D9472D7468F

case "$(uname -m)" in
  x86_64) ARCH=amd64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) echo "unsupported architecture $(uname -m)" >&2; exit 1 ;;
esac

# AWS CloudShell (Amazon Linux 2023) has a cut-down GnuPG without gpgv. Use
# HashiCorp's signed package repository there: dnf checks the package
# signature itself, and we confirm the key it trusted is HashiCorp's.
if ! command -v gpgv >/dev/null && command -v dnf >/dev/null; then
  if ! command -v terraform >/dev/null || ! terraform version | grep -q "v${VERSION}\$"; then
    sudo curl -fsSL -o /etc/yum.repos.d/hashicorp.repo https://rpm.releases.hashicorp.com/AmazonLinux/hashicorp.repo
    sudo dnf install -y -q "terraform-${VERSION}"
  fi
  rpm -q gpg-pubkey --qf '%{version}\n' | grep -qi "^${HASHICORP_KEY_FINGERPRINT: -8}\$" ||
    { echo "the package key dnf trusted is not HashiCorp's release key" >&2; exit 1; }
  terraform version
  exit 0
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
base="https://releases.hashicorp.com/terraform/${VERSION}"
zip="terraform_${VERSION}_linux_${ARCH}.zip"
curl -fsSLO "$base/$zip"
curl -fsSLO "$base/terraform_${VERSION}_SHA256SUMS"
curl -fsSLO "$base/terraform_${VERSION}_SHA256SUMS.72D7468F.sig"
curl -fsSL https://www.hashicorp.com/.well-known/pgp-key.txt -o hashicorp.asc

# No keyring import and no gpg-agent (AWS CloudShell's minimal GnuPG has
# none): read the key's fingerprint straight from the file, then check the
# signature with gpgv against that single key.
export GNUPGHOME="$work/gnupg"
mkdir -m 700 "$GNUPGHOME"
fingerprint="$(gpg --batch --quiet --with-colons --show-keys hashicorp.asc 2>/dev/null | awk -F: '/^fpr:/ {print $10; exit}')"
[ "$fingerprint" = "$HASHICORP_KEY_FINGERPRINT" ] ||
  { echo "HashiCorp release key fingerprint mismatch: got '${fingerprint}'" >&2; exit 1; }
gpg --batch --quiet --dearmor < hashicorp.asc > hashicorp.gpg
sig="terraform_${VERSION}_SHA256SUMS.72D7468F.sig"
sums="terraform_${VERSION}_SHA256SUMS"
command -v gpgv >/dev/null || { echo "gpgv is required to check the signature" >&2; exit 1; }
gpgv --quiet --keyring "$work/hashicorp.gpg" "$sig" "$sums"
grep " ${zip}\$" "terraform_${VERSION}_SHA256SUMS" | sha256sum --check --quiet

mkdir -p "$DEST"
unzip -o -q "$zip" terraform -d "$DEST"
"$DEST/terraform" version
