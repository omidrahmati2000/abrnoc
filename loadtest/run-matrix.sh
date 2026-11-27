#!/usr/bin/env bash
# Capacity matrix: for each server size (API instances x CPU, DB CPUs) run the tiered-market model at increasing venue counts.
#   ./loadtest/run-matrix.sh                      (about 55 minutes on a 12-thread workstation)
# Each config: label|api instances|api cpus each|db cpus|venue counts
set -uo pipefail
cd "$(dirname "$0")/.."
# defaults = exactly the steps published in docs/CAPACITY.md section 5 (about 55 minutes)
CONFIGS=${CONFIGS:-"final-api1-db1|1|1|1|75 100 125 150 175
final-api2-db2|2|1|2|150 200 225 250 275
final-api3-db4|3|1|4|300 350 400 450"}
while IFS='|' read -r LABEL N_API API_CPUS DB_CPUS STEPS; do
  [ -z "$LABEL" ] && continue
  export API_CPUS DB_CPUS
  docker compose -f docker-compose.yml -f docker-compose.load.yml up -d --force-recreate --scale api=$N_API db api >/dev/null 2>&1
  sleep 10
  BASES=$(docker ps --format '{{.Names}} {{.Ports}}' | grep 'narenj-api-' | sed -E 's/.*0\.0\.0\.0:([0-9]+)->.*/http:\/\/localhost:\1/' | sort | paste -sd, -)
  echo "== $LABEL  api x$N_API @${API_CPUS}cpu, db ${DB_CPUS}cpu, bases=$BASES"
  for b in ${BASES//,/ }; do curl -sf $b/api/public/health >/dev/null || { echo "UNHEALTHY $b"; exit 1; }; done
  BASES=$BASES SCRIPT=restaurants-mix.js LABEL=mix-$LABEL ./loadtest/run-steps.sh "$STEPS"
done <<< "$CONFIGS"
