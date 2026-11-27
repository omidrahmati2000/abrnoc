# First run, before the three fixes (uniform "medium restaurant" model, API 1 vCPU + DB 1 vCPU)

Raw k6 logs of this early run were **not preserved** (superseded folder deleted while curating results); the numbers below were
copied from the console summaries at the time. They are evidence of the *shape* of the problem, not reproducible artifacts.
(Model: `loadtest/restaurants.js`, one cashier + one kitchen + two floor devices per restaurant, 60 orders/hour.)

| restaurants | req/s | read p95 | write p95 | DB CPU avg/max (of 100) |
|---|---|---|---|---|
| 25 | 25 | 42 ms | 39 ms | 23 / 45 |
| 50 | 47 | 1780 ms | 2080 ms | 65 / 104 |
| 100 | 56 | 10080 ms | 10490 ms | 85 / 104 |

Per-statement profile at ~40 restaurants (pg_stat_statements): `auth_session` 61 % of DB time (10.8 ms mean), `public_menu` 25 % (97 ms mean), stock-balance check 5 %.
After fixes (migrations 016, 017 + menu micro-cache), the same server holds ≥ 125 mixed restaurants within the SLO (see ../../docs/CAPACITY.md).
