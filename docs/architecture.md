# DineGrid — Phase 0: Architecture & Development Plan

> Status: **Phase 0 deliverable (planning only).** No application code exists yet.
> Last updated: 2026-12-09
> Companion documents: [`checklist.md`](./checklist.md) (implementation tracker), [`decisions.md`](./decisions.md) (technical decision record).

This document follows the 16 Phase 0 items from the product specification. Where a requirement was ambiguous, an **Assumption** is recorded inline and repeated in `decisions.md`.

---

## 1. Existing project inspection

The repository `thefaizanhassan/dinegrid` was empty at the time of analysis (no commits, no files). There is no existing framework, dependency or schema to preserve, so every choice below is a fresh decision.

## 2. Requirements summary

DineGrid is a multi-tenant, subscription-based restaurant operating system. Its users fall into three groups:

| Group | Users | Primary surfaces |
|---|---|---|
| Platform | SaaS Super Admin | Platform admin console |
| Restaurant staff | Owner, Restaurant Manager, Branch Manager, Counter Staff, Waiter, Kitchen Manager, Kitchen Staff, Accountant | Back-office console, POS, Counter, Waiter, Kitchen Display (KDS) |
| Guests | Customers (anonymous or OTP-verified) | QR menu / ordering web app (mobile browser) |

Constraints that drive the architecture:

1. **Strict tenant isolation** in a shared D1 database, which has no row-level security of its own.
2. **Multiple guests per table**, each with an independent cart, all attached to one dining session.
3. **Real-time operations**: the counter, kitchen, waiter and guest screens must reflect state changes within seconds.
4. **Financial correctness**: integer money, price snapshots, idempotency, webhook verification, sequential GST-compliant invoice numbers.
5. **Cloudflare-first** infrastructure, with D1's limits treated as real constraints.
6. **Incremental delivery**: the architecture must let modules be added one at a time without rewrites.

## 3. Technical dependencies

| Need | Dependency | Notes |
|---|---|---|
| Runtime | Cloudflare Workers (`workerd`) | **Workers Paid plan required**: Durable Objects, Queues and Workflows need it, and D1 is capped at 500 MB and 50 queries per invocation on Free. |
| API framework | Hono | Small, Workers-native, typed middleware. |
| Validation | Zod (+ `@hono/zod-validator`) | Schemas live in `packages/shared` so the API and the frontends validate with the same definitions. |
| DB access | Drizzle ORM (`drizzle-orm/d1`) + drizzle-kit | Typed schema; supports D1 `batch()`; generates SQL migrations applied by `wrangler d1 migrations apply`. |
| Frontend | React + TypeScript + Vite | Two apps: `console` (staff) and `guest` (QR menu). |
| Frontend data | TanStack Query, React Router | Server state and routing. Evaluated when the first UI task starts. |
| Styling | Tailwind CSS + CSS custom properties | CSS variables carry tenant branding at runtime. Evaluated in the first UI task. |
| Tests | Vitest + Cloudflare's Vitest/Workers integration (runs inside `workerd` with a local D1); Playwright for end-to-end | The exact Cloudflare test package is confirmed at Phase 1 setup; its packaging has changed over time. |
| Tooling | pnpm workspaces, TypeScript (strict), ESLint, Prettier, Wrangler | |

Libraries are added only when the task that needs them begins. They are listed here only to confirm compatibility.

## 4. Cloudflare architecture

```mermaid
flowchart LR
  subgraph Clients
    G[Guest phone<br/>QR menu app]
    S[Staff browsers<br/>console / POS / KDS]
  end

  subgraph Edge[Cloudflare]
    WAF[WAF + Rate limiting<br/>Turnstile]
    W[API Worker<br/>Hono]
    SA[Static Assets<br/>console + guest builds]
    D1[(D1<br/>primary DB)]
    R2[(R2<br/>media, receipts)]
    KV[(KV<br/>cache)]
    BH[[Durable Object<br/>BranchHub<br/>per branch]]
    DS[[Durable Object<br/>DiningSessionHub<br/>per active session]]
    Q[/Queues<br/>outbox, notifications,<br/>webhooks/]
    WF[Workflows<br/>subscription lifecycle,<br/>reconciliation]
    CR[Cron Triggers]
  end

  subgraph External
    PG[Payment gateways]
    SMS[SMS / OTP]
    WA[WhatsApp]
    EM[Email]
  end

  G --> WAF --> W
  S --> WAF
  G --> SA
  S --> SA
  W --> D1
  W --> R2
  W --> KV
  W <--> BH
  W <--> DS
  G -. WebSocket .-> DS
  S -. WebSocket .-> BH
  W --> Q --> W
  Q --> SMS & WA & EM
  PG -- webhooks --> W
  W --> PG
  CR --> W
  W --> WF
```

### Service responsibilities

| Service | Used for | Not used for |
|---|---|---|
| **Workers** | All API, auth, business logic, webhooks, queue consumers, cron handlers, serving SPA assets. | — |
| **D1** | Source of truth for all transactional data. | Large blobs, which go to R2. |
| **R2** | Logos, menu images, banners, generated receipts/invoices (PDF), exports. Uploads go through the Worker, or through a short-lived, size- and type-limited signed URL. | — |
| **KV** | Read-through cache of public menu payloads per branch (invalidated by version key), feature-flag/plan-limit config snapshots. | Sessions, carts, orders, counters, anything needing read-after-write consistency. |
| **Durable Objects** | `BranchHub` (one per branch): staff WebSocket fan-out (counter, KDS, waiter, POS). `DiningSessionHub` (one per active dining session): guest WebSocket fan-out and per-table coordination (e.g. bill-request lock). Both use the WebSocket Hibernation API so idle connections cost little. | Source-of-truth storage. A DO may lose transient state; clients resync from D1. |
| **Queues** | Draining the transactional outbox to DOs and notifications, OTP/SMS, receipt delivery, processing payment webhooks asynchronously after verification, retries with dead-letter queue. | — |
| **Workflows** | Multi-step processes over time: subscription trial → renewal → grace → suspension; payment reconciliation runs. | Short request work. |
| **Cron Triggers** | Expiring stale dining/guest sessions, nightly aggregates for reports, low-stock digests, outbox sweeper (safety net). | — |
| **Turnstile** | Restaurant sign-up, staff login after repeated failures, OTP request, guest order placement when abuse signals trip. | Plain menu browsing. |
| **Rate limiting** | Workers Rate Limiting binding for per-IP / per-token limits on auth, OTP, QR resolution, order placement; WAF rules for coarse protection. | — |

### Consistency model: the transactional outbox

D1 has no interactive transactions. The atomic unit is a single `batch()` of statements. Every business write that must produce side effects (real-time push, notification, inventory deduction) is done like this:

1. **One D1 batch** writes the business rows **and** an `outbox_events` row.
2. After the batch commits, the Worker tries to deliver the event immediately (DO push / queue send) via `ctx.waitUntil`, which keeps latency low.
3. A Queue consumer, plus a cron sweeper as a safety net, delivers any event still undelivered. Consumers are idempotent (keyed by event id).
4. Clients carry a per-entity `version` and resync from D1 after reconnect or a version gap.

**As built in Task 3.1** (D-136 – D-143): the `outbox_events` table (migration 0014) is written inside the business batch; a middleware delivers due events after every successful non-GET request (`waitUntil`), and a cron trigger every minute delivers what is left and purges old rows. Queues are not used yet. Events only say what changed; screens fetch the data again through the API, and every connection starts with `hello`, on which the screen fetches everything. Code: `apps/api/src/modules/realtime/` (`repo.ts` writes events, `delivery.ts` delivers, `hubs.ts` holds the two Durable Object classes, `routes.ts` checks who may connect), and `createRealtimeClient` in `packages/shared/src/realtime.ts` for the browsers.

This meets the "events must not be silently lost" requirement without requiring D1 and Durable Objects to commit together.

### D1-specific design rules

Verified against current Cloudflare limits (Workers Paid): 10 GB per database; 1,000 queries per Worker invocation, with a `batch()` counting as one; 100 bound parameters per statement; 100 columns per table; statements run in auto-commit, and `batch()` is the transaction.

- **Single writer per database.** Writes are serialized, so hot paths (order placement, payments) are designed as a single batch with few statements, and are benchmarked before Phase 3 sign-off.
- **No read-modify-write across `await`.** Use conditional writes instead (`UPDATE … WHERE status = 'pending' AND version = ?`) and check `meta.changes`. Use `INSERT … SELECT` and `RETURNING` inside batches, for example to allocate invoice numbers from a sequence row in the same batch that inserts the invoice.
- **Bulk inserts are chunked** to stay under 100 bound parameters per statement.
- **Every tenant-owned table** has `tenant_id` as the leading column of its main indexes.
- **Read replication**, if enabled later, requires the D1 Sessions API (bookmarks) for read-your-writes on staff screens.
- **Growth path**: data is split logically into *control plane* tables (tenants, users, plans, subscriptions) and *tenant data* tables. All tenant data access goes through a `TenantDb` accessor. If the shared database approaches its size or write-throughput limits, large tenants can move to their own D1 database (D1 allows many databases per account) by changing that accessor, not the services. Cross-tenant platform reports would then come from an aggregate store rather than live joins; this is accepted as a later cost.
- **Backups**: D1 Time Travel gives 30-day point-in-time recovery on the paid plan. Scheduled exports to R2 are added in Phase 8, and restores are tested there.

