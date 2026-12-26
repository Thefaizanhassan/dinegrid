# Setup and deployment guide

Everything needed to run DineGrid on your computer and to put it on Cloudflare: every command, where to run it, which SQL runs against which database, how phone sign-in and Razorpay are set up, and what to check after a release. Values shown are placeholders: never put real secrets or production credentials in this file or the repository.

**Contents**

- [A. Prerequisites](#a-prerequisites)
- [B. Local development](#b-local-development)
- [C. Database](#c-database)
- [D. Phone sign-in: OTP and SMS](#d-phone-sign-in-otp-and-sms)
- [E. Online payments: Razorpay](#e-online-payments-razorpay)
- [F. Environment variable reference](#f-environment-variable-reference)
- [G. Third-party integrations](#g-third-party-integrations)
- [H. Production deployment](#h-production-deployment)
- [I. Post-deployment checklist](#i-post-deployment-checklist)
- [J. Troubleshooting](#j-troubleshooting)
- [K. Maintenance](#k-maintenance)

All commands are run from the **repository root** (`dinegrid/`) unless a step says otherwise.

---

## A. Prerequisites

| For | You need |
|---|---|
| Local development | Node.js **22.12 or newer**, pnpm **10** (`corepack enable` installs the pinned version), Git. No Cloudflare account. |
| Browser tests | Playwright's Chromium (installed once, see B.8) |
| Deployment | A Cloudflare account on the **Workers Paid** plan; a domain on Cloudflare (for your own address, optional at first); a Turnstile widget |
| Optional integrations | A Razorpay account per restaurant for online payments (E); an SMS provider with TRAI DLT registration for phone sign-in, not built in yet (D) |

---

## B. Local development


### B.1 Get the code and install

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

### B.2 Create the local database

```bash
pnpm db:migrate:local
```

This applies every file in `apps/api/migrations/` (in name order) to a local SQLite file under `apps/api/.wrangler/state/`. Wrangler records each applied file in the `d1_migrations` table, so running it again applies only new files. No SQL needs to be typed by hand.

Check what is applied:

```bash
pnpm --filter @dinegrid/api db:migrations:local
```

### B.3 Create your Super Admin (local)

Run B.2 first: on a database without tables the command stops with “this database has no tables yet” and the migrate command to run.

```bash
SUPER_ADMIN_PASSWORD='choose-a-long-password' pnpm --filter @dinegrid/api create-super-admin --email you@example.com --name "Your Name"
```

The script hashes the password on your machine, writes one SQL `INSERT` into a temporary file, runs it with Wrangler against the local database, deletes the file and checks the result. To give Super Admin rights to an account that already exists, use `--email … --promote` instead of a password.

### B.4 Start the local server

```bash
pnpm dev
```

This builds the console and the guest app when a source file is newer than the build, then runs the Worker over HTTPS on port 8787 on every network interface, with `APP_ENV=local` (sign-up works without Turnstile). It prints two addresses:

- `https://localhost:8787` on this computer;
- `https://<this computer's network address>:8787` for phones on the same Wi-Fi. `GUEST_BASE_URL` is set to this address, so **every QR code the console makes opens on a phone**, wherever the console itself was opened.

HTTPS is needed because the sign-in and guest cookies are `__Host-` cookies. The certificate is Wrangler's self-signed one; each browser warns once. Phone and network notes, the demo data and its sign-ins: [`docs/local-demo.md`](local-demo.md).

### B.5 Hot reload while editing

```bash
pnpm dev:all
```

The same server, plus the console dev server on <http://localhost:5173> and the guest dev server on :5174, both with hot reload (they forward `/api`, `/t/` and `/g/` to the Worker). The guest app is also rebuilt on every change, so a phone that scans a code sees the change after a reload. `pnpm dev:console` and `pnpm dev:guest` start one dev server alone. The home page's fonts are plain files in `apps/console/public/fonts` (with their licences) and are deployed with the console; nothing to configure.

To see the production layout instead (console, guest app and API on one address), build both once; the API then serves them at <http://localhost:8787>, the guest app at `/t/<token>`:

```bash
pnpm build
```

`pnpm build` builds the console first and then the guest app into `apps/console/dist/g/`. The order matters: building the console empties `apps/console/dist`.

### B.6 Try it

1. Open `/register`, create a restaurant (it starts as **active** locally, because local `REGISTRATION_REQUIRES_APPROVAL` is `false`).
2. Add an outlet, invite a staff member, open the invitation link in a private window.
3. Sign in as the Super Admin (another browser or private window) to see `/admin/tenants` and `/admin/plans`.
4. Under **Tables & QR** add a floor and a table; under **Menu** add a category, an item and maybe an add-on group. Open the table's QR address (the link under **Show QR**): the guest app shows the menu. Mark the item sold out under **Menu availability** and reload the guest page.
5. On the guest page tap **Join table**, tap a dish, choose a size and **Add to order**, then **View order** and **Place order**. In the console, **Orders** shows the order under **New**: confirm it or turn it down, and the guest page shows which (it refreshes every 20 seconds, or tap **Refresh**).

### B.7 Run the checks

```bash
pnpm check
```

Typecheck, lint, formatting, the migration drift check, the tenant-isolation guard, and all unit/integration tests. Tests create their own databases; they never touch your local data.

### B.8 Run the browser tests

Once per machine:

```bash
pnpm --filter @dinegrid/console exec playwright install chromium
```

Then:

```bash
pnpm e2e
```

This builds the console and the guest app, starts the API on port 8788 with a **separate, fresh** database in `apps/console/.e2e-state/`, creates a test Super Admin, and runs the journey in Chromium.

### B.9 Reset the local database

Stop `pnpm dev`, delete the local state and migrate again:

```bash
rm -rf apps/api/.wrangler/state
```

```bash
pnpm db:migrate:local
```

Then repeat B.3.

### B.10 Local secrets (optional)

Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` (git-ignored). To try Turnstile locally, use Cloudflare's test keys:

- `apps/api/.dev.vars`: `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA`
- `apps/console/.env.local`: `VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA`

To try online payments locally (Task 4.5), give the server its encryption key, then restart the API:

```bash
openssl rand -base64 32
```

Put the output in `apps/api/.dev.vars` as `PAYMENT_CREDENTIALS_KEY=<output>`. Then sign in as an owner, open **Online payments** and paste your Razorpay **test** Key Id and key secret (Razorpay Dashboard → Account & Settings → API Keys). Guests can then pay a bill with Razorpay's test cards or UPI. Webhooks need an address Razorpay can reach, so locally the phone's confirmation records the payment.

---

## C. Database

### C.1 Every table and the SQL that creates it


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
| `0022_refunds.sql` | rebuilds `bills` (new `credited_minor`, `refunded_minor`, status `cancelled`, settlement CHECK), and with it `bill_lines`, `payments`, `gateway_orders` (data unchanged); creates `credit_note_series`, `credit_notes`, `refunds` | Credit notes and refunds (Task 4.7). The rebuild keeps every row (existing bills get 0 credited and 0 refunded) and every foreign key | Yes |
| `0023_password_reset.sql` | creates `password_reset_tokens` | Password reset links made by support (D-205). New table only | Yes |
| `0024_designs.sql` | creates `guest_menu_designs`, `qr_designs` | Guest menu templates (draft and published) and QR/stand design (D-208). New tables only | Yes |
| `0025_staff.sql` | creates `staff_duty`, `staff_notifications`, `staff_notification_prefs`; adds `branch_settings.auto_assign_waiters` and `staff_alerts` (with defaults) | Staff on duty, automatic waiter assignment and staff notifications (D-210). New tables and columns only | Yes |
| `0026_customers.sql` | adds `customers.name`; indexes `guest_sessions_customer_idx`, `orders_guest_idx` | Customer accounts and order history (D-211). New column and indexes only | Yes |
| `0027_customer_preferences.sql` | adds `customers.prefers_veg` (default false) | The customer's own veg-only setting (D-214). New column with a default only | Yes |
| `0028_order_channels.sql` | `orders`, `order_items`, `order_item_addons`, `kitchen_items`, `bill_lines`, `outbox_events` | **Rebuilt, data kept**: orders gain source, fulfilment, capture, platform name and order id, customer, discount, delivery and packaging charges, payment status and method, staff note and cancellation; table, sitting and menu references become nullable for platform orders; a partial unique index stops the same platform order twice (D-215). Existing orders become Table QR or Staff, dine-in | Yes |
| `0029_integrations.sql` | creates `integration_providers` (Zomato and Swiggy, **off**), `tenant_integrations`, `integration_events`, `integration_deliveries`, `integration_callbacks`, `integration_item_mappings` | Order aggregator integrations through authorised partners (D-216): approvals, encrypted signing secrets, a record of each signed delivery, status reports to send, dish matching. New tables only | Yes |
| `0030_plan_overrides.sql` | creates `subscription_price_overrides`, `subscription_limit_overrides`, `plan_change_requests` | A restaurant's own price per plan and billing period (history kept), its own limits, and requests for a higher plan (D-217). New tables only | Yes |
| `0031_legal_pages.sql` | creates `legal_pages`, `legal_details` | Legal and information pages edited by the Super Admin, and the company details that fill them (D-219) |
| `0032_inventory.sql` | creates `ingredients`, `stock_levels`, `stock_movements` | Inventory (D-222): the restaurant's ingredients, each outlet's balance and reorder level, and the ledger of every stock change. New tables only | Yes |
| `0033_recipes.sql` | creates `recipe_lines` | Recipes (D-223): the ingredients one portion of a dish's price option or of an add-on option uses. New table only | Yes |
| `0034_email_and_invitations.sql` | creates `email_verification_tokens`; adds `users.email_verified_at`; **rebuilds** `invitations` | Email verification links (only the SHA-256 kept, 30 minutes, once) and when each account was verified; accounts that exist when it runs are marked verified. Invitations gain the person's name and mobile number and their email becomes optional (D-227). Data kept | No / No / Yes |
| `0035_reviews_and_feedback.sql` | creates `review_settings`, `guest_feedback` | The after-service section a restaurant turns on or off: Google review, Instagram and up to 5 other https links, versioned; guests' ratings and messages, one per guest per sitting (D-228). New tables only | Yes |
| `0036_floor_layout.sql` | adds `dining_tables.pos_x`, `dining_tables.pos_y`, `floors.arranged_at` | Where each table stands in the 3D floor view; empty until someone arranges the floor (D-229). Existing rows are not changed | Yes |
| `0037_clear_restaurant.sql` | adds `tenants.cleared_at` | When a Super Admin cleared all of a restaurant's data (D-230). Deletes nothing by itself | Yes |
| `0038_purchasing.sql` | creates `suppliers`, `purchase_orders`, `purchase_order_lines`, `purchase_receipts` | Suppliers and purchase orders (D-234). New tables only | Yes |
| `0039_customers_loyalty.sql` | creates `loyalty_settings`, `bill_customers`, `loyalty_entries`, `coupons`, `coupon_redemptions`; adds columns to `customers` and `guest_feedback`; adds the feature `loyalty` to the Professional and Enterprise plans | Customers, points, coupons and feedback follow-up (D-236 to D-239). Existing customers count as verified, without consent to offers; no table is rebuilt | Yes |
| `0040_reports_attendance.sql` | creates `running_costs`, `staff_shifts`; adds the index `orders_branch_decided_idx` | Monthly running costs and attendance (D-240 to D-243). Starts one open shift for each person on duty at that moment; no table is rebuilt | Yes |
| | `outbox_events` | **Rebuilt, data kept**: the type CHECK gains `assistance.requested`, `assistance.updated` and `table.updated`, and the entity type `assistance_request` | (as above) |
| `0041_bill_customers_upi.sql` | adds columns only: `dining_sessions` and `bills` (`customer_name`, `customer_phone`), `billing_settings` (`upi_id`, `upi_payee_name`), `branch_settings.upi_qr_on_bills` | Customers on orders and bills, UPI code (D-247, D-248). No table is rebuilt | Yes |
| `0042_order_area.sql` | adds columns only: `branch_settings` (`location_ordering`, `latitude_e6`, `longitude_e6`, `order_radius_m`) | Ordering area per outlet (D-249), off everywhere. No table is rebuilt | Yes |
| `0043_delete_outlet.sql` | adds `branches.deletion_started_at` | An outlet whose deletion has begun (D-251). Deletes nothing by itself; no table is rebuilt | Yes |
| `0044_plan_discounts_social_links.sql` | adds `plans.discounts` (default `{}`), creates `social_links` | Discounts per plan and billing period (D-253), off everywhere until set; DineGrid's Instagram, Facebook and LinkedIn pages (D-254). No table is rebuilt | Yes |
| *(written by Wrangler)* | `d1_migrations` | Which migration files have been applied to this database | — |

Every file also creates its indexes and `CHECK` constraints; open the file to read them. The Super Admin account is **not** in any migration: it is created by the script in B.3 / H.9.

The latest migration is `0044_plan_discounts_social_links.sql` (plan discounts and social links, D-253, D-254). Later tasks add new files (`0045_…` and on); each is added to this table when it lands. To bring any database up to date, run the migrate command for it (C.2): it applies only the files it has not applied yet.

### C.2 Which SQL runs where


There are only three kinds of SQL in this project, and each has one way to run:

| SQL | Where it lives | Local database | Tests | Staging (Cloudflare) | Production (Cloudflare) |
|---|---|---|---|---|---|
| **Migrations** (tables, indexes, constraints, seeded plans) | `apps/api/migrations/NNNN_*.sql` | `pnpm db:migrate:local` | Applied automatically to a fresh database per test file | `pnpm --filter @dinegrid/api db:migrate:staging` | `pnpm --filter @dinegrid/api db:migrate:production` |
| **Super Admin account** | Generated by `apps/api/scripts/create-super-admin.mjs` (never stored) | `create-super-admin` (B.3) | Test helpers | `create-super-admin --remote --env staging` | `create-super-admin --remote --env production` |
| **Read-only checks** | C.5 of this guide | `wrangler d1 execute DB --local --command "…"` | — | `… --remote --env staging --command "…"` | `… --remote --env production --command "…"` |

Rules:

- **Run migrations only with `wrangler d1 migrations apply`** (the scripts above). It applies files in order, skips the ones already applied, records each in `d1_migrations`, and rolls back a file that fails.
- **Do not paste migration files into the Cloudflare dashboard's D1 console.** The dashboard does not record them in `d1_migrations`, so the next `migrations apply` would try to run them again and fail on "table already exists".
- **Never edit an applied migration file.** Changes are made with a new file (see `docs/database.md`).
- **Apply migrations before deploying the code that needs them** (H.13).
- Prices, discounts and limits of the plans are changed in the console (`/admin/plans`), and DineGrid's social links on `/admin/social`, not with SQL.

### C.3 Changing the schema

1. Edit the schema in `apps/api/src/db/schema/*.ts`.
2. Generate the migration: `pnpm --filter @dinegrid/api db:generate --name=<what_changed>`. Add a first line `-- D-<number>: <why>` to the new file in `apps/api/migrations/`.
3. Apply it locally (`pnpm db:migrate:local`) and run `pnpm check`: `db:check` fails if the schema and the migrations disagree, or if a query on a tenant table is not scoped to its restaurant.
4. Deployed databases get it with `db:migrate:staging` / `db:migrate:production` before the code that needs it (H.13). Migrations only add or widen, so the previous code keeps working against the new schema.

### C.4 Backup and restore

**Point-in-time restore (D1 Time Travel).** Every deployed D1 database keeps 30 days of history; nothing has to be scheduled. Data of a cleared or deleted restaurant or outlet (D-230, D-250, D-251) therefore stays recoverable by the operator for up to 30 days; restoring an older point also brings that data back, so clear or delete it again afterwards. Before a release, note a bookmark:

```bash
pnpm --filter @dinegrid/api exec wrangler d1 time-travel info dinegrid-production
```

To go back (last resort: every write after that moment is lost):

```bash
pnpm --filter @dinegrid/api exec wrangler d1 time-travel restore dinegrid-production --bookmark=<bookmark>
```

**A copy you keep yourself.** Export the whole database to a SQL file (schema and data) and store it encrypted outside Cloudflare; it holds guests' phone numbers and staff emails, so treat it as personal data:

```bash
pnpm --filter @dinegrid/api exec wrangler d1 export dinegrid-production --remote --output=dinegrid-production-$(date +%F).sql
```

To restore such a file, create a **new, empty** database, load the file into it, and point `env.production` at the new database id (never load it over a database that still has tables):

```bash
pnpm --filter @dinegrid/api exec wrangler d1 create dinegrid-production-restore --location apac
```

```bash
pnpm --filter @dinegrid/api exec wrangler d1 execute dinegrid-production-restore --remote --file=dinegrid-production-<date>.sql
```

**Locally**, the whole database is the folder `apps/api/.wrangler/state`; copy it while `pnpm dev` is stopped, or reset it (B.9).

Photos and logos live in R2 (`dinegrid-media-<env>`) and are not part of the database copy; keep the originals.

### C.5 Useful SQL for checking a database (read-only)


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

## D. Phone sign-in: OTP and SMS

Guests can sign in with their phone number at the table (Task 2.8, D-211, D-214): the account button at the top right of the guest app asks for the number, the server sends a 6-digit code, and once the code is checked the number becomes the guest's account with that restaurant (name, veg-only setting, current and past orders). It is optional: guests order without it.

### D.1 How it works

| Step | Where | What is checked |
|---|---|---|
| Ask for a code | `POST /api/v1/guest/session/phone/code` | The guest must be seated at a table (cookie). Indian mobile numbers only. Limits: 5 codes per number per hour, 5 per guest per hour, 30 per IP per hour; a new code only after 30 seconds |
| Check the code | `POST /api/v1/guest/session/phone/verify` | 5 tries per code, code valid 5 minutes, 60 tries per IP per hour. Codes are stored only as a hash and compared in constant time |
| Account | `GET` / `PATCH /api/v1/guest/session/account`, `GET /api/v1/guest/session/account/orders/<id>` | Only the verified number behind this phone's table place, inside its own restaurant. Another guest's order answers 404 |
| Sign out | `DELETE /api/v1/guest/session/phone` | Unlinks the number from this table place |

The number is never shown in full again (`+91 ••••••3210`), never logged, and the code is never logged or returned outside local development.

### D.2 Choosing who sends the codes (`OTP_PROVIDER`)

| Value | Effect | Where allowed |
|---|---|---|
| empty (default everywhere) | Phone sign-in is **off**; the guest app's account screen says accounts are not available | All environments |
| `dev` | No SMS is sent; the code comes back to the guest app and is shown on screen | Only `APP_ENV=local` or `test` (`pnpm dev` and the end-to-end tests set it). Refused and logged anywhere else |

**No SMS provider is built in yet.** In staging and production leave `OTP_PROVIDER` empty until one is added. Adding one means: a new provider name accepted by `OTP_PROVIDER`, a sender in `apps/api/src/lib/otp.ts` (the `OtpSender` interface, chosen by `otpSenderFor`), and its API key as a Worker secret (for example `SMS_API_KEY`, set with `wrangler secret put`), never in `wrangler.jsonc`.

### D.3 Before going live with SMS in India

1. Register the business and a sender ID (header) on a DLT platform (TRAI rules), and register the OTP message template, for example `{#var#} is your DineGrid code for <restaurant>. It expires in 5 minutes.`
2. Choose an SMS provider that supports DLT template IDs and Indian routes; note its API key and the template ID.
3. Test in staging with your own number: the code arrives within seconds, a wrong code is refused, the sixth request within an hour is refused with "Too many codes".
4. Watch the logs for `otp_send_failed` after launch.

### D.4 Testing locally

`pnpm dev` sets `OTP_PROVIDER=dev`. Join a table, tap the account button, enter any Indian mobile number (for example `98765 43210`): the code is shown under the form ("Development: no SMS is sent").

---

## E. Online payments: Razorpay

Guests can pay their table's bill online through **the restaurant's own Razorpay account** (Task 4.5, D-195). DineGrid holds no Razorpay keys of its own: each owner enters theirs on **Online payments**, and Razorpay pays the money straight into that restaurant's account. Without keys, guests pay at the table or the counter as before.

### E.1 Server setup (once per environment)

The only server-side setting is the key that encrypts each restaurant's Razorpay secrets at rest (AES-GCM):

```bash
openssl rand -base64 32
```

```bash
pnpm --filter @dinegrid/api exec wrangler secret put PAYMENT_CREDENTIALS_KEY --env staging
```

Repeat with `--env production` and a **different** value. Keep each value in your password manager: if it is lost or changed, saved secrets can no longer be read and every owner must enter their keys again. Locally, put it in `apps/api/.dev.vars` as `PAYMENT_CREDENTIALS_KEY=<value>` and restart `pnpm dev`.

### E.2 Restaurant setup (each owner)

1. Razorpay Dashboard → **Account & Settings → API Keys**: generate a key pair. Use **Test mode** first.
2. DineGrid console → **Online payments**: paste the **Key Id** (`rzp_test_…`) and the **key secret**, then **Check keys with Razorpay** (the server asks Razorpay with them).
3. Copy the **webhook address** shown on that page (`https://<your-domain>/api/v1/webhooks/razorpay/<token>`; the token is unique to the restaurant).
4. Razorpay Dashboard → **Webhooks → Add new webhook**: paste the address, choose a webhook secret, tick `payment.captured` and `order.paid`. Paste the same webhook secret on **Online payments**.

The key secret and webhook secret are encrypted before they are stored; the page shows only the Key Id and the last 4 characters of the secret.

### E.3 What happens when a guest pays

| Step | Done by | Checks |
|---|---|---|
| 1. Order creation | Server, `POST /api/v1/guest/bills/<id>/online-payments` | The bill belongs to the guest's own table and is unpaid; the amount is what is due (integer paise), worked out by the server, which creates a Razorpay order for that amount |
| 2. Checkout | Phone opens Razorpay Checkout with the server's order id and the public Key Id | Nothing is trusted from the phone |
| 3. Confirmation | Server, `POST /api/v1/guest/online-payments/<id>/confirm` | HMAC-SHA256 signature `order_id|payment_id` with the restaurant's key secret, **and** the payment fetched from Razorpay must be captured, for this order and this amount |
| 4. Webhook (backup) | Razorpay → `POST /api/v1/webhooks/razorpay/<token>` | Signature over the exact body with the restaurant's webhook secret; `payment.captured` and `order.paid` record the payment, other events are acknowledged and ignored |

Each Razorpay payment id is recorded once (a unique index), so the phone's confirmation and the webhook can both arrive without double-counting. A payment that arrives after the bill was settled another way is kept as **unapplied** for the restaurant to refund.

**Outcomes the guest sees:** paid (the bill shows Paid with the method), failed or closed checkout (nothing recorded; pay again or pay staff), pending (Razorpay has not captured it yet: the webhook records it when it does, and the bill updates live).

### E.4 Testing

- Test mode keys, test cards and test UPI IDs from Razorpay's documentation ("Test card details").
- Locally the webhook cannot reach your computer, so the phone's confirmation (step 3) records the payment; that is enough to test the flow.
- In staging, set the webhook and check that a payment appears even if the guest closes the page right after paying.
- Refunds: console → bill → **Refund**; Razorpay refunds go back through Razorpay and the refund is recorded once.

### E.5 Moving from test to live

1. Razorpay: complete KYC and activate the account; generate **Live** API keys.
2. Create a live-mode webhook with the same address and a new secret.
3. On **Online payments**, replace the test Key Id and secret with the live ones and paste the new webhook secret; **Check keys with Razorpay**.
4. Make one small real payment and refund it.

### E.6 Security notes

- Secrets never go to the browser or the repository; the public Key Id is the only Razorpay value the phone sees.
- The server never marks a payment paid on the phone's word alone (step 3 and 4 above).
- Card numbers and UPI IDs are never stored or logged; only Razorpay's payment id and method.
- Rotate a restaurant's keys by entering new ones; rotate `PAYMENT_CREDENTIALS_KEY` only with a plan for owners to re-enter keys.

---

### E.7 Email: Cloudflare Email Service

DineGrid sends three emails (D-227): **verify your email** after an owner signs up, **reset your password** (from *Forgot password?* on the sign-in page and the Super Admin's *Make reset link*), and **staff invitations** when an email address is given. Until an owner's email is verified they can open only the Account page; staff who joined by invitation need not verify (D-245) (the server answers 403 `EMAIL_NOT_VERIFIED` elsewhere).

Before the first deploy of staging or production with the `send_email` binding:

1. In the Cloudflare dashboard, open **Email** → **Email Service** (Email Sending) and onboard the sending domain (`dinegrid.in`, or yours). Add the DNS records it asks for (SPF, DKIM and the return-path record) and wait until the domain shows as verified. Without this, the deploy may fail or sends will fail.
2. Set `EMAIL_FROM` to an address on that domain and `APP_BASE_URL` to the public address of the console (`https://dinegrid.in`) in `apps/api/wrangler.jsonc` for that environment.
3. Deploy, register a test restaurant with a mailbox you can read, and check that the verification email arrives and its link opens `/verify-email` and verifies the account. Check the Worker logs: they show `email_sent` with the kind and the recipient's domain only.

If sending fails, the request still succeeds: the screen says the email could not be sent (the invitation link can still be copied or sent by WhatsApp), and the log shows `email_failed` with the error code. Locally there is no binding; the API returns the link as `devUrl` (only when `APP_ENV` is `local` or `test`) and the console shows it as *Development only: open the verification link*.

## F. Environment variable reference

Nothing secret lives in the repository. Plain settings are Worker **vars** in `apps/api/wrangler.jsonc` (one block per environment); secrets are Worker **secrets** set with `wrangler secret put` (locally in the git-ignored `apps/api/.dev.vars`); the console's only build setting is public. The values below are placeholders.

| Name | Purpose | Required | Example (placeholder) | Where it is configured |
|---|---|---|---|---|
| `APP_ENV` | Which environment this is; only `local` and `test` may skip Turnstile or use `OTP_PROVIDER=dev` | Yes | `production` | `wrangler.jsonc` → `env.<env>.vars` |
| `ALLOWED_ORIGINS` | Extra origins allowed to send changes and open live connections; the Worker's own address is always allowed | No (usually empty) | `https://console.example.com` | `wrangler.jsonc` vars |
| `REGISTRATION_REQUIRES_APPROVAL` | New restaurants wait for a Super Admin's approval | Yes | `true` | `wrangler.jsonc` vars |
| `GUEST_BASE_URL` | Start of the address printed in table QR codes (`<value>/t/<token>`); must reach this Worker | Before printing real QR codes | `https://order.example.com` | `wrangler.jsonc` vars |
| `EMAIL_FROM` | Sender of DineGrid's emails (verification, password reset, invitations); its domain must be onboarded to Cloudflare Email Service (E.7) | No (defaults to `DineGrid <no-reply@dinegrid.in>`) | `DineGrid <no-reply@example.com>` | `wrangler.jsonc` vars |
| `APP_BASE_URL` | Start of the links put in emails (`/verify-email`, `/reset-password`, `/accept-invite`) | Yes where email is sent | `https://app.example.com` | `wrangler.jsonc` vars (empty locally: the request's own address) |
| `OTP_PROVIDER` | Who sends phone sign-in codes; empty turns phone sign-in off (D.2) | No | empty (`dev` locally) | `wrangler.jsonc` vars; `pnpm dev` sets `dev` |
| `TURNSTILE_SECRET_KEY` | Server half of the sign-up bot check | Yes outside local/test (sign-up answers 503 without it) | `0x4AAAAAAA…` | Secret: `wrangler secret put TURNSTILE_SECRET_KEY --env <env>`; locally `.dev.vars` |
| `PAYMENT_CREDENTIALS_KEY` | Encrypts each restaurant's Razorpay secrets and order-integration signing secrets (32 random bytes, base64) | For online payments and order integrations | output of `openssl rand -base64 32` | Secret: `wrangler secret put PAYMENT_CREDENTIALS_KEY --env <env>`; locally `.dev.vars` |
| `VITE_TURNSTILE_SITE_KEY` | Public half of the Turnstile widget, built into the console | Yes outside local (the widget is hidden when empty) | `0x4AAAAAAA…` | `apps/console/.env.<mode>` (`.env.staging`, `.env.production`); public, safe to commit |

Not environment variables, but needed per environment: the D1 database id and the R2 bucket name in `wrangler.jsonc` (H.2, H.3). Each restaurant's own Razorpay Key Id, key secret and webhook secret are entered in the console, not here (E.2).

### F.1 Bindings

| Binding | Local | Staging | Production |
|---|---|---|---|
| `DB` (D1) | `apps/api/.wrangler/state` | `dinegrid-staging` | `dinegrid-production` |
| `MEDIA` (R2) | local folder | `dinegrid-media-staging` | `dinegrid-media-production` |
| `ASSETS` (static assets) | `apps/console/dist` (console) and `apps/console/dist/g` (guest app) | same, console built with `--mode staging` | same, console built with `--mode production` |
| `BRANCH_HUB` (Durable Object, class `BranchHub`) | in-process (`wrangler dev`) | created on deploy | created on deploy |
| `DINING_SESSION_HUB` (Durable Object, class `DiningSessionHub`) | in-process | created on deploy | created on deploy |
| `EMAIL` (`send_email`, Cloudflare Email Service) | none: no email is sent, links are shown on screen as *Development only* | sends from `EMAIL_FROM` | sends from `EMAIL_FROM` |

Cron trigger: `* * * * *` (every minute) in every environment: delivers live-update events that were not delivered right after their request and purges old ones, and sends queued status reports to integration partners (D-216). `wrangler dev` does not run it on a schedule; to run it by hand, start the API with `pnpm --filter @dinegrid/api dev --test-scheduled` and call `curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=*+*+*+*+*"`.

### F.2 Settings in code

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



### F.3 Scripts

| Command (from the root) | Does |
|---|---|
| `pnpm dev` | Builds both apps when needed and serves everything over HTTPS on :8787, on this computer and the local network; QR codes point to the network address (B.4) |
| `pnpm dev:all` / `pnpm dev:console` / `pnpm dev:guest` | `pnpm dev` plus both dev servers with hot reload / console dev server on :5173 / guest dev server on :5174 (B.5) |
| `pnpm seed:demo` | Fills the local database with the demo restaurant, staff for every role and the demo menu, without duplicates ([`local-demo.md`](local-demo.md)) |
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

## G. Third-party integrations

| Service | Used for | Needed | Configured in |
|---|---|---|---|
| Cloudflare Workers (Paid plan) | Runs the API, serves the console and guest app, Durable Objects for live updates, the every-minute cron | Yes | `wrangler.jsonc`, H |
| Cloudflare D1 | The database | Yes | C, H.2 |
| Cloudflare R2 | Logos and dish photos | Yes | H.3 |
| Cloudflare Turnstile | Bot check on restaurant sign-up | Yes outside local | H.4, F |
| Razorpay (each restaurant's own account) | Guests paying bills online; refunds | Optional, per restaurant | E |
| SMS provider with DLT registration | Sending phone sign-in codes | Optional; **not built in yet** | D.2, D.3 |
| Authorised Zomato / Swiggy integration partner | Receiving platform orders automatically (signed webhook) and reporting status back | Optional; **no partner connected**. Staff can type orders in without one | [integrations.md](integrations.md) |
| Email provider | Not used yet: invitations and password-reset links are copied from the console and sent by hand | No | — |

Every integration is off until it is configured, and the product says so instead of failing: no Turnstile secret → sign-up is refused with a clear message; no `PAYMENT_CREDENTIALS_KEY` or no restaurant keys → guests are not offered online payment; empty `OTP_PROVIDER` → no phone sign-in; Zomato and Swiggy are off until the Super Admin turns them on, and a connection cannot be connected without `PAYMENT_CREDENTIALS_KEY`.

---

## H. Production deployment


Do this once for **staging**, check it, then repeat for **production**. Commands below show staging; for production replace `staging` with `production` in names and flags.

### H.1 Sign in to Cloudflare from the terminal

```bash
pnpm --filter @dinegrid/api exec wrangler login
```

A browser window asks you to allow Wrangler. Check which account you are using:

```bash
pnpm --filter @dinegrid/api exec wrangler whoami
```

If you have several accounts, add `"account_id": "<your account id>"` at the top of `apps/api/wrangler.jsonc`.

### H.2 Create the database

```bash
pnpm --filter @dinegrid/api exec wrangler d1 create dinegrid-staging --location apac
```

(`apac` places the primary copy near India.) The output contains a `database_id`. Open `apps/api/wrangler.jsonc` and replace `REPLACE-WITH-STAGING-D1-DATABASE-ID` in `env.staging.d1_databases` with it. Commit that change: the id is not a secret.

### H.3 Create the image bucket

```bash
pnpm --filter @dinegrid/api exec wrangler r2 bucket create dinegrid-media-staging
```

The name must match `env.staging.r2_buckets` in `wrangler.jsonc` (it already does).

### H.4 Create the Turnstile widget

In the Cloudflare dashboard: **Turnstile → Add widget**. Add the hostnames the console will use (for example `dinegrid-api-staging.<your-subdomain>.workers.dev`, and later `app.example.com`). You get:

- a **site key** (public): put it in `apps/console/.env.staging` as `VITE_TURNSTILE_SITE_KEY=<site key>`. This file can be committed.
- a **secret key**: store it as a Worker secret (next step). Never put it in a file in the repository.

### H.5 Set the secrets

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

### H.6 Check the settings in `wrangler.jsonc`

In `env.staging.vars`:

| Var | Set to |
|---|---|
| `APP_ENV` | `staging` (production: `production`) |
| `REGISTRATION_REQUIRES_APPROVAL` | `true` if a Super Admin must approve each new restaurant, `false` to let them start at once |
| `ALLOWED_ORIGINS` | Empty, unless the console is served from a different address than the API (it normally is not) |
| `GUEST_BASE_URL` | The address printed in table QR codes, e.g. `https://order.example.com`. Empty means the address the console was opened on. **Set it before printing QR codes** for real tables: a code that is printed points at this address for as long as the sticker is on the table. That address must reach this Worker (for example a custom domain or route on it), because the page a code opens, `/t/<token>`, is served by the console |
| `OTP_PROVIDER` | Leave **empty** | Who sends guest phone verification codes. Empty turns phone verification off (the guest app does not offer it). No SMS provider is supported yet; `dev` is refused outside local development |

**Durable Objects and the cron trigger** need nothing created by hand. `wrangler.jsonc` declares the two classes (`BranchHub`, `DiningSessionHub`, migration tag `v1`) and a cron that runs every minute, for each environment; the first `wrangler deploy` creates them. They need the **Workers Paid** plan (SQLite-backed Durable Objects). Never rename or delete a class in `wrangler.jsonc` without adding a new Durable Object migration tag.

### H.7 Create the tables (apply migrations)

```bash
pnpm --filter @dinegrid/api db:migrate:staging
```

Wrangler lists the files it will apply (`0000_init.sql` … the latest) and asks for confirmation. Then check:

```bash
pnpm --filter @dinegrid/api db:migrations:staging
```

It should say there are no migrations left to apply.

### H.8 Build and deploy

```bash
pnpm deploy:staging
```

This builds the console with `apps/console/.env.staging`, then the guest app, and deploys the Worker `dinegrid-api-staging` with both sets of files. Wrangler prints the address, e.g. `https://dinegrid-api-staging.<your-subdomain>.workers.dev`.

### H.9 Create the Super Admin on the deployed database

```bash
SUPER_ADMIN_PASSWORD='a-long-unique-password' pnpm --filter @dinegrid/api create-super-admin --email you@example.com --name "Your Name" --remote --env staging
```

Use a password you do not use anywhere else. The script prints `ok: … is a Super Admin (remote staging database …)`.

### H.10 Smoke test

```bash
curl -s https://dinegrid-api-staging.<your-subdomain>.workers.dev/api/v1/health
```

```bash
curl -s https://dinegrid-api-staging.<your-subdomain>.workers.dev/api/v1/health/ready
```

Both should answer `"ok": true` (`ready` checks the database). Then, in a browser: register a test restaurant, approve it as Super Admin, add an outlet, invite a staff member, upload a logo, add a table and a menu item, and open the table's QR address on a phone: the guest app must show the menu. Join the table, place an order, and confirm it on the console's **Orders** page.

### H.11 Set real plan prices

Sign in as Super Admin → **Plans** → edit Starter, Professional and Enterprise. Untick "Prices are placeholders" when they are final.

### H.12 Custom domain (production)

1. Add your domain to Cloudflare (dashboard → **Add a site**) if it is not there yet.
2. In `apps/api/wrangler.jsonc`, `env.production`, uncomment the `routes` line and set your address, e.g. `{ "pattern": "app.example.com", "custom_domain": true }`. Set `"workers_dev": false` so the Worker is only reachable on your domain.
3. Add the same hostname to the Turnstile widget.
4. Deploy again (`pnpm deploy:production`). Cloudflare creates the DNS record and certificate.

### H.13 Every later deployment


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
5. Smoke test (H.10).

**If the new code is wrong:** roll back the Worker in the dashboard (**Workers → dinegrid-api-production → Deployments → Rollback**), or redeploy the previous commit. Migrations are written to stay compatible with the previous code, so the database does not need to go back.

**If a migration damaged data** (last resort, loses every write after the bookmark):

```bash
pnpm --filter @dinegrid/api exec wrangler d1 time-travel restore dinegrid-production --bookmark=<bookmark>
```

Details: `docs/database.md`, "Rollback strategy".

---

## I. Post-deployment checklist

Run after every first deployment of an environment, and the short version (marked ★) after every release.

**Platform**
- [ ] ★ `curl https://<host>/api/v1/health` answers 200 and `/api/v1/ready` answers 200 (the database is reachable)
- [ ] ★ `pnpm --filter @dinegrid/api db:migrations:<env>` shows no pending migration
- [ ] Under **Workers → dinegrid-api-<env> → Settings → Triggers** the cron `* * * * *` is listed
- [ ] Secrets listed with `pnpm --filter @dinegrid/api exec wrangler secret list --env <env>`: `TURNSTILE_SECRET_KEY`, and `PAYMENT_CREDENTIALS_KEY` if online payments or order integrations are used
- [ ] `GUEST_BASE_URL` is the address that will be printed on table stickers

**Accounts and access**
- [ ] Super Admin created (H.9) and can open **Restaurants**
- [ ] ★ A test owner can sign in; a wrong password is refused; 5 wrong tries lock the account for 15 minutes
- [ ] A waiter sees only waiter pages; a second restaurant's data is never visible to the first

**Guest flow (from a real phone)**
- [ ] ★ Scanning a table's QR code opens the menu with photos in the chosen template
- [ ] ★ Join the table, add a dish, place the order: the Orders tab follows it, and it appears on the Counter page without Refresh ("Live")
- [ ] Confirm it, start and finish it in the Kitchen: the phone's tracker moves through Confirmed, Being prepared, Ready to serve, Served
- [ ] The waiter button (in the placement chosen in **Guest menu design → Customise**) calls a waiter, and the call reaches **My tables**
- [ ] If phone sign-in is configured: a code arrives by SMS, the account shows the order, and the veg-only setting is kept on the next visit

**Payments (if used)**
- [ ] A test-mode payment on a test restaurant is recorded once, also when the page is closed right after paying (webhook)
- [ ] A refund of that payment is recorded and shows on the bill

**Operations**
- [ ] A restore point is noted (`wrangler d1 time-travel info dinegrid-<env>`)
- [ ] Logs are visible: `pnpm --filter @dinegrid/api exec wrangler tail --env <env>`, no unexpected `error` lines while running the guest flow
- [ ] Plan prices and custom domain set (H.11, H.12)

---

## J. Troubleshooting


| Problem | Cause and fix |
|---|---|
| `no such table: …` locally | Migrations not applied: `pnpm db:migrate:local` |
| Sign-up says the service is unavailable (deployed) | `TURNSTILE_SECRET_KEY` not set for that environment (H.5) |
| Sign-up says the security check failed | The Turnstile widget does not list the hostname you are on, or the site key in `.env.<mode>` does not belong to the secret |
| Changes are refused with 403 from a different address | The console is on another origin; add it to `ALLOWED_ORIGINS` |
| `wrangler deploy` complains about the database id | `REPLACE-WITH-…` still in `wrangler.jsonc` (H.2) |
| Console shows a blank page after deploy | The console was not built; use `pnpm deploy:<env>`, which builds it first |
| A QR code says "The menu cannot be shown right now" | The guest app was not built, or the console was built after it (which empties `dist`); deploy with `pnpm deploy:<env>`, which builds both in the right order |
| A scanned code shows "The menu cannot be shown right now" | The guest app is not built or is older than the server expects: `pnpm build`, or restart `pnpm dev`, which builds when needed |
| A phone cannot open a QR code made locally | See [`local-demo.md`](local-demo.md), "Phones" |
| A QR code opens DineGrid's "Page not found" instead of the menu (deployed) | No longer possible: the Worker checks that it is serving the guest app's page (`<meta name="dinegrid-app" content="guest">`) and otherwise says "The menu cannot be shown right now" and logs `guest_app_missing`; rebuild with `pnpm deploy:<env>` |
| `migrations apply` fails with "table already exists" | Migrations were pasted into the dashboard. Insert the missing rows into `d1_migrations` (`id`, `name`, `applied_at`) for the files that were run by hand, then apply again |
| Images do not upload (deployed) | The R2 bucket for that environment does not exist (H.3) |
| A restaurant cannot make changes (402) | Its subscription ended; the Super Admin sets it on the restaurant's page |
| A page never shows "Live" (stays "Connecting…" / "Reconnecting…") | Locally: the console or guest dev server was started from an older checkout without `ws: true` in its Vite proxy, or the API is not running. Deployed: the console is opened on an address not in `ALLOWED_ORIGINS` (live connections are refused from foreign origins), or a proxy in front of the Worker blocks WebSockets. Pages still work with Refresh |
| Locked out after failed logins | Wait 15 minutes (5 failed attempts per account per 15 minutes) |

---

## K. Maintenance

| How often | Task | How |
|---|---|---|
| Every release | Back up, migrate, deploy staging then production, smoke test | H.13, I (★ items) |
| Weekly | Read the error logs | `wrangler tail --env production --format pretty`, or Workers → Logs; look for `error` lines such as `otp_send_failed`, `Outbox event given up`, `guest_app_missing`, `media_purge_failed` |
| Monthly | Update dependencies | `pnpm outdated`, update one group at a time, `pnpm check` and `pnpm e2e` before merging |
| Monthly | Export a database copy for off-platform safekeeping | C.4 |
| Every 6–12 months, or when a person with access leaves | Rotate `TURNSTILE_SECRET_KEY` (new widget secret, then `wrangler secret put`) and Cloudflare API tokens | H.4, H.5 |
| When needed | Rotate `PAYMENT_CREDENTIALS_KEY` | Only with a plan: every restaurant must enter its Razorpay secrets again (E.6) |
| When needed | Stop a restaurant | Super Admin → **Restaurants** → the restaurant → suspend; its data is kept |

D1 keeps 30 days of point-in-time history (Time Travel) on the Workers Paid plan; nothing has to be scheduled for that. R2 objects (photos) are not versioned: keep originals of logos and dish photos.
