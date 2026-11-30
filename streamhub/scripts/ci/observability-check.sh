#!/usr/bin/env bash
# CI stage "Observability config" (ADR-052): what the dev server's monitoring
# runs, checked before it ships.
#  - promtool: the Prometheus config, the alert and recording rules, and the
#    rule unit tests (alerts fire when they should, and not before);
#  - the Grafana dashboards are valid JSON with unique panel ids;
#  - the dev Compose file is valid with every profile on.
# shellcheck source=../lib/common.sh
source "$(dirname "$0")/../lib/common.sh"
require_cmd promtool
require_cmd python3
require_cmd docker

obs=deploy/dev/observability

info "prometheus config and rules"
promtool check config "$obs/prometheus/prometheus.yml"
info "alert rule tests"
promtool test rules "$obs/prometheus/tests/"*.yml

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
API_IMAGE=check PRIVATE_IP=127.0.0.1 docker compose -f deploy/dev/compose.yaml \
  --profile tunnel --profile observability config --quiet --no-env-resolution
ok "observability config checks passed"
