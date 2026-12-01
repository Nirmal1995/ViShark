#!/usr/bin/env bash
# Pinned versions of the tools CI needs. One place to bump them.
# Each was chosen at least a week after release (cooldown: most malicious
# releases are caught within days; see the March 2026 Trivy compromise), and
# downloads are checked against these SHA-256 values (from the release's
# published checksums file).
# Used by: scripts/ci/install-tools.sh (GitHub Actions), scripts/ci/toolchain.sh,
# and the Jenkins runbook (docs/operations/jenkins-on-ec2.md).
export CI_NODE_MAJOR=26
export CI_PNPM_VERSION=12.18.0
export CI_GITLEAKS_VERSION=8.30.1
export CI_GITLEAKS_SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
export CI_GITLEAKS_SHA256_ARM64=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080
export CI_TRIVY_VERSION=0.76.1
export CI_TRIVY_SHA256=c7cbe3137fb8a48a17574bede3dd6beb16742d1e9772929940fc90082c39d9c0
# ARM64 builds: the WordPress image job runs on an ARM runner (ADR-056).
export CI_TRIVY_SHA256_ARM64=e174dff2a6dba5e3ae41f8d0537a6324405bd08132497340304c6b20e0f16a1f
# promtool, from the Prometheus release the dev server runs (ADR-052).
export CI_PROMETHEUS_VERSION=3.16.0
export CI_PROMETHEUS_SHA256=68727009472a2c02e1ff7f062fd5b3e637285bffc8fc2d340c76fb449d6e0f34
export CI_PROMETHEUS_SHA256_ARM64=fd8571b8162f4020232d886f17340bcf92e1722985ae3b4c1d096157826c0fbe
# amtool (Alertmanager's checker), for the alert routing (ADR-057).
export CI_ALERTMANAGER_VERSION=0.35.1
export CI_ALERTMANAGER_SHA256=626bb9ae4486e14044705a6d6a0394f2ad8e3bf40df918f18f15b3d3775aa069
export CI_ALERTMANAGER_SHA256_ARM64=780c75de6941bcb31f2663679d190c9b62a714f5de5fb1e449213b4240e1279c
export CI_COMPOSE_MIN_MAJOR=2
