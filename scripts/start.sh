#!/usr/bin/env bash
# One command to run everything: ./scripts/start.sh
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 16)/; s/^APP_DB_PASSWORD=.*/APP_DB_PASSWORD=$(openssl rand -hex 16)/" .env
  echo "created .env with random database passwords"
fi
docker compose up --build -d
echo
echo "Staff app:  http://localhost:${HTTP_PORT:-8080}"
echo "Demo logins: see README (password is DEMO_PASSWORD from .env, default narenj-demo)"
