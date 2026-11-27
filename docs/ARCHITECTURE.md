# Architecture - modular monolith, multi-tenant, ready to split

## Shape

One deployable API (NestJS) made of **bounded-context modules**, one PostgreSQL database with **one schema per context**, tenant isolation enforced by **Row-Level Security**. Three Next.js apps (staff, public menu, operator panel) and a shared `contracts` package sit on top.

```
                         ┌──────────────────────── platform (shared kernel) ───────────────────────┐
                         │ config · database · tenancy (tx interceptor, Cx) · security · http ·    │
                         │ audit · outbox · tenant settings · media store (port)                   │
                         └──────────────────────────────────────────────────────────────────────────┘
   identity ──────────────── accounts, memberships, role assignments, tenants, branches, sessions, auth guard (schema identity)
   catalog   ◄── CatalogPort   menu, categories, branch overrides, public menu   (schema catalog)
   inventory ◄── InventoryPort ingredients, recipes, stock ledger                (schema inventory)
   ordering  ──► CatalogPort, InventoryPort   orders, lines, kitchen, bill      (schema ordering)
   notifications ◄── NotifyPort  alert rules, recipients, inboxes, outgoing webhooks (schema notify)
   platform-admin  operator panel API, separate identity space (schema platform, SECURITY DEFINER functions only)
   reporting     read model over ordering + audit (first to move to events)
   public-menu   unauthenticated QR menu (SECURITY DEFINER function)
```

Allowed dependency directions (enforced by `test/architecture.spec.ts`):

* `ordering → catalog, inventory, notifications` · `inventory → catalog, notifications` · nothing else between contexts. (`notifications` depends on nothing but the platform; it is told what happened through `NotifyPort` and never reads inventory or ordering tables. It reads identity only to find people.)
* The database design, ERD per context and the reasoning behind it (and how it grows) is in [`DATABASE.html`](DATABASE.html), generated from the live schema.
* A module imports another **only through its `index.ts`** (its module + port). No reaching into services, DTOs or tables.
* `platform` never imports a context. Contexts may import `platform`.
* No context reads or writes another context's tables (SQL is scanned). `reporting` is the one declared exception: a read model.

## Access control (RBAC)
* Catalog of **permissions** (global, read-only to the app) → per-tenant **roles** → **role assignments** of a person (several roles, each at one branch or at all branches; see Identity below). Code checks permissions only: `@Permissions('order.close')` (all), `@AnyPermission(...)` (any), `@Authenticated()`; fine-grained rules inside services use `need(user, 'order.cancel.started')`.
* The global `AuthGuard` is fail-closed: a route with no declared access is refused. Effective permissions are read from the database on **every request** (so edits apply immediately; `owner` always resolves to the whole catalog).
* **No privilege escalation:** granting a permission or assigning a role requires holding every permission involved; the owner role is locked. Tested in `rbac.spec.ts`.
* Data scoping is separate from permissions: tenant (RLS), branch (the branch the request acts in: `X-Branch-Id`, or the only branch the person works at; the guard checks the person holds a role there), and *own-vs-all* history (`order.view.all`, `report.view.own`).

## Multi-tenancy (database)

