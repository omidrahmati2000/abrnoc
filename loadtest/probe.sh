#!/usr/bin/env bash
# ./loadtest/probe.sh <path> <user> <rate/s>   -> latency + CPU (% of one core) of api and db for ONE request type
cd "$(dirname "$0")/.."
BASE=${BASE:-http://localhost:$(docker ps --format '{{.Names}} {{.Ports}}' | grep 'narenj-api-1' | sed -E 's/.*0\.0\.0\.0:([0-9]+)->.*/\1/')}
( for i in 1 2 3 4; do docker stats --no-stream --format "{{.Name}} {{.CPUPerc}}" narenj-api-1 narenj-db-1; sleep 4; done > /tmp/probe.txt ) &
docker run --rm --network host -v $PWD/loadtest:/t -e BASE=$BASE -e EP="$1" -e USER="$2" -e RATE="$3" ${PUBLIC:+-e PUBLIC=1} ghcr.io/grafana/k6 run --quiet /t/endpoint.js 2>&1 | grep -E "http_req_duration\.\.|http_reqs|ok" | tr -s ' ' | head -3; wait
awk '{gsub("%","",$2); if($1=="narenj-api-1"){a+=$2;na++} else {d+=$2;nd++}} END{printf "  CPU(%% of 1 core) api %.0f  db %.0f\n",a/na,d/nd}' /tmp/probe.txt
