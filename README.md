# Narenj - multi-tenant restaurant operations platform (v0.1)

A Persian/RTL SaaS for Iranian cafés and restaurants, built for **the owner who is not always on the premises**: be sure the warehouse is not quietly losing things, and have exact data on what was ordered and what was consumed.
**One workflow, built to survive a real shift:** *table order → kitchen → bill*, with every dish automatically drawing down branch stock from its recipe, and **the right people told** (storekeeper, branch manager, owner) when stock runs short or something looks like loss.
That exact consumption and order data is also the foundation for what comes next (forecasting, procurement, a full ERP): see the [roadmap](docs/ROADMAP.md), which will change with customer feedback.

| | |
|---|---|
| **Backend** | NestJS 11 (Node 24 LTS), PostgreSQL 17, row-level security |
| **Frontends** | Next.js 16 (App Router) ×3: `apps/staff` (waiter / cashier / kitchen / stock / owner), `apps/menu` (public QR menu) and `apps/admin` (platform operator panel at `/admin`) |
| **UI** | Mantine 9 (RTL, dark mode, charts), TanStack Query, Tabler icons, Vazirmatn font |
| **Infra** | Docker Compose in three flavours (demo, dev with hot reload, production), Caddy (automatic HTTPS), daily backups |
| **Docs** | everything lives in [`docs/`](docs/README.md). Start with [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md); the database design, ERD and the reasoning behind it are in [`docs/DATABASE.html`](docs/DATABASE.html) |

## Alerts and dates
* **Browser push notifications** (Web Push, VAPID): each person turns them on once on their own device (bell menu), and shortages or important events then reach it even with the app closed. Needs HTTPS in production; not tested on real phones. See [`docs/OPERATIONS.md`](docs/OPERATIONS.md) for the VAPID keys.
* **Persian (Jalali) calendar** everywhere a date is shown or picked; storage and API stay Gregorian `YYYY-MM-DD`.

## Phones first
* **Staff app = installable PWA** (Add to Home Screen): bottom tab bar, "more" drawer, bottom sheets instead of modals, card lists instead of tables, one pane at a time in the POS, sticky action bar, 44px touch targets. Desktop keeps the two-pane layout.
* **Customer QR menu** (`/m/<token>`): dark/gold, server-rendered, no UI library, search + scroll-spy chips. All diners arrive on phones, so this is the primary design target.
* **Access control = permissions, not role names.** Owner is locked and holds everything; cashier / waiter / kitchen / storekeeper are editable system roles; owners can create custom roles. See `docs/ARCHITECTURE.md`.

## The customer menu (what diners see)
Two professional templates, chosen and branded **by the owner** (no developer needed) in *ظاهر منوی مشتری*:
* **Noir** - dark, gold, list rows with thumbnails and dotted price leaders (Persian display type, ornamental dividers).
* **Ivory** - light, editorial gallery: 2-column photo cards, serif (Naskh) headings, underlined category tabs.

**Personal basket ("سبد من"):** in both designs a diner can add dishes (size, add-ons, quantity) to a memo kept on their own phone, to make ordering from the waiter easier. It cannot place an order or pay, and nothing is sent anywhere. The dish sheet slides up smoothly, can be dragged down, and closes smoothly (tap outside, X, Escape or swipe). The owner's branding screen has a **live phone preview**: every change shows instantly, and is saved only with "save".

