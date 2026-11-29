#!/usr/bin/env bash
# Installs a pinned Terraform release after checking HashiCorp's signature:
# the checksum file must be signed by HashiCorp's release key (fingerprint
# below, published at https://www.hashicorp.com/trust/security), and the zip
# must match the checksum. A tampered download or mirror fails here.
#
# Usage: install-terraform.sh [version] [install-dir]
# Used by the Terraform workflow and by bootstrap.sh in AWS CloudShell.
set -euo pipefail

VERSION="${1:-${TERRAFORM_VERSION:-1.17.2}}"
DEST="${2:-$HOME/.local/bin}"
HASHICORP_KEY_FINGERPRINT=C874011F0AB405110D02105534365D9472D7468F

case "$(uname -m)" in
  x86_64) ARCH=amd64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) echo "unsupported architecture $(uname -m)" >&2; exit 1 ;;
esac

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
base="https://releases.hashicorp.com/terraform/${VERSION}"
zip="terraform_${VERSION}_linux_${ARCH}.zip"
curl -fsSLO "$base/$zip"
curl -fsSLO "$base/terraform_${VERSION}_SHA256SUMS"
curl -fsSLO "$base/terraform_${VERSION}_SHA256SUMS.72D7468F.sig"
curl -fsSL https://www.hashicorp.com/.well-known/pgp-key.txt -o hashicorp.asc

export GNUPGHOME="$work/gnupg"
mkdir -m 700 "$GNUPGHOME"
gpg --batch --quiet --import hashicorp.asc
gpg --batch --quiet --fingerprint --with-colons "$HASHICORP_KEY_FINGERPRINT" | grep -q "^fpr:::::::::${HASHICORP_KEY_FINGERPRINT}:" ||
  { echo "HashiCorp release key not found or fingerprint changed" >&2; exit 1; }
gpg --batch --quiet --verify "terraform_${VERSION}_SHA256SUMS.72D7468F.sig" "terraform_${VERSION}_SHA256SUMS"
grep " ${zip}\$" "terraform_${VERSION}_SHA256SUMS" | sha256sum --check --quiet

mkdir -p "$DEST"
unzip -o -q "$zip" terraform -d "$DEST"
"$DEST/terraform" version