## 5. Technology stack (final recommendation for Phase 1)

| Layer | Choice |
|---|---|
| Language | TypeScript (strict) everywhere |
| Monorepo | pnpm workspaces |
| Backend | Cloudflare Workers + Hono |
| Database | Cloudflare D1 + Drizzle ORM; SQL migrations via `wrangler d1 migrations` |
| Validation | Zod, shared between frontend and backend |
| Frontends | React + Vite: `apps/console` (all staff roles plus super admin), `apps/guest` (customer QR menu, kept small) |
| Hosting | Workers Static Assets for both frontends; API on the same Worker under `/api/*` (same origin, so no CORS and cookies can use `SameSite`) |
| Real-time | Durable Objects + WebSocket Hibernation |
| Async | Queues (+ DLQ), Workflows, Cron Triggers |
| Testing | Vitest (unit/integration inside `workerd`), Playwright (E2E) |

**Why two frontends?** The guest app is opened on customers' phones, often on poor networks, and must load fast. Shipping it separately keeps admin, POS and KDS code out of its bundle. All staff interfaces share one console app with role-based, code-split route areas. This avoids maintaining seven separate apps.

## 6. Tenant model

**Assumption:** a *tenant* is one restaurant business account. It is the subscribing, billed entity and owns one brand profile and many branches. A business group with several unrelated brands can open several tenants; multi-brand tenants are deferred.

```
Platform
 └── Tenant (restaurant business; subscription; branding)
      ├── Branch 1 (address, GSTIN, tax config, tables, stations, stock)
      ├── Branch 2
      └── Memberships (user ↔ tenant, role, branch scope)
```

- **GSTIN lives on the branch**, not the tenant: GST registration is per state, so branches in different states carry different GSTINs. Invoice number series are per branch (per GSTIN) per financial year.
- **Every tenant-owned row** carries `tenant_id`. Branch-scoped rows also carry `branch_id`. Composite foreign keys or service-level checks ensure a child row's `tenant_id` matches its parent's.
- **Tenant resolution is always server-side:**
  - *Staff requests*: the authenticated session holds `active_tenant_id`, which can only be set through an endpoint that checks membership. Request bodies and query strings never supply a tenant id. Branch ids do appear in routes, but are verified against the active tenant and the user's branch scope on every request.
  - *Guest requests*: the QR token (or guest session token) resolves to tenant, branch, table and dining session on the server.
- **Enforcement layer**: route handlers never touch the database directly. They call services, and services call repositories that take a `TenantContext` (`{ tenantId, userId, permissions, branchScope }`) and add `tenant_id = ?` to every query. A lint/test guard checks that every tenant-table query in `repo.ts` files references `tenant_id`. Automated cross-tenant tests are part of each module's definition of done.

## 7. Initial ER diagram

Only the **Phase 1** entities are designed in detail now. Phase 2 entities are shown so the Phase 1 keys accommodate them. They are created in Phase 2 migrations, not now.

### 7.1 Phase 1 (SaaS foundation)

```mermaid
erDiagram
  TENANTS ||--o{ BRANCHES : has
  TENANTS ||--|| TENANT_BRANDING : "styled by"
  TENANTS ||--o{ MEMBERSHIPS : employs
  USERS ||--o{ MEMBERSHIPS : holds
  MEMBERSHIPS ||--o{ MEMBERSHIP_BRANCHES : "scoped to"
  BRANCHES ||--o{ MEMBERSHIP_BRANCHES : "assigned"
  USERS ||--o{ AUTH_SESSIONS : "signs in via"
  SUBSCRIPTION_PLANS ||--o{ SUBSCRIPTIONS : "priced by"
  TENANTS ||--o{ SUBSCRIPTIONS : "billed by"
  TENANTS ||--o{ AUDIT_LOGS : records

  TENANTS {
    text id PK
    text slug UK
    text name
    text status "pending|active|suspended|closed"
    text currency "INR"
    text timezone "Asia/Kolkata"
    int created_at
    int updated_at
  }
  BRANCHES {
    text id PK
    text tenant_id FK
    text name
    text code "unique per tenant"
    text address_json
    text state_code "GST state"
    text gstin "nullable"
    text status
    int created_at
    int updated_at
  }
  TENANT_BRANDING {
    text tenant_id PK
    text logo_r2_key
    text primary_color
    text accent_color
    text font_family
    text theme_mode
    text banner_r2_key
    text promo_message
    int version
  }
  USERS {
    text id PK
    text email UK "lower-cased"
    text phone_e164
    text password_hash "PBKDF2"
    text display_name
    text platform_role "null|super_admin"
    text status
    int created_at
  }
  MEMBERSHIPS {
    text id PK
    text tenant_id FK
    text user_id FK
    text role "owner|restaurant_manager|branch_manager|counter|waiter|kitchen_manager|kitchen_staff|accountant"
    int all_branches "1 = tenant-wide"
    text status
  }
  MEMBERSHIP_BRANCHES {
    text membership_id FK
    text branch_id FK
    text tenant_id
  }
  AUTH_SESSIONS {
    text id PK
    text user_id FK
    text token_hash UK "SHA-256 of opaque token"
    text active_tenant_id
    int expires_at
    int last_seen_at
    text ip
    text user_agent
  }
  SUBSCRIPTION_PLANS {
    text id PK
    text code UK "starter|professional|enterprise"
    text limits_json "branches, staff, tables, orders, storage, features"
    text prices_json "monthly/quarterly/yearly minor units"
    int trial_days
    int active
  }
  SUBSCRIPTIONS {
    text id PK
    text tenant_id FK
    text plan_id FK
    text status "trialing|active|past_due|grace|suspended|cancelled"
    text billing_cycle
    int current_period_start
    int current_period_end
    int grace_until
  }
  AUDIT_LOGS {
    text id PK
    text tenant_id "null for platform"
    text actor_user_id
    text action
    text entity_type
    text entity_id
    text diff_json
    text ip
    int created_at
  }
```

Phase 1 also has supporting tables that the diagram leaves out for brevity: `idempotency_keys` (scope, key, request hash, response, expiry), `outbox_events`, `document_sequences` (per branch, per document type, per financial year) and `login_attempts` (or a rate-limit counter).

### 7.2 Phase 2 preview (menu, tables, QR, ordering)

```mermaid
erDiagram
  BRANCHES ||--o{ FLOORS : has
  FLOORS ||--o{ DINING_TABLES : contains
  DINING_TABLES ||--o{ QR_CODES : "identified by"
  DINING_TABLES ||--o{ DINING_SESSIONS : hosts
  DINING_SESSIONS ||--o{ GUEST_SESSIONS : "joined by"
  DINING_SESSIONS ||--o{ ORDERS : groups
  GUEST_SESSIONS ||--o{ ORDERS : places
  CUSTOMERS ||--o{ GUEST_SESSIONS : "verified as"
  MENU_CATEGORIES ||--o{ MENU_ITEMS : lists
  MENU_ITEMS ||--o{ ITEM_VARIANTS : "sized as"
  MENU_ITEMS }o--o{ ADDON_GROUPS : offers
  ADDON_GROUPS ||--o{ ADDONS : contains
  ORDERS ||--o{ ORDER_ITEMS : contains
  ORDER_ITEMS ||--o{ ORDER_ITEM_ADDONS : "customized by"
  MENU_ITEMS ||--o{ ORDER_ITEMS : "snapshotted into"
```

Key Phase 2 rules, recorded now so Phase 1 doesn't block them:

- **One open dining session per table**, enforced by a partial unique index: `UNIQUE(table_id) WHERE status = 'open'`.
- **Each phone gets its own guest session** (an opaque token) linked to the dining session. That makes carts independent while orders roll up to the shared session.
- **Carts are client-side** (on the device), and the server **re-prices every order** at placement from the current menu. `order_items` store snapshots of name, variant, add-ons, unit price and tax rate, so later menu edits never change historical orders.
- **QR codes hold a random, unguessable token** (≥128 bits) in the URL path. Regenerating creates a new token and deactivates the old one. QR lookups are rate-limited.
- **Waiter table assignments** (owner requirement, 2026-12-09): see §7.4.
- **Menu catalogue** (Task 2.4): one catalogue per restaurant shared by its outlets (`menu_categories`, `menu_items`, `menu_item_variants`, `addon_groups`, `addon_options`, `menu_item_addon_groups`); per-outlet state in `menu_item_outlets` (no row = available, `sold_out`, `hidden`). Items always have at least one variant; prices live on variants and options. Decisions D-093 to D-100.
- **Guest app** (Task 2.6): `apps/guest`, built into the console's `dist/g/` and served by the same Worker, which answers every QR address `/t/<token>` with its page. It reads the table (`GET /public/tables/:token`) and the outlet's menu (`GET /public/tables/:token/menu`, built by the same `buildOutletMenu` as order pricing); the tenant and outlet come only from the token. Decisions D-105 to D-108.
- **Dining and guest sessions** (Task 2.7): `dining_sessions` (one open per table, partial unique index) and `guest_sessions` (one per phone, cookie secret stored as SHA-256). A guest joins with `POST /api/v1/guest/session` (QR token) and is known afterwards by the `__Host-dg_guest` cookie; staff list and close sittings under `/api/v1/tenant`. Idle sittings expire lazily after 4 hours (the Cron sweep in §5 is not needed yet). Decisions D-109 to D-116.
- **Orders** (Task 2.9): `orders`, `order_items`, `order_item_addons` (snapshots) and `idempotency_keys`. A guest with a place at the table posts ids and quantities with an `Idempotency-Key`; the server prices them with the shared `priceOrder` over `buildOutletMenu`, compares the total the guest saw, and writes everything in one batch guarded by the sitting, the guest's place, the menu versions read before pricing and the monthly plan limit. Numbers are per outlet. Staff confirm or turn down (`order.confirm`, audited). GST is assumed added on top (`PRICES_INCLUDE_TAX`). Decisions D-125 to D-134.

### 7.4 Waiter assignments and table handover

Owner requirement: waiters have their own interface, one waiter can manage many tables, and a waiter can hand a table over to another waiter.

```mermaid
erDiagram
  DINING_TABLES ||--o{ TABLE_ASSIGNMENTS : "served by"
  MEMBERSHIPS ||--o{ TABLE_ASSIGNMENTS : "assigned to (waiter)"
  DINING_SESSIONS }o--|| MEMBERSHIPS : "served by (snapshot)"

  TABLE_ASSIGNMENTS {
    text id PK
    text tenant_id
    text branch_id
    text table_id FK
    text waiter_membership_id FK
    text assigned_by_user_id
    text handover_from_id "previous assignment, nullable"
    text handover_note
    int assigned_at
    int released_at "null = active"
    text release_reason "handover|unassigned|staff_changed|table_archived"
  }
```

Rules:

- **One active waiter per table**: a partial unique index, `UNIQUE(table_id) WHERE released_at IS NULL`. A waiter can hold any number of active assignments, so one waiter can manage many tables.
- **History is never overwritten.** Assignments are append-only: a handover *releases* the current row and *inserts* a new one, in one D1 batch together with an audit log row and an outbox event. Staff-performance reports later read this history.
- **Handover is a conditional write.** The release statement only matches if the assignment is still active (`WHERE id = ? AND released_at IS NULL`). If two people hand over the same table at once, exactly one succeeds and the other gets a conflict.
- **Who can hand over**: the waiter currently assigned, or anyone with `table.assign` (branch manager and above, counter staff by default). A waiter cannot take a table from another waiter without that permission. Both waiters must be active members scoped to the table's branch.
- **Bulk handover**: "hand over all my tables" (e.g. at shift end) is the same operation on several tables, in one batch.
- **Open work follows the table.** Pending orders, ready-to-serve items, assistance requests and bill requests are routed by table. After a handover they notify the new waiter through `BranchHub`. Nothing has to be copied.
- **Dining sessions snapshot the serving waiter**, so a bill keeps the waiter who served it even after later handovers.
- **Assumption:** a handover takes effect immediately and the receiving waiter is notified. There is no accept/decline step; one can be added later as a `pending` status without changing the table.

Delivery: the schema and the assignment/handover API arrived in **Phase 2, Task 2.2** (decisions D-083 to D-088; endpoints in `checklist.md`). The waiter interface (my tables, live updates, handover screen) arrives in **Phase 3** (M19), with real-time notifications.

Later phases add, without changing the keys above: kitchen stations and tickets, bills, invoices, payments, refunds, inventory, recipes, stock transactions, suppliers, purchase orders, notifications, reservations and deliveries.

### 7.3 Conventions

| Concern | Convention |
|---|---|
| Primary keys | `TEXT` UUIDv7 (time-ordered, generated in-house; no extra dependency) |
| Timestamps | `INTEGER` Unix epoch **milliseconds, UTC**; displayed in the tenant/branch timezone |
| Money | `INTEGER` minor units (paise); currency stored on the tenant; no floats anywhere in money paths |
| Percentages / tax rates | `INTEGER` basis points (5% = 500) |
| Enums | `TEXT` + `CHECK` constraint, mirrored by a Zod enum in `packages/shared` |
| JSON | `TEXT` holding JSON only for non-queried, schema-validated payloads |
| Soft delete | `archived_at` on catalogue entities (menu items, tables); financial rows are never deleted, except by a Super Admin who clears or deletes a restaurant or an outlet (D-230, D-250, D-251) |
| Concurrency | `version INTEGER` on mutable aggregates (orders, bills, sessions) for optimistic checks and client resync |
| Foreign keys | Declared, with `PRAGMA foreign_keys` behaviour verified in tests |

## 8. Authentication & authorization

### 8.1 Staff and super admin

- **Credentials**: email + password. Hashed with **PBKDF2-SHA256 via WebCrypto**, with a per-user salt, at the highest iteration count the Workers runtime allows (the runtime caps this; the value is confirmed during implementation). The algorithm and parameters are stored with the hash so it can be upgraded later.
- **Sessions**: an opaque 256-bit random token in an `HttpOnly; Secure; SameSite=Lax` cookie. Only its SHA-256 hash is stored, in `auth_sessions`. Sliding expiry, plus an absolute lifetime. Logout and password change revoke sessions. Sessions are stored in D1, not KV, because revocation has to take effect immediately.
- **CSRF**: the app is same-origin. Every state-changing request must pass an `Origin` check and carry a JSON content-type, and cookies are `SameSite=Lax`.
- **Abuse controls**: per-IP and per-account rate limits, progressive delay, Turnstile after repeated failures, audit log entries for logins.
- **Email verification (D-227)**: an owner (or Super Admin) proves their email with a one-time link (30 minutes, SHA-256 stored) sent through Cloudflare Email Service. Until then the server answers 403 `EMAIL_NOT_VERIFIED` on every tenant and platform route; only `/auth/*` (me, sign-out, verify, resend, change email) works. Staff who join by invitation are not asked (D-245): `mustVerifyEmail` on the session's user is worked out from the roles. *Forgot password?* emails a reset link with the same answer whether or not an account exists.
- **Super admin**: `users.platform_role = 'super_admin'`, served from separate `/api/v1/platform/*` routes. TOTP MFA for super admins is planned for Phase 8 hardening, or earlier if you prefer.
- **Shared devices (later)**: POS and KDS terminals get *device sessions* with quick staff PIN switching (Phase 3/4).

### 8.2 Guests

- Menu browsing is public: a QR token resolves to branch and table, and no login is required.
- Tapping "Join table" creates a **guest session** (Task 2.7; D-109): an opaque token in an HttpOnly cookie on the device, bound to the dining session. Ordering (Task 2.9) requires it: the order's restaurant, outlet, table and sitting come from the guest session, never from the browser.
- **Optional mobile OTP** (Task 2.8; D-117–D-124) links the guest session to a per-tenant `customers` record for history and loyalty. Customer profiles are per tenant, so one restaurant cannot see another's customers. OTP challenges are stored per tenant against the guest session (changed from "platform-level", D-121); the per-number send limit spans all tenants through the rate-limit table. Codes go through an `OtpSender` chosen by `OTP_PROVIDER`; none is configured until an SMS provider and DLT registration are in place, so the feature is off outside local development.

### 8.3 Authorization (RBAC)

- **Permissions** are string codes defined in `packages/shared` (`branch.manage`, `menu.write`, `order.confirm`, `order.cancel.approve`, `bill.discount.apply`, `payment.refund`, `report.view.financial`, …).
- **System roles** map to permission sets in code. Configurable per-tenant role overrides are deferred. The model allows it later (`role_permissions` table) without changing call sites.
- **Branch scope**: a membership is either tenant-wide (`all_branches = 1`) or limited to listed branches.
- **One check function**, used everywhere: `authorize(ctx, permission, { branchId? })`. Middleware loads memberships once per request.
- **Subscription gating** (plan limits and feature flags) is a separate check, `entitlements.assert(ctx, 'tables.max', currentCount + 1)`, so RBAC and billing don't get mixed together.