Owner controls: template, **accent colour** (any colour; text contrast is auto-corrected to stay readable), **logo**, tagline, show/hide photos. Per item: **photo** and an opt-in **detail page** (long description, ingredients, allergens, calories, prep time, portion, tags) - items with details open as a bottom sheet (deep-linkable, back button closes it).
Photos are **cropped in the browser** at the recommended ratio (dish 4:3 → 1200×900; logo 1:1 → 512×512; pinch/drag/zoom, EXIF-aware), **compressed to WebP** (≤ ~320 KB), re-validated on the server by content (no SVG), stored per tenant.
Full page customisation is the next phase (ROADMAP). Demo links (after `./scripts/start.sh`):
`http://localhost:8080/m/narenj-valiasr-demo-menu` (Noir) · `http://localhost:8080/m/aram-markazi-demo-menu-01` (Ivory, another tenant).
*The demo food pictures are real photographs from Wikimedia Commons under free licences (author, licence and source of each one in `apps/api/src/cli/seed-assets/CREDITS.md`; several licences require attribution). A few are approximations (the yoghurt-and-cucumber plate is tzatziki, the lemonade is pink). Real restaurants upload their own.*

## Warehouse, recipes and per-material reports (all per tenant, all optional)
* **Each tenant defines its own warehouse**: materials with a unit (g, ml, pieces) and a par level. Only what the owner adds is tracked. Archive instead of delete; a material still used by a recipe cannot be archived, and its unit is locked after the first movement.
* **Recipes decide what is tracked**: define a recipe for an item and every sale draws stock down automatically (exactly once, returned exactly on cancel); define none and only the price is handled.
* **Sizes** (small / medium / large) carry a *price difference* from the item price and, for stock, **per-material adjustments**, not one multiplier: a large latte uses +120 ml of milk and the same 18 g of coffee. A global factor still exists for the case where everything really scales together (a jug = 3 glasses).
* **Add-ons** (extra shot, special sauce) have their own price, max quantity and optional stock recipe.
* **Every material has its own report** (`/stock/<id>`): consumed / received / wasted / count corrections for 7, 30 or 90 days, average daily use and days of cover, a daily chart, consumption **by method** (base recipe vs size vs add-on) and **by item and size**, and the **orders that moved it**, down to order number, item, size and add-ons. A cancelled line nets to zero everywhere. The ledger row keeps a snapshot of what caused it, so reports stay readable after the menu is edited.
* Cashier flow: items without options add with one tap; items with options open a sheet (size, add-ons, note) with a live price. The **server re-prices everything** and snapshots it into the order line, so later menu edits never change an existing bill.
* Long lists (order history, stock ledger, tenants in the operator panel) page with a keyset cursor and have search and filters, so the browser never loads everything.

## Run it (one command)

Requires Docker with Compose v2.

```bash
./scripts/start.sh
```

**What you need:** Docker with Compose v2 and free ports **8080** (and 8443). Nothing else: no Node, no database. The first run downloads and builds everything (several minutes; later runs take about 30 seconds). Verified on a fresh clone of this repository: `./scripts/start.sh` brought the stack up and all browser tests passed against it.
To start again from clean demo data: `docker compose down -v && ./scripts/start.sh`. To stop: `docker compose down`.

It creates `.env` with random database passwords on first run, builds everything, runs migrations, seeds the demo restaurants and starts the stack.
Open **http://localhost:8080**.

### Demo accounts (password for all: `narenj-demo`, set by `DEMO_PASSWORD`)

The login screen lists them only while `DEMO_HINTS=true` (the demo compose default). Set `DEMO_HINTS=false` and `PLATFORM_ADMIN_PASSWORD` on any real deployment.

