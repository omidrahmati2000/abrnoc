#!/usr/bin/env bash
# Production helper.   ./scripts/prod.sh init | up | down | logs [service] | status | check | offsite | backup | list | restore <file> | media-gc | update
# Uses compose.prod.yml and .env.production. Data volumes (narenj_prod_pgdata, narenj_prod_media, narenj_prod_backups, narenj_prod_caddy_data) survive every command except `docker volume rm`.
set -euo pipefail
cd "$(dirname "$0")/.."
C=(docker compose -f compose.prod.yml --env-file .env.production)
need_env() { [ -f .env.production ] || { echo "no .env.production: run ./scripts/prod.sh init first" >&2; exit 1; }; }
val() { grep -E "^$1=" .env.production | head -1 | cut -d= -f2-; }

case "${1:-}" in
  init)
    [ -f .env.production ] && { echo ".env.production already exists, not touching it"; exit 0; }
    cp .env.production.example .env.production
    sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/; s/^APP_DB_PASSWORD=.*/APP_DB_PASSWORD=$(openssl rand -hex 24)/" .env.production
    chmod 600 .env.production
    echo "created .env.production (database passwords generated)."
    echo "Now edit it: set SITE_ADDRESS to your domain and choose PLATFORM_ADMIN_PASSWORD (12+ characters), then run: ./scripts/prod.sh up"
    ;;
  up)
    need_env
    for k in SITE_ADDRESS POSTGRES_PASSWORD APP_DB_PASSWORD PLATFORM_ADMIN_PASSWORD; do
      [ -n "$(val $k)" ] || { echo "$k is empty in .env.production" >&2; exit 1; }
    done
    [ "$(val SITE_ADDRESS)" != "cafe.example.ir" ] || { echo "SITE_ADDRESS is still the example value" >&2; exit 1; }
    [ "$(printf %s "$(val PLATFORM_ADMIN_PASSWORD)" | wc -c)" -ge 12 ] || { echo "PLATFORM_ADMIN_PASSWORD must be at least 12 characters" >&2; exit 1; }
    "${C[@]}" up -d --build
    "${C[@]}" ps
    ;;
  down)    need_env; "${C[@]}" down ;;                   # keeps all volumes
  logs)    need_env; shift; "${C[@]}" logs -f --tail=200 "$@" ;;
  status)
    need_env
    "${C[@]}" ps
    "${C[@]}" exec -T backup sh -c 'f=$(ls -1t /backups/narenj-*.dump 2>/dev/null | head -1); if [ -n "$f" ]; then echo "newest backup: $(basename $f), $(( ( $(date +%s) - $(stat -c %Y $f) ) / 3600 )) hours old"; else echo "NO BACKUP YET"; fi'
    ;;
  update)  need_env; "${C[@]}" up -d --build ;;          # rebuilds images; migrations run before the new API starts
  backup)
    need_env
    "${C[@]}" exec -T backup sh -c 'ts=$(date +%Y%m%d-%H%M%S); pg_dump -h db -U postgres -d narenj -Fc -f /backups/narenj-$ts.dump && pg_dumpall -h db -U postgres --globals-only -f /backups/globals-$ts.sql && tar -czf /backups/media-$ts.tar.gz -C /media-data . && echo "wrote /backups/narenj-$ts.dump (+ globals and media-$ts.tar.gz)"'
    echo "copy it off this server:  docker cp \$(${C[*]} ps -q backup):/backups ./backups-copy"
    ;;
  restore)
    need_env
    f="${2:-}"
    # strict file-name pattern: the name ends up inside a shell command in the backup container, so nothing else is accepted
    [[ "$f" =~ ^narenj-([0-9]{8}-[0-9]{6})\.dump$ ]] || { echo "usage: ./scripts/prod.sh restore narenj-YYYYMMDD-HHMMSS.dump   (see: ./scripts/prod.sh list)" >&2; exit 1; }
    ts="${BASH_REMATCH[1]}"          # the roles file (globals-<same timestamp>.sql) was written together with this dump
    echo "This REPLACES the whole production database with $f. Type the word RESTORE to continue:"; read -r ok; [ "$ok" = RESTORE ] || { echo "cancelled"; exit 1; }
    "${C[@]}" exec -T backup sh -c "test -f /backups/$f && test -f /backups/globals-$ts.sql && test -f /backups/media-$ts.tar.gz" || { echo "the dump, its matching globals-$ts.sql or its media-$ts.tar.gz is missing" >&2; exit 1; }
    "${C[@]}" stop api staff admin menu
    "${C[@]}" exec -T backup sh -c "psql -h db -U postgres -d postgres -q -f /backups/globals-$ts.sql >/dev/null 2>&1 || true; psql -h db -U postgres -d postgres -c 'DROP DATABASE IF EXISTS narenj WITH (FORCE)' -c 'CREATE DATABASE narenj'; pg_restore -h db -U postgres -d narenj --no-owner /backups/$f"
    # photos: the archive is extracted by a throw-away api container (the media volume is mounted read-only in the backup container)
    "${C[@]}" run --rm --no-deps -T -v narenj_prod_backups:/backups:ro --entrypoint sh migrate -c "find /data/media -mindepth 1 -delete && tar -xzf /backups/media-$ts.tar.gz -C /data/media"
    "${C[@]}" up -d
    echo "restored from $f (database and photos)"
    ;;
  check)
    # Run this from the HOST every 30 minutes (cron). The backup container cannot reach the internet (internal network), so the alert is sent from here.
    need_env
    msg=""
    out=$("${C[@]}" exec -T backup sh -c 'f=$(ls -1t /backups/narenj-*.dump 2>/dev/null | head -1); if [ -z "$f" ]; then echo NONE; else echo $(( ( $(date +%s) - $(stat -c %Y $f) ) / 3600 )); fi' 2>/dev/null) || out=DOWN
    case "$out" in
      DOWN) msg="the backup container is not running" ;;
      NONE) msg="no backup exists yet" ;;
      *) [ "$out" -le 26 ] || msg="the newest backup is $out hours old (should be under 26)" ;;
    esac
    # the API is checked on every run, so a backup problem can never hide an outage (or the other way round)
    "${C[@]}" exec -T api wget -qO- http://127.0.0.1:3001/api/public/health >/dev/null 2>&1 || msg="${msg:+$msg; }the API health check failed"
    if [ -n "$msg" ]; then
      echo "PROBLEM: $msg" >&2
      url=$(val ALERT_WEBHOOK_URL)
      [ -z "$url" ] || curl -fsS -m 15 -X POST -H 'content-type: application/json' -d "{\"text\":\"narenj ($(val SITE_ADDRESS)): $msg\"}" "$url" >/dev/null || echo "could not reach ALERT_WEBHOOK_URL" >&2
      exit 1
    fi
    echo "ok"
    ;;
  offsite)
    # Copies the backups (database dumps, roles, photo archives) off this server. OFFSITE_TARGET is anything rsync understands: user@host:/path or a mounted disk.
    need_env
    t=$(val OFFSITE_TARGET)
    [ -n "$t" ] || { echo "OFFSITE_TARGET is empty in .env.production (example: backup@other-server:/srv/narenj-backups)" >&2; exit 1; }
    command -v rsync >/dev/null || { echo "rsync is not installed on this host" >&2; exit 1; }
    tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
    docker cp "$("${C[@]}" ps -q backup):/backups/." "$tmp"/
    rsync -a "$tmp"/ "$t"/          # never deletes on the other side: it keeps more history than this server does
    echo "copied $(ls "$tmp" | wc -l) files to $t"
    ;;
  list)
    need_env
    "${C[@]}" exec -T backup sh -c 'ls -1t /backups/narenj-*.dump 2>/dev/null | head -30 | xargs -r -n1 basename'
    ;;
  media-gc)  need_env; "${C[@]}" run --rm --no-deps migrate node dist/cli/media-gc.js ;;   # remove stored photo files no row refers to (also runs on every deploy)
  *) echo "usage: $0 init | up | down | logs [service] | status | check | offsite | backup | list | restore <file> | media-gc | update" >&2; exit 1 ;;
esac