Default role matrix (abbreviated; the full matrix is written during the RBAC task):

| Capability | Owner | Rest. Mgr | Branch Mgr | Counter | Waiter | Kitchen Mgr | Kitchen | Accountant |
|---|---|---|---|---|---|---|---|---|
| Billing/subscription | ✔ | | | | | | | |
| Branding, branches | ✔ | ✔ | | | | | | |
| Staff management | ✔ | ✔ | own branch | | | | | |
| Menu & tables | ✔ | ✔ | own branch | | | | | |
| Verify/confirm orders | ✔ | ✔ | ✔ | ✔ | ✔ | | | |
| Outlet settings, e.g. automatic order confirmation (3.2, `branch.settings.manage`) | ✔ | ✔ | own branch | | | | | |
| Assign tables to waiters / any handover | ✔ | ✔ | ✔ | ✔ | | | | |
| Hand over own tables | | | | | ✔ | | | |
| Close a table's guest sitting (2.7) | ✔ | ✔ | ✔ | ✔ | ✔ | | | |
| Kitchen statuses: start, ready (3.3, `kitchen.update`) | ✔ | ✔ | ✔ | | | ✔ | ✔ | |
| Mark items served (3.3, `order.serve`) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | | |
| Kitchen stations and dish routing (3.3, `branch.settings.manage`) | ✔ | ✔ | own branch | | | | | |
| Payments taken by staff: cash, card, UPI (4.4, `payment.cash`) | ✔ | ✔ | ✔ | ✔ | | | | |
| Connect the restaurant's Razorpay account (4.5, `payment.gateway.manage`) | ✔ | | | | | | | |
| Refunds/discount approval | ✔ | ✔ | ✔ | | | | | |
| Financial reports | ✔ | ✔ | own branch | | | | | ✔ |

## 9. API structure

- **Base**: `/api/v1`, JSON only, served by the same Worker as the static apps.
- **Route groups**:

| Prefix | Audience | Examples |
|---|---|---|
| `/api/v1/auth` | Staff | `POST /login`, `POST /logout`, `GET /me`, `POST /switch-tenant` |
| `/api/v1/platform` | Super admin | tenants, plans, subscriptions, audit |
| `/api/v1/tenant` | Owner/managers (active tenant from session) | `GET/PATCH /profile`, `/branding`, `/branches`, `/members` |
| `/api/v1/branches/:branchId/...` | Branch operations | `/tables`, `/menu`, `/orders`, `/kitchen`, `/bills` |
| `/api/v1/guest` | Customers (QR/guest token) | `GET /qr/:token`, `GET /menu`, `POST /orders`, `POST /assistance` |
| `/api/v1/webhooks/:provider` | Payment/SMS providers | signature-verified, idempotent |
| `/api/v1/realtime/...` | WebSocket upgrade to the right Durable Object after auth | |

- **Response envelope**:
  ```json
  { "ok": true, "data": { … }, "meta": { "nextCursor": "…" } }
  { "ok": false, "error": { "code": "TENANT_ACCESS_DENIED", "message": "…", "details": { … } } }
  ```
  Stable machine-readable error codes, the correct HTTP status, and no internal error text leaked to clients. Each response carries a request id for log correlation.
- **Validation**: a Zod schema for every params/query/body. Unknown fields are rejected on write endpoints.
- **Pagination**: cursor-based (by UUIDv7 / `created_at`), default 50, max 200.
- **Idempotency**: `Idempotency-Key` header required on order placement, payment initiation, refunds and other financial POSTs. Stored as (scope, key, request hash) with the response cached for 24 h. The same key with a different body gets `409`.
- **Versioning**: breaking changes go under `/api/v2`. Additive changes stay in v1.

## 10. Folder structure

```
dinegrid/
├─ apps/
│  ├─ api/                         # Cloudflare Worker (Hono)
│  │  ├─ src/
│  │  │  ├─ index.ts               # entry: fetch / queue / scheduled; exports DOs & Workflows
│  │  │  ├─ app.ts                 # Hono app composition & route mounting
│  │  │  ├─ env.ts                 # typed bindings
│  │  │  ├─ middleware/            # request-id, error, auth, tenant-context, rbac, rate-limit, idempotency
│  │  │  ├─ lib/                   # ids, money, time, crypto, http responses, errors
│  │  │  ├─ db/
│  │  │  │  ├─ schema/             # Drizzle table definitions, one file per domain
│  │  │  │  └─ client.ts           # TenantDb / PlatformDb accessors
│  │  │  ├─ modules/               # one folder per domain module
│  │  │  │  └─ <module>/
│  │  │  │     ├─ routes.ts        # HTTP layer only
│  │  │  │     ├─ service.ts       # business logic, no SQL
│  │  │  │     ├─ repo.ts          # queries only, always tenant-scoped
│  │  │  │     └─ *.test.ts
│  │  │  ├─ realtime/              # BranchHub, DiningSessionHub Durable Objects
│  │  │  ├─ jobs/                  # queue consumers, cron handlers, workflows
│  │  │  └─ integrations/          # provider-independent interfaces + adapters
│  │  │     ├─ payments/  ├─ sms/  ├─ email/  └─ whatsapp/
│  │  ├─ migrations/               # 0001_*.sql … (applied by wrangler)
│  │  ├─ test/                     # integration helpers, fixtures, tenant-isolation suites
│  │  └─ wrangler.jsonc
│  ├─ console/                     # React+Vite: super admin, owner, manager, counter, waiter, KDS, POS
│  │  └─ src/{routes,features,components,lib}
│  └─ guest/                       # React+Vite: customer QR menu (mobile-first, minimal bundle)
│     └─ src/{routes,features,components,lib}
├─ packages/
│  └─ shared/                      # Zod schemas, enums, permission codes, money utils, API types
├─ e2e/                            # Playwright end-to-end tests
├─ docs/                           # architecture, checklist, decisions
├─ package.json / pnpm-workspace.yaml / tsconfig.base.json
└─ README.md
```

A `packages/ui` design-system package is created only when both frontends actually need the same components.

## 11. Module breakdown

| # | Module | Phase | Depends on |
|---|---|---|---|
| M1 | Platform core (project, config, errors, ids, money, response, logging) | 1 | — |
| M2 | Database layer (D1 connection, migrations, TenantDb) | 1 | M1 |
| M3 | Identity & auth (users, sessions, password) | 1 | M2 |
| M4 | Tenancy (tenants, registration, tenant context, isolation) | 1 | M3 |
| M5 | Branches | 1 | M4 |
| M6 | Memberships & RBAC (staff invites, roles, branch scope) | 1 | M4, M5 |
| M7 | Platform admin foundation | 1 | M4 |
| M8 | Subscriptions & entitlements foundation | 1 | M7 |
| M9 | Branding & media (R2 uploads) | 1 | M4 |
| M10 | Audit log, idempotency, outbox | 1 (introduced as soon as first needed) | M2 |
| M11 | Floors, tables, QR codes, waiter table assignments & handover API | 2 | M5, M6 |
| M12 | Menu catalogue (categories, items, variants, add-ons, availability) | 2 | M5, M9 |
| M13 | Guest app, dining & guest sessions, multi-guest tables | 2 | M11, M12 |
| M14 | Customer OTP auth | 2 | M13 |
| M15 | Order placement & pricing engine | 2 | M12, M13 |
| M16 | Real-time hubs (Durable Objects) | 3 | M10, M15 |
| M17 | Counter dashboard & order verification | 3 | M15, M16 |
| M18 | Kitchen stations & KDS | 3 | M16 |
| M19 | Waiter interface: my tables (many per waiter), table handover, assistance requests | 3 | M11, M16 |
| M20 | Table status engine | 3 | M11, M15 |
| M21–M26 | POS, billing & tax, payments, split/partial, refunds, receipts | 4 | |
| M27–M30 | Inventory, recipes, procurement, food cost | 5 | ✅ Built (D-222, D-223, D-232 to D-235) |
| M31–M34 | Customers/CRM, loyalty, coupons, reviews | 6 | ✅ Built (D-236 to D-239) |
| M35–M38 | Takeaway/delivery, reservations, analytics, staff performance | 7 | Analytics and staff performance ✅ built (D-240 to D-243); takeaway/delivery and reservations not started |
| M39 | Production readiness | 8 | all |

## 12. Development roadmap

Phase definitions follow the spec. **Phase 1** is broken into the task sequence I propose to follow. Later phases are refined into tasks when we reach them.

### Phase 1 — SaaS Foundation (task sequence)