| Username | Role | Restaurant / branch | What to try |
|---|---|---|---|
| `owner` | owner | رستوران نارنج - both branches | **staff management**, menu & recipes, prices, reports, **all-branches overview**, **alert rules**, **item attributes**, audit log, branch switcher |
| `manager` / `manager2` | **branch manager** (one branch only) | نارنج - ولیعصر / سعادت‌آباد | runs one branch: orders, kitchen, stock, reports, **staff of that branch only**; sees nothing of the other branch or of restaurant-wide settings |
| `dual` | **cashier + storekeeper** (two roles, one person) | نارنج - ولیعصر | gets both sets of screens; permissions are the union |
| `partner` | **one person in two restaurants** | branch manager at نارنج (سعادت‌آباد), owner of **کافه آرام** | switch restaurant from the account menu: a different role and different data each time |
| `cashier` / `cashier_b` | cashier (two people, own accounts) | نارنج - ولیعصر | create tables, add items, discount ≤10%, close bill; **"my sales"** shows only their own closed orders; open tables and availability are shared |
| `waiter` / `waiter_b` | waiter (floor staff, phone-first) | نارنج - ولیعصر | take table orders with optional guest name + mobile; **sees every open tab** (follow-up) but **no history**; cannot close, discount, or see stock/reports/phone-less kitchen view |
| `kitchen` | kitchen | نارنج - ولیعصر | live ticket board, start/ready, "sold out" |
| `stock` | storekeeper | نارنج - both branches | receipts, waste, stock counts, ledger; a count far from the system's number alerts the owner and the branch managers (bell, live) |
| `cashier2`, `kitchen2` | | نارنج - سعادت‌آباد | second branch (prices +8%, tiramisu sold out) |
| `admin` / `support` (at **/admin**) | platform operator | - (separate identity space, not a restaurant user) | `admin`: list/create/suspend tenants, manage admin accounts; `support`: read-only tenant list |
| `partner` | owner of **کافه آرام** + member of Narenj | the same person in two tenants: switch from the account menu; in Aram you see none of Narenj's data | prove isolation: you see none of the above |

The seed creates 21 days of history (~1,000 closed orders, ledger, weekly receipts, waste, a few price-checked discounts) plus **three live tables** at the Valiasr branch so the kitchen board is alive on first load.
**Alerts and bell:** every person has an inbox (the bell). A shortage, a count that disagrees with the system, a big discount, an unmatched cash drawer... reach the people the owner chose (settings: *اعلان‌ها*), live, and optionally a chat bot / webhook.
Public QR menu: log in as `owner` → *منو و دستور پخت* → *QR منوی شعبه*.

### Three ways to run it

| | For | Command |
|---|---|---|
| **Demo** | looking around, with demo data | `./scripts/start.sh` -> http://localhost:8080 |
| **Development** | hot reload: Next.js reloads the browser, the API restarts on save, contracts rebuild on save | `docker compose -f compose.dev.yml up --build` -> http://localhost:8080 (also :3000 staff, :3003 admin, :3002 menu, :3001 api, :5432 postgres). Own database volume; reset with `down -v` |
| **Production** | a real server | `./scripts/prod.sh init`, edit `.env.production`, `./scripts/prod.sh up` |

Production is a separate file (`compose.prod.yml`) on purpose. Unsafe settings are fixed there rather than read from the environment (`APP_ENV=production`, secure cookies, no demo data, no login hints). The database publishes no port and sits on an internal network, only Caddy listens (80/443), containers have memory limits, healthchecks, read-only filesystems and rotated logs, and data lives in named volumes (`narenj_prod_pgdata`, `narenj_prod_media`, `narenj_prod_backups`, `narenj_prod_caddy_data`) that survive `down` and rebuilds. Photos are files on the media volume, not database rows (behind a small `MediaStore` port, so MinIO/S3 can replace the directory later: see `docs/ARCHITECTURE.md`). A backup container writes a compressed dump, the roles and a photos archive every 24 h and keeps 14 days. The first start creates one platform operator (`admin`) from `PLATFORM_ADMIN_PASSWORD`; everything else is done from `/admin`.

```bash
./scripts/prod.sh backup               # dump now
./scripts/prod.sh list                 # available dumps
./scripts/prod.sh restore <file>       # file name must match narenj-YYYYMMDD-HHMMSS.dump; uses the roles file of the same run; asks you to type RESTORE
./scripts/prod.sh status               # containers + age of the newest backup (nothing sends an alert if backups stop)
./scripts/prod.sh logs api | update | down
```

Backups live on the same server: copy them off it yourself. Restore has been rehearsed twice on a local production stack (create a tenant, restore an earlier dump, tenant gone, operator login intact); test output of the suites is kept in `docs/evidence/`. Do not change `POSTGRES_PASSWORD` after the first start, Postgres will no longer let the app in.