| Concern | How |
|---|---|
| Isolation | `tenant_id` on every row + RLS policy `tenant_id = platform.app_tenant()`; the app role is not the owner and has no `BYPASSRLS`; no tenant set ⇒ no rows |
| Tenant context | one transaction per request; `set_config('app.tenant_id', …, true)` from the authenticated session (`platform/tenancy/tx.interceptor.ts`) |
| Cross-tenant references | impossible: composite FKs `(tenant_id, id)` inside a context; between contexts references are soft and validated through ports under RLS |
| Cross-tenant reads | exactly three `SECURITY DEFINER` functions (login lookup, session lookup, public QR menu), each returning minimal columns |
| Per-tenant configuration | `identity.tenant_settings` (policies, currency/timezone, `features` jsonb). Examples already wired: cashier discount cap, "block negative stock" |
| Hot paths (measured before migration 027, NOT re-measured since) | `auth_session` and `public_menu` are PL/pgSQL (cached plans; migration 016; `auth_session` was rewritten for role assignments and the k6 matrix was not re-run); the public menu has a 10 s in-process micro‑cache (`MENU_CACHE_TTL_MS`); stock balances are a trigger‑maintained running total `inventory.stock_balances` (migration 017) so no request ever sums the ledger. See [CAPACITY.md](CAPACITY.md) |
| Platform admin | separate identity space (`platform.admins…`, cookie `asid`, `AdminGuard`), tables not granted to `app_user`; reached only via `SECURITY DEFINER` functions returning tenant metadata; app `apps/admin` at `/admin` |
| Floor visibility | `order.view.others` (open tabs of colleagues), `order.history` (own closed/cancelled orders), `order.view.all` (everyone's history), `order.customer.view` (guest phone) are plain permissions per role; waiter = open tabs yes, history none |
| Tenant lifecycle | `tenants.status` (`active|suspended`) is honoured by login, session and the public menu |
| Auditing | `platform.audit_log` (append-only by privilege) |
| Integration | `platform.outbox_events` - domain events written in the same transaction as the change (`order.line_sent`, `order.closed`, `catalog.price_changed`, …); `published_at` for a future relay |
| Conventions | `created_at/updated_at` (trigger), `tenant_id` first in indexes, money = integer Toman, quantities = `numeric(14,3)` in the ingredient's base unit, idempotency keys as partial unique indexes |
| Migrations | forward-only, numbered per context (`001_platform_identity … 030_deliveries_self_contained`), run as the DB owner; the app role gets least-privilege grants per table (ledger/audit/orders are not deletable) |

### Item options (sizes, add-ons) across contexts
`catalog` owns the definitions (`item_variants`, `item_addons`); `inventory` owns the stock recipes (`recipe_lines`, `addon_recipe_lines`); `ordering` snapshots the chosen options into the line (`variant_name`, `addons`, `recipe_factor`, final `price_snapshot`). They meet only through ports: `CatalogPort.findSellable` returns the item with its active sizes/add-ons; `InventoryPort.consume` receives `{menuItemId, qty, recipeFactor, addons[]}`. Stock for a line is summed **per ingredient** (one ledger row per ingredient and line, so the exactly-once unique index holds even when an add-on shares an ingredient with the base recipe).

**Lock hierarchy (everywhere, enforced by tests):** order (shared for line operations, exclusive for close/cancel) → its lines (sorted by id) → ingredient advisory locks (globally sorted, all taken before any consumption). Sending many lines at once locks everything up front; this is what prevents deadlocks between tables that share ingredients (found by the end-to-end test).

### Planned contexts (not built; see ROADMAP)
`floor` (tables, per-table QR) · `online-ordering` (public cart for people outside the venue) · `loyalty/crm` (campaigns, club). Each is a new module + schema that reaches existing contexts only through ports (`CatalogPort`, a future `OrderingPort`) and subscribes to outbox events such as `order.closed`. Per-tenant switches go in `tenant_settings.features`.

### Extending for a new feature (checklist)
1. New table in the owning context's schema with `tenant_id`, RLS policy, grants, `updated_at` trigger.
2. A service + controller in that context's module; expose cross-context needs as a **method on its port**.
3. Emit an outbox event for anything another context might care about.
4. Per-restaurant behaviour ⇒ a column/flag in `tenant_settings`, not a constant.
5. `npm test` - the architecture spec and the isolation spec (which lists every tenant table) will tell you what you forgot.

## Splitting a context into its own service (playbook)

Example: **inventory** becomes a service.

1. Give it its own database (or keep the schema and move it to its own server): `inventory.*` has real FKs only to `identity.tenants/branches/users` - replicate those three tables (or call identity) and drop the FKs.
2. Replace `InventoryService implements InventoryPort` used by ordering with a thin HTTP/gRPC client implementing the same abstract class - **ordering code does not change**.
3. Or go event-driven: ordering already writes `order.line_sent` / `order.line_cancelled` to the outbox; a relay publishes them, inventory consumes (its unique index `(source_id, ingredient_id, kind)` already makes consumption idempotent). The only behaviour that must be rethought is "block on insufficient stock", which today relies on one shared transaction (see Trade-offs).
4. The API gateway/Caddy routes `/api/stock`, `/api/ingredients`, `/api/recipes`, `/api/menu/items/:id/recipe` to the new service. Auth: sessions are opaque and looked up in identity; either share the lookup or issue short-lived signed tokens at the edge.
5. Tenant context: the new service sets `app.tenant_id` the same way (the interceptor lives in `platform`, no business logic attached).

Order of likely extraction: **reporting** (pure read model) → **inventory** → catalog → ordering (the hot, transactional core; last).

## Trade-offs accepted
* **Shared transaction across contexts today.** Sending a line changes `ordering` and `inventory` atomically (which is what gives exactly-once consumption and the "block negative stock" policy). After a split that becomes eventual consistency + compensation (reversal events already exist); the policy needs a reservation step.
* **Cross-context FK to identity is hard, others soft.** Gives integrity where it is cheap and freedom where it will be needed; soft references rely on port validation (tested via the isolation suite).
* **`reporting` reads other contexts' tables.** Declared and tested as the single exception; convert to event-fed tables when volume demands.
* **Search path instead of schema-qualified SQL in code.** `app_user` has `search_path = identity, catalog, …`; table names are unique across schemas, so code stays readable. If two contexts ever need the same table name, qualify it.

## Real-time updates

Screens do not poll; the database announces and a WebSocket forwards. Triggers (`platform.rt_notify`, migration 025) call `pg_notify('narenj_rt', {t: tenant, b: branch, k: kind, id})` when orders, lines, stock movements, menu or branch prices change. NOTIFY is transactional (delivered only on COMMIT, never for a rollback) and reaches every API instance that LISTENs, so several API servers work without a broker. `RealtimeService` (`platform/realtime`) listens on one dedicated connection, and forwards `{k, id?}` to the sockets of the same tenant and, when the event has one, the same branch. The message carries no data: the screen re-reads over normal HTTP, so permissions are enforced exactly where they were. The client (`lib/realtime.ts`) debounces bursts into one re-read, reconnects with backoff, re-reads everything after a reconnect, and when the socket is down the screens fall back to their old short polling. When the LISTEN connection drops and returns, every screen is told to `resync`. Upgrade is authenticated by the session cookie with a mandatory Origin check (no Origin = refused), after a per-address handshake limit and a per-instance socket cap, both applied before any database work; sessions are re-checked each minute; at most 8 sockets per user; the client cannot send. Bulk loads (`seed`) set `narenj.quiet` for their transaction. See DECISIONS D-لحظه‌ای.

## Identity: one person, several roles, several branches, several restaurants

Three layers (migration 027):

| Table | Meaning |
|---|---|
| `identity.accounts` | the global login of ONE human (username, password hash, `must_change_password`). Not tenant-scoped; the app role cannot read it, only `SECURITY DEFINER` functions (`auth_lookup_account`, `account_memberships`, `account_set_password` ...) |
| `identity.users` | the person's **membership** in one restaurant (tenant-scoped, RLS). Every existing foreign key (orders, ledger, payments, audit) still points here. One row per (restaurant, account); `invited` / `active` / `last_login_at` |
| `identity.user_roles` | role **assignments**: (role, branch or NULL = every branch) |

Effective permissions of a request are computed in the guard (`platform/security/context.ts`, `resolveContext`) from the person's assignments and the branch the request acts in: the union of roles assigned there or everywhere. A person with roles at two branches and no `X-Branch-Id` acts in no branch (restaurant-level routes only); the client always sends the header after the person picks a branch. Roles that need a branch (`requires_branch`: cashier, waiter, kitchen, branch manager) must be assigned to one.

Rules that make multi-restaurant people safe (tested in `identity-v2.spec.ts`): joining another restaurant is an **invitation that must be accepted**; only an account whose password the person chose themself can be invited; a restaurant admin cannot reset the password of someone who belongs to more than one restaurant; switching restaurants (`POST /auth/switch`) opens a new session only for a membership of the same account. A **branch manager** (system role, one branch) lists and manages only people whose roles are all inside their own branches, can only assign roles at their branches, and cannot assign anything holding permissions they lack.

The same `accounts` table is where a loyalty-club customer will live later (one login, a separate customer profile per restaurant); see ROADMAP.

## Notifications

`notifications` (schema `notify`): `alert_rules` (what, threshold, reminder interval, per restaurant or branch) + `alert_rule_recipients` (a role at the event's branch, or a named person) + `notifications` (each person's inbox) + `alert_state` (one open alert per shortage) + `channels` / `deliveries` (outgoing webhook queue). Other contexts call `NotifyPort.emit(x, event)` with the facts. Stock levels are checked **once per request, just before COMMIT** (`platform/tenancy/hooks.ts`: `beforeCommit`, run in a savepoint so a bug here can never fail a sale), so a sale that touches ten materials costs one check. Inbox rows are pushed to the recipient's sockets by the same `NOTIFY` mechanism as real-time updates (message `{k:'notify'}` to that user only). The sender worker claims due deliveries with `SKIP LOCKED` through two `SECURITY DEFINER` functions (it works across restaurants), refuses non-https and non-public addresses, and retries with growing waits. Default rules are provisioned for every restaurant (`notify.provision_rules`).

## Dynamic item attributes

`catalog.attribute_defs` (per restaurant: key, label, type `text|number|boolean|select|multiselect`, unit, options, `customer_visible`, `active`) and `menu_items.attributes` (jsonb values keyed by attribute key). `catalog/attributes.ts` validates every write against the definitions; definitions are never deleted, only deactivated; options in use cannot be removed. The public menu merges only customer-visible attributes (`catalog.public_attributes(token)`). Built-in customer fields stay in `menu_items.details`.

## Preparation time

`menu_items.prep_minutes` (the restaurant's estimate) is copied onto a line when added; at SEND the line records `prep_estimate_min`, `prep_estimate_source` (`rule` today) and `queue_depth_at_send`, next to the actual `sent_at`/`ready_at`. The kitchen board and the order view show the promised ready time (`etaAt`). A future estimator (statistical or LLM) replaces only the source of the number.

## Offline queue (staff app)

Creating an order, adding a line and sending to the kitchen keep working without a connection. The staff app writes each of these to the device first (`lib/offline.ts`, localStorage, one queue per user) with its own idempotency key, then sends it; the key is reused on every retry, so the server's existing `client_key` unique indexes (and no-op repeat sends) make replays safe. Nothing changed on the server. Replay is strictly ordered; a transient failure (no network, 5xx, 429, 401) stops it and keeps everything; a permanent 4xx marks that op failed and holds the later ops of the same order. An order made offline has a `local-…` id until the server answers, and the screens show the queue laid over the last server answer (`overlayOrder`, `localOrder`). Reads (me, menu, open orders, order detail) fall back to the last answer when the network is down (`lib/snapshot.ts`, wiped on logout). The service worker keeps visited page shells so a reload works offline. Closing a bill, payment, discount, cancel and edits of server lines stay online-only on purpose. See DECISIONS D-آفلاین.

## Payments and day close

`ordering.payments` is append-only for the app role. `POST /orders/:id/close` takes `method` (one tap, whole bill) or `payments[]` (split, up to 6) plus an optional tip per payment. The amounts must add up to the order total exactly, and the rows and the status change happen in one transaction under the order lock, so a closed bill always has its payments and a payment never exists for an open bill. Tips are stored apart and never count as sales. `GET /reports/day-close` aggregates one branch and one Tehran day by method and cashier and reports `difference = net sales - collected` (0 by construction; it exists to make a bug visible). A manager sees every cashier, a cashier only their own bills. Bills closed before this existed carry one `legacy` payment for their total. The end-of-day count (`ordering.cash_counts`, append-only, latest wins) stores what was counted in the drawer and on the card terminal next to the expected figures, per cashier or for the whole branch. Nothing here talks to a card terminal or gateway; see DECISIONS D-پرداخت for what is not done.

## Price history

Prices are records, not overwrites. `catalog.price_history` is append-only for the app role. The current-price columns stay (the menu and ordering read them), and a trigger appends a history row in the same statement whenever a base price, branch price, size difference or add-on price is inserted or changed. A change made outside the API (manual SQL) is recorded too. The editor shows the history per item (`GET /api/menu/items/:id/price-history`, `menu.manage`). Orders already carry their own price snapshot, so history and past bills agree. See DECISIONS D-تاریخچه-قیمت for what is not done (future-dated prices).

## Media storage (photos and logos)

The database holds only metadata (`catalog.media`: type, size, owner, time) and a `storage_key`. The bytes sit behind one small port, `MediaStore` (`put / get / delete / list`, in `platform/storage`). Today it is a directory on a Docker volume: `/data/media/<tenant uuid>/<media uuid>`. Nothing else in the code knows where bytes live.

How it behaves:

* **Upload** validates the bytes (real image type, size, dimensions), writes the file (temp name, then rename, so a reader never sees half a file), then inserts the row. A crash in between leaves an unreferenced file, never a row without a file.
* **Serving** stays in the API, because the public endpoint must check that the live menu references the image (the SQL function `catalog.public_media`). It returns the key; the API reads the file and sends it with a one-year immutable cache header. Files are never overwritten (a replaced photo gets a new key), which is what makes that header and the backup safe.
* **Deleting** removes the row in the transaction and never the file, because the transaction may still roll back. `node dist/cli/media-gc.js` (runs on every deploy, `./scripts/prod.sh media-gc` by hand) removes files no row points to and that are older than one hour. A key must be exactly `uuid/uuid` and the resolved path must stay inside the directory.
* **Backup:** the nightly job writes `media-<same timestamp>.tar.gz` right after the dump. Photos are immutable, so an archive taken after the dump contains every photo the dump refers to. `prod.sh restore` brings back both.
* **Existing databases:** migration 022 keeps the old `bytes` column (nullable). `node dist/cli/media-offload.js` moves such photos to files, verifies each by reading it back, and empties the column; it is safe to run repeatedly and runs on every deploy. It moved the 52 demo photos on the existing demo database. Reads fall back to the column until a row is offloaded.

### Plan: moving to MinIO / S3

Do this when the API needs to run on more than one server, when the volume gets large, or when photos should come from a CDN. The steps are ordered so that each can be rolled back.

1. **Add the driver.** `S3MediaStore` implements the same four methods with the AWS SDK pointed at MinIO (`endpoint`, `forcePathStyle`, a bucket such as `narenj-media`, an access key limited to that bucket). Choose the driver with an environment variable (`MEDIA_DRIVER=fs|s3`). Keep the key format `<tenant>/<id>`: it is already the object name.
2. **Run MinIO next to the API** on the private network only (no published port), with its own volume and a bucket with no public access. Add that volume to the backup, or use MinIO's own replication.
3. **Copy, do not move.** A one-off `media-copy` reads every row's key from the database, copies the file from the volume to the bucket, and compares size and checksum. It is idempotent, so it can be run again right before the switch to catch up.
4. **Switch.** Set `MEDIA_DRIVER=s3` and restart. New uploads go to the bucket; old photos are already there. Keep the volume untouched for a rollback period (a week).
5. **Serve from a CDN (optional).** Keep the access check in the API but answer with a short-lived presigned URL redirect, or let the CDN cache the API response (it already has an immutable cache header and the ids are unguessable uuids).
6. **Clean up.** After the rollback period, drop the volume. `media-gc` then lists the bucket instead of the directory (the `list()` method is the only thing it needs). A later migration drops the legacy `bytes` column.

What is not done: the S3 driver and `media-copy` are not written (this section is the plan), nothing has been measured with MinIO, and there is no virus scan or image re-encoding on the server (the editor in the browser already re-encodes to WebP, but the server does not rely on that).

## Running it: three stacks

| Stack | File | Purpose |
|---|---|---|
| Demo | `docker-compose.yml`, `./scripts/start.sh` | One command, demo data, built images |
| Development | `compose.dev.yml` | Source bind-mounted: Next.js dev servers, API restart on save, contracts rebuilt on save; own DB volume; Caddy in front so routes match production |
| Production | `compose.prod.yml`, `./scripts/prod.sh` | Unsafe settings pinned in the file, no published DB port, internal network, memory limits, healthchecks, read-only filesystems, named volumes (database, photos, backups), nightly backup container (database + photos), first operator created by `bootstrap` |

## Per-material reporting

The stock ledger row carries a `ref` snapshot (order number, item, size, add-ons, units, and the split into base / size / add-on). `GET /stock/ingredients/:id/insights` aggregates it per material; inventory never reads ordering or catalog tables (the architecture test still passes). Reversals copy `ref`, so a cancelled line nets to zero in every report. The query is covered by an index on `(tenant, branch, ingredient, created_at)`; it was not part of the k6 load test.