| Task | Scope | Acceptance |
|---|---|---|
| 1.1 | Monorepo scaffold: pnpm workspaces, TS strict, lint/format, `apps/api` Hono hello + `/api/v1/health`, Vitest-in-workerd harness | `pnpm test` and `pnpm typecheck` pass in CI; health endpoint test |
| 1.2 | Core libs: error types, response envelope, request id, UUIDv7, money/basis-point helpers, time | Unit tests incl. money rounding edge cases |
| 1.3 | D1 binding, Drizzle setup, migration workflow, first migration (`tenants`, `users`) | Migration applies on a clean local D1 in tests; rollback strategy documented |
| 1.4 | Password hashing + `auth_sessions` + login/logout/me | Auth tests: wrong password, revoked session, expiry, rate limit |
| 1.5 | Restaurant registration (tenant + owner user + trial subscription in one batch) with Turnstile | Duplicate-email and duplicate-slug tests; atomicity test |
| 1.6 | Tenant context middleware + TenantDb + isolation test suite | Cross-tenant read/write attempts return 404/403 |
| 1.7 | Branches CRUD | Scoped tests; plan-limit hook stubbed to *pending* (clearly marked) until 1.10 |
| 1.8 | Memberships, staff invitation, roles, branch scope, `authorize()` | Role-matrix tests for each role |
| 1.9 | Platform admin foundation: list/approve/suspend tenants, audit log | Non-admin access denied; suspended tenant blocked |
| 1.10 | The three subscription plans (Starter, Professional, Enterprise), subscriptions, entitlements checks, trial/grace states (lifecycle automation via Workflows comes later). Prices and limits are data the Super Admin edits, not code | Limit enforcement tests; expired-subscription tests |
| 1.11 | Restaurant profile & branding (R2 uploads, validation) | File type/size validation; tenant-scoped keys |
| 1.12 | Console app scaffold + login + registration + branches + staff + branding screens wired to the real API | Playwright: register → login → create branch → invite staff |

### Phase 2 — done

Tasks 2.0–2.9 as listed in `checklist.md`.

### Phase 3 — Real-time operations (task sequence)

| Task | Scope | Acceptance |
|---|---|---|
| 3.1 | Real-time foundation: `outbox_events` written in the same batch as each change; delivery after the request plus a cron sweep with retries; `BranchHub` (staff, per outlet) and `DiningSessionHub` (phones, per sitting) Durable Objects; authenticated WebSocket endpoints; live console Orders, Open tables, Assignments and My tables; live guest table panel and orders | Events only for stored changes; staff of other outlets and guests of other tables receive nothing; guests receive no data; retries and give-up; e2e: a new order and its confirmation appear without refreshing |
| 3.2 | Counter verification: a counter screen for orders waiting for confirmation, sound/visual alerts, a per-outlet setting for whether phone orders need staff confirmation before the kitchen sees them | Setting enforced by the server; alerts tested; e2e |
| 3.3 | Kitchen stations and KDS routing: stations per outlet, menu items routed to stations, a kitchen display per station with item states (preparing, ready, served), live | Routing and state transitions tested (no skipping, no duplicates under concurrency); e2e |
| 3.4 | Waiter interface and assistance: a phone-first waiter view of their tables with live orders and states; guests call a waiter or ask for the bill; handover from the phone | Requests reach only the table's waiter (or the outlet when unassigned); e2e |
| 3.5 | Table status engine: free / seated / ordered / served / bill requested / closed, derived on the server from sittings, orders and requests, shown live on a floor view | Status rules tested; live floor view e2e |

**As built in Task 3.2** (D-144 – D-150): `branch_settings` (migration 0015) holds the outlet's `order_confirmation` (`staff` default, or `auto`), read inside the order batch; automatic orders are stored `confirmed` with `auto_confirmed = 1` and no decider. `GET /tenant/branches/:id/counter` feeds the console Counter page (waiting orders, today's counts in IST, open tables) with chime, highlight, tab count and a 5-minute reminder (`apps/console/src/lib/alerts.ts`). Only confirmed orders will be routed to stations in 3.3.

**As built in Task 3.3** (D-151 – D-161): migration 0016 adds `kitchen_stations`, `menu_item_stations` (dish → station per outlet; no row = the default station) and `kitchen_items` (one per order line, keyed by the line id, so a line enters the kitchen once), and rebuilds `outbox_events` for the event `order.kitchen_updated`. Lines are queued in the confirmation's batch (staff or automatic); items move one step at a time with a batch assertion that every item is still where the request says, so concurrent taps make one change. Order progress is derived (`orderProgress`), not stored. Code: `apps/api/src/modules/kitchen/`, `packages/shared/src/kitchen.ts`, console `pages/Kitchen.tsx` and `pages/Stations.tsx`.

**As built in Task 3.4** (D-162 – D-169): migration 0017 adds `assistance_requests` (one open request per kind and sitting, by a partial unique index) and rebuilds `outbox_events` for `assistance.requested`, `assistance.updated` and `table.updated`. Who sees a request is decided when it is read, from the table's active assignment (the waiter, or everyone with `assistance.handle` when the table has none), so it follows handovers. Live events carry the waiter as `audience`, and the outlet hub sends them only to that member's connections. The console's My tables page is the phone-first waiter screen (`GET /tenant/branches/:id/waiter`). Code: `apps/api/src/modules/assistance/`, `packages/shared/src/assistance.ts`, console `pages/MyTables.tsx`, guest `HelpPanel.tsx`.

**As built in Task 3.5** (D-170 – D-174): no migration. `floorTableStatus` in `packages/shared/src/floor.ts` derives free / seated / ordered / served / bill requested / closed from the open sitting, its orders' stages (from kitchen items) and open requests, or from when the last sitting closed (closed for 5 minutes, then free). `GET /tenant/branches/:id/floor` reads each fact once for the whole outlet and returns tiles by floor with counts and the next time-based change; the console Floor page is live on dining, order, assignment and `table.updated` events. Code: `apps/api/src/modules/floor/`, console `pages/Floor.tsx`. Phase 3 is complete.

### Phase 4 — Billing and payments (task sequence)

| Task | Scope | Acceptance |
|---|---|---|
| 4.0 | Price list on the public home page and plan choice at sign-up, both from `GET /plans` | Each plan on the list becomes the account's trial unchanged; hidden plans refused; e2e price list → sign-up → subscription |
| 4.1 | Staff order entry (POS): counter and waiters add orders to a table, priced by the server like guest orders (takeaway tickets left for a later decision) | Same pricing and idempotency as guest orders; permission tests; e2e |
| 4.2 | Bill engine: one bill per sitting from its confirmed orders; GST per rate (CGST/SGST), discounts with a reason and permission, optional service charge, rounding; open → final | Pure, tested calculation in `packages/shared`; totals in integer paise; a final bill cannot change |
| 4.3 | Invoices with GST numbering: a gapless series per outlet and financial year, an immutable copy of the bill | Concurrent finalising never repeats or skips a number |
| 4.4 | Payment abstraction; cash (tendered and change) and card/UPI recorded by staff with a reference | Idempotent; a bill is settled only when payments cover it; `payment.cash` |
| 4.5 | Online payments through the gateway: server-created payment, guest pays from the phone, confirmed only by a verified webhook or server-side check | Never trusts the browser; signed-webhook and replay tests with a test adapter; live only with keys (D-016) |
| 4.6 | Split and partial payments: by amount, equally or by items, several payers per bill | Sum rules and concurrency tested |
| 4.7 | Refunds and credit notes (`refund.approve`), full or partial, cash and gateway | Never more than paid; audited |
| 4.8 | Receipts: printable receipt (browser print), a receipt link for the guest; email/WhatsApp when providers are connected | e2e print view |

**As built in Task 4.0** (D-183, D-184): no migration or API change. `apps/console/src/lib/plans.ts` holds every plan text and figure used by the home page's price list (`components/home/Pricing.tsx`), the sign-up form, the Subscription page and the Super Admin's Plans page. `RELEASED_PLAN_FEATURES` in `packages/shared` names the features that exist today.

**As built in Task 4.1** (D-190; D-017 online-only): migration 0018 rebuilds `orders` (nullable `guest_session_id`/`guest_number`, new `taken_by_user_id`, `orders_source_check`) together with `order_items`, `order_item_addons` and `kitchen_items`, data unchanged. `POST /tenant/tables/:tableId/orders` (`order.create`) runs `takeOrder` in `modules/orders/service.ts`: the same `priceAgainstMenu` and line rows as guest orders, one batch that opens the sitting unless open, guards the table, sitting, menu versions and plan limit, stores the order confirmed by its taker, queues it in the kitchen and writes the audit entry (`order.taken`) and an `order.confirmed` event. Order DTOs carry `guest | null` and `takenBy`; guests get `takenByStaff`. The console's **Take order** page (`pages/TakeOrder.tsx`, `lib/pos.ts`) uses the shared basket (`packages/shared/src/cart.ts`, moved from the guest app).

**Customers and UPI code** (D-247, D-248): migration 0041 adds columns only. `takeOrder` stores the typed customer on the sitting and in `customers`; `issueBill` copies it to the bill (`customerFor`). `toBillDtos` adds `upi` to unpaid bills from `billing_settings` and `branch_settings`; the address is built by `upiPaymentUri` in `packages/shared/src/upi.ts`. Guests' own bill view carries neither.

