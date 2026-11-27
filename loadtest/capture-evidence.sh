#!/usr/bin/env bash
# Re-captures the single-endpoint and single-tenant figures quoted in docs/CAPACITY.md (sections 6 and 8) into loadtest/results/single/.
#   ./loadtest/capture-evidence.sh        (about 12 minutes; needs the stack built: docker compose build)
set -uo pipefail
cd "$(dirname "$0")/.."
OUT=loadtest/results/single; mkdir -p $OUT
up() { export API_CPUS=$1 DB_CPUS=$2 MENU_CACHE_TTL_MS=${4:-10000}
  docker compose -f docker-compose.yml -f docker-compose.load.yml up -d --force-recreate --scale api=$3 db api >/dev/null 2>&1; sleep 12
  docker compose exec -T api node dist/cli/seed-load.js 2 >/dev/null
  BASES=$(docker ps --format '{{.Names}} {{.Ports}}' | grep 'narenj-api-' | sed -E 's/.*0\.0\.0\.0:([0-9]+)->.*/http:\/\/localhost:\1/' | sort | paste -sd, -)
  for b in ${BASES//,/ }; do curl -sf $b/api/public/health >/dev/null || { echo "UNHEALTHY $b"; exit 1; }; done; }
# 1) public menu, API 1 vCPU + DB 1 vCPU: uncached (TTL 0) vs cached (TTL 10 s)
up 1 1 1 0
{ echo "## public menu, UNCACHED (MENU_CACHE_TTL_MS=0), api 1 vCPU + db 1 vCPU, offered 150/s"; PUBLIC=1 ./loadtest/probe.sh "/api/public/menu/narenj-valiasr-demo-menu" x 150; } > $OUT/public-menu-uncached.txt 2>&1
up 1 1 1 10000
{ for r in 600 1500; do echo "## public menu, CACHED (TTL 10 s), api 1 vCPU + db 1 vCPU, offered $r/s"; PUBLIC=1 ./loadtest/probe.sh "/api/public/menu/narenj-valiasr-demo-menu" x $r; done; } > $OUT/public-menu-cached.txt 2>&1
# 2) one busy tenant: small ledger (lt1) vs 2.38 M-row ledger (lt2), api 3 x 1 vCPU + db 4 vCPU
up 1 4 3 10000
docker compose exec -T db psql -U postgres -d narenj <<'SQL' >/dev/null
SELECT id AS t FROM identity.tenants WHERE slug = 'lt2' \gset
ALTER TABLE inventory.stock_movements DISABLE TRIGGER apply_movement;
INSERT INTO inventory.stock_movements (tenant_id, branch_id, ingredient_id, qty_delta, kind, reason, user_id, created_at)
SELECT m.tenant_id, m.branch_id, m.ingredient_id, ((random()*2)::numeric(14,3)) * CASE WHEN random() < 0.5 THEN -1 ELSE 1 END + 0.001, 'adjustment', 'aged ledger', m.user_id, now() - (g || ' minutes')::interval
FROM (SELECT DISTINCT ON (ingredient_id) * FROM inventory.stock_movements WHERE tenant_id = :'t') m, generate_series(1, 70000) g;
ALTER TABLE inventory.stock_movements ENABLE TRIGGER apply_movement;
UPDATE inventory.stock_balances b SET balance = s.s, last_at = s.l FROM (SELECT branch_id, ingredient_id, sum(qty_delta) s, max(created_at) l FROM inventory.stock_movements WHERE tenant_id = :'t' GROUP BY 1, 2) s WHERE b.branch_id = s.branch_id AND b.ingredient_id = s.ingredient_id;
ANALYZE inventory.stock_movements;
SQL
{ docker compose exec -T db psql -U postgres -d narenj -At -c "select 'lt2 ledger rows: ' || count(*) from inventory.stock_movements where tenant_id=(select id from identity.tenants where slug='lt2')"
  for T in lt1_ lt2_; do for V in 1 5 10 20; do echo "## tenant $T, $V concurrent cashiers"
    docker run --rm --network host -v $PWD/loadtest:/t -e TENANT=$T -e VUS=$V -e HOLD=30s -e BASES=$BASES ghcr.io/grafana/k6 run --quiet /t/hot-tenant.js 2>&1 | grep -E "orders_closed|order_cycle_ms|send failed" | tr -s ' '; done; done; } > $OUT/hot-tenant.txt 2>&1
echo "captured in $OUT"
