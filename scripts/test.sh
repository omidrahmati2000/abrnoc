#!/usr/bin/env bash
# Runs the API test-suite against a throwaway Postgres container (RLS must be tested on a real database).
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=narenj-test-pg; PORT=${TEST_PG_PORT:-55433}
docker rm -f $NAME >/dev/null 2>&1 || true
docker run -d --name $NAME -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=narenj -p $PORT:5432 postgres:17-alpine >/dev/null
trap 'docker rm -f $NAME >/dev/null 2>&1' EXIT
until docker exec $NAME pg_isready -U postgres -d narenj >/dev/null 2>&1; do sleep 1; done
sleep 2
export DATABASE_URL=postgres://app_user:apppw@localhost:$PORT/narenj MIGRATE_DATABASE_URL=postgres://postgres:dev@localhost:$PORT/narenj APP_DB_PASSWORD=apppw LOG_LEVEL=silent
npm test -w apps/api -- "$@"