**Deleting for good** (D-250, D-251): `modules/platform/clear.ts` holds `clearTenant` and `deleteTenant`, `delete-outlet.ts` holds `deleteOutlet`. Both read the tables and their order from the Drizzle schema, delete in chunks of 1,000 rows and end with one batch that also removes the parent row, so a row written meanwhile either goes with it or is refused by its foreign key. A table that belongs to an outlet needs a `branch_id` or a foreign key to a table that has one; anything else (a JSON list of outlet ids, say) must be handled in `unlist`.

**Ordering area** (D-249): `requireInOrderArea` in `modules/branches/settings.ts` is called by `joinTable` and `placeOrder`; the geometry is `checkOrderArea` in `packages/shared/src/location.ts`. `GET /public/tables/:token` says only that the outlet needs a location (`branch.needsLocation`), never where it is. The guest app asks the browser in `apps/guest/src/location.ts`.

**As built in Tasks 4.2 and 4.3** (D-186 to D-188, D-191 to D-193): migration 0019 adds `billing_settings` (one row per restaurant, versioned), `invoice_series` (last number per outlet and financial year), `bills` (issued bills only: invoice number, discount and who gave it, service charge rate and whether it was taken off, every amount, `tax_breakup` and `seller` as JSON, `paid_minor` for 4.4; CHECKs make the amounts add up, round off within −49…+50 paise, the total a whole rupee and `paid` mean paid in full) and `bill_lines` (unique `order_item_id`: a line is billed once). `modules/billing/` serves the settings, an outlet's billing list, a sitting's billing (draft + bills), one bill, and `issueBill`: idempotency key, waiting orders refused, prefix clash refused, the draft re-priced with `computeBill` and compared with what the screen sent, then one batch asserting the unbilled lines and the series are as read, advancing the series, storing the bill, its lines, the audit entry and a `table.updated` event; if another bill took the number first it retries with the next (up to 3 times). `buildOutletMenu` gives every dish the restaurant's effective GST rate and adds `gstRateBps` and `serviceChargeBps` to the outlet menu. Permissions `billing.settings.manage`, `bill.manage`, `bill.discount`. Console: **Bills** (`pages/Bills.tsx`, `lib/bills.ts`) and **Billing settings** (`pages/BillingSettings.tsx`); the menu editor no longer asks for a GST rate. The guest menu shows `chargesNote`.

**As built in Tasks 4.4 and 4.6** (D-194): migration 0020 adds `payments` (bill, outlet, method `cash`/`card`/`upi`/`online`, amount in whole rupees, cash received and change, reference, who paid, who took it and when; CHECKs tie cash to its change and card/UPI to a reference that is not a card number) and a unique `(id, branch_id, tenant_id)` index on `bills` for its foreign key. `modules/billing/payments.ts` `recordPayment`: `Idempotency-Key`, `payment.cash` in the bill's outlet, the due the screen showed must still be due, then one batch asserting the bill's `paid_minor` as read, storing the key, the payment and the new `paid_minor`/status, the audit entry (`payment.recorded`) and a `table.updated` event. Bill DTOs carry their payments; the outlet's billing view adds `takenToday` by method. Shared `payments.ts`: `recordPaymentSchema`, `splitEqually`, `lineShares`. Console: `components/BillPayments.tsx` on each issued bill (payments, due, the payment form and **Split the bill**).