Type-check everything from a fresh clone: `npm ci && npm run typecheck` (it builds `packages/contracts` first; the apps import it).

Without Docker: `npm install`, start any Postgres 17, export `DATABASE_URL`, `MIGRATE_DATABASE_URL`, `APP_DB_PASSWORD`, then `npm run build:contracts && npm run migrate && npm run seed && npm run dev:api` (and `dev:staff`, `dev:menu`, `dev:admin`).

### Tests

For the browser tests you also need Node 24 on the host: `npm ci`, then `npx playwright install chromium` once (the API tests need only Docker).

```bash
npm run test:docker      # starts a throwaway Postgres, runs the API suite, removes it
npm run test:e2e         # real-browser end-to-end against the running stack (./scripts/start.sh first;
                         # login is rate-limited to 10/min/IP on purpose; the suite signs in many times, so start the demo with
                         # LOGIN_RATE_LIMIT=1000 ./scripts/start.sh  (demo/test stacks only; production compose never passes it))
```

API: 185 tests (27 suites), plus 39 browser E2E scenarios (Playwright, `npm run test:e2e`): full-shift workflow, concurrency, tenant isolation (API *and* database level), roles, per-tenant policies + outbox, per-size stock consumption, per-material reports, keyset paging, and **executable architecture rules** (module boundaries, table ownership).
See [`docs/ACCEPTANCE_TEST_PLAN.md`](docs/ACCEPTANCE_TEST_PLAN.md) for what is and is not covered.

**Capacity (k6): re-measured on the current build for the 2 vCPU size only: about 100 cafés stay healthy and 125 break the latency SLO (≈20% lower than before the identity v2 migration, WebSocket and alert hooks); the 4 and 7 vCPU figures below are the older ones, assume ~20% less (see CAPACITY.md).** Older measurement: about 60 mixed cafés/restaurants per provisioned vCPU at evening peak before the latency SLO breaks (2 vCPU ≈ 125, 4 vCPU ≈ 250, 7 vCPU ≈ 400); recommended operating ceiling ≈ 40 per vCPU. Model, three bugs the test found and fixed, breaking points and how to re-run: [`docs/CAPACITY.md`](docs/CAPACITY.md) (`loadtest/`).

## Architecture

```
            Caddy :80/:443  (TLS, security headers)
   ┌───────────┼──────────────────────┬────────────────────────┐
 /api/*       /m/*                    /admin*                  /*
   │           │                      │                        │
 NestJS API   Next.js "menu"          Next.js "admin"          Next.js "staff"
 :3001        :3002 (public, SSR)     :3003 (operator panel)   :3000 (client app, live over WebSocket)
   │
 PostgreSQL ── RLS on every tenant table, app connects as a non-owner role
```

```
apps/api/src
  platform/       shared kernel: config, database, tenancy (tx interceptor), security, http (errors/zod), audit, outbox, tenant settings
  modules/        one folder per bounded context; each exposes only index.ts (module + port)
    identity/     accounts (global login), memberships, role assignments, sessions, global fail-closed auth guard
    catalog/      menu, categories, branch prices/availability            → CatalogPort
    inventory/    ingredients, recipes, append-only stock ledger          → InventoryPort
    ordering/     orders, lines, kitchen, discount, close/cancel          (uses the two ports above)
    reporting/    read model: sales summary, day close, all-branches overview, audit trail
    notifications/ alert rules, recipients, inboxes, outgoing webhooks      → NotifyPort
    platform-admin/ operator panel API (separate identity space)
    public-menu/  QR menu (unauthenticated, read-only)
  cli/            migrate, seed (demo), bootstrap (first platform operator in production)
apps/api/migrations     forward-only SQL, one file per context, one Postgres schema per context
apps/staff, apps/menu, apps/admin   Next.js apps
packages/contracts      shared types + Persian labels + Toman/Jalali formatting
infra/                  Dockerfiles (prod, dev), Caddyfile (demo), Caddyfile.prod
compose*.yml            dev and prod stacks (docker-compose.yml is the demo stack)
docs/                   ARCHITECTURE, SCOPE, DECISIONS, AI_USAGE, HANDOVER (for the owner), OPERATIONS (for the host), ROADMAP, …
```

