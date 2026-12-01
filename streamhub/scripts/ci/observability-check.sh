#!/usr/bin/env bash
# CI stage "Observability config" (ADR-052): what the dev server's monitoring
# runs, checked before it ships.
#  - promtool: the Prometheus config, the alert and recording rules, and the
#    rule unit tests (alerts fire when they should, and not before);
#  - amtool: the Alertmanager config and its routing (who gets which alert);
#  - the Grafana dashboards are valid JSON with unique panel ids;
#  - the dev Compose file is valid with every profile on.
# shellcheck source=../lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
require_cmd promtool
require_cmd amtool
require_cmd python3
require_cmd docker

obs=deploy/dev/observability

info "prometheus config and rules"
promtool check config "$obs/prometheus/prometheus.yml"
info "alert rule tests"
promtool test rules "$obs/prometheus/tests/"*.yml

info "alertmanager config and routing"
# The server fills in the topic ARN and Grafana URL; check with stand-ins.
am_dir="$(mktemp -d)"
sed -e 's#<ALERTS_TOPIC_ARN>#arn:aws:sns:eu-west-1:123456789012:streamhub-dev-alerts#' \
  -e 's#<GRAFANA_URL>#https://grafana.example.test#' \
  "$obs/alertmanager/alertmanager.yml" > "$am_dir/alertmanager.yml"
amtool check-config "$am_dir/alertmanager.yml"
route_test() { # expected receiver, labels...
  local expected="$1"
  shift
  amtool config routes test --config.file="$am_dir/alertmanager.yml" --verify.receivers="$expected" "$@" >/dev/null ||
    die "alerts labelled '$*' should go to '$expected'"
}
route_test email severity=critical alertname=ApiDown
route_test email severity=warning alertname=DiskAlmostFull
route_test none severity=info alertname=TranscodeFailures
rm -rf "$am_dir"
ok "alert routing: critical and warning emailed, info not"

info "grafana dashboards"
python3 - "$obs/grafana/dashboards" <<'PY'
import json, pathlib, sys
uids = set()
for path in sorted(pathlib.Path(sys.argv[1]).glob('*.json')):
    board = json.loads(path.read_text())
    ids = [panel['id'] for panel in board['panels']]
    assert len(ids) == len(set(ids)), f'{path.name}: duplicate panel ids'
    assert board['uid'] not in uids, f'{path.name}: duplicate dashboard uid'
    uids.add(board['uid'])
    print(f'  {path.name}: {len(ids)} panels')
PY

info "dev compose file (all profiles)"
# The server's runtime files live in /etc/streamhub (written by the deploy
# hook). Check a copy of the Compose file pointed at empty stand-ins, so
# Compose validates everything without touching /etc.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
sed "s#/etc/streamhub/#$work/etc/#g" deploy/dev/compose.yaml > "$work/compose.yaml"
mkdir -p "$work/etc"
grep -o "$work/etc/[A-Za-z0-9._-]*" "$work/compose.yaml" | sort -u | while read -r file; do
  touch "$file"
done
API_IMAGE=check PRIVATE_IP=127.0.0.1 docker compose -f "$work/compose.yaml" \
  --project-directory deploy/dev --profile tunnel --profile observability config --quiet
ok "observability config checks passed"
