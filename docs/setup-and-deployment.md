# Setup and deployment guide

Everything needed to run DineGrid on your computer, and to put it on Cloudflare: every command, where to run it, and which SQL runs against which database.

**Contents**

1. [What you need](#1-what-you-need)
2. [Local setup, step by step](#2-local-setup-step-by-step)
3. [The database: every table and the SQL that creates it](#3-the-database-every-table-and-the-sql-that-creates-it)
4. [Which SQL runs where](#4-which-sql-runs-where)
5. [First deployment to Cloudflare](#5-first-deployment-to-cloudflare)
6. [Every later deployment](#6-every-later-deployment)
7. [Configuration reference](#7-configuration-reference)
8. [Useful SQL for checking a database (read-only)](#8-useful-sql-for-checking-a-database-read-only)
9. [Troubleshooting](#9-troubleshooting)

All commands are run from the **repository root** (`dinegrid/`) unless a step says otherwise.

---

## 1. What you need

| For | You need |
|---|---|
| Local development | Node.js **22.12 or newer**, pnpm **10** (`corepack enable` installs the pinned version), Git. No Cloudflare account. |
| Browser tests | Playwright's Chromium (installed once, see 2.8) |
| Deployment | A Cloudflare account on the **Workers Paid** plan; a domain on Cloudflare (for your own address, optional at first); a Turnstile widget |
| Later phases | Email provider, SMS/OTP provider (with TRAI DLT registration), payment gateway — not needed yet |

---

## 2. Local setup, step by step

### 2.1 Get the code and install

```bash
git clone <your-repository-url> dinegrid
```

```bash
cd dinegrid
```

```bash
corepack enable
```

```bash
pnpm install
```

### 2.2 Create the local database

```bash
pnpm db:migrate:local
```

This applies every file in `apps/api/migrations/` (in name order) to a local SQLite file under `apps/api/.wrangler/state/`. Wrangler records each applied file in the `d1_migrations` table, so running it again applies only new files. No SQL needs to be typed by hand.

Check what is applied:

```bash
pnpm --filter @dinegrid/api db:migrations:local
```

### 2.3 Create your Super Admin (local)

```bash
SUPER_ADMIN_PASSWORD='choose-a-long-password' pnpm --filter @dinegrid/api create-super-admin --email you@example.com --name "Your Name"
```

The script hashes the password on your machine, writes one SQL `INSERT` into a temporary file, runs it with Wrangler against the local database, deletes the file and checks the result. To give Super Admin rights to an account that already exists, use `--email … --promote` instead of a password.

### 2.4 Start the API

```bash
pnpm dev
```

The API answers at <http://localhost:8787/api/v1/health>. `pnpm dev` runs with `APP_ENV=local`, so sign-up works without Turnstile.

### 2.5 Start the console

In a second terminal:

```bash
pnpm dev:console
```

Open <http://localhost:5173>: `/` is the public home page, `/login` and `/register` the sign-in and sign-up pages, and the console starts at `/dashboard`. Vite forwards `/api` requests to the API on port 8787. The home page's fonts are plain files in `apps/console/public/fonts` (with their licences) and are deployed with the console; nothing to configure.

**The guest app** (what a table's QR code opens on a phone) runs separately, in a third terminal:

```bash
pnpm dev:guest
```

It serves `http://localhost:5174/t/<token>` and also forwards `/api` to port 8787. Locally, `pnpm dev` sets `GUEST_BASE_URL=http://localhost:5174`, so the QR codes and links the console shows under **Tables & QR** open this guest app.

To see the production layout instead (console, guest app and API on one address), build both once; the API then serves them at <http://localhost:8787>, the guest app at `/t/<token>`:

```bash
pnpm build
```

`pnpm build` builds the console first and then the guest app into `apps/console/dist/g/`. The order matters: building the console empties `apps/console/dist`.

### 2.6 Try it

1. Open `/register`, create a restaurant (it starts as **active** locally, because local `REGISTRATION_REQUIRES_APPROVAL` is `false`).
2. Add an outlet, invite a staff member, open the invitation link in a private window.
3. Sign in as the Super Admin (another browser or private window) to see `/admin/tenants` and `/admin/plans`.
4. Under **Tables & QR** add a floor and a table; under **Menu** add a category, an item and maybe an add-on group. Open the table's QR address (the link under **Show QR**): the guest app shows the menu. Mark the item sold out under **Menu availability** and reload the guest page.
5. On the guest page tap **Join table**, tap a dish, choose a size and **Add to order**, then **View order** and **Place order**. In the console, **Orders** shows the order under **New**: confirm it or turn it down, and the guest page shows which (it refreshes every 20 seconds, or tap **Refresh**).

### 2.7 Run the checks

```bash
pnpm check
```

Typecheck, lint, formatting, the migration drift check, the tenant-isolation guard, and all unit/integration tests. Tests create their own databases; they never touch your local data.

### 2.8 Run the browser tests

Once per machine:

```bash
pnpm --filter @dinegrid/console exec playwright install chromium
```

Then:

```bash
pnpm e2e
```

This builds the console and the guest app, starts the API on port 8788 with a **separate, fresh** database in `apps/console/.e2e-state/`, creates a test Super Admin, and runs the journey in Chromium.

### 2.9 Reset the local database

Stop `pnpm dev`, delete the local state and migrate again:

```bash
rm -rf apps/api/.wrangler/state
```

```bash
pnpm db:migrate:local
```

Then repeat 2.3.

### 2.10 Local secrets (optional)

Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` (git-ignored). To try Turnstile locally, use Cloudflare's test keys:

- `apps/api/.dev.vars`: `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA`
- `apps/console/.env.local`: `VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA`

To try online payments locally (Task 4.5), give the server its encryption key, then restart the API:

```bash
openssl rand -base64 32
```

Put the output in `apps/api/.dev.vars` as `PAYMENT_CREDENTIALS_KEY=<output>`. Then sign in as an owner, open **Online payments** and paste your Razorpay **test** Key Id and key secret (Razorpay Dashboard → Account & Settings → API Keys). Guests can then pay a bill with Razorpay's test cards or UPI. Webhooks need an address Razorpay can reach, so locally the phone's confirmation records the payment.

---

## 3. The database: every table and the SQL that creates it

DineGrid uses **Cloudflare D1** (SQLite). The schema is written in TypeScript (`apps/api/src/db/schema/*.ts`); from it, drizzle-kit generates plain SQL files in `apps/api/migrations/`. **Those SQL files are the only thing that ever changes a database's structure.**

Conventions for every table: ids are UUIDv7 text; times are Unix milliseconds (UTC); money is integer paise; enums are text with a `CHECK`; tenant-owned tables have `tenant_id` and are only reached through the tenant-scoped data layer.

| Migration file (run in this order) | Tables it creates | What they hold | Tenant-owned |
|---|---|---|---|
| `0000_init.sql` | `tenants` | One row per restaurant: slug (web address), name, status (`pending`, `active`, `suspended`, `closed`), currency | — (the tenant itself) |
| | `users` | Every person who can sign in: email (unique, lower-case), password hash, name, platform role (`super_admin` or none), status | No (one account can belong to several restaurants) |
| `0001_auth_sessions.sql` | `auth_sessions` | Signed-in sessions: SHA-256 of the cookie token (never the token), active restaurant, idle and absolute expiry, revoked time | No |
| | `rate_limits` | Fixed-window counters for login, sign-up and other limits | No |
| `0002_memberships.sql` | `memberships` | Who works where: user + restaurant + role (owner, restaurant manager, branch manager, counter, waiter, kitchen manager, kitchen staff, accountant), all-outlet flag, status | Yes |
| `0003_branches.sql` | `branches` | Outlets: name, code (unique per restaurant), address, GST state code, PIN, phone, GSTIN (checked against the state), status (`active`/`archived`) | Yes |
| `0004_staff_invitations.sql` | `membership_branches` | Which outlets a member limited to some outlets may work in (composite keys stop cross-restaurant links) | Yes |
| | `invitations` | Staff invitations: email, role, outlets, SHA-256 of the link token, 7-day expiry, status (`pending`, `accepted`, `revoked`); one open invitation per email per restaurant | Yes |
| `0005_audit_logs.sql` | `audit_logs` | Append-only history of every change (who, what, when, from which IP); written in the same batch as the change. Platform events have no tenant | Yes (or platform) |
| `0006_subscriptions.sql` | `subscription_plans` | The three plans: prices per month/quarter/year (paise), limits (outlets, staff, tables, monthly orders, storage; `NULL` = unlimited), features, public/placeholder flags. **Seeds Starter, Professional, Enterprise with placeholder values** | No |
| | `subscriptions` | One per restaurant: plan, stored status (`trialing`/`active`), billing period, trial end, paid-until date | Yes |
| | `batch_assertions` | Always empty. A guard inserts into it to abort a batch when a limit would be exceeded (its `CHECK(0)` always fails) | No |
| `0007_profile_branding.sql` | `media_assets` | Uploaded logos and banners: R2 object key, type, size, pixel size, SHA-256, deleted/purged times | Yes |
| | `tenant_profiles` | One per restaurant: legal name, contact, description, website, colours, font, theme, promotion message, current logo and banner, edit version | Yes |
| `0008_floors_tables_qr.sql` | `floors` | Areas of an outlet ("Ground floor", "Terrace"): name (unique per outlet), display order, status (`active`/`archived`) | Yes |
| | `dining_tables` | Tables: floor, outlet, code as printed (unique per outlet, e.g. `T1`, `A-12`), seats (1–50), display order, status. Composite keys keep a table, its floor and its outlet in one restaurant | Yes |
| | `qr_codes` | The code printed on each table: a 32-character random token (the address is `<GUEST_BASE_URL>/t/<token>`), revoked time. At most one working (not revoked) code per table | Yes |
| `0009_table_assignments.sql` | `table_assignments` | Which waiter serves which table: waiter, who assigned, previous assignment (handover), note, assigned and released times, who released and why (`handover`, `unassigned`, `staff_changed`, `table_archived`). History is never overwritten; one active waiter per table | Yes |
| `0010_menu_catalogue.sql` | `media_assets`, `tenant_profiles` | **Rebuilt, data kept**: `media_assets` now also holds menu item photos (stored under `tenants/<id>/menu/`). SQLite cannot change a `CHECK`, so both tables are copied, the old ones dropped and the copies renamed, in an order that never breaks a foreign key. Tested on a database that already has a logo | (as above) |
| | `menu_categories` | Menu sections ("Starters", "Mains"): name (unique per restaurant), description, order, status | Yes |
| | `menu_items` | Dishes and drinks: category, name (unique per category), description, veg / non-veg / egg, GST rate (basis points, default 5 %), photo, order, status, edit version | Yes |
| | `menu_item_variants` | Sizes or portions with their price in paise ("Half", "Full"; "Regular" alone). Every active item has at least one. Dropped variants are archived, not deleted | Yes |
| | `addon_groups` | Extras or choices offered with items ("Toppings", "Spice level"): how many a guest must and may pick, status, edit version | Yes |
| | `addon_options` | The choices in a group, each with an extra price (0 for free) and a veg / non-veg / egg mark | Yes |
| | `menu_item_addon_groups` | Which groups an item offers, in order | Yes |
| | `menu_item_outlets` | Items that are not simply available in an outlet: `sold_out` (for now) or `hidden` (not sold there). No row means available | Yes |
| `0011_dining_sessions.sql` | `dining_sessions` | One sitting at a table: opened when the first guest joins from the QR code, closed by staff, by 4 hours without activity (`expired`) or by archiving the table or outlet. Waiter at opening, opened / last activity / closed times, who closed it. At most one open sitting per table | Yes |
| | `guest_sessions` | One phone at a sitting: guest number (Guest 1, 2, …), optional first name, SHA-256 of the phone's cookie secret (never the secret), last seen, cookie expiry, and when and why it ended (`left`, `session_closed`, `moved`) | Yes |
| `0012_customers_otp.sql` | `customers` | A restaurant's customers: mobile numbers verified by a one-time code (`+91` and ten digits), one row per restaurant and number, first and last verification time. Restaurants never share customers | Yes |
| | `guest_sessions` | **Rebuilt, data kept**: adds `customer_id` (the verified number linked to this place at the table). SQLite cannot add a foreign key to an existing table, so it is copied, the old one dropped and the copy renamed; existing guests start unverified. Tested on a database with a guest already at a table | (as above) |
| | `otp_challenges` | One code sent to a number for a guest's place: SHA-256 of the code (never the code), tries used (at most 5), provider name, sent / expiry (5 minutes) / used times | Yes |
| `0013_orders.sql` | `dining_sessions` | **New index only**: unique `(id, table_id, branch_id, tenant_id)`, so an order's table, outlet and sitting must belong together | (as above) |
| | `orders` | One order from a guest's phone: outlet, table, sitting, guest place, number (#1, #2, … unique per outlet), status (`placed`, `confirmed`, `rejected`), the guest's number and name at the time, note, items / GST / total in paise, whether prices included GST, placed and decided times, who decided and the reason when turned down, version | Yes |
| | `order_items` | The lines of an order as priced then: menu item and size, **copies** of their names, veg / non-veg / egg, quantity (1–20), unit price, GST rate, items / GST / total, kitchen note. Later menu edits never change these | Yes |
| | `order_item_addons` | Add-ons chosen for a line, with copies of the group and option names, price and food mark | Yes |
| | `idempotency_keys` | The `Idempotency-Key` of each order request for 24 hours (per guest place): SHA-256 of the request and the order it produced, so a retried request returns the same order instead of placing a second one | Yes |
| `0014_outbox.sql` | `outbox_events` | Live-update events (Task 3.1), written in the same batch as the change they announce: outlet, sitting (if any), type (`order.placed`, `dining.closed`, `assignment.changed`, …), what changed (entity type and id), a few words for staff notices (JSON), and delivery state (delivered time, tries, next try, failed time, last error). Delivered rows are deleted after 24 hours and failed ones after 7 days by the minute cron | Yes |
| `0015_counter.sql` | `branch_settings` | Settings of one outlet (Task 3.2), one row created the first time a manager changes them; no row means the defaults. `order_confirmation`: `staff` (default; staff confirm each phone order) or `auto` (orders are confirmed when placed), when it was changed and by whom | Yes |
| | `orders`, `order_items`, `order_item_addons` | **Rebuilt, data kept**: `orders` gains `auto_confirmed` (1 when the outlet confirmed the order automatically; then nobody is named as the decider and the decision time equals the placing time, enforced by a CHECK). SQLite cannot change a CHECK in place, and the two tables under `orders` reference it, so the migration copies all three, drops the old ones and renames the copies (`docs/database.md`). Existing orders get `auto_confirmed = 0`. Apply it when no orders are being placed (seconds on a small database) | (as above) |
| `0016_kitchen.sql` | `orders` | **New index only**: unique `(id, branch_id, tenant_id)`, so a kitchen item's outlet is always its order's outlet | (as above) |
| | `kitchen_stations` | Kitchen stations of an outlet (Task 3.3): name (unique among the outlet's active stations), whether it is the default (takes dishes with no route; at most one per outlet), active or archived | Yes |
| | `menu_item_stations` | Which station makes a dish in an outlet (one row per dish and outlet); no row means the default station | Yes |
| | `kitchen_items` | One row per order line once the order is confirmed: its station, status (`queued`, `preparing`, `ready`, `served`), the time of each step, who made the last one, version. Orders confirmed before this migration have none | Yes |
| | `outbox_events` | **Rebuilt, data kept**: the type CHECK gains `order.kitchen_updated`. Nothing references it, so it is copied, dropped and renamed in one step | (as above) |
| `0017_assistance.sql` | `assistance_requests` | A guest's call for a waiter or request for the bill (Task 3.4): outlet, table, sitting, the guest place that asked, kind (`call_waiter`, `bill`), status (`open`, `acknowledged`, `resolved`, `cancelled`), when it was asked, acknowledged (and by whom) and closed (and by whom, when resolved by staff), version. At most one open request of each kind per sitting | Yes |
| `0018_staff_orders.sql` | rebuilds `orders`, `order_items`, `order_item_addons`, `kitchen_items` | Orders taken by staff at the table (Task 4.1): `orders.guest_session_id` and `guest_number` become optional and `taken_by_user_id` is added; each order comes from exactly one of a phone or a member of staff, who confirms it as they send it. Every table pointing at `orders` is rebuilt with it (D1 enforces foreign keys); existing rows are copied unchanged | Yes |
| `0019_billing.sql` | creates `billing_settings`, `invoice_series`, `bills`, `bill_lines` | Billing (Tasks 4.2, 4.3): the restaurant's GST and service charge settings, issued bills with their amounts and invoice numbers, the order lines each bill charges (each at most once) and the last invoice number per outlet and financial year. New tables only | Yes |
| `0020_payments.sql` | creates `payments`; new unique index on `bills` | Payments taken by staff (Tasks 4.4, 4.6): one row per part of what a guest paid against a bill (cash with the change, card or UPI with its reference). The index lets a payment name its bill's outlet. New table and index only | Yes |
| `0021_payment_gateway.sql` | creates `payment_gateway_accounts`, `gateway_orders`; new partial unique index on `payments` | Online payments (Task 4.5): each restaurant's own Razorpay keys (secrets encrypted with `PAYMENT_CREDENTIALS_KEY`, never in plain text) and each attempt by a guest to pay a bill online. The index records each Razorpay payment once. New tables and index only | Yes |
| | `outbox_events` | **Rebuilt, data kept**: the type CHECK gains `assistance.requested`, `assistance.updated` and `table.updated`, and the entity type `assistance_request` | (as above) |
| *(written by Wrangler)* | `d1_migrations` | Which migration files have been applied to this database | — |

Every file also creates its indexes and `CHECK` constraints; open the file to read them. The Super Admin account is **not** in any migration: it is created by the script in 2.3 / 5.9.

The latest migration is `0021_payment_gateway.sql` (Task 4.5; Task 3.5, the public home page and Task 4.0 added none). Later tasks add new files (`0022_…` and on); each is added to this table when it lands. To bring any database up to date, run the migrate command for it (section 4): it applies only the files it has not applied yet.

---

## 4. Which SQL runs where

There are only three kinds of SQL in this project, and each has one way to run:

| SQL | Where it lives | Local database | Tests | Staging (Cloudflare) | Production (Cloudflare) |
|---|---|---|---|---|---|
| **Migrations** (tables, indexes, constraints, seeded plans) | `apps/api/migrations/NNNN_*.sql` | `pnpm db:migrate:local` | Applied automatically to a fresh database per test file | `pnpm --filter @dinegrid/api db:migrate:staging` | `pnpm --filter @dinegrid/api db:migrate:production` |
| **Super Admin account** | Generated by `apps/api/scripts/create-super-admin.mjs` (never stored) | `create-super-admin` (2.3) | Test helpers | `create-super-admin --remote --env staging` | `create-super-admin --remote --env production` |
| **Read-only checks** | Section 8 of this guide | `wrangler d1 execute DB --local --command "…"` | — | `… --remote --env staging --command "…"` | `… --remote --env production --command "…"` |

Rules:

- **Run migrations only with `wrangler d1 migrations apply`** (the scripts above). It applies files in order, skips the ones already applied, records each in `d1_migrations`, and rolls back a file that fails.
- **Do not paste migration files into the Cloudflare dashboard's D1 console.** The dashboard does not record them in `d1_migrations`, so the next `migrations apply` would try to run them again and fail on "table already exists".
- **Never edit an applied migration file.** Changes are made with a new file (see `docs/database.md`).
- **Apply migrations before deploying the code that needs them** (section 6).
- Prices and limits of the plans are changed in the console (`/admin/plans`), not with SQL.

---

## 5. First deployment to Cloudflare

Do this once for **staging**, check it, then repeat for **production**. Commands below show staging; for production replace `staging` with `production` in names and flags.

### 5.1 Sign in to Cloudflare from the terminal

```bash
pnpm --filter @dinegrid/api exec wrangler login
```

A browser window asks you to allow Wrangler. Check which account you are using:

```bash
pnpm --filter @dinegrid/api exec wrangler whoami
```

If you have several accounts, add `"account_id": "<your account id>"` at the top of `apps/api/wrangler.jsonc`.

### 5.2 Create the database

```bash
pnpm --filter @dinegrid/api exec wrangler d1 create dinegrid-staging --location apac
```

(`apac` places the primary copy near India.) The output contains a `database_id`. Open `apps/api/wrangler.jsonc` and replace `REPLACE-WITH-STAGING-D1-DATABASE-ID` in `env.staging.d1_databases` with it. Commit that change: the id is not a secret.

### 5.3 Create the image bucket

```bash
pnpm --filter @dinegrid/api exec wrangler r2 bucket create dinegrid-media-staging
```

The name must match `env.staging.r2_buckets` in `wrangler.jsonc` (it already does).

### 5.4 Create the Turnstile widget

In the Cloudflare dashboard: **Turnstile → Add widget**. Add the hostnames the console will use (for example `dinegrid-api-staging.<your-subdomain>.workers.dev`, and later `app.example.com`). You get:

- a **site key** (public): put it in `apps/console/.env.staging` as `VITE_TURNSTILE_SITE_KEY=<site key>`. This file can be committed.
- a **secret key**: store it as a Worker secret (next step). Never put it in a file in the repository.

### 5.5 Set the secrets

```bash
pnpm --filter @dinegrid/api exec wrangler secret put TURNSTILE_SECRET_KEY --env staging
```

Paste the Turnstile secret when asked. Without it, sign-up answers "service unavailable" outside local development (on purpose: it never runs without bot protection).

For online payments (Task 4.5), set the key that encrypts each restaurant's Razorpay secrets. Use a new value for each environment and keep a copy somewhere safe: if it is lost or changed, owners must paste their Razorpay secrets again.

```bash
openssl rand -base64 32
```

```bash
pnpm --filter @dinegrid/api exec wrangler secret put PAYMENT_CREDENTIALS_KEY --env staging
```

There are no Razorpay keys in the server's settings: each restaurant enters its own on **Online payments**, and Razorpay pays the money into that restaurant's account. Without `PAYMENT_CREDENTIALS_KEY` the page says keys cannot be saved yet and guests are not offered online payment.

### 5.6 Check the settings in `wrangler.jsonc`

In `env.staging.vars`:

| Var | Set to |
|---|---|
| `APP_ENV` | `staging` (production: `production`) |
| `REGISTRATION_REQUIRES_APPROVAL` | `true` if a Super Admin must approve each new restaurant, `false` to let them start at once |
| `ALLOWED_ORIGINS` | Empty, unless the console is served from a different address than the API (it normally is not) |
| `GUEST_BASE_URL` | The address printed in table QR codes, e.g. `https://order.example.com`. Empty means the address the console was opened on. **Set it before printing QR codes** for real tables: a code that is printed points at this address for as long as the sticker is on the table. That address must reach this Worker (for example a custom domain or route on it), because the page a code opens, `/t/<token>`, is served by the console |
| `OTP_PROVIDER` | Leave **empty** | Who sends guest phone verification codes. Empty turns phone verification off (the guest app does not offer it). No SMS provider is supported yet; `dev` is refused outside local development |

**Durable Objects and the cron trigger** need nothing created by hand. `wrangler.jsonc` declares the two classes (`BranchHub`, `DiningSessionHub`, migration tag `v1`) and a cron that runs every minute, for each environment; the first `wrangler deploy` creates them. They need the **Workers Paid** plan (SQLite-backed Durable Objects). Never rename or delete a class in `wrangler.jsonc` without adding a new Durable Object migration tag.

### 5.7 Create the tables (apply migrations)

```bash
pnpm --filter @dinegrid/api db:migrate:staging
```

Wrangler lists the files it will apply (`0000_init.sql` … the latest) and asks for confirmation. Then check:

```bash
pnpm --filter @dinegrid/api db:migrations:staging
```

It should say there are no migrations left to apply.

### 5.8 Build and deploy

```bash
pnpm deploy:staging
```

This builds the console with `apps/console/.env.staging`, then the guest app, and deploys the Worker `dinegrid-api-staging` with both sets of files. Wrangler prints the address, e.g. `https://dinegrid-api-staging.<your-subdomain>.workers.dev`.

### 5.9 Create the Super Admin on the deployed database

```bash
SUPER_ADMIN_PASSWORD='a-long-unique-password' pnpm --filter @dinegrid/api create-super-admin --email you@example.com --name "Your Name" --remote --env staging
```

Use a password you do not use anywhere else. The script prints `ok: … is a Super Admin (remote staging database …)`.

### 5.10 Smoke test

```bash
curl -s https://dinegrid-api-staging.<your-subdomain>.workers.dev/api/v1/health
```

```bash
curl -s https://dinegrid-api-staging.<your-subdomain>.workers.dev/api/v1/health/ready
```

Both should answer `"ok": true` (`ready` checks the database). Then, in a browser: register a test restaurant, approve it as Super Admin, add an outlet, invite a staff member, upload a logo, add a table and a menu item, and open the table's QR address on a phone: the guest app must show the menu. Join the table, place an order, and confirm it on the console's **Orders** page.

### 5.11 Set real plan prices

Sign in as Super Admin → **Plans** → edit Starter, Professional and Enterprise. Untick "Prices are placeholders" when they are final.

### 5.12 Custom domain (production)

1. Add your domain to Cloudflare (dashboard → **Add a site**) if it is not there yet.
2. In `apps/api/wrangler.jsonc`, `env.production`, uncomment the `routes` line and set your address, e.g. `{ "pattern": "app.example.com", "custom_domain": true }`. Set `"workers_dev": false` so the Worker is only reachable on your domain.
3. Add the same hostname to the Turnstile widget.
4. Deploy again (`pnpm deploy:production`). Cloudflare creates the DNS record and certificate.

### 5.13 Production checklist

- [ ] `wrangler d1 create dinegrid-production --location apac`, id pasted into `env.production`
- [ ] `wrangler r2 bucket create dinegrid-media-production`
- [ ] Turnstile widget for the production hostname; site key in `apps/console/.env.production`; `wrangler secret put TURNSTILE_SECRET_KEY --env production`
- [ ] `env.production.vars` reviewed (approval on or off)
- [ ] `wrangler secret put PAYMENT_CREDENTIALS_KEY --env production` (a new value, kept safe), then a test payment with Razorpay test keys on a test restaurant
- [ ] `pnpm --filter @dinegrid/api db:migrate:production`
- [ ] `pnpm deploy:production`
- [ ] Super Admin created with `--remote --env production`
- [ ] Health and ready checks, then a test sign-up
- [ ] Live updates: open the Orders page (it shows "Live"), join a table from a phone and place an order; it appears without Refresh. Under **Workers → dinegrid-api-production → Settings → Triggers** the cron `* * * * *` is listed
- [ ] Plan prices set
- [ ] Custom domain (5.12)

---

## 6. Every later deployment

Always in this order, **staging first**, then production:

1. Make sure `pnpm check` passes and the code is on the branch you deploy from.
2. Record a restore point (production):
   ```bash
   pnpm --filter @dinegrid/api exec wrangler d1 time-travel info dinegrid-production
   ```
   Note the bookmark it prints.
3. Apply new migrations (if any):
   ```bash
   pnpm --filter @dinegrid/api db:migrate:production
   ```
4. Deploy:
   ```bash
   pnpm deploy:production
   ```
5. Smoke test (5.10).

**If the new code is wrong:** roll back the Worker in the dashboard (**Workers → dinegrid-api-production → Deployments → Rollback**), or redeploy the previous commit. Migrations are written to stay compatible with the previous code, so the database does not need to go back.

**If a migration damaged data** (last resort, loses every write after the bookmark):

```bash
pnpm --filter @dinegrid/api exec wrangler d1 time-travel restore dinegrid-production --bookmark=<bookmark>
```

Details: `docs/database.md`, "Rollback strategy".

---

## 7. Configuration reference

### Worker variables (`apps/api/wrangler.jsonc`, per environment)

| Name | Values | Meaning |
|---|---|---|
| `APP_ENV` | `local`, `test`, `staging`, `production` | Only `local` and `test` may skip Turnstile |
| `ALLOWED_ORIGINS` | Comma-separated origins, usually empty | Extra sites allowed to send changes (the Worker's own address is always allowed). `pnpm dev` sets `http://localhost:5173,http://localhost:5174` so the console and the guest app dev servers can both send changes |
| `REGISTRATION_REQUIRES_APPROVAL` | `true` / `false` | New restaurants start `pending` until a Super Admin approves them |
| `GUEST_BASE_URL` | An `https://` address without a trailing path, or empty | Start of the address printed in table QR codes (`<GUEST_BASE_URL>/t/<token>`). Empty: the address of the request that created or showed the table. The address must reach this same Worker (for example a second custom domain on it), which answers `/t/*` with the guest app. Locally `pnpm dev` sets it to `http://localhost:5174` (the guest dev server) |
| `OTP_PROVIDER` | empty, `dev` | Sender of guest phone verification codes (Task 2.8). Empty (the default in every environment in `wrangler.jsonc`): phone verification is off and the guest app does not offer it. `dev`: no SMS is sent and the code is returned to the guest app and shown on screen, honoured only when `APP_ENV` is `local` or `test` (`pnpm dev` and the end-to-end tests set it); elsewhere it is refused and logged. Any other name is refused and logged. An SMS provider will be added as a new name with its own Worker secret |

### Worker secrets (`wrangler secret put <NAME> --env <env>`)

| Name | Needed for | Without it |
|---|---|---|
| `TURNSTILE_SECRET_KEY` | Sign-up bot check | Sign-up answers 503 (outside local/test) |
| `PAYMENT_CREDENTIALS_KEY` | Encrypting each restaurant's Razorpay secrets (32 random bytes, base64) | Razorpay keys cannot be saved; online payment stays off. Changing it makes saved secrets unreadable |

Later phases add provider keys (email, SMS, payments) the same way; the SMS provider's key will go with its `OTP_PROVIDER` name. Secrets never go in the repository or the console.

### Bindings

| Binding | Local | Staging | Production |
|---|---|---|---|
| `DB` (D1) | `apps/api/.wrangler/state` | `dinegrid-staging` | `dinegrid-production` |
| `MEDIA` (R2) | local folder | `dinegrid-media-staging` | `dinegrid-media-production` |
| `ASSETS` (static assets) | `apps/console/dist` (console) and `apps/console/dist/g` (guest app) | same, console built with `--mode staging` | same, console built with `--mode production` |
| `BRANCH_HUB` (Durable Object, class `BranchHub`) | in-process (`wrangler dev`) | created on deploy | created on deploy |
| `DINING_SESSION_HUB` (Durable Object, class `DiningSessionHub`) | in-process | created on deploy | created on deploy |

Cron trigger: `* * * * *` (every minute) in every environment: delivers live-update events that were not delivered right after their request and purges old ones. `wrangler dev` does not run it on a schedule; to run it by hand, start the API with `pnpm --filter @dinegrid/api dev --test-scheduled` and call `curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=*+*+*+*+*"`.

### Settings in code

| Name | Where | Value | Meaning |
|---|---|---|---|
| `DELIVERY_BATCH`, `SWEEP_BATCH` | `apps/api/src/modules/realtime/delivery.ts` | 50, 200 | Events delivered after one request / by one cron run |
| `OUTBOX_MAX_ATTEMPTS`, retry delay | same | 10; 30 s doubling to 30 min | Delivery tries before an event is marked failed (logged as an error) |
| `OUTBOX_KEEP_DELIVERED_MS`, `OUTBOX_KEEP_FAILED_MS` | same | 24 h, 7 days | When delivered and failed events are purged |
| `STAFF_CONNECTION_MAX_AGE_MS`, `GUEST_CONNECTION_MAX_AGE_MS` | `apps/api/src/modules/realtime/routes.ts` | 30 min | Live connections are closed after this and reconnect, which checks permissions again |
| `REALTIME_CONNECT_RULE` | same | 1,200 per IP per hour | Live connection attempts |
| Hub connection caps | `apps/api/src/modules/realtime/hubs.ts` | 200 per outlet, 60 per table | Further connections get 429 |
| Order confirmation per outlet | Console **Counter** page (stored in `branch_settings`) | `staff` by default | Whether staff confirm each phone order or orders are confirmed automatically. Not an environment setting: each outlet's managers choose it |
| `ORDER_WAIT_ALERT_MS` | `packages/shared/src/orders.ts` | 5 min | After this an order waiting for confirmation is flagged on the Counter page and a reminder chime sounds |
| `REMINDER_INTERVAL_MS`, `FRESH_HIGHLIGHT_MS` | `apps/console/src/lib/alerts.ts` | 1 min, 8 s | How often the reminder chime may sound; how long a new order stays highlighted |
| Kitchen stations and routes per outlet | Console **Kitchen stations** page (stored in `kitchen_stations`, `menu_item_stations`) | none | Which station makes each dish; the first station added is the default. Not an environment setting: each outlet's managers set it up |
| `STATIONS_PER_BRANCH_MAX`, `STATION_NAME_MAX_LENGTH`, `STATION_ROUTES_MAX` | `packages/shared/src/kitchen.ts` | 20, 40, 100 | Active stations per outlet; name length; dishes routed in one request (the console splits bigger saves) |
| `KITCHEN_ITEMS_PER_CHANGE_MAX`, `KITCHEN_VIEW_LIMIT` | same | 50, 300 | Items moved by one tap (a ticket); open items the kitchen display reads at once |
| `ASSISTANCE_GUEST_RULE`, `ASSISTANCE_IP_RULE` | `apps/api/src/modules/assistance/service.ts` | 30 per guest place, 600 per IP per hour | Calls for a waiter and bill requests (asking again for an open request also counts) |
| `TABLE_CLOSED_HOLD_MS` | `packages/shared/src/floor.ts` | 5 min | How long a table shows "Closed" on the floor after its sitting closes, before it shows "Free" |
| `PRICES_INCLUDE_TAX` | `apps/api/src/lib/config.ts` | `false` | Whether menu prices already include GST. `false` (assumed until the owner decides, D-125): GST is added on top of each line from the item's GST rate, and guests see "Prices do not include GST". `true`: GST is worked out from inside the price. Changing it needs a deployment; orders already placed keep the way they were priced (`orders.tax_inclusive`) |

### Console build settings (`apps/console/.env.<mode>`)

| Name | Meaning |
|---|---|
| `VITE_TURNSTILE_SITE_KEY` | Public Turnstile site key. Empty: the widget is not shown |

### Scripts

| Command (from the root) | Does |
|---|---|
| `pnpm dev` / `pnpm dev:console` / `pnpm dev:guest` | API on :8787 / console on :5173 / guest app on :5174 |
| `pnpm build` | Build the console, then the guest app into the console's `dist/g` (the API serves both) |
| `pnpm db:migrate:local` | Apply migrations to the local database |
| `pnpm --filter @dinegrid/api db:migrate:staging` / `:production` | Apply migrations to a deployed database |
| `pnpm --filter @dinegrid/api db:migrations:<local\|staging\|production>` | List applied / pending migrations |
| `pnpm --filter @dinegrid/api create-super-admin …` | Create or promote a Super Admin |
| `pnpm --filter @dinegrid/api db:generate --name=<name>` | Generate a migration after a schema change |
| `pnpm check` | All checks and tests |
| `pnpm e2e` | Browser tests |
| `pnpm deploy:staging` / `pnpm deploy:production` | Build the console and the guest app and deploy the Worker |

---

## 8. Useful SQL for checking a database (read-only)

Run against the local database by replacing `--remote --env production` with `--local`. These only read.

Which migrations are applied:

```bash
pnpm --filter @dinegrid/api exec wrangler d1 execute DB --remote --env production --command "SELECT id, name, applied_at FROM d1_migrations ORDER BY id"
```

Restaurants by status:

```bash
pnpm --filter @dinegrid/api exec wrangler d1 execute DB --remote --env production --command "SELECT status, COUNT(*) AS n FROM tenants GROUP BY status"
```

Super Admins:

```bash
pnpm --filter @dinegrid/api exec wrangler d1 execute DB --remote --env production --command "SELECT email, status FROM users WHERE platform_role = 'super_admin'"
```

Outlets that confirm phone orders automatically (Task 3.2; outlets without a row ask staff):

```bash
pnpm --filter @dinegrid/api exec wrangler d1 execute DB --remote --env production --command "SELECT s.branch_id, b.name, s.order_confirmation, s.updated_at FROM branch_settings s JOIN branches b ON b.id = s.branch_id WHERE s.order_confirmation = 'auto'"
```

Kitchen items not yet served per outlet and state (Task 3.3):

```bash
pnpm --filter @dinegrid/api exec wrangler d1 execute DB --remote --env production --command "SELECT branch_id, status, COUNT(*) AS n, MIN(queued_at) AS oldest FROM kitchen_items WHERE status <> 'served' GROUP BY branch_id, status"
```

Plans and prices (paise):

```bash
pnpm --filter @dinegrid/api exec wrangler d1 execute DB --remote --env production --command "SELECT code, price_monthly_minor, max_branches, max_staff, is_placeholder FROM subscription_plans ORDER BY sort_order"
```

Orders per outlet this month (IST), by status:

```bash
pnpm --filter @dinegrid/api exec wrangler d1 execute DB --remote --env production --command "SELECT branch_id, status, COUNT(*) AS n, SUM(total_minor) AS total_paise FROM orders WHERE placed_at >= CAST(strftime('%s', date('now', '+330 minutes', 'start of month'), '-330 minutes') AS INTEGER) * 1000 GROUP BY branch_id, status"
```

Latest activity:

```bash
pnpm --filter @dinegrid/api exec wrangler d1 execute DB --remote --env production --command "SELECT created_at, action, tenant_id FROM audit_logs ORDER BY id DESC LIMIT 20"
```

Make changes through the console or the API, not with SQL: they write the audit log, check permissions and keep related rows consistent.

---

## 9. Troubleshooting

| Problem | Cause and fix |
|---|---|
| `no such table: …` locally | Migrations not applied: `pnpm db:migrate:local` |
| Sign-up says the service is unavailable (deployed) | `TURNSTILE_SECRET_KEY` not set for that environment (5.5) |
| Sign-up says the security check failed | The Turnstile widget does not list the hostname you are on, or the site key in `.env.<mode>` does not belong to the secret |
| Changes are refused with 403 from a different address | The console is on another origin; add it to `ALLOWED_ORIGINS` |
| `wrangler deploy` complains about the database id | `REPLACE-WITH-…` still in `wrangler.jsonc` (5.2) |
| Console shows a blank page after deploy | The console was not built; use `pnpm deploy:<env>`, which builds it first |
| A QR code says "The menu cannot be shown right now" | The guest app was not built, or the console was built after it (which empties `dist`); deploy with `pnpm deploy:<env>`, which builds both in the right order |
| Locally, a QR link from the console opens a "Page not found" | The API was started without `pnpm dev` (which sets `GUEST_BASE_URL` to the guest dev server), or `pnpm dev:guest` is not running |
| `migrations apply` fails with "table already exists" | Migrations were pasted into the dashboard. Insert the missing rows into `d1_migrations` (`id`, `name`, `applied_at`) for the files that were run by hand, then apply again |
| Images do not upload (deployed) | The R2 bucket for that environment does not exist (5.3) |
| A restaurant cannot make changes (402) | Its subscription ended; the Super Admin sets it on the restaurant's page |
| A page never shows "Live" (stays "Connecting…" / "Reconnecting…") | Locally: the console or guest dev server was started from an older checkout without `ws: true` in its Vite proxy, or the API is not running. Deployed: the console is opened on an address not in `ALLOWED_ORIGINS` (live connections are refused from foreign origins), or a proxy in front of the Worker blocks WebSockets. Pages still work with Refresh |
| Locked out after failed logins | Wait 15 minutes (5 failed attempts per account per 15 minutes) |