Why it is shaped this way and how to split a module into a microservice later: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

### The three decisions that matter

1. **Tenant isolation is enforced by the database, not by `WHERE tenant_id = …`.** Every tenant table has an RLS policy keyed on `app.tenant_id`, set per transaction from the authenticated session. The app role is not the table owner and has no `BYPASSRLS`, so a forgotten filter returns *nothing*. Composite foreign keys `(tenant_id, id)` stop cross-tenant references; the ledger and audit log are append-only at the privilege level. The only cross-tenant reads (login lookup, QR menu) are three audited `SECURITY DEFINER` functions. Tests prove it from both sides: through the HTTP API with guessed real ids, and with raw SQL as the app role - including a test that *discovers* every table with a `tenant_id` from the catalog and fails if one lacks RLS. **Threat model, stated plainly:** this protects against a forgotten filter or a code bug. An attacker who can run arbitrary SQL on the application's connection (SQL injection) could change `app.tenant_id` themselves (DECISIONS R-7); the mitigation is parameterised queries everywhere, no dynamic SQL from input, and Zod validation at the boundary - not RLS alone.
2. **Concurrency by design, not by locking the world.** The order is split so people touch different rows: each line has its own status/version (kitchen ↔ waiter never collide); the order row carries only cashier-level state with an optimistic `version`. Sending a line is a row-locked state transition, and consumption is inserted under a unique index `(order_item_id, ingredient_id, kind)` → exactly once even under retries/double taps. Closing a bill must quote the total the cashier saw (`expectedTotal`) and takes the order lock, so an item added in the same instant makes the close fail loudly instead of billing the wrong amount.
3. **No AI in the system in this phase, on purpose.** The value here is correctness, which has to be deterministic, and the places where a model would help (order forecasting, purchase suggestions) need real data that does not exist yet. A quick order-text helper was built first and then removed completely (module, API route, permission, usage table, config keys), so there is no key to set and no external service. The reasoning and where AI fits later: [`docs/AI_USAGE.md`](docs/AI_USAGE.md).

Money is **integer Toman** end to end; quantities are base-unit decimals; times are `timestamptz` shown in Jalali/Asia-Tehran.

## Configuration

All config is environment variables (`.env.example` for demo, `.env.production.example` for production); nothing secret is committed. No AI provider key is needed.

## Deploying with HTTPS

Point a DNS name at the server, run `./scripts/prod.sh init`, set `SITE_ADDRESS` (your domain) and a strong `PLATFORM_ADMIN_PASSWORD` (12+ characters) in `.env.production`, then `./scripts/prod.sh up`. Caddy obtains and renews the certificate. `up` refuses to run while any of the required values is empty or still the example.

**Status:** not deployed to a public URL by the author (no server or domain was available during the build). The production stack has been brought up and exercised locally (operator bootstrap, no demo data, no published database port, backup and restore); it has not run on a public host.

## Production checklist

`APP_ENV=production` also makes the API refuse to boot unless these hold (`apps/api/src/platform/config/config.ts`, tested). `compose.prod.yml` already pins the first three:

- `COOKIE_SECURE=true` and a real domain in `SITE_ADDRESS`
- `DEMO_HINTS=false` and `SEED_DEMO=false`
- no demo accounts: the production stack never seeds demo data
- `PLATFORM_ADMIN_PASSWORD` of at least 12 characters, set before the first run
- strong, unique database passwords (generated by `./scripts/prod.sh init`)
- an off-server copy of the backups, which this repository cannot do for you
