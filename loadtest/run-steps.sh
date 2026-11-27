#!/usr/bin/env bash
# Stepped load: for each restaurant count R, run the k6 model, save the summary and the CPU/RAM of api+db containers.
#   ./loadtest/run-steps.sh "25 50 100 200"     (results in loadtest/results/<label>/)
set -uo pipefail
cd "$(dirname "$0")/.."
# BASES=http://localhost:3001,http://localhost:3002 for several API instances
STEPS=${1:-"25 50 100 200"}; LABEL=${LABEL:-baseline}; HOLD=${HOLD:-150s}
OUT=loadtest/results/$LABEL; mkdir -p $OUT
for R in $STEPS; do
  rm -f $OUT/stats-$R.txt $OUT/log-$R.txt          # never mix samples of an earlier run into this one
  ( while true; do docker stats --no-stream --format "{{.Name}} {{.CPUPerc}} {{.MemUsage}}" $(docker ps --format '{{.Names}}' | grep -E 'narenj-(api|db)-') >> $OUT/stats-$R.txt; sleep 4; done ) &
  SAMPLER=$!
  docker run --rm --network host -v $PWD/loadtest:/t -e R=$R -e N=$R -e HOLD=$HOLD ${BASES:+-e BASES=$BASES} ghcr.io/grafana/k6 run --quiet /t/${SCRIPT:-restaurants.js} > $OUT/log-$R.txt 2>&1
  kill $SAMPLER 2>/dev/null; wait $SAMPLER 2>/dev/null
  echo "R=$R done: $(grep -E 'http_reqs' $OUT/log-$R.txt | head -1)"
  sleep 15
done