**As built in Task 4.5** (D-195): migration 0021 adds `payment_gateway_accounts` (one per restaurant: provider, Key Id, encrypted key secret and its last 4 characters, encrypted webhook secret, random webhook token, on/off, version) and `gateway_orders` (one attempt per Razorpay order: bill, amount, status `created`/`paid`/`unapplied`, the guest place, Razorpay's payment id, our payment, the hold), plus a partial unique index on `payments(tenant_id, reference)` for `online`. `lib/secret-box.ts` (AES-GCM under `PAYMENT_CREDENTIALS_KEY`), `lib/crypto.ts` HMAC helpers, `lib/payments/gateway.ts` (the `PaymentGateway` interface; tests pass a fake through `createApp({ paymentGateway })`) and `razorpay.ts` (Orders and Payments APIs over `fetch`, 10 s timeout). `modules/gateway`: settings (`service.ts`), guest payment and webhooks (`online.ts`: `startOnlinePayment`, `confirmOnlinePayment`, `receiveWebhook`, `applyGatewayPayment`), routes at `/tenant/payment-gateway`, `/guest/bills`, `/guest/online-payments/:id/confirm` and `/webhooks/razorpay/:token`. The webhook token lookup is the only query not scoped to a restaurant; everything after it uses that restaurant's `TenantDb`. Staff payments assert no open attempt in their batch. Console: **Online payments** page (owner) and a hold notice on bills; guest app: `BillsPanel` loads Razorpay Checkout (`checkout.razorpay.com/v1/checkout.js`) only when a guest presses Pay.

**Fixes before 4.7** (D-196, D-197): the guest dev server uses the `/g/` base and answers `/t/<token>` (a Vite plugin in `apps/guest/vite.config.ts`); the console dev server forwards `/t/` and `/g/` to it; `GUEST_BASE_URL` is empty locally; `scripts/dev-phone.mjs` (`pnpm dev:phone`) serves the built apps over HTTPS on the network. `modules/guest/routes.ts` checks for `GUEST_APP_MARKER` before serving the guest page. `MembershipSummary.logoUrl` comes from a left join of `tenant_profiles` in `tenancy/repo.ts`; `components/Layout.tsx` shows it at the top of the sidebar and the phone top bar; `lib/qr.ts` `isLoopbackUrl` drives the localhost warning on **Tables & QR** and the print page.

**As built in Task 4.7** (D-198): migration 0022 rebuilds `bills` with `credited_minor` and `refunded_minor`, status `cancelled` and `bills_settlement_check` (money kept ≤ total − credited, refunds ≤ paid, the status in step), adds `credit_note_series`, `credit_notes` (number `<prefix>/C<n>` checked against its sequence, taxable + CGST + SGST = amount) and `refunds` (a bill payment or an unapplied gateway attempt; `pending`/`processed`/`failed`; a processed payment refund has its credit note). `billDueMinor` and `creditNoteSplit` in `packages/shared/src/refunds.ts` are used by the server and both screens. `lib/payments/razorpay.ts` gains `refundPayment` (receipt = our refund id) and `listRefunds`. `modules/refunds`: `issueCreditNote`, `refundPayment` (cash/card/UPI in one batch; online in three steps: pending row, Razorpay, record), `refundUnapplied`, `retryRefund`; routes `POST /tenant/bills/:id/credit-notes`, `POST /tenant/bills/:id/refunds`, `POST /tenant/online-payments/:id/refund`, `POST /tenant/refunds/:id/retry`, each answering with the bill. `BillDto` carries `creditedMinor`, `refundedMinor`, `creditNotes`, `refunds` and `unappliedOnline`, and each payment its `refundedMinor`; the guest's copy drops names and references. Console: `components/BillRefunds.tsx` on each bill; guest app: the bill's state and refunds. The fake Razorpay of the tests moved to `apps/api/test/helpers/gateway.ts`.

**As built in Task 4.8** (D-200): no API or schema change. `receiptRows` (`packages/shared/src/billing.ts`) gives the amount rows of a printed bill to the console and the guest app. Console: `pages/PrintBill.tsx` at `/bills/:id/print` (`size=a4|80mm`, `note=<credit note id>`) reads `GET /tenant/bills/:id` and sets `@page` for the paper; print styles hide the console around it. Guest app: `Receipt` in `BillsPanel.tsx` with print styles that show only the open receipt.

**As built after Task 4.8** (D-201 to D-205, owner requests): `modules/insights` (`GET /tenant/dashboard`, tenant-scoped day figures: orders, sales less credit notes, collected less refunds, seated tables). `modules/platform/insights.ts` (`GET /platform/insights`, `GET /platform/tenants/:id/insights`) reuses those tenant-scoped queries for one restaurant and adds platform-wide ones in `platform/repo.ts` (marked `tenant-scope: platform`); day numbers are India days cast to integers in SQL. The audit list returns `names` for the ids it mentions (`auditNames` in `audit/repo.ts`, ids passed as one JSON value because D1 caps bound parameters). `modules/auth/reset.ts` with table `password_reset_tokens` (migration 0023): `POST /platform/tenants/:id/password-reset-links` (Super Admin) and `POST /auth/reset-password` (public, rate-limited). Console: `KitchenDoodles`, `UsageMeter`, `Growth` charts, `lib/activity.ts` (audit entries to sentences), pages `ResetPassword`, `admin/AdminGrowth`, `admin/TenantPanels`.

**UI polish (D-206)**: shared `Section` and `FilterSelect` in `components/ui.tsx`; styles `.section__head`, `.create-form`, `.table--fixed` with `col-*` widths, `quiet-danger`, `.form-narrow`, `.plan-grid`/`.plan-card`, `.tenant-overview`. Pages keep their APIs; only layout and the order of steps changed (e2e steps open the create forms first).

**Guest menu templates and QR studio (D-208)**: `packages/shared/src/templates.ts` holds the template registry (palette, fonts, supported options) and the contrast rules; `designs.ts` the zod schemas for the guest design and the QR/stand design. API module `modules/designs` (tables `guest_menu_designs`, `qr_designs`, migration 0024) keeps a draft and a published copy with a version; `modules/public` adds the published design to the table response. The guest app picks a `TemplateView` by id and sets CSS variables from the resolved palette; menu, basket and ordering stay in `App.tsx`, `MenuView.tsx` and `CartSheet.tsx` for every template. Adding a template: one `TEMPLATES` entry, one view file registered in `templates/index.ts`, one CSS block. Console previews load the real guest page in an iframe (`?preview`, design sent by `postMessage`), so a preview cannot drift from what guests see. QR PNGs are drawn on canvas in the browser (`lib/qr-render.ts`, `lib/stand-render.ts`) from the table's own address.

**Local server and demo seed (D-209)**: `scripts/dev.mjs` (`pnpm dev`, `pnpm dev:all`) replaces `scripts/dev-phone.mjs`; it sets `GUEST_BASE_URL` to the network address and `--local-protocol https`, and builds when sources are newer than `apps/console/dist`. `lib/qr.ts` `isLoopbackUrl` and the localhost warnings are removed. `scripts/seed-demo.mjs` drives the public API with a cookie jar; data in `scripts/demo/` (`demo.json`, `menu.json`, `images/`). The Neon `Headline` (`apps/guest/src/templates/neon.tsx`) fits its words with a `ResizeObserver`. Console: `DevicePreview` takes `fitHeight`; `.variant-row`, `.inline-form`, `.toolbar` align buttons with fields through `--field-label-offset`; Tables shows a code in a `qr-row` under its table.

**Staff duty, waiter assignment and notifications (D-210)**: shared `packages/shared/src/staff.ts` (kinds, who receives them, schemas, text). API module `modules/staff`: `repo.ts` `autoAssign` returns statements the callers append to their own batch (`dining/service.ts` join, `orders/service.ts` place and take), `notify` builds one `INSERT…SELECT` fan-out with `ON CONFLICT DO NOTHING` on the dedupe key; `service.ts` duty, list, read, preferences; `sweep.ts` purge, called by the realtime sweep. Tables `staff_duty`, `staff_notifications`, `staff_notification_prefs` (0025). Console: `components/Staffing.tsx` (waiter board hook, `WaiterControl`, `DutySwitch`, `DutyPanel`, `StaffingSettings`) and `components/Notifications.tsx` (polling hook and bell), used by Floor, Orders, Counter, Open tables, Assignments, My tables and Account.

**Customer accounts (D-211)**: `customers.name` (0026); `customers/repo.ts` `shareName`, `renameCustomer`, `customerOrders`, `countVisits`; `customers/service.ts` `account`; route `GET /guest/session/account`. `GuestSessionDto.customer` carries name, since and returning. Guest app `AccountPanel.tsx` inside the phone panel.

**Console UI audit (D-212)**: design tokens in `apps/console/src/styles.css` now include a type scale (`--text-2xs` to `--text-4xl`), `--radius-xs`/`--radius-md` and table surface colours; every console font size and radius uses them. Tables that opt into `table--stack` render as labelled cards under 640 px; `lib/stackTables.ts` (started from `main.tsx`) copies each column heading onto its cells as `data-label`. Touch screens get 44 px hit areas and 16 px form text from one rule at the end of `styles.css`. Home-page headings inherit their section's colour (`home.css`).

**Guest app audit (D-213)**: the guest sheets (dish and basket) keep their action in a sticky `.sheet__order` footer, so it is always on screen; `priceLabel` uses no-break spaces inside each size–price pair; `designStyle` sets `--guest-on-accent` (black or white, whichever reads better on the accent) for text on the accent. All four templates are checked in preview and live at phone, landscape phone, tablet and desktop sizes; the e2e journey runs each template at 360, 844×390, 834 and 1280 px.

**Guest app shell, tracking and account (D-214)**: `App.tsx` owns the guest's place (`useGuest`) and the table's orders (`useTableOrders`) in `useGuest.ts`, and renders `Shell.tsx` (`AppBar`, `TabBar`, `HelpFab`, `TableActionsSheet`) around four views: the menu (always mounted, hidden when another tab is open), Orders (`OrderTracker` for the order this phone just placed or its latest one on its way, then all orders at the table), Table (`TablePanel`, bills, help) and Account (`PhonePanel` to sign in, then `AccountView`). `tracking.ts` maps `status` and `progress` to steps; nothing is guessed. `GuestDesign.tableActions` (`TABLE_ACTION_PLACEMENTS`) places the waiter button. API: `PATCH /guest/session/account` (`updateCustomerPreferencesSchema`, `customers.service.updatePreferences`) and `GET /guest/session/account/orders/:orderId` (`orders.service.customerOrder`: the order's guest place must belong to the same verified customer in the same tenant). Styles in `apps/guest/src/shell.css` use only the template tokens. `templates/DishPhoto.tsx` renders every dish photo with a fallback.

**Order channels (D-215)**: `packages/shared/src/channels.ts` defines sources, fulfilment types, capture modes, platform payment statuses and `platformOrderBodySchema` (the normalised platform order, also the body an integration will send, D-216). `orders/platform.ts`: `recordPlatformOrder` (duplicate lookup, totals check, menu matching with `matchLines`, one batch with lines, add-ons, kitchen queue for manual capture, audit and outbox; a unique violation is read as the duplicate), `captureOrder` (`POST /tenant/orders/platform`, Idempotency-Key, `order.external.capture`), `cancelPlatformOrder` (`POST /tenant/orders/:id/cancel`) and `setPlatformPayment` (`PATCH /tenant/orders/:id/platform-payment`). `GET /tenant/branches/:id/orders` takes `source` and `fulfilment`. Kitchen tickets and order DTOs carry `source`, `fulfilment` and `platform`; the dashboard has `bySource`. Console: `pages/PlatformOrder.tsx`, badges from `lib/channels.ts`.

**Order aggregator integrations (D-216)**: `packages/shared/src/integrations.ts` (providers, states and allowed transitions, schemas, DTOs, `signedPayload`). Module `modules/integrations/`: `repo.ts` (tenant-scoped reads and writes, including the in-batch `isActiveSql` assertion and `queueCallback`), `admin.ts` (platform-wide: providers, list, detail, `decide`), `service.ts` (request, connect, rotate, disconnect, callback address, mappings; secrets sealed with `lib/secret-box.ts` under `integration:<tenant>:<id>`), `intake.ts` (`receiveDelivery`: token lookup across tenants, HMAC and replay window, delivery record per delivery id, then `recordPlatformOrder` or `cancelPlatformOrder`), `callbacks.ts` (`dispatchCallbacks`, run by `realtime/delivery.ts` `sweep()` each minute) and `routes.ts` (`/tenant/integrations*`, `/platform/integration*`, `/webhooks/orders/:token`). `orders/service.ts` `decideOrder` and `orders/platform.ts` `cancelPlatformOrder` queue status reports for integration orders. Console: `pages/Integrations.tsx`, `pages/admin/AdminIntegrations.tsx`. Partner contract: `docs/integrations.md`.

**A restaurant's own price and limits (D-217)**: `packages/shared/src/plan-overrides.ts` (kinds, `effectivePriceMinor`, `ruleAt`, schemas, DTOs, `higherPlans`). `subscriptions/service.ts` `entitlements()` now returns `plan` with the restaurant's own limits merged (`withLimitOverrides`) and `standardPlan` as sold; every limit check reads `plan`. `subscriptions/overrides.ts`: `overridesView` (pricing per period, limits with use and room, price history, requests, upgrade options), `setPrice`, `setLimit`, `requestUpgrade`, `cancelUpgrade`, `decideUpgrade`; `subscriptions/admin.ts`: pending requests across restaurants. Routes: `POST /tenant/subscription/upgrade`, `POST /tenant/subscription/upgrade/:id/cancel`, `POST /platform/tenants/:id/subscription/prices`, `PUT /platform/tenants/:id/subscription/limits`, `POST /platform/tenants/:id/subscription/requests/:rid/decision`, `GET /platform/plan-requests`. Console: `pages/Subscription.tsx`, `pages/admin/TenantPlanPanel.tsx`, the list on `AdminPlans.tsx`.

**Plan discounts and social links (D-253, D-254)**: `planPriceFor(plan, period)` in `packages/shared/src/subscriptions.ts` returns list price, payable price and discount; nothing else computes a plan's price. `modules/plans/service.ts` merges the discounts sent (null removes one) and refuses one above the price. `subscriptions/overrides.ts` puts a restaurant's own price first (`pricingFor`), adds `planDiscount` to each price line, and `planPrices` gives the Super Admin what this restaurant pays on every plan. `packages/shared/src/social.ts` checks an address per platform; `modules/social/` serves the public list and the Super Admin's. Console: `pages/admin/AdminPlans.tsx`, `AdminSocial.tsx`, `components/WasPrice.tsx`.

**Public website (D-255)**: console only, no API change. `components/site/Site.tsx`: `SiteLayout` and `AccountLayout` (route elements in `router.tsx`), the header with its phone menu, the footer with the registration form, and `useSitePlans()`, the one load of `GET /plans` a page shares. `components/site/RegisterForm.tsx` is the form of `/register` and the footer. `lib/site-features.ts` holds the text of the features pages; `needs` names a plan feature, and `site-features.test.ts` fails if it is not released. `pages/Features.tsx` draws the list and one feature; `components/site/FeatureArt.tsx` its illustrations, in HTML and CSS. To add a feature page, add an entry there.

**Mini games (D-218)**: `apps/guest/src/games/`. Pure logic (`tictactoe.ts`, `ludo.ts`, `ladders.ts`, `snake.ts`, `merge.ts`, `memory.ts`, `rps.ts`, `quiz.ts`, `rng.ts`) tested in `games.test.ts`; `sound.ts` (Web Audio tones, mute, page visibility, best scores); `catalogue.ts` lists the games as `React.lazy` chunks; `GameCorner.tsx` (in the orders tab under the tracker, active orders only) lazily loads `GameSheet.tsx` (a modal `<dialog>` with the order's live status, mute and **Back to your order**; `games.css` loads with it). No API calls.

**Legal pages (D-219)**: `packages/shared/src/legal.ts` (pages, detail fields, `fillLegal`, schemas, DTOs). `modules/legal/`: `defaults.ts` (starting text), `service.ts` (list, page, admin view, set and reset a page, set details), `routes.ts` (`GET /api/v1/legal`, `GET /api/v1/legal/:slug`; Super Admin: `GET /platform/legal`, `PUT|DELETE /platform/legal/pages/:slug`, `PUT /platform/legal/details`). Tables `legal_pages`, `legal_details` (platform-wide, no tenant). Console: `pages/Legal.tsx`, `pages/admin/AdminLegal.tsx`, `lib/markdown.tsx`.

**Documentation kept by tests (D-220)**: the role matrix in `docs/roles-and-permissions.md` is compared with `ROLE_PERMISSIONS` by `apps/console/src/lib/role-matrix.test.ts`; the tenant isolation sweep is `apps/api/src/modules/tenancy/isolation.test.ts`. Journey: `docs/end-to-end-customer-journey-and-workflow.md`; test plan: `docs/test-plan.md`.

### Phase 5 — Inventory, recipes, procurement, food cost (task sequence)

Behind the plan feature `inventory` (Professional and Enterprise). New permissions `inventory.view` (stock, recipes, reports) and `inventory.manage` (ingredients, counts, wastage, suppliers, purchase orders). Quantities are whole numbers in the smallest unit (grams, millilitres or pieces); costs are integer paise per 1,000 units (per kg, litre or 1,000 pieces) so no floating point is stored. Stock is a ledger per outlet: every change is a `stock_movements` row and the balance is kept beside it in the same D1 batch.

| Task | Scope | Acceptance |
|---|---|---|
| 5.1 ✅ | Ingredients (restaurant-wide: name, unit, category) and stock per outlet: opening stock, balance, reorder level; movement ledger (D-222: tables `ingredients`, `stock_levels`, `stock_movements`; module `apps/api/src/modules/inventory`; console `/inventory`) | Tenant isolation and branch scope tested; balance always equals the sum of movements |
| 5.2 ✅ | Recipes: what one portion of each dish (per price option) and each add-on option uses; cost of a portion from current ingredient costs (D-223: table `recipe_lines`, migration 0033; `GET /tenant/recipes`, `PUT /tenant/recipes/variants/:id`, `PUT /tenant/recipes/addon-options/:id`; console Inventory → Recipes) | Pure costing in `packages/shared`, tested; recipe changes audited |
| 5.3 ✅ | Automatic use: confirming an order takes its recipes' ingredients out of the outlet's stock in the same batch; cancelling puts them back; stock may go below zero (flagged, never blocks a sale) (D-232: `useStock`/`returnStock` in `modules/inventory/repo.ts`, called from every place an order is confirmed or cancelled) | Exactly once per order line, under retries and concurrent confirmations |
| 5.4 ✅ | Stock counts, wastage and adjustments with reasons; low-stock list on the dashboard and inventory page (D-233: `POST /tenant/branches/:id/stock/counts`, `POST …/stock/:ingredientId/changes`, `lowStock` in `GET /tenant/dashboard`) | Variance of a count recorded as its own movement; audited |
| 5.5 ✅ | Suppliers and purchase orders: draft → sent → received (in parts); receiving adds stock and updates the ingredient's cost by weighted average (D-234: tables `suppliers`, `purchase_orders`, `purchase_order_lines`, `purchase_receipts`, migration 0038; module `modules/purchasing`; `/tenant/suppliers`, `/tenant/branches/:id/purchase-orders`, `/tenant/purchase-orders/:id` with `send`, `cancel`, `receipts`) | Never received twice; costs in integer paise |
| 5.6 ✅ | Food cost: expected use from sales against actual use from counts, food cost % per dish and period, variance by ingredient (D-235: `GET /tenant/branches/:id/food-cost?from=&to=`; figures in `foodCostReport`, `packages/shared`) | Figures checked against a worked example in tests |

### Phase 6 — Customers, loyalty, coupons, reviews (task sequence)

Behind the plan feature `loyalty` (Professional and Enterprise), except 6.4. Permissions `customer.view`, `customer.manage`, `promotion.manage`, `feedback.manage`. Migration 0039.

| Task | Scope | Acceptance |
|---|---|---|
| 6.1 ✅ | Customers (D-236): `modules/crm` (`GET, POST /tenant/customers`, `POST …/lookup`, `GET, PATCH, DELETE …/:id`, `POST …/:id/points`); segments in `packages/shared/src/crm.ts`; console `/customers`, `/customers/:id` | Tenant isolation, outlet scope, numbers masked and out of the log, removal leaves nothing behind |
| 6.2 ✅ | Loyalty (D-237): `modules/loyalty` (`GET, PUT /tenant/loyalty-settings`; tables `loyalty_settings`, `bill_customers`, `loyalty_entries`); `settleBill` in the batches of `billing/payments.ts`, `gateway/online.ts` and `refunds/service.ts` | Balance always equals the ledger; earned once on every payment path; reversed by refunds; never spent twice |
| 6.3 ✅ | Coupons (D-238): `/tenant/coupons*`, `POST /tenant/dining-sessions/:id/offer` (quote), `customerId`, `couponCode`, `redeemPoints` when issuing a bill, `GET /guest/offers`; tables `coupons`, `coupon_redemptions` | Limits hold for two bills issued at the same moment |
| 6.4 ✅ | Feedback (D-239): ratings of food, service, ambience, kind; `PATCH /tenant/feedback/:id`, `GET /tenant/feedback/summary` | Version checked, audited, outlet scope |

### Phase 7 — Analytics, staff performance; takeaway, delivery, reservations (task sequence)

Reports are behind the plan feature `advanced_reports`, several outlets at once behind `multi_branch_reports`. Permissions `report.financial.view`, `report.operations.view`, `report.staff.view`, `expense.manage`. Migration 0040.

| Task | Scope | Acceptance |
|---|---|---|
| 7.1 ✅ | Sales and profit (D-240, D-241): `modules/reports` (`GET /tenant/reports`, `/reports/sales`, `/reports/profit`; `/tenant/running-costs*`); periods, groups, CSV in `packages/shared/src/reports.ts`; tables of the page, print and file in `apps/console/src/lib/reports.ts`; console `/reports` | Every breakdown agrees with the totals; recorded and estimated costs told apart; outlet scope; plan |
| 7.2 ✅ | Operations (D-242): `GET /tenant/reports/operations` | Forgotten taps and timed-out tables do not distort averages |
| 7.3 ✅ | Staff and attendance (D-243): `modules/attendance` (`/tenant/shifts*`), `GET /tenant/reports/staff`; `startShift`/`afterDuty` in the batches of `modules/staff/service.ts`; table `staff_shifts` | One open shift per person under simultaneous taps; corrections audited; outlet scope |
| 7.4 | Takeaway and delivery | Not started |
| 7.5 | Reservations and waiting list | Not started |
