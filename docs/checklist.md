# Implementation Checklist

Updated after every completed task. A feature is checked only when its backend, database, frontend (where applicable), business logic and tests are all working.

Legend: `[x]` done · `[ ]` pending · `[~]` in progress

## Phase 0 — Project Analysis & Architecture ✅

- [x] Inspect existing project (repository empty)
- [x] Requirements summary
- [x] Technical dependencies
- [x] Cloudflare architecture
- [x] Technology stack
- [x] Tenant model
- [x] Initial ER diagram (Phase 1 detailed, Phase 2 preview)
- [x] Authentication & authorization design
- [x] API structure
- [x] Folder structure
- [x] Module breakdown
- [x] Development roadmap (Phase 1 task sequence)
- [x] Third-party integrations
- [x] Cloudflare resources & configuration
- [x] Testing strategy
- [x] Risks & limitations

## Phase 1 — SaaS Foundation ✅

- [x] 1.1 Monorepo scaffold, Hono health endpoint, test harness
- [x] 1.2 Core libs (errors, envelope, request id, UUIDv7, money, time)
- [x] 1.3 D1 + Drizzle + migration workflow; first migration
- [x] 1.4 Password hashing, sessions, login/logout/me, change password, rate limiting, CSRF
- [x] 1.5 Restaurant registration (tenant + owner + owner membership + session in one batch), Turnstile, slug availability
- [x] 1.6 Tenant context middleware, TenantDb, switch tenant, isolation tests, CI tenant-scope guard
- [x] 1.7 Branches CRUD (create, list, read, update, archive, restore), GSTIN/state validation; permission codes, role matrix and `authorize()` (brought forward from 1.8)
- [x] 1.8 Staff invitations (link with one-time token), accept as new or existing user, member list/role/branch changes, disable/enable, branch scope in `authorize()`
- [x] 1.9 Platform admin foundation + audit log: Super Admin tenant list/detail/approve/suspend/reactivate, audit entries for every change so far (same batch as the change), tenant and platform audit-log views, `create-super-admin` script
- [x] 1.10 The three plans (Starter, Professional, Enterprise; placeholder prices/limits), 14-day trial at sign-up, effective status (trialing/active/grace/expired/suspended), outlet and staff limits enforced atomically, Super Admin plan editing and manual subscription setting
- [x] 1.11 Restaurant profile & branding: profile fields, colours/font/theme/promo with version check, logo and banner uploads to R2 (PNG/JPEG/WebP verified from bytes, size and pixel limits, no SVG), plan storage limit, public image delivery
- [x] 1.12 Console app (`apps/console`, React + Vite) for every Phase 1 feature, served by the Worker on the same origin; Playwright end-to-end journey against the real Worker, local D1 and R2

## Phase 2 — Tables, QR, waiters, menu, guest ordering ✅

- [x] 2.0 Setup and deployment guide (`docs/setup-and-deployment.md`: local setup, every table and its migration, which SQL runs where, first and later Cloudflare deployments, troubleshooting); descriptive README; `wrangler.jsonc` staging/production environments; migrate/deploy scripts; `create-super-admin --env`
- [x] 2.1 Floors, tables and QR codes: floors and tables per outlet (create, list, edit, move between floors, archive, restore), one working QR code per table (random 32-character token, regenerate revokes the old one), table plan limit (Starter 20, Professional 60, placeholders) enforced atomically, public QR look-up for guests (`GET /api/v1/public/tables/:token`) with restaurant branding
- [x] 2.2 Waiter table assignments and handover (API): one active waiter per table, many tables per waiter, assign, hand over (by a manager or by the waiter themself), unassign, bulk "hand over my tables" at shift end, waiter picker with table counts, "my tables", table history; append-only history; automatic release when a waiter is disabled, loses the outlet or the role, or the table/outlet is archived
- [x] 2.3 Console screens for tables, QR and waiters: outlet picker kept in the URL; floors (add, rename, archive, restore); tables (add, edit, move floor, archive, restore, show QR, new QR code); printable QR sheet (all tables or one); waiter assignments (assign, hand over, unassign, history, bulk handover); "My tables" for waiters (hand over one table or all at shift end); public guest page `/t/<token>` with the restaurant's branding (menu and ordering come in 2.6); table usage on the Subscription page
- [x] 2.4 Menu catalogue API: one catalogue per restaurant shared by its outlets; categories (create, rename, order, archive when empty, restore); items with veg/non-veg/egg mark, GST rate, 1–10 priced variants and up to 10 add-on groups, saved as a whole with a version check; add-on groups with 1–30 priced options and min/max choices; archive/restore everywhere (nothing deleted); item photos in R2 counted toward the storage limit; per-outlet availability (sold out / not sold here) settable by branch managers for their outlets; the menu one outlet offers (`GET /branches/:id/menu`) for the guest app and order pricing; size caps; audit entries for every change
- [x] 2.5 Console menu screens: Menu page (categories add, rename, order, archive, restore; items by category with photo thumbnail, veg/non-veg/egg mark, prices, GST, add-ons, outlet states; archive with confirmation, restore; active/archived/all filter); item editor (category, name, description, food type, GST %, 1–10 prices with reorder, add-on groups in the order ticked, photo upload/replace/remove after the first save, stale-version notice with reload, archived item restore); add-on groups page (add, edit options with price and food type, min/max choices, archive, restore, items using each group); Menu availability page per outlet (available / sold out / not sold here, saved at once); read-only for staff without menu rights; branch-limited managers see availability only
- [x] 2.6 Guest app and public menu: separate lightweight app `apps/guest` (React + Vite, ~71 KB gzipped, no validation code bundled) served by the Worker at `/t/<token>`; restaurant branding (colours, font, light/dark/system, logo, banner, promotion), outlet and table; the outlet's current menu from the new public endpoint (sections, search ignoring case and accents, veg only, sold-out dishes greyed, hidden dishes absent); dish details sheet (photo, every price, add-on groups with choice rule and prices); refreshed when the guest returns to the page; "not active" page for unknown or revoked codes; ordering not offered yet (said plainly). The console's stopgap guest page (D-091) is removed
- [x] 2.7 Dining and guest sessions, several guests per table: a guest taps "Join table" (optional first name) and the table's sitting opens; more phones join the same sitting as Guest 2, 3, … and see who else is there; a phone keeps its place on reload, moves when it joins another table, and can leave; the place is a random secret in an HttpOnly `__Host-` cookie (only its SHA-256 stored); one open sitting per table even when guests join at the same moment; at most 20 phones per table; sittings idle for 4 hours count as over and the next join starts afresh; staff see an outlet's open tables (guests, waiter, since when, last activity, idle) and close a table (audited), which ends every guest's place; archiving a table or outlet ends its sitting; new permission `table.session.close` (owner, managers, counter, waiter)
- [x] 2.8 Optional mobile OTP behind a provider interface: a guest at a table can verify an Indian mobile number with a 6-digit code (5 minutes, 5 tries, new code after 30 s); only a hash of the code is stored; limits per number across all restaurants, per guest and per IP; the number becomes a customer of that restaurant only and is linked to the guest's place (kept when moving tables in the restaurant, removable by the guest); staff see a ✓, never the number. **No SMS provider is configured**, so the feature is off in staging and production (D-117); locally the `dev` provider shows the code on screen
- [x] 2.9 Order placement with server pricing and idempotency: a guest who joined the table picks a size, add-ons (choice rules enforced), quantity and a kitchen note, keeps a basket on the phone, and places the order; the server prices it again from the outlet's current menu (the browser sends no prices) and refuses it if the total differs from the one shown (409, with the new total); every order stores a snapshot of names, sizes, add-ons, prices and GST rates, so later menu edits never change it; an `Idempotency-Key` makes retries safe (same key and body → the same order, never a second one; 5 simultaneous sends → one order); orders are numbered per outlet (#1, #2, …) even when guests order at the same moment; a menu change between pricing and saving is caught inside the batch; the plan's monthly order limit (counted in IST) and an expired subscription stop phone orders with a plain message; every guest at the table sees the table's orders and their state (refreshed every 20 s while one is waiting); staff see an outlet's orders on a new **Orders** page and confirm or turn them down with a reason (audited; a second decision → 409). **GST is assumed to be added on top of menu prices (D-125)**; one constant changes it. Orders do not reach the kitchen yet (Phase 3)

## Owner requirements captured for later phases

- [x] Waiter table assignments: one active waiter per table, many tables per waiter, handover history (schema + API, Task 2.2; design in `architecture.md` §7.4)
- [x] Waiter interface: my tables, live updates, hand over one or all tables (Phase 3, M19). The console's "My tables" page (Task 2.3) lists a waiter's tables and hands over one or all, updates live since Task 3.1, and is the phone-first waiter screen with calls, orders and serving since Task 3.4

## Phase 3 — Real-time operations (complete)

Task breakdown in `architecture.md` §12 (D-135).

- [x] 3.1 Real-time foundation: every order, sitting and assignment change also stores an event in the same D1 batch (`outbox_events`, migration 0014), so events exist only for stored changes; the Worker delivers them right after the request and a cron every minute delivers anything left (retries from 30 s to 30 min, given up and logged after 10 tries; old events purged); two Durable Object hubs with WebSocket hibernation, `BranchHub` per outlet for staff and `DiningSessionHub` per sitting for the phones at that table; staff connect with `branch.view` in the outlet, guests with their place at the table (from the cookie), both from the restaurant's own site only, and reconnect every 30 minutes so permissions are checked again; guests receive no data, only "something changed"; a phone is disconnected when its guest leaves or staff close the table. Live screens: console **Orders** (new order notice), **Open tables**, **Waiter assignments**, **My tables** with a Live / Reconnecting… marker; the guest app's table panel and orders list (no more polling while connected). Not yet live: outlet archive, automatic releases on staff changes, idle sittings closed on the next join (D-142). **Durable Objects need the Workers Paid plan**
- [x] 3.2 Counter verification: a per-outlet setting (`branch_settings`, migration 0015) decides whether staff confirm each phone order (`staff`, the default) or orders are confirmed automatically (`auto`); the server reads it inside the order batch, so the setting in force when the order is stored decides, and an automatic order is stored as `confirmed` at the moment it was placed, decided by nobody (`auto_confirmed`), never audited as a person's decision, and cannot be confirmed or turned down again. Owner, restaurant manager and the outlet's branch managers change it (`branch.settings.manage`, audited `branch.settings_updated`); orders already waiting keep waiting. New console **Counter** page: orders waiting for confirmation oldest first, today's numbers in India time (orders, confirmed by staff, confirmed automatically, turned down) and open tables, a chime and a highlight when an order that needs confirming arrives (sound is switched on by a click, as browsers require, and remembered per browser), the waiting count in the browser tab, a "Waiting N min" flag and a reminder chime at most once a minute once an order waits 5 minutes, and the setting itself. The Orders page and the guest's phone say "Confirmed automatically" / "Confirmed" for such orders. Orders still do not reach a kitchen (3.3)
- [x] 3.3 Kitchen stations and KDS routing: stations per outlet (at most 20; the first becomes the default for dishes with no route; rename, make default, archive — refused while it still has items to prepare), dishes routed to stations per outlet on a new **Kitchen stations** page (per dish or a whole category at once). When an order is confirmed (by staff or automatically) each line becomes a kitchen item at its station **in the same batch**, once only (keyed by the line). New **Kitchen** page: live tickets oldest first for all stations, one station or "No station", with Start / Ready / Served and Undo per item and Start all / All ready / Serve all ready per ticket. Items move one step at a time (no skipping; one step back to undo), and two people tapping at once make one change (the other gets 409, and the screen refreshes). Kitchen staff make the kitchen steps (`kitchen.update`); front-of-house staff serve (new `order.serve`). The Orders page shows each order's progress and each line's state; guests see "Being prepared", "Partly ready", "Ready to serve" and "Served" live. Orders confirmed before migration 0016 are not sent to the kitchen (D-153)
- [x] 3.4 Waiter interface and assistance requests: guests who joined the table tap "Call a waiter" or "Ask for the bill" (`assistance_requests`, migration 0017); one open request of each kind per table, so repeated taps and other phones get the same request; guests see its state live and can cancel it. The request reaches only the table's waiter, live and on their screen, or every member who answers requests when the table has no waiter; it follows the table on handover (worked out when read, D-163). The console's **My tables** page is now the phone-first waiter screen: calls with On my way / Done, each table's guests and orders with kitchen progress, a Served button for dishes at the pass, a notice and vibration on a new call, and handover. New permission `assistance.handle`; answering is not audited (D-165); no escalation yet (D-169)
- [x] 3.5 Table status engine: every table's status (free, seated, ordered, served, bill requested, closed) is worked out by the server each time the floor is read, from its sitting, orders, kitchen items and requests, by one shared, tested function (D-170); never stored, so it cannot disagree with them. "Closed" lasts 5 minutes after the sitting closes, then the table shows free by itself (D-171). New console **Floor** page: tables by floor with status, guests and time, orders not yet served, "Waiter called" and the waiter, a count per status, live, and read again when a closed table is due to turn free. No migration

## Public home page (owner request, after Phase 3)

- [x] The address `/` is a public marketing page for restaurant owners (D-175 to D-178): what DineGrid does, a 3D restaurant floor whose tables change status like a real service, the scan → order → confirm → cook → serve flow with small product screens, the kitchen display, the live floor, the features, product facts and the three steps to start; **Register your restaurant** and **Sign in** (or **Open console** when signed in). The console's dashboard is now at `/dashboard`. Drawn in HTML and CSS (no images, no 3D library, no new package), self-hosted OFL fonts, works on phones, respects reduced motion. No migration, no API change

## Console and guest app UI/UX pass (owner request, after the home page)

- [x] A visual pass over every page, strictly without behaviour change (D-179 to D-182): one design system for the console (tokens, type scale, buttons, inputs, selects, alerts, badges, tables, cards, empty and loading states, focus rings, motion that respects reduced motion); grouped sidebar navigation with icons, the restaurant and the person's role, and a drawer with a top bar on phones; "Go to" shortcuts on the dashboard; readable tables and touch-sized controls on phones; the guest app refined in the restaurant's own colours. Every page reviewed at desktop and phone width. No migration, no API change, no new package

## Phase 4 — Billing and payments (in progress)

Task breakdown in `architecture.md` §12 (D-185).

- [x] 4.0 Price list and plan choice (owner request): the public home page has a **Pricing** section with every plan offered for sign-up, read from `GET /plans` (prices for monthly, quarterly and yearly billing with the saving, limits, features, features not built yet marked "later"), each linking to the sign-up form with the plan and period chosen (D-183). Registration plan selection fixed and hardened: the choice comes from and stays in the address, only offered plans can be chosen, a refused plan is shown at the picker, loading and failure states, and the plan is named before the trial starts (D-184). The new account's subscription is the chosen plan, identical to the price list (tested). Plan wording shared by the price list, sign-up, the Subscription page and the Super Admin's Plans page (`lib/plans.ts`). No migration, no API change
- [x] 4.1 Staff order entry: **Take order** page (`/take-order`, also from each table on the Floor) for owner, managers, counter and waiters (`order.create`): choose the table, find dishes, choose size, add-ons, quantity and notes with the server's own rules, see items, GST and total, send. The server prices the order like a guest's, refuses a different total, confirms it as the sender's and sends it to the kitchen at once; it opens the table if needed (one batch). Idempotent. Orders show "Taken by <name>" to staff and "Taken by staff" to guests. Migration 0018 (D-190). Online-only (D-017)
- [ ] 4.2 Bill engine (GST on/off and rate per restaurant D-186, discounts, optional service charge D-187, rounding to the rupee D-188)
- [ ] 4.3 Invoices with GST numbering
- [ ] 4.4 Payments: cash, card and UPI recorded by staff
- [ ] 4.5 Online payments through a gateway (D-016, D-189: built with empty key fields; the owner adds the keys)
- [ ] 4.6 Split and partial payments
- [ ] 4.7 Refunds and credit notes
- [ ] 4.8 Receipts

## Phases 5–8

Not started. Broken into tasks when each phase begins (see `architecture.md` §12).

---

## Registries

### Database migrations
| File | Creates | Task |
|---|---|---|
| `apps/api/migrations/0000_init.sql` | `tenants` (unique slug, CHECKs on slug/status/currency/name/timestamps), `users` (unique lower-case email, CHECKs on email/phone/name/role/status/timestamps) | 1.3 |
| `apps/api/migrations/0001_auth_sessions.sql` | `auth_sessions` (unique token hash, FK user cascade / active tenant set null, idle ≤ absolute CHECK), `rate_limits` (fixed-window counters) | 1.4 |
| `apps/api/migrations/0002_memberships.sql` | `memberships` (FK tenant/user, unique tenant+user, CHECKs on role/status/all_branches/owner scope/timestamps) | 1.5 |
| `apps/api/migrations/0003_branches.sql` | `branches` (FK tenant, unique tenant+code, CHECKs on code/state/PIN/phone/GSTIN layout + state match/status/archived_at/timestamps) | 1.7 |
| `apps/api/migrations/0004_staff_invitations.sql` | `membership_branches` (composite FKs pin member and branch to one tenant), `invitations` (hashed token, one open invitation per email per tenant, CHECKs on role/scope/status), unique `(id, tenant_id)` on `memberships` and `branches` | 1.8 |
| `apps/api/migrations/0005_audit_logs.sql` | `audit_logs` (append-only; FK tenant/actor; indexes on tenant, entity, actor by id; format-only CHECKs on action/entity type; `data` must be a JSON object) | 1.9 |
| `apps/api/migrations/0006_subscriptions.sql` | `subscription_plans` (unique code, CHECKs on prices ≥ 0, limits NULL or ≥ 1, features JSON array, INR) seeded with Starter/Professional/Enterprise **placeholders**; `subscriptions` (one per tenant, CHECKs on status/period/dates); `batch_assertions` (always empty; aborts a batch when a guard fails) | 1.10 |
| `apps/api/migrations/0007_profile_branding.sql` | `media_assets` (tenant-owned; R2 key CHECKed against tenant/id/type, size/dimension/sha256 CHECKs, `deleted_at`/`purged_at`), `tenant_profiles` (one per tenant; composite FKs pin logo/banner to the same tenant; colour, font, theme, URL, contact and version CHECKs) | 1.11 |
| `apps/api/migrations/0008_floors_tables_qr.sql` | `floors` (unique outlet+name, composite FK `(branch_id, tenant_id)` → branches, CHECKs on name/order/status/archived_at), `dining_tables` (unique outlet+code, composite FK `(floor_id, branch_id, tenant_id)` → floors, CHECKs on code/seats/order/status), `qr_codes` (unique token, partial unique `table_id WHERE revoked_at IS NULL`, composite FK to `dining_tables`, token format CHECK) | 2.1 |
| `apps/api/migrations/0010_menu_catalogue.sql` | Rebuilds `media_assets` (purpose `menu_item`, key folder `menu/`) together with `tenant_profiles` (child first, then parent; foreign keys never broken; data copied unchanged); new `menu_categories` (unique tenant+name), `menu_items` (unique category+name, version, composite FKs to category and photo), `menu_item_variants`, `addon_groups` (unique tenant+name, version, min/max CHECK), `addon_options`, `menu_item_addon_groups` (PK item+group), `menu_item_outlets` (PK item+outlet, `sold_out`/`hidden`); CHECKs on names (trimmed, length), prices (0–₹1,00,000), GST rate (0–40 %, 0.25 % steps), food type, order, status/archived_at | 2.4 |
| `apps/api/migrations/0011_dining_sessions.sql` | New `dining_sessions` (one sitting at a table: status `open`/`closed`, waiter snapshot, opened/last activity/closed times, close reason `closed_by_staff`/`expired`/`table_archived`, who closed; partial unique index: one open sitting per table; composite FKs to the table and the waiter's membership) and `guest_sessions` (one phone: SHA-256 of the cookie secret (unique), guest number unique per sitting, optional first name ≤ 30, last seen, cookie expiry, end time and reason `left`/`session_closed`/`moved`; composite FK to the sitting); CHECKs tying status, times and reasons together | 2.7 |
| `apps/api/migrations/0012_customers_otp.sql` | New `customers` (per restaurant: phone `+91` and ten digits, unique per restaurant, created and last verified times) and `otp_challenges` (per restaurant and guest place: purpose `guest_phone`, phone, SHA-256 of challenge id and code, tries 0–5, provider name, created/expires/used times; composite FK to `guest_sessions`); **rebuilds `guest_sessions`** with `customer_id` (composite FK to `customers`) and a `(id, tenant_id)` unique index, data copied, existing guests unverified | 2.8 |
| `apps/api/migrations/0013_orders.sql` | Unique index `dining_sessions (id, table_id, branch_id, tenant_id)` (so an order's table, outlet and sitting must agree); new `orders` (per outlet: number unique per outlet, status `placed`/`confirmed`/`rejected`, guest number and name at the time, optional note ≤ 200, subtotal/GST/total in paise with `total = subtotal + GST` unless prices include GST, `tax_inclusive`, placed/decided times, who decided, reason ≤ 200 when turned down, version; composite FKs to the sitting and the guest's place), `order_items` (line number, menu item and size ids, snapshot of names, food type, quantity 1–20, unit price, GST rate, subtotal = unit × quantity, GST, total, note ≤ 100; composite FKs to the order, item and size), `order_item_addons` (snapshot of group and option names, price, food type; unique per line and option), `idempotency_keys` (PK scope + key, SHA-256 of the request, the order it produced, 24-hour expiry) | 2.9 |
| `apps/api/migrations/0017_assistance.sql` | New `assistance_requests` (per outlet, table and sitting; guest place who asked; kind `call_waiter`/`bill`; status `open`/`acknowledged`/`resolved`/`cancelled` with created, acknowledged (+ who) and closed (+ who, for resolved) times tied together by a CHECK; version; partial unique `(dining_session_id, kind)` while open or acknowledged; composite FK to the sitting of that table and outlet); **rebuilds `outbox_events`** (data kept) for the events `assistance.requested`, `assistance.updated`, `table.updated` and the entity `assistance_request` | 3.4 |
| `apps/api/migrations/0016_kitchen.sql` | Unique index `orders (id, branch_id, tenant_id)`; new `kitchen_stations` (per outlet: name ≤ 40 unique among active stations, `is_default` (one per outlet), status `active`/`archived`, archived time; an archived station cannot be the default), `menu_item_stations` (PK dish + outlet → station; composite FKs to the dish and the station of that outlet), `kitchen_items` (PK = order line id; outlet, order, station or none, status `queued`/`preparing`/`ready`/`served`, the time of each step (CHECKs tie them to the status and keep them in order), who made the last step, version; composite FKs to the line, the order of that outlet and the station of that outlet); **rebuilds `outbox_events`** (data kept) for the new event type `order.kitchen_updated` | 3.3 |
| `apps/api/migrations/0015_counter.sql` | New `branch_settings` (one row per outlet, absent = defaults: `order_confirmation` `staff`/`auto`, updated time, who changed it; composite FK `(branch_id, tenant_id)` → branches); **rebuilds `orders` with `order_items` and `order_item_addons`** (hand-written: copies whose foreign keys point at each other, data copied, old tables dropped children first, copies renamed, indexes recreated) to add `auto_confirmed` and a CHECK that an automatic decision names nobody, is `confirmed` and happened when the order was placed, while a staff decision names who; existing orders keep `auto_confirmed = 0` | 3.2 |
| `apps/api/migrations/0014_outbox.sql` | `outbox_events` (per restaurant and outlet, optional sitting; event type and entity type from fixed lists, entity id, `data` must be a JSON object; created, delivered, tries ≥ 0, next try, failed, last error ≤ 500; never both delivered and failed; partial index on the next try of undelivered events, index on created time) | 3.1 |
| `apps/api/migrations/0009_table_assignments.sql` | `table_assignments` (append-only; partial unique `table_id WHERE released_at IS NULL`; composite FKs pin table+outlet, waiter membership and previous assignment to the same tenant; CHECKs: release time/reason/by-user set together and not before assignment, reason list, note length) | 2.2 |

Workflow, rules and rollback strategy: [`database.md`](./database.md).

### API endpoints
| Method | Path | Auth | Task |
|---|---|---|---|
| GET | `/api/v1/health` | Public | 1.1 |
| GET | `/api/v1/health/ready` (D1 reachable → 200, else 503) | Public | 1.3 |
| POST | `/api/v1/auth/login` (sets `__Host-dg_session` cookie) | Public, rate-limited | 1.4 |
| POST | `/api/v1/auth/logout` (revokes the session, clears the cookie) | Session | 1.4 |
| GET | `/api/v1/auth/me` (user, session expiry, `activeTenantId`, usable memberships; `no-store`) | Session | 1.4, 1.6 |
| POST | `/api/v1/auth/change-password` (revokes the user's other sessions) | Session | 1.4 |
| POST | `/api/v1/registration` (creates restaurant + owner, signs the owner in; 409 on taken slug/email) | Public, Turnstile, 10/h per IP | 1.5 |
| GET | `/api/v1/registration/slug-availability?slug=` | Public, 120/15 min per IP | 1.5 |
| POST | `/api/v1/auth/switch-tenant` (only to a tenant with a usable membership; else 404) | Session | 1.6 |
| GET | `/api/v1/tenant` (active restaurant + caller's role; also while pending/suspended) | Session + tenant | 1.6 |
| GET | `/api/v1/tenant/branches?status=active\|archived\|all` | `branch.view` | 1.7 |
| POST | `/api/v1/tenant/branches` | `branch.manage` | 1.7 |
| GET | `/api/v1/tenant/branches/:branchId` | `branch.view` | 1.7 |
| PATCH | `/api/v1/tenant/branches/:branchId` (partial; `null` clears; archived → 409) | `branch.manage` | 1.7 |
| POST | `/api/v1/tenant/branches/:branchId/archive`, `/restore` (idempotent) | `branch.manage` | 1.7 |
| GET | `/api/v1/tenant/members` (branch managers see their branches' members) | `staff.view` | 1.8 |
| PATCH | `/api/v1/tenant/members/:membershipId` (role and/or branch scope) | `staff.manage` | 1.8 |
| POST | `/api/v1/tenant/members/:membershipId/disable`, `/enable` | `staff.manage` | 1.8 |
| GET | `/api/v1/tenant/members/invitations` (open ones, with `expired` flag) | `staff.view` | 1.8 |
| POST | `/api/v1/tenant/members/invitations` (returns `acceptUrl` once; 50/h per tenant) | `staff.manage` | 1.8 |
| POST | `/api/v1/tenant/members/invitations/:invitationId/revoke` | `staff.manage` | 1.8 |
| POST | `/api/v1/invitations/lookup` `{ token }` | Public, 30/15 min per IP | 1.8 |
| POST | `/api/v1/invitations/accept` `{ token, displayName?, password? }` | Public (existing accounts must be signed in as the invited email) | 1.8 |
| GET | `/api/v1/tenant/audit-logs?action=&entityId=&cursor=&limit=` (own restaurant only; `meta.nextCursor`) | `audit.view` + all outlets | 1.9 |
| GET | `/api/v1/platform/tenants?status=&q=&cursor=&limit=` (`q`: name, slug or owner email; ≤40 chars) | Super Admin | 1.9 |
| GET | `/api/v1/platform/tenants/:tenantId` (with member and outlet counts) | Super Admin | 1.9 |
| POST | `/api/v1/platform/tenants/:tenantId/approve` `{ note? }`, `/suspend` `{ reason }`, `/reactivate` `{ note? }` (wrong state or lost race → 409) | Super Admin | 1.9 |
| GET | `/api/v1/plans` (public price list; cached 5 min) | Public | 1.10 |
| GET | `/api/v1/tenant/subscription` (plan, effective status, grace end, usage; also while pending/suspended) | `subscription.view` | 1.10 |
| GET | `/api/v1/tenant/profile` (profile + branding + image URLs + `version`) | Any member | 1.11 |
| PATCH | `/api/v1/tenant/profile` `{ version, …fields }` (stale version → 409) | `tenant.profile.manage` | 1.11 |
| PUT | `/api/v1/tenant/profile/logo`, `/banner` (raw image body; logo ≤ 1 MB, 64–4096 px; banner ≤ 3 MB, 600×150–6000 px) | `tenant.profile.manage` | 1.11 |
| DELETE | `/api/v1/tenant/profile/logo`, `/banner` | `tenant.profile.manage` | 1.11 |
| GET | `/api/v1/media/:mediaId` (public; immutable cache, `nosniff`, CSP sandbox, ETag/304) | Public | 1.11 |
| GET | `/api/v1/platform/plans`; PATCH `/api/v1/platform/plans/:planId` (prices, limits, features, public/placeholder flags) | Super Admin | 1.10 |
| GET, PUT | `/api/v1/platform/tenants/:tenantId/subscription` (PUT: trial with end date, or active with period and end date) | Super Admin | 1.10 |
| GET | `/api/v1/platform/audit-logs?tenantId=&action=&entityId=&cursor=&limit=` | Super Admin | 1.9 |
| GET, POST | `/api/v1/tenant/branches/:branchId/floors?status=` | view: `branch.view`; create: `table.manage` | 2.1 |
| PATCH | `/api/v1/tenant/floors/:floorId`; POST `…/archive` (409 while it has active tables), `…/restore` | `table.manage` | 2.1 |
| GET, POST | `/api/v1/tenant/branches/:branchId/tables?status=` (list ordered by floor then table; each with its current QR code and printed URL; `no-store`) | view: `branch.view`; create: `table.manage` + plan room | 2.1 |
| GET, PATCH | `/api/v1/tenant/tables/:tableId` (PATCH may move it to another floor of the same outlet) | `branch.view` / `table.manage` | 2.1 |
| POST | `/api/v1/tenant/tables/:tableId/archive`, `/restore` (restore needs an active floor and plan room) | `table.manage` | 2.1 |
| POST | `/api/v1/tenant/tables/:tableId/qr/regenerate` (old code stops working at once) | `table.manage` | 2.1 |
| GET | `/api/v1/public/tables/:token` (restaurant name, branding, outlet and table; 404 if the code is revoked or anything is archived, pending or suspended; `no-store`; per-IP allowance, 3000/h since 2.6) | Public | 2.1 |
| GET | `/api/v1/public/tables/:token/menu` (the outlet's menu as offered now, the same function as staff and order pricing use; 404 like the table look-up; `no-store`; shares the per-IP allowance) | Public | 2.6 |
| GET | `/api/v1/guest/session` (this phone's place: table, guest number, name, everyone at the table; or `session: null` with `ended`: `left`, `session_closed`, `moved`, `expired`; renews the cookie and counts as table activity at most every 5 minutes; `no-store`) | Public (guest cookie) | 2.7 |
| POST | `/api/v1/guest/session` `{ qrToken, displayName? }` (join the table behind the QR code; opens its sitting if none is open; 404 for unknown/archived codes; 409 when 20 phones are already there; per-IP allowance 300/h; sets `__Host-dg_guest`) | Public | 2.7 |
| PATCH | `/api/v1/guest/session` `{ displayName }` (set or clear the first name; 401 without a place) | Public (guest cookie) | 2.7 |
| DELETE | `/api/v1/guest/session` (leave the table; idempotent; clears the cookie) | Public (guest cookie) | 2.7 |
| GET | `/api/v1/tenant/branches/:branchId/dining-sessions` (the outlet's open tables with guests, current waiter, times, `idle`; `no-store`) | `branch.view` | 2.7 |
| GET | `/api/v1/tenant/dining-sessions/:id` | `branch.view` in its outlet | 2.7 |
| POST | `/api/v1/tenant/dining-sessions/:id/close` (ends every guest's place; already closed → 409; audited) | `table.session.close` | 2.7 |
| POST | `/api/v1/guest/session/phone/code` `{ phone }` (send a code to an Indian mobile number; returns challenge id, masked number, expiry, when a new code may be asked for, and `devCode` only with the `dev` provider in local/test; 503 when no provider is configured or sending failed; 429 within 30 s of the last code or over the limits; `no-store`) | Public (guest cookie) | 2.8 |
| POST | `/api/v1/guest/session/phone/verify` `{ challengeId, code }` (wrong code → 422 with tries left; used, expired or out of tries → 409; another guest's challenge → 404; links the guest to the restaurant's customer) | Public (guest cookie) | 2.8 |
| DELETE | `/api/v1/guest/session/phone` (unlink the number from this place; the customer record stays) | Public (guest cookie) | 2.8 |
| GET | `/api/v1/guest/orders` (every order at this phone's table, newest first, each marked `isYours`; no staff names; `no-store`) | Public (guest cookie) | 2.9 |
| POST | `/api/v1/guest/orders` `{ lines: [{ itemId, variantId, quantity, addonOptionIds, note? }] (1–30), note?, expectedTotalMinor }` + header `Idempotency-Key` (16–64 of `A–Z a–z 0–9 _ -`). Priced by the server; 201 `{ order }`; a replay returns the same order with `Idempotent-Replayed: true`; the same key with another body → 409; missing key → 400; dish, size or add-on not orderable → 422 per line; total differs → 409 with the new total; table closed or no place → 401/409; subscription expired → 402, monthly limit → 403 (both "not taking orders from phones"); 30 per guest and 600 per IP per hour | Public (guest cookie) | 2.9 |
| POST | `/api/v1/tenant/tables/:tableId/orders` `{ lines, note?, expectedTotalMinor }` + header `Idempotency-Key`. Staff take an order at the table: priced by the server like a guest order, confirmed by the sender and sent to the kitchen at once; opens the table if no sitting is open. 201 `{ order }` (`guest: null`, `takenBy`); replay → same order with `Idempotent-Replayed: true`; key reused for another order → 409; total differs → 409 with the new total; dish not orderable → 422; archived table or outlet → 409; sitting opened or closed meanwhile → 409; no `order.create` → 403; table outside the member's outlets → 404 | `order.create` | 4.1 |
| GET | `/api/v1/tenant/branches/:branchId/orders?status=placed\|confirmed\|rejected\|all` (default `placed`, oldest first; others newest first; at most 100; `no-store`) | `branch.view` in the outlet | 2.9 |
| GET | `/api/v1/tenant/orders/:id` (404 outside the caller's outlets) | `branch.view` in its outlet | 2.9 |
| POST | `/api/v1/tenant/orders/:id/confirm`, `/reject` `{ reason }` (only a `placed` order; already decided → 409; audited `order.confirmed` / `order.rejected`) | `order.confirm` | 2.9 |
| GET | `/api/v1/tenant/branches/:branchId/settings` (the outlet's settings; defaults when never changed; `no-store`) | `branch.view` in the outlet | 3.2 |
| PUT | `/api/v1/tenant/branches/:branchId/settings` `{ orderConfirmation: 'staff' \| 'auto' }` (archived outlet → 409; the same value again changes nothing and writes no audit entry; audited `branch.settings_updated` with from/to) | `branch.settings.manage` in the outlet (others 403; out of scope 404) | 3.2 |
| GET | `/api/v1/tenant/branches/:branchId/counter` (orders waiting for confirmation oldest first (at most 100), the confirmation mode, today's counts since midnight India time: orders, confirmed, confirmed automatically, turned down; open tables; `no-store`) | `branch.view` in the outlet | 3.2 |
| GET | `/api/v1/tenant/branches/:branchId/stations` (`{ stations, routes }`: active stations with dishes routed and items open; routes as `{ itemId, stationId }`; `no-store`) | `branch.view` in the outlet | 3.3 |
| POST | `/api/v1/tenant/branches/:branchId/stations` `{ name, isDefault? }` (201 `{ station }`; the first station is the default; 20 at most → 409; a name in use → 422 on `name`; archived outlet → 409; audited `station.created`) | `branch.settings.manage` in the outlet | 3.3 |
| PUT | `/api/v1/tenant/branches/:branchId/stations/routes` `{ routes: [{ itemId, stationId \| null }] }` (1–100, each dish once; `null` = the default station; unknown dish or another outlet's or archived station → 422 per route; returns `{ stations, routes }`; audited once `station.routes_updated`) | `branch.settings.manage` in the outlet | 3.3 |
| PATCH | `/api/v1/tenant/stations/:id` `{ name?, isDefault? }` (archived → 409; nothing changed → no write; audited `station.updated` with from/to) | `branch.settings.manage` in the station's outlet | 3.3 |
| POST | `/api/v1/tenant/stations/:id/archive` (items still open → 409 "Items are still being prepared at this station"; removes its routes and default mark; audited `station.archived`) | `branch.settings.manage` in the station's outlet | 3.3 |
| GET | `/api/v1/tenant/branches/:branchId/kitchen?station=all\|none\|<id>` (`{ kitchen: { stations, tickets, truncated } }`: tickets per order oldest first with items not yet served, at most 300 items; bad station → 422, unknown → 404; `no-store`) | `branch.view` in the outlet | 3.3 |
| POST | `/api/v1/tenant/kitchen/items/move` `{ itemIds (1–50, distinct), from, to }` (one step forward or back; items of several outlets → 422; an item not at `from` → 409 and nothing changes; returns `{ changed }`; emits `order.kitchen_updated` per order; not audited) | `kitchen.update`, or `order.serve` for steps to or from `served`, in the items' outlet (out of scope 404) | 3.3 |
| GET | `/api/v1/guest/assistance` (`{ requests }`: the table's open requests, `isYours` marked, no staff names; `no-store`) | A guest's active place (cookie) | 3.4 |
| POST | `/api/v1/guest/assistance` `{ kind: call_waiter \| bill }` (201 `{ request, created: true }`; an open request of that kind at the table → 200 with it; 30 per place and 600 per IP an hour; emits `assistance.requested`, and `table.updated` for the floor) | A guest's active place at an open sitting (otherwise 401) | 3.4 |
| POST | `/api/v1/guest/assistance/:id/cancel` (returns `{ requests }`; another table's → 404; already answered → 409) | A guest at the request's table | 3.4 |
| GET | `/api/v1/tenant/branches/:branchId/assistance` (`{ requests }`: open and acknowledged requests at the caller's tables and tables with no waiter, oldest first; `no-store`) | `assistance.handle` in the outlet | 3.4 |
| POST | `/api/v1/tenant/assistance/:id/acknowledge`, `/resolve` (`{ request }`; open → acknowledged, open or acknowledged → resolved; a step already taken or a closed table → 409; another waiter's table or another outlet → 404; emits `assistance.updated`; not audited) | `assistance.handle` in the outlet, at the caller's table or a table with no waiter | 3.4 |
| GET | `/api/v1/tenant/branches/:branchId/waiter` (`{ waiter: { tables, requests } }`: the caller's tables with their open sitting and its orders (turned-down ones left out) and the requests as above; empty requests without `assistance.handle`; `no-store`) | `branch.view` in the outlet | 3.4 |
| GET | `/api/v1/tenant/branches/:branchId/floor` (`{ floor: { floors: [{ id, name, tables }], counts, at, nextChangeAt } }`: active tables by floor with `status`, the open sitting (since, guests), waiter, `waiterCalled`, orders by stage, and for a closed table `closedAt` / `freeAt`; `no-store`) | `branch.view` in the outlet (another outlet 404) | 3.5 |
| GET (WebSocket) | `/api/v1/realtime/branches/:branchId` — live events for an outlet's staff screens (`hello`, then `event` messages with a short `data` for notices); not a WebSocket → 400; foreign `Origin` → 403; outlet out of scope → 404; 1,200 connects per IP per hour → 429; hub full → 429; closed with 4001 after 30 minutes | `branch.view` in that outlet | 3.1 |
| GET (WebSocket) | `/api/v1/realtime/guest` — live events for the phones at the guest's table (no `data`); no active place → 401; closed with 4003 when the guest leaves or moves, 4004 when the table is closed, 4001 after 30 minutes or when the place expires | Public (guest cookie) | 3.1 |
| GET | `/api/v1/tenant/branches/:branchId/assignments` (who serves which table now; `no-store`) | `branch.view` | 2.2 |
| GET | `/api/v1/tenant/branches/:branchId/waiters` (members who can serve in the outlet, with active table counts) | `table.assign` or `table.handover.own` | 2.2 |
| GET | `/api/v1/tenant/assignments/mine?branchId=` (the caller's tables) | Any member | 2.2 |
| PUT | `/api/v1/tenant/tables/:tableId/assignment` `{ waiterMembershipId, note?, currentAssignmentId? }` (assign, or hand over if it has a waiter; stale `currentAssignmentId` → 409) | `table.assign`, or `table.handover.own` for the table's own waiter | 2.2 |
| DELETE | `/api/v1/tenant/tables/:tableId/assignment?currentAssignmentId=` (idempotent) | `table.assign` | 2.2 |
| POST | `/api/v1/tenant/branches/:branchId/handover` `{ toMembershipId, fromMembershipId?, tableIds?, note? }` (all or nothing; ≤ 50 tables) | Own tables: `table.handover.own`; anyone's: `table.assign` | 2.2 |
| GET | `/api/v1/tenant/tables/:tableId/assignments?cursor=&limit=` (history, newest first) | `table.assign` | 2.2 |
| GET | `/api/v1/tenant/menu?status=active\|archived\|all` (categories, items with variants/groups/photo/outlet states, add-on groups; `no-store`) | Any member | 2.4 |
| POST | `/api/v1/tenant/menu/categories` `{ name, description?, sortOrder? }` | `menu.manage` + all outlets | 2.4 |
| PATCH | `/api/v1/tenant/menu/categories/:id` | `menu.manage` + all outlets | 2.4 |
| POST | `/api/v1/tenant/menu/categories/:id/archive` (only without active items) · `/restore` | `menu.manage` + all outlets | 2.4 |
| POST | `/api/v1/tenant/menu/items` `{ categoryId, name, description?, foodType, taxRateBps?, variants[], addonGroupIds?, sortOrder? }` | `menu.manage` + all outlets | 2.4 |
| GET | `/api/v1/tenant/menu/items/:id` | Any member | 2.4 |
| PUT | `/api/v1/tenant/menu/items/:id` `{ version, …all fields, variants[{ id?, name, priceMinor }] }` (stale version → 409) | `menu.manage` + all outlets | 2.4 |
| POST | `/api/v1/tenant/menu/items/:id/archive` · `/restore` (needs an active category) | `menu.manage` + all outlets | 2.4 |
| PUT / DELETE | `/api/v1/tenant/menu/items/:id/image` (raw PNG/JPEG/WebP, ≤ 2 MB, ≥ 200×200) | `menu.manage` + all outlets | 2.4 |
| POST | `/api/v1/tenant/menu/addon-groups` `{ name, minSelect?, maxSelect?, options[] }` | `menu.manage` + all outlets | 2.4 |
| GET | `/api/v1/tenant/menu/addon-groups/:id` | Any member | 2.4 |
| PUT | `/api/v1/tenant/menu/addon-groups/:id` `{ version, name, minSelect, maxSelect, options[{ id?, … }] }` | `menu.manage` + all outlets | 2.4 |
| POST | `/api/v1/tenant/menu/addon-groups/:id/archive` · `/restore` | `menu.manage` + all outlets | 2.4 |
| GET | `/api/v1/tenant/branches/:branchId/menu` (what the outlet offers now; hidden items left out, sold-out marked) | `branch.view` in that outlet | 2.4 |
| PUT | `/api/v1/tenant/branches/:branchId/menu/items/:itemId/availability` `{ availability: available\|sold_out\|hidden }` (idempotent) | `menu.manage` in that outlet | 2.4 |
| GET | `/t/<token>` (not an API route: answers every QR address with the guest app's page from the static assets, `no-cache`, `Referrer-Policy: no-referrer`; 503 with a plain message if the guest app was not deployed) | Public | 2.6 |
| * | any unknown route → JSON `404 NOT_FOUND` | — | 1.1 |

State-changing `/api/*` requests with a foreign `Origin` (or `Sec-Fetch-Site: cross-site`) are refused with 403 (1.4). Tenant-scoped routes refuse with 403 and `details.reason` = `no_active_tenant`, `tenant_pending` or `tenant_suspended` (1.6). Request bodies must be JSON (`Content-Type: application/json`, max 16 KB by default).

Every response carries a server-generated `X-Request-Id`; error bodies repeat it as `error.requestId` (1.2).

Error code → HTTP status: `BAD_REQUEST` 400, `VALIDATION_FAILED` 422, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `SUBSCRIPTION_INACTIVE` 402 (`details.status`), `PLAN_LIMIT_REACHED` 403 (`details.limit`, `max`, `used`), `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429 (+ `Retry-After`), `INTERNAL_ERROR` 500, `SERVICE_UNAVAILABLE` 503.

### Frontend components / screens
Console screens are in `apps/console/src` (Task 1.12); the guest app is in `apps/guest/src` (Task 2.6). Links and buttons follow the shared permission matrix; the API re-checks everything.

| Route / component | What it does | Who |
|---|---|---|
| `/login` (`pages/Login.tsx`) | Sign in; returns to the page asked for (`?next=`, same-site only) | Public |
| `/register` (`pages/Register.tsx`) | Plan choice from `/plans` (`?plan=` / `?period=` from the price list, kept in the address; prices per period, the chosen plan's limits and features, a refused plan shown at the picker), live address check, Turnstile widget (when a site key is set), field errors from the shared schema and the server | Public |
| `/accept-invite#token=…` (`pages/AcceptInvite.tsx`) | Shows the invitation; new account (name + password) or sign in as the invited email; wrong-account warning | Public |
| `/choose-restaurant` | Switch between restaurants (server checks the membership) | Signed in |
| `/` (`pages/Dashboard.tsx`) | Role, pending/suspended/expired notices, plan and usage, next steps | Member |
| `/branches` (`pages/Branches.tsx`, `components/BranchForm.tsx`) | List (active/archived/all), create, edit, archive, restore | `branch.view` / `branch.manage` |
| `/staff` (`pages/Staff.tsx`, `components/ScopePicker.tsx`) | Members, invitations, invite (link shown once with Copy), revoke, change role/outlets, disable/enable; only roles the actor may assign | `staff.view` / `staff.manage` |
| `/branding` (`pages/Branding.tsx`) | Profile fields, colours, font, theme, promotion; logo/banner upload, replace, remove; live preview; stale-version notice with reload | Member (edit: `tenant.profile.manage`) |
| `/menu` (`pages/Menu.tsx`) | Categories (add, rename, position, archive only when empty, restore); items grouped by category with thumbnail, food mark, prices, GST, add-ons, "sold out / not sold in N outlets"; archive (confirmed) and restore; active/archived/all filter; links to add an item, add-on groups, availability | Member (edit: `menu.manage` + all outlets) |
| `/menu/items/new?category=`, `/menu/items/:itemId` (`pages/MenuItem.tsx`) | Item form checked with the shared schema (₹ and GST % typed as text, converted without floating point); prices per size with move/remove; add-on groups in the order ticked; photo upload/replace/remove once saved; stale version → "Load the latest version"; restore an archived item | Member (edit: `menu.manage` + all outlets) |
| `/menu/addon-groups` (`pages/AddonGroups.tsx`) | Groups with choice rule, options and prices, items using them; add/edit (options with price and food type, reorder, min/max choices), archive (confirmed), restore | Member (edit: `menu.manage` + all outlets) |
| `/menu-availability?outlet=` (`pages/MenuAvailability.tsx`) | Per outlet: each active item available / sold out / not sold here, saved as soon as it is chosen; counts per state | `menu.manage` in that outlet |
| `components/FoodMark.tsx` | Veg (green), non-veg (brown), egg (yellow) square mark with a text label for screen readers | — |
| Guest app `/t/<token>` (`apps/guest/src/App.tsx`) | Loads the table and the menu together; branding as CSS variables; "This QR code is not active" (404), "Something went wrong" with Try again; quiet refresh when the page becomes visible again | Public (guest) |
| Guest menu (`apps/guest/src/MenuView.tsx`) | Sticky search and "Veg only"; section links when there is more than one section; dishes with food mark, prices, description, photo, "Sold out" tag; "No dishes match" with "Show the whole menu" | Public (guest) |
| Dish sheet (`apps/guest/src/ItemDialog.tsx`) | Native `<dialog>`: photo, sold-out note, every price, add-on groups with choice rule and option prices; closes with Close, Escape or a tap outside | Public (guest) |
| `/subscription` (`pages/Subscription.tsx`) | Plan, status, dates, usage against limits, features | `subscription.view` |
| `/audit` (`pages/Audit.tsx`, `components/AuditTable.tsx`) | Activity log with action filter and "Load more" | `audit.view` + all outlets |
| `/account` (`pages/Account.tsx`) | Name/email, change password | Signed in |
| `/tables?outlet=` (`pages/Tables.tsx`, `components/OutletPicker.tsx`) | Floors (add, rename, archive, restore); tables (add, edit, move floor, archive, restore); show a table's QR code and address; new QR code (old one stops working, confirmed first) | `branch.view` / `table.manage` |
| `/tables/print?outlet=&table=` (`pages/PrintQr.tsx`) | Printable sheet of QR cards (restaurant, table, floor, address); browser print hides everything else | `branch.view` |
| `/assignments?outlet=` (`pages/Assignments.tsx`) | Who serves each table; assign, hand over (sends the assignment seen, so a conflict reloads), unassign, history; hand over all tables of one waiter | `table.assign` |
| `/open-tables?outlet=` (`pages/OpenTables.tsx`) | The outlet's occupied tables: guests (names or Guest N; ✓ for a verified phone number, with a legend; the number is never shown), waiter, open since, last activity with an Idle badge; Refresh; Close table with a confirm step (a table closed by someone else meanwhile reloads the list) | `branch.view` (close: `table.session.close`) |
| Guest table panel (`apps/guest/src/TablePanel.tsx`) | "Join table" with an optional first name; why an earlier visit ended; "this phone is at another table" notice; once joined: who is at the table, add/change name, leave with a confirm step; re-read when the page becomes visible | Public (guest) |
| Guest phone panel (`apps/guest/src/PhonePanel.tsx`) | Shown on the joined table panel only when the restaurant can send codes: "Verify your phone number", number, "Send code", code (numeric keypad, one-time-code autofill), "Verify", "Send a new code" after a countdown, "Use another number", "Not now"; the server's field messages shown; once verified the masked number with "Remove number". With the `dev` provider (local only) the code is shown on screen | Public (guest) |
| `/counter?outlet=` (`pages/Counter.tsx`, `lib/alerts.ts`) | Counter screen (nav: `order.confirm`): Live marker; tiles for waiting orders (with the oldest's age; red once one waits 5 minutes), orders today, confirmed by staff, confirmed automatically, turned down, open tables; the outlet's phone-order setting (a select saved at once for `branch.settings.manage`, a sentence for others); waiting orders oldest first with Confirm / Turn down (the Orders card), a "Waiting N min" flag, and a highlight for 8 s on arrival (no animation with reduced motion); "New order #n from table T needs confirming." notice; "Turn on sound" / "Sound on" (Web Audio chime on arrival, reminder at most once a minute while an order waits too long; remembered in the browser; browsers need a click first); the tab title shows "(n) New orders" | `order.confirm` (setting: `branch.settings.manage`) |
| `/kitchen?outlet=&station=` (`pages/Kitchen.tsx`, `lib/kitchen.ts`) | Kitchen display (nav: `kitchen.update` or `order.serve`): Live marker; station buttons (All stations, each station, No station; kept in the address); tickets per order oldest first with table, age, guest and notes; each item with its food mark, size, add-ons, note and state, and Start / Ready / Served and Undo only for staff who may make that step; Start all / All ready / Serve all ready per ticket; a step someone else made first shows the message and refreshes; a link to set up stations when there are none | `branch.view` (steps: `kitchen.update`; serving: `order.serve`) |
| `/stations?outlet=` (`pages/Stations.tsx`) | Kitchen stations (nav: `branch.settings.manage`): add (the first takes every dish without a route), rename, make default, archive (refused while items are open; shown as a message); dishes routed here and items open per station; routing table by menu category with one select per dish (default station or a station) and "Send all of <category> to", Save routes / Discard changes with the number changed | `branch.settings.manage` |
| `/orders?outlet=` (`pages/Orders.tsx`) | Orders from guests' phones: New / Confirmed / Turned down / All; each card shows number, table, guest, time, lines with size, add-ons and notes, the order note, total and GST; Confirm, or Turn down with a reason the guest sees (confirm step); who decided and when ("Confirmed automatically" when the outlet does not ask staff); Refresh; an order decided by someone else meanwhile reloads the list | `branch.view` (decide: `order.confirm`) |
| Guest ordering (`apps/guest/src/ItemDialog.tsx`, `CartSheet.tsx`, `OrdersPanel.tsx`, `cart.ts`) | Shown once the phone has joined the table: the dish sheet offers size, add-ons (radio or checkboxes by the group's rule), a kitchen note, quantity and "Add to order · ₹X"; a "View order" bar opens the basket (change quantities, remove, lines the menu no longer allows are named, note for the staff, items / GST / total, "Place order · ₹X"); the basket is kept on the phone per table code; a "menu changed" refusal reloads the menu; "Orders at this table" lists every order with its state (sent, confirmed (by the staff, or simply "Confirmed" when the outlet confirms automatically, D-147), not accepted with the reason); the notice after placing says whether the order still needs the staff, refreshed every 20 s while one is waiting. The footer says whether prices include GST | Public (guest) |
| `/my-tables?outlet=` (`pages/MyTables.tsx`) | The signed-in waiter's tables; hand one to a colleague, or all at shift end with a note | `table.handover.own` |
| Live updates (`lib/realtime.tsx`: `useBranchEvents`, `LiveStatus`) | Orders, Open tables, Waiter assignments and My tables refresh by themselves on the events they care about (events close together cause one refresh; everything on connect); "Live" / "Connecting…" / "Reconnecting…" next to the title; Orders shows "New order #n from table T." with Dismiss | Same as each page |
| Guest live updates (`apps/guest/src/live.ts`: `useTableLive`) | Once the phone has joined the table: other guests joining or leaving, names, phone verification and the staff's decisions show without reloading; "table closed" and "you left" end the connection and show at once; the orders list stops polling while connected | Public (guest) |
| `components/QrCode.tsx` | QR code drawn as an SVG path from `lib/qr.ts` (no `innerHTML`) | — |
| `/admin/tenants`, `/admin/tenants/:id` | Search/filter restaurants; approve, suspend (with reason), reactivate; set subscription (trial or paid, plan, period, end date, note); restaurant's activity | Super Admin |
| `/admin/plans` (`pages/admin/AdminPlans.tsx`) | Edit name, description, prices (₹ typed, stored as paise), limits, features, sign-up visibility, placeholder flag | Super Admin |
| `/admin/audit` | Platform-wide activity | Super Admin |
| `components/Layout.tsx`, `guards.tsx`, `ui.tsx` | Sidebar by permission and restaurant status; sign-in / restaurant / Super Admin guards; accessible fields (label, hint, error), alerts, badges | — |

### Services & functions
| Item | Location | Task |
|---|---|---|
| `createApp()` — Hono app, route mounting, JSON 404/500 handlers | `apps/api/src/app.ts` | 1.1 |
| `healthRoutes` | `apps/api/src/modules/health/routes.ts` | 1.1 |
| API envelope types `ApiResponse`, `ApiSuccess`, `ApiFailure`, `ErrorCode` list, `FieldIssue` | `packages/shared/src/api.ts` | 1.2 |
| Money: `percentOf`, `multiplyMinor`, `sumMinor`, `roundToNearest`, `allocate`, `assertMinorUnits`, `assertBasisPoints`, `CURRENCY_MINOR_DIGITS` | `packages/shared/src/money.ts` | 1.2 |
| `AppError`, `errors.*` constructors, `STATUS_BY_CODE` | `apps/api/src/lib/errors.ts` | 1.2 |
| `ok()`, `created()`, `fail()` response helpers | `apps/api/src/lib/response.ts` | 1.2 |
| `newId()` UUIDv7, `createUuidV7Generator`, `isUuid`, `isUuidV7`, `uuidV7Timestamp` | `apps/api/src/lib/id.ts` | 1.2 |
| `Clock`, `systemClock`, duration constants, `toIsoString`, `isEpochMs` | `apps/api/src/lib/time.ts` | 1.2 |
| `log()` structured logger, `serializeError` | `apps/api/src/lib/log.ts` | 1.2 |
| `requestIdMiddleware` (server-generated `X-Request-Id`) | `apps/api/src/middleware/request-id.ts` | 1.2 |
| `errorHandler`, `notFoundHandler` | `apps/api/src/middleware/error-handler.ts` | 1.2 |
| Test helper `manualClock` | `apps/api/test/helpers/clock.ts` | 1.2 |
| Tenant/user enums, slug rules (`isValidSlug`), `DEFAULT_TIMEZONE` | `packages/shared/src/platform.ts` | 1.3 |
| Drizzle schema `tenants`, `users` + types; column helpers `idColumn`, `timestamps`, `col`, `inList` | `apps/api/src/db/schema/` | 1.3 |
| `createDb()` D1 client | `apps/api/src/db/client.ts` | 1.3 |
| `constraintViolation()`, `isUniqueViolation()` | `apps/api/src/db/errors.ts` | 1.3 |
| Test factories `tenantRow`, `userRow`; migration setup `test/apply-migrations.ts` | `apps/api/test/` | 1.3 |
| Schema drift check | `apps/api/scripts/check-migrations.mjs` (`pnpm db:check`) | 1.3 |
| Zod schemas `emailSchema`, `newPasswordSchema`, `loginSchema`, `changePasswordSchema`, `displayNameSchema`, `phoneE164Schema`; `SessionUser` | `packages/shared/src/auth.ts` | 1.4 |
| `randomToken`, `sha256Hex`, `timingSafeEqual`, base64url | `apps/api/src/lib/crypto.ts` | 1.4 |
| `readJson()` / `parseWith()` (JSON-only, size limit, 422 field issues) | `apps/api/src/lib/validation.ts` | 1.4 |
| Rate limiter `hit` / `peek` / `reset` / `enforce` (atomic D1 upsert) | `apps/api/src/lib/rate-limit.ts` | 1.4 |
| `csrfMiddleware` (Origin / Sec-Fetch-Site check) | `apps/api/src/middleware/csrf.ts` | 1.4 |
| `sessionMiddleware`, `requireAuth`, `authRequired`, `superAdminRequired` | `apps/api/src/middleware/auth.ts` | 1.4 |
| `hashPassword`, `verifyPassword` (rehash flag), `verifyAgainstDummy` | `apps/api/src/modules/auth/password.ts` | 1.4 |
| `createSession`, `resolveSession` (idle sliding + absolute expiry) | `apps/api/src/modules/auth/sessions.ts` | 1.4 |
| `login`, `logout`, `changePassword` services; auth repository; cookie helpers; routes | `apps/api/src/modules/auth/` | 1.4 |
| Test helpers `testClient` (cookie jar, per-test IP), `createUser` | `apps/api/test/helpers/` | 1.4 |
| Role and membership vocabulary `MEMBERSHIP_ROLES`, `ROLE_LABELS`, `MEMBERSHIP_STATUSES` | `packages/shared/src/tenancy.ts` | 1.5 |
| `registerRestaurantSchema`, `slugSchema`, `restaurantNameSchema`; `slugify`, `RESERVED_SLUGS` | `packages/shared/src/registration.ts`, `platform.ts` | 1.5 |
| Drizzle schema `memberships` | `apps/api/src/db/schema/tenancy.ts` | 1.5 |
| `assertHuman()` Turnstile Siteverify (fails closed) | `apps/api/src/lib/turnstile.ts` | 1.5 |
| `isDevelopment()`, `registrationRequiresApproval()` | `apps/api/src/lib/config.ts` | 1.5 |
| `buildSession()` (session row for a batch) | `apps/api/src/modules/auth/sessions.ts` | 1.5 |
| `registerRestaurant()`, `checkSlug()`; registration routes | `apps/api/src/modules/registration/` | 1.5 |
| `testClient({ env })` binding overrides | `apps/api/test/helpers/http.ts` | 1.5 |
| `TenantDb` (`scope()`, `row()`) | `apps/api/src/db/tenant.ts` | 1.6 |
| `tenantContext({ allow })`, `requireTenant`, `tenantDb(c)` | `apps/api/src/middleware/tenant.ts` | 1.6 |
| Tenancy: `usableMemberships`, `defaultTenantId`, `switchTenant`; membership repo | `apps/api/src/modules/tenancy/` | 1.6 |
| `tenantRoutes` (`GET /tenant`) | `apps/api/src/modules/tenant/routes.ts` | 1.6 |
| `MembershipSummary`, `switchTenantSchema`, `TENANT_ACCESS_REASONS` | `packages/shared/src/tenancy.ts` | 1.6 |
| Tenant-scope guard (repositories take `TenantDb` or carry a `// tenant-scope:` marker) | `apps/api/scripts/check-tenant-scope.mjs` (part of `pnpm db:check`) | 1.6 |
| Test helpers `createTenant`, `addMember`, `signIn`, `tenantWithMember`; `testClient({ configure })` | `apps/api/test/helpers/` | 1.6 |
| Branch vocabulary: `INDIAN_STATES`, `isValidGstin` (mod-36 check), `branchCodeSchema`, `createBranchSchema`, `updateBranchSchema`, `BranchDto` | `packages/shared/src/branches.ts` | 1.7 |
| `PERMISSIONS`, `ROLE_PERMISSIONS`, `roleHasPermission` | `packages/shared/src/permissions.ts` | 1.7 |
| `can()`, `authorize()`, `requirePermission()` | `apps/api/src/middleware/permissions.ts` | 1.7 |
| Drizzle schema `branches` | `apps/api/src/db/schema/branches.ts` | 1.7 |
| Branch repo (TenantDb), service (`createBranch`, `updateBranch`, `setArchived`, `getBranch`), routes | `apps/api/src/modules/branches/` | 1.7 |
| `withoutUndefined()` for partial updates | `apps/api/src/lib/object.ts` | 1.7 |
| `INVITABLE_ROLES`, `ASSIGNABLE_ROLES`, `canAssign()`, `inviteMemberSchema`, `updateMemberSchema`, `acceptInvitationSchema`, `MemberDto`, `InvitationDto` | `packages/shared/src/tenancy.ts` | 1.8 |
| Drizzle schema `membershipBranches`, `invitations` | `apps/api/src/db/schema/tenancy.ts` | 1.8 |
| `authorize(ctx, permission, { branchId })`, `inBranchScope()`; tenant context loads `branchIds` | `apps/api/src/middleware/` | 1.8 |
| Members: `listMembers`, `inviteMember`, `listInvitations`, `revokeInvitation`, `updateMember`, `setMemberStatus` | `apps/api/src/modules/members/` | 1.8 |
| Invitations: `lookup`, `accept` | `apps/api/src/modules/invitations/` | 1.8 |
| `runBatch()` (conditional statement lists as one D1 batch); `insertUser` | `apps/api/src/db/client.ts`, `modules/auth/repo.ts` | 1.8 |
| `AUDIT_ACTIONS`, `AUDIT_ENTITY_TYPES`, `AuditLogDto`, `paginationQuerySchema`, `auditLogQuerySchema`, `platformAuditLogQuerySchema` | `packages/shared/src/audit.ts` | 1.9 |
| `TENANT_TRANSITIONS`; `listTenantsQuerySchema`, `suspendTenantSchema`, `tenantNoteSchema`, `PlatformTenantDto`, `PlatformTenantDetailDto` | `packages/shared/src/platform.ts`, `platform-admin.ts` | 1.9 |
| Audit: `auditActor()`, `auditEntry()` (same batch as the change), `auditEntryIf()` (only if the guarded update changed a row), `changes()` diff, `listAuditLogs()` | `apps/api/src/modules/audit/` | 1.9 |
| Platform: `listTenants`, `getTenant`, `transitionTenant`, `containsPattern` (escaped LIKE, ≤50 bytes) | `apps/api/src/modules/platform/` | 1.9 |
| `create-super-admin` script (`scripts/lib/super-admin.mjs`: hash, UUIDv7, SQL) | `apps/api/scripts/` | 1.9 |
| `PLAN_CODES`, `PLAN_FEATURES`, `PLAN_LIMITS`, `TRIAL_DAYS`, `GRACE_DAYS`, `effectiveSubscriptionStatus()`, `isSubscriptionUsable()`, `updatePlanSchema`, `setSubscriptionSchema`, `PlanDto`, `SubscriptionDto` | `packages/shared/src/subscriptions.ts` | 1.10 |
| `batchAssertion()`, `isBatchAssertionFailure()` | `apps/api/src/db/assert.ts` | 1.10 |
| Plans: `listPlans`, `updatePlan`, `toPlanDto` | `apps/api/src/modules/plans/` | 1.10 |
| Subscriptions: `entitlements`, `requireUsable`, `branchCapacity`, `staffSeatCapacity`, `joinCapacity`, `usage`, `subscriptionView` | `apps/api/src/modules/subscriptions/` | 1.10 |
| Platform: `getTenantSubscription`, `setTenantSubscription` | `apps/api/src/modules/platform/service.ts` | 1.10 |
| `updateProfileSchema`, `FONT_FAMILIES`/`FONT_STACKS`, `THEME_MODES`, `MEDIA_RULES`, `IMAGE_TYPES`, `ProfileDto`, `MediaDto` | `packages/shared/src/profile.ts` | 1.11 |
| `imageInfo()` (PNG/JPEG/WebP type + size from bytes), `readLimited()` | `apps/api/src/lib/images.ts` | 1.11 |
| Profile: `getProfile`, `updateProfile`, `checkImage`, `setImage`, `removeImage` (R2 object first, DB batch, cleanup on failure, purge of replaced objects) | `apps/api/src/modules/profile/` | 1.11 |
| Media delivery route | `apps/api/src/modules/media/` | 1.11 |
| Console API client: `request`, `api.*`, `ApiError`, `errorMessage` (friendly text for 402/limit/tenant reasons) | `apps/console/src/lib/api.ts` | 1.12 |
| `SessionProvider` / `useSession` (`me`, active membership, `can()`, sign-out) | `apps/console/src/lib/session.tsx` | 1.12 |
| `useLoad`, `useSubmit` (shared zod schema first, server field errors mapped back) | `apps/console/src/lib/hooks.ts`, `forms.ts` | 1.12 |
| `inputToMinor` / `minorToInput` (₹ text ↔ integer paise, no floating point), IST date helpers | `apps/console/src/lib/format.ts` | 1.12 |
| `safeNext`, `homeFor` | `apps/console/src/lib/navigation.ts` | 1.12 |
| Plan wording: `FEATURE_LABELS`, `planPrice`, `monthlyEquivalent`, `savingPercent`, `limitLines`, `featureLines`, `chosenPlan`, `registerHref`; `formatInrShort`; price list `components/home/Pricing.tsx` | `apps/console/src/lib/plans.ts`, `lib/format.ts` | 4.0 |
| `RELEASED_PLAN_FEATURES` (plan features DineGrid delivers today) | `packages/shared/src/subscriptions.ts` | 4.0 |
| `qrMatrix` (QR modules, error correction M, byte mode) and `qrPath` (SVG path with a 4-module quiet zone) | `apps/console/src/lib/qr.ts` | 2.3 |
| `useOutlet()` — active outlets, `?outlet=` in the URL, picker only when there is more than one | `apps/console/src/components/OutletPicker.tsx` | 2.3 |
| E2E stack: fresh local D1 + migrations + Super Admin + `wrangler dev` serving the built console | `apps/console/e2e/server.mjs` | 1.12 |
| Floor/table schemas `createFloorSchema`, `updateFloorSchema`, `createTableSchema`, `updateTableSchema`, `tableCodeSchema`; `QR_TOKEN_PATTERN`, `QR_PATH_PREFIX`; DTOs `FloorDto`, `TableDto`, `QrCodeDto`, `PublicTableDto` | `packages/shared/src/tables.ts` | 2.1 |
| Drizzle schema `floors`, `diningTables`, `qrCodes` + types | `apps/api/src/db/schema/tables.ts` | 2.1 |
| Tables repo (`listFloors`, `listTables` with current QR, `insertQr`, `revokeQr`, `activeTableCount`, `nextFloorSort`, `nextTableSort`, …) and service (`createFloor`, `updateFloor`, `setFloorArchived`, `createTable`, `updateTable`, `setTableArchived`, `regenerateQr`, `qrUrl`, `toTableDto`) | `apps/api/src/modules/tables/` | 2.1 |
| `tableCapacity()` (plan limit `maxTables`, non-archived tables across all outlets), `tableCountSql()`; usage now includes `tables` | `apps/api/src/modules/subscriptions/` | 2.1 |
| `resolveTable()`, `findTableByToken()` (platform-level look-up by QR token), `QR_LOOKUP_IP_RULE`; `publicRoutes` | `apps/api/src/modules/public/` | 2.1 |
| Assignment schemas `assignTableSchema`, `unassignTableSchema`, `bulkHandoverSchema`, `assignmentHistoryQuerySchema`; `TABLE_SERVER_ROLES`, `ASSIGNMENT_RELEASE_REASONS`, `HANDOVER_MAX_TABLES`; DTOs `TableAssignmentDto`, `AssignableWaiterDto` | `packages/shared/src/assignments.ts` | 2.2 |
| Drizzle schema `tableAssignments` + types | `apps/api/src/db/schema/assignments.ts` | 2.2 |
| Assignments repo (`eligibleWaiterSql`, `activeTableSql`, `stillActiveSql` used as in-batch guards; `releaseActive` with `ReleaseScope`; lists, history, waiter picker) and service (`assignTable`, `unassignTable`, `bulkHandover`, `listBranchAssignments`, `listMine`, `listWaiters`, `tableHistory`) | `apps/api/src/modules/assignments/` | 2.2 |
| Release hooks in the same batch as: table archive (`tables`), outlet archive (`branches`), member disable and role/outlet change (`members`) | services of those modules | 2.2 |
| Menu schemas and DTOs (`createCategorySchema`, `createItemSchema`, `updateItemSchema`, `createAddonGroupSchema`, `updateAddonGroupSchema`, `setAvailabilitySchema`, `priceMinorSchema`, `taxRateBpsSchema`; `FOOD_TYPES`, `ITEM_AVAILABILITY`, size caps; `MenuCatalogueDto`, `MenuItemDto`, `AddonGroupDto`, `OutletMenuDto`) | `packages/shared/src/menu.ts` | 2.4 |
| `MEDIA_PURPOSES` + `menu_item`, `BRANDING_PURPOSES`, `MEDIA_LABELS`; `MEDIA_RULES.menu_item` (≤ 2 MB, 200–6000 px) | `packages/shared/src/profile.ts` | 2.4 |
| Drizzle schema `menuCategories`, `menuItems`, `menuItemVariants`, `addonGroups`, `addonOptions`, `menuItemAddonGroups`, `menuItemOutlets` | `apps/api/src/db/schema/menu.ts` | 2.4 |
| Menu repo (whole-catalogue loads, one row per insert for D1's 100-parameter limit; in-batch guards `categoryActiveSql`, `categoryEmptySql`, `itemVersionIsSql`, `groupVersionIsSql`, count SQL for size caps) and service (`getCatalogue`, `getItem`, `getGroup`, `buildOutletMenu`, `outletMenu`, category/item/group create, save, archive/restore, `setAvailability`, `setItemImage`, `removeItemImage`) | `apps/api/src/modules/menu/` | 2.4 |
| `checkImage()` (messages by purpose) and `purgeDeleted()` shared with menu photos | `apps/api/src/modules/profile/service.ts` | 2.4 |
| Console menu helpers `percentToBps`, `bpsToPercent`, `priceSummary`, `outletSummary`, `selectionRule`, `move`, `FOOD_TYPE_LABELS`, `AVAILABILITY_LABELS`; `useMenuEditor()`, `loadCatalogue()` | `apps/console/src/lib/menu.ts`, `apps/console/src/pages/Menu.tsx` | 2.5 |
| `tableMenu()` (outlet menu for a QR token via `buildOutletMenu`, tenant taken from the token) | `apps/api/src/modules/public/service.ts` | 2.6 |
| `guestAppRoutes` (`/t/*` → guest app page from `ASSETS`) | `apps/api/src/modules/guest/routes.ts` | 2.6 |
| Guest helpers `tokenFromPath`, `formatInr`, `priceLabel`, `addonPrice`, `choiceRule`, `filterMenu`; `getJson`, `GuestApiError` | `apps/guest/src/menu.ts`, `apps/guest/src/api.ts` | 2.6 |
| Branding constants (`FONT_FAMILIES`, `FONT_STACKS`, `THEME_MODES`, `DEFAULT_BRANDING`) moved to a module without zod, re-exported by `profile.ts`; `@dinegrid/shared` marked `sideEffects: false` | `packages/shared/src/branding.ts` | 2.6 |
| Dining constants, schemas and DTOs (`DINING_CLOSE_REASONS`, `GUEST_END_REASONS`, `DINING_IDLE_LIMIT_MS`, `GUEST_SESSION_TTL_MS`, `GUEST_ACTIVITY_INTERVAL_MS`, `GUESTS_PER_TABLE_MAX`, `GUEST_TOKEN_PATTERN`, `joinTableSchema`, `updateGuestSchema`, `GuestStateDto`, `GuestSessionDto`, `DiningSessionDto`); zod-free `GUEST_NAME_MAX_LENGTH`, `guestLabel()` for the guest bundle | `packages/shared/src/dining.ts`, `dining-display.ts` | 2.7 |
| Drizzle schema `diningSessions`, `guestSessions` + types | `apps/api/src/db/schema/dining.ts` | 2.7 |
| Dining repo (`openUnlessOpen` conditional insert, `insertGuest` with next number, `hasRoomSql` and `isOpenSql` in-batch guards, `closeOpen(scope)` ending guests then closing, touches, lists) and service (`joinTable`, `guestState`, `updateGuest`, `leaveTable`, `listOpenSessions`, `getDiningSession`, `closeDiningSession`); guest cookie helpers | `apps/api/src/modules/dining/` | 2.7 |
| `findGuestByTokenHash()` (platform-level look-up by cookie hash; the row names the tenant) | `apps/api/src/modules/guest/repo.ts` | 2.7 |
| Close hooks in the same batch as table archive and outlet archive | `tables`, `branches` services | 2.7 |
| Guest helpers `endedMessage`, `peopleAtTable`, `peopleCount`; `sendJson` | `apps/guest/src/table.ts`, `apps/guest/src/api.ts` | 2.7 |
| `formatSince()` ("12 min", "2 h 5 min") | `apps/console/src/lib/format.ts` | 2.7 |
| Phone and code constants and helpers (`OTP_CODE_LENGTH`, `OTP_TTL_MS`, `OTP_MAX_ATTEMPTS`, `OTP_RESEND_AFTER_MS`, `INDIAN_MOBILE_PATTERN`, `normalizeIndianMobile()`, `maskPhone()`; zod-free) and schemas/DTOs (`requestOtpSchema`, `verifyOtpSchema`, `OtpChallengeDto`; `phone` on `GuestSessionDto`, `phoneVerification` on `GuestStateDto`, `verified` on `DiningGuestDto`) | `packages/shared/src/phone.ts`, `customers.ts` | 2.8 |
| Drizzle schema `customers` (+ `indianMobile()` CHECK), `otpChallenges`, `guestSessions.customerId` | `apps/api/src/db/schema/customers.ts`, `dining.ts` | 2.8 |
| `OtpSender` interface, `devOtpSender`, `otpSenderFor(env)` (`OTP_PROVIDER`), `randomOtpCode()` (rejection sampling), `otpHash()`, `otpMatches()` (constant time) | `apps/api/src/lib/otp.ts` | 2.8 |
| Customers repo (`insertChallenge`, `expireOpenChallenges`, `useAttempt` conditional try count, `consumeChallenge` + in-batch unused guard, `upsertCustomer`, `linkGuest`) and service (`requestPhoneCode`, `verifyPhoneCode`, `removePhone`; limit rules); test hook `createApp({ otpSender })` | `apps/api/src/modules/customers/`, `app.ts` | 2.8 |
| `secondsUntil()`; `GuestApiError.fields` (the server's field messages) | `apps/guest/src/table.ts`, `apps/guest/src/api.ts` | 2.8 |
| Order constants, schemas and DTOs (`ORDER_STATUSES`, `ORDER_LINES_MAX` 30, `ORDER_LINE_QUANTITY_MAX` 20, note lengths, `IDEMPOTENCY_KEY_PATTERN`, `placeOrderSchema`, `rejectOrderSchema`, `orderListQuerySchema`, `OrderDto`, `GuestOrderDto`); `pricesIncludeTax` on `OutletMenuDto`; `ordersThisMonth` on usage; `monthStartIst()`; `taxIncludedIn()` | `packages/shared/src/orders.ts`, `menu.ts`, `subscriptions.ts`, `money.ts` | 2.9 |
| `priceOrder(menu, lines, { taxInclusive })`: the one pricing function used by the guest app and the server (sizes, add-on choice rules, sold-out and missing dishes, per-line GST, totals; zod-free) | `packages/shared/src/order-pricing.ts` | 2.9 |
| `PRICES_INCLUDE_TAX` (D-125) | `apps/api/src/lib/config.ts` | 2.9 |
| Orders repo (`menuVersions` + `menuUnchangedSql` in-batch guard, idempotency keys, `insertOrder` with the next number, lines and add-ons inserted from JSON with `json_each` (D1's 100-value limit), reads, conditional `decide`) and service (`placeOrder`, `guestOrders`, `listBranchOrders`, `getOrder`, `decideOrder`; limit rules); `orderCapacity()` and `orderCountSinceSql()` in subscriptions | `apps/api/src/modules/orders/`, `modules/subscriptions/` | 2.9 |
| Guest basket (`loadCart`/`saveCart` per QR token, `addLine` merging equal choices, `setQuantity`, `itemCount`, `priceCart`, `orderStatusText`); `sendJson` headers | `apps/guest/src/cart.ts`, `api.ts` | 2.9 |
| Drizzle schema `outboxEvents` | `apps/api/src/db/schema/outbox.ts` | 3.1 |
| Events written inside business batches: `outboxEvent(tdb, …)` (INSERT … SELECT, `data` built with `json_object`), `openSessionIdSql`, `orderNumberSql`; `guestEvent` (dining), `assignmentEvent` (assignments); hooked into place/confirm/reject order, join/rename/leave/move, phone verify/remove, close sitting, assign/unassign/handover/bulk handover, table archive | `apps/api/src/modules/realtime/repo.ts`, `dining`, `customers`, `orders`, `assignments`, `tables` services | 3.1 |
| `BranchHub`, `DiningSessionHub` (Durable Objects, WebSocket hibernation, ping/pong auto-response, connection caps, age-based close, close on leave/close) | `apps/api/src/modules/realtime/hubs.ts`, exported from `src/index.ts` | 3.1 |
| Delivery: `deliverDue`, `sweep`, `retryDelay`, platform repo (`dueEvents`, `markDelivered` with `json_each`, `recordFailure`, `purge`); `scheduled()` handler; `deliverEvents()` middleware | `apps/api/src/modules/realtime/delivery.ts`, `delivery/repo.ts`, `src/index.ts`, `src/middleware/deliver-events.ts` | 3.1 |
| Realtime routes (upgrade check, origin check via `isAllowedOrigin`, scope, rate limit, connection header to the hub) | `apps/api/src/modules/realtime/routes.ts`, `src/middleware/csrf.ts` | 3.1 |
| Realtime types and client (`REALTIME_EVENT_TYPES`, `RealtimeEventDto`, close codes, `realtimeReconnectDelay`, `realtimeSocketUrl`, `parseRealtimeMessage`, `createRealtimeClient`; zod-free, no DOM types) | `packages/shared/src/realtime.ts` | 3.1 |
| `useLoad().refresh()` (fetch again without the loading state) | `apps/console/src/lib/hooks.ts` | 3.1 |
| Drizzle schema `branchSettings`; `orders.autoConfirmed` and the new decision CHECK | `apps/api/src/db/schema/branch-settings.ts`, `orders.ts` | 3.2 |
| Outlet settings: `getSettings`, `updateSettings` (idempotent, audited, archived outlet → 409), `settingsOf` (defaults when no row); repo `findSettings`, `saveSettings` (upsert), `autoConfirmSql` (the mode read inside the order batch) | `apps/api/src/modules/branches/settings.ts`, `repo.ts`, `routes.ts` | 3.2 |
| Automatic confirmation in `placeOrder` (`insertOrder(…, autoConfirm)` sets status, decided time and `auto_confirmed` from the setting; `order.placed` event carries `autoConfirmed`); `counterView`; repo `countsSince` | `apps/api/src/modules/orders/service.ts`, `repo.ts`, `routes.ts` | 3.2 |
| Shared: `ORDER_CONFIRMATION_MODES`, `DEFAULT_ORDER_CONFIRMATION`, `updateBranchSettingsSchema`, `BranchSettingsDto`, `CounterDto`, `OrderDto.confirmedAutomatically`, `ORDER_WAIT_ALERT_MS` (5 min), `dayStartIst`, permission `branch.settings.manage`, audit action `branch.settings_updated` | `packages/shared/src/branches.ts`, `orders.ts`, `subscriptions.ts`, `permissions.ts`, `audit.ts` | 3.2 |
| Counter alerts: `arrivedOrders`, `overdueOrders`, `reminderDue`, `counterTitle`, sound choice in `localStorage`, `createChimePlayer` (Web Audio, unlocked by a click) | `apps/console/src/lib/alerts.ts` | 3.2 |
| Guest wording: `orderStatusText` ("Confirmed" for automatic orders), `placedNotice` | `apps/guest/src/cart.ts` | 3.2 |
| Drizzle schema `kitchenStations`, `menuItemStations`, `kitchenItems`; unique `orders (id, branch_id, tenant_id)` | `apps/api/src/db/schema/kitchen.ts`, `orders.ts` | 3.3 |
| Stations and routes: `stationsOf`, `createStation`, `updateStation`, `archiveStation` (batch assertion `station_idle`), `setRoutes`; kitchen: `kitchenView`, `parseStationFilter`, `changeItems` (batch assertion `kitchen_items_at`, one `order.kitchen_updated` per order); repo `queueOrder` (INSERT … SELECT of a confirmed order's lines at the routed or default station), `moveItems`, `openItems`, `listStations`, `setRoute`, … | `apps/api/src/modules/kitchen/service.ts`, `repo.ts`, `routes.ts` | 3.3 |
| Kitchen items queued in `placeOrder` (automatic confirmation) and `decideOrder` (staff confirmation); `OrderLineDto.kitchenStatus`, `OrderDto.progress` (orders repo `linesOf` joins `kitchen_items`) | `apps/api/src/modules/orders/service.ts`, `repo.ts` | 3.3 |
| Shared: `KITCHEN_ITEM_STATUSES`, `kitchenStep`, `nextKitchenStatus`, `kitchenStepPermission`, `ORDER_PROGRESS`, `orderProgress`, station and kitchen schemas and DTOs, limits; permission `order.serve`; audit actions `station.*`; event `order.kitchen_updated` | `packages/shared/src/kitchen.ts`, `orders.ts`, `permissions.ts`, `audit.ts`, `realtime.ts` | 3.3 |
| Console kitchen helpers: `kitchenActions` (buttons per state and rights), `itemsAt`, `stationParam`, `dishesByCategory`, `draftFrom`, `routeChanges` (only what changed, split into requests of 100); `fieldErrors` | `apps/console/src/lib/kitchen.ts`, `lib/forms.ts` | 3.3 |
| Guest wording: `orderStatusText` follows the kitchen ("Being prepared", "Partly ready", "Ready to serve", "Served") | `apps/guest/src/cart.ts` | 3.3 |
| Drizzle schema `assistanceRequests` | `apps/api/src/db/schema/assistance.ts` | 3.4 |
| Assistance: `requestAssistance` (one open per kind, unique violation read back), `guestRequests`, `cancelRequest`, `branchRequests`, `acknowledge`, `resolve` (batch assertion: still at the step the request expects), `waiterView`; repo `visibleTo` (the active assignment's waiter, or anyone when none), `waiterOfTableSql` (the event audience, read in the batch); `sittingOrders` in the orders service | `apps/api/src/modules/assistance/service.ts`, `repo.ts`, `routes.ts`, `modules/orders/service.ts` | 3.4 |
| Outlet hub sends an event with `audience` only to that member's connections and strips it (`AUDIENCE_KEY`, `BranchHub.recipients`) | `apps/api/src/modules/realtime/hubs.ts` | 3.4 |
| Shared: `ASSISTANCE_KINDS`, `ASSISTANCE_STATUSES`, `createAssistanceSchema`, request, guest and waiter DTOs; permission `assistance.handle`; events `assistance.requested`, `assistance.updated`, `table.updated`, `ASSISTANCE_EVENTS` | `packages/shared/src/assistance.ts`, `permissions.ts`, `realtime.ts` | 3.4 |
| Console waiter screen (`pages/MyTables.tsx`) and helpers `readyLines`, `newCalls`, `callText`, `callsAt`, `tableSummary` | `apps/console/src/lib/waiter.ts` | 3.4 |
| Guest help panel (`HelpPanel.tsx`), wording `helpStatusText`, `openOf`; live refresh of requests (`LiveChange.help`) | `apps/guest/src/help.ts`, `live.ts` | 3.4 |
| Live test helpers (`connect`, `open`, `until`, `received`, `settle`) shared by the real-time and assistance tests | `apps/api/test/helpers/live.ts` | 3.4 |
| Shared table status engine: `FLOOR_TABLE_STATUSES`, `floorTableStatus`, `orderStage`, `countStages`, `TABLE_CLOSED_HOLD_MS`, `FLOOR_STATUS_TEXT`, floor DTOs | `packages/shared/src/floor.ts` | 3.5 |
| Floor view: `floorView` (status per table from one read of each fact); repo `openSittings`, `recentlyClosed`, `openOrders`, `openOrderItems`, `openRequests` | `apps/api/src/modules/floor/service.ts`, `repo.ts`, `routes.ts` | 3.5 |
| Console **Floor** page (`pages/Floor.tsx`) and helpers `ordersText`, `tableDetail`, `refreshDelay` | `apps/console/src/lib/floor.ts` | 3.5 |
| Test helpers shared by the order, counter and migration tests (`setup`, `outlet`, `addMenu`, `guest`, `place`, `staff`, …) | `apps/api/test/helpers/orders.ts` | 3.2 |
| `tenantContext()` resolves the membership once per request when several route groups share a prefix (status rule still checked per group) | `apps/api/src/middleware/tenant.ts` | 2.2 |

### Tests
| Suite | Tests | Runs in | Task |
|---|---|---|---|
| `apps/api/src/modules/health/health.test.ts` | 3 (health 200 + request id, wrong method 404, unknown route JSON 404) | workerd | 1.1, 1.2 |
| `packages/shared/src/money.test.ts` | 27 (rounding, float-trap regressions, overflow, allocation invariants) | Node | 1.2 |
| `packages/shared/src/api.test.ts` | 2 | Node | 1.2 |
| `apps/api/src/lib/id.test.ts` | 10 (format, ordering within 1 ms, overflow, clock skew, bit layout, bounds) | workerd | 1.2 |
| `apps/api/src/lib/time.test.ts` | 4 | workerd | 1.2 |
| `apps/api/src/lib/errors.test.ts` | 4 | workerd | 1.2 |
| `apps/api/src/middleware/error-handler.test.ts` | 13 (request id, envelopes, 4xx/5xx mapping, no leakage, logging) | workerd | 1.2 |
| `packages/shared/src/platform.test.ts` | 14 (slug rules) | Node | 1.3 |
| `apps/api/src/db/migrations.test.ts` | 5 (recorded migrations, columns, indexes, FK enforcement) | workerd | 1.3 |
| `apps/api/src/db/schema/platform.test.ts` | 36 (round-trips, unique, every CHECK, slug parity with `isValidSlug`, batch atomicity) | workerd | 1.3 |
| `apps/api/src/db/errors.test.ts` | 9 | workerd | 1.3 |
| `health.test.ts` readiness | +2 (ready 200, D1 failure 503 without leaking) | workerd | 1.3 |
| `packages/shared/src/auth.test.ts` | 15 (email normalisation, password length bounds, login/change-password schemas, E.164) | Node | 1.4 |
| `apps/api/src/lib/crypto.test.ts` | 5 | workerd | 1.4 |
| `apps/api/src/lib/validation.test.ts` | 5 (content type, size limit, nested 422 field paths, non-object body) | workerd | 1.4 |
| `apps/api/src/lib/rate-limit.test.ts` | 5 (window counting, reset, window rollover, concurrency) | workerd | 1.4 |
| `apps/api/src/middleware/csrf.test.ts` | 6 | workerd | 1.4 |
| `apps/api/src/modules/auth/password.test.ts` | 12 (format, wrong passwords, rehash on old iterations, malformed hashes, dummy) | workerd | 1.4 |
| `apps/api/src/modules/auth/auth.test.ts` | 18 (login, uniform 401, disabled user, lockout and release, per-IP limit, rehash, cookie flags, forged token, logout, idle and absolute expiry, change password) | workerd | 1.4 |
| `packages/shared/src/registration.test.ts` | 21 (slugify, reserved slugs, normalisation, unknown fields, each invalid field) | Node | 1.5 |
| `apps/api/src/modules/registration/registration.test.ts` | 20 (rows + session created, owner login, approval → pending, taken slug/email/both → 409 with nothing written, 422s, reserved slug, smuggled fields, IP limit, batch atomicity, concurrent sign-ups, Turnstile: missing secret 503 / missing token / success / rejected 403 / unreachable 503, slug availability) | workerd | 1.5 |
| `apps/api/src/modules/tenancy/tenancy.test.ts` | 12 (default tenant at sign-in, choose among several, Super Admin, disabled/closed ignored, switch 404s identical, validation, browser-supplied ids ignored, pending/suspended gating, revocation takes effect at once, two-tenant isolation) | workerd | 1.6 |
| `apps/api/src/db/tenant.test.ts` | 2 | workerd | 1.6 |
| `packages/shared/src/branches.test.ts` | 21 (GSTIN check character incl. every single-character change, layout, state match, code normalisation, invalid fields, unknown fields, retired states, partial update) | Node | 1.7 |
| `packages/shared/src/permissions.test.ts` | 17 (full role matrix, one test per permission) | Node | 1.7 |
| `apps/api/src/modules/branches/branches.test.ts` | 28 (CRUD, body tenant id refused, code uniqueness per tenant, GSTIN vs state on partial update, archive/restore, 404s, cross-tenant isolation, per-role permissions, branch-limited members, pending tenant, every CHECK, schema/DB parity) | workerd | 1.7 |
| `packages/shared/src/tenancy.test.ts` | 9 (`canAssign` rules, invite/update schema scope rules) | Node | 1.8 |
| `apps/api/src/modules/members/members.test.ts` | 31 (invite, token hashed, origin-based link, replace open invite, existing member, foreign/archived branches, revoke, accept new/existing account, 7-day expiry, unknown token, role rules per manager level, branch-manager limits, listing by scope, role/scope change applies at once, disable/enable, owner/self protection, cross-tenant isolation, DB refuses cross-tenant branch link, every invitation CHECK, one open invite per email, concurrent acceptance) | workerd | 1.8 |
| `branches.test.ts` | +1 net (interim "sees none" test replaced by two scope tests) | workerd | 1.8 |
| `packages/shared/src/audit.test.ts` | 5 (action format, query defaults/bounds, tenant query ignores `tenantId`, suspension/note schemas, transitions) | Node | 1.9 |
| `apps/api/src/modules/platform/platform.test.ts` | 18 (non-admin 401/403, list/filters/owner email search/cursor paging, LIKE wildcards literal, query 422s incl. multi-byte search, detail counts, approve→suspend→reactivate with audit rows, wrong-state 409s, validation, concurrent approvals → one 200 + one 409 + one entry, conditional insert after a no-op update, suspension cuts tenant access, platform audit filters/paging, tenant audit isolation + spoofed `tenantId` + role/scope rules, script: hash verifies with the API, UUIDv7, input checks, created admin signs in, duplicate refused, promote keeps password) | workerd | 1.9 |
| `apps/api/src/modules/audit/audit.test.ts` | 5 (registration, sign-in/failure/password change without secrets, outlet changes with diffs and no entry for no-ops, rejected change writes nothing, invite/join/update/disable/enable/revoke) | workerd | 1.9 |
| `packages/shared/src/subscriptions.test.ts` | 6 (status boundaries, suspended/none, usable set, plan/subscription schemas, sign-up plan code) | Node | 1.10 |
| `packages/shared/src/permissions.test.ts` | +1 (`subscription.view`) | Node | 1.10 |
| `apps/api/src/modules/subscriptions/subscriptions.test.ts` | 17 (seeded placeholders + public list, plan CHECKs, sign-up trial + audit + hidden plan refused atomically, trial → grace → expired → renewed with 402s and reads allowed, no subscription, who sees it, outlet limit incl. archive/restore, concurrent creates → one 201, upgrade, staff seats incl. replace/revoke/disable/enable, accept blocked at limit, concurrent invites, expired blocks join/update but not disable, Super Admin plan edit validation + audit, set subscription validation + audit, batch assertion rollback) | workerd | 1.10 |
| `packages/shared/src/profile.test.ts` | 3 | Node | 1.11 |
| `apps/api/src/lib/images.test.ts` | 8 (real PNG, baseline/progressive JPEG, lossy/lossless/extended WebP; SVG/GIF/HTML/empty/truncated rejected; stream limit) | workerd | 1.11 |
| `apps/api/src/modules/profile/profile.test.ts` | 14 (defaults, save + version + audit, stale save changes nothing, concurrent saves → one 409, field validation, DB CHECKs, role rules, isolation, expired subscription, upload → R2 + public delivery headers + 304 + audit, JPEG/WebP, replace/remove purge R2 objects, SVG/HTML/mismatch/size/dimension refusals leave nothing behind, storage limit, cross-tenant image FK and key CHECK, unknown ids) | workerd | 1.11 |
| `apps/console/src/lib/format.test.ts` | 5 (₹ → paise without float errors, rejects, round trip, IST dates) | Node | 1.12 |
| `apps/console/src/lib/navigation.test.ts` | 3 (open-redirect rejection incl. `//` and `\`, landing page by session) | Node | 1.12 |
| `apps/console/src/lib/qr.test.ts` | 4 (finder patterns, same text same code, size grows with text, path inside the quiet zone) | Node | 2.3 |
| `apps/console/e2e/journey.spec.ts` (Playwright, Chromium) | 10 (sign-in redirect + wrong password; register with plan + live slug check + field errors, pending view; Super Admin approves and records a paid plan; outlet with GSTIN/state error; invite needing an outlet; waiter joins from the link, sees only waiter screens, server refuses `/staff`, link single-use; logo upload served from R2 + profile save with field error; activity log entries; sign out and in; suspend locks the restaurant, reactivate restores it) | Real Worker (`wrangler dev`), local D1/R2 | 1.12 |
| `packages/shared/src/tables.test.ts` | 16 (code normalisation and every invalid shape, floor/table schemas, unknown fields, QR token pattern) | Node | 2.1 |
| `apps/api/src/modules/tables/tables.test.ts` | 26 (floor CRUD + order + archive rules, name/code uniqueness per outlet, validation, floor must be active and in the same outlet, DB composite FKs refuse cross-outlet/cross-tenant rows, QR creation, `GUEST_BASE_URL`, regenerate revokes old, concurrent regenerations leave one code, partial unique index and token CHECK, Starter limit incl. archive/restore and concurrent creates, expired → 402, waiter read-only, branch manager scope 404s, cross-tenant 404s, suspended restaurant) | workerd | 2.1 |
| `apps/api/src/modules/public/public.test.ts` | 7 (resolve without sign-in, default and saved branding, regenerated code 404, archived table/outlet hidden, pending/suspended restaurant hidden, malformed tokens, per-IP limit) | workerd | 2.1 |
| `apps/api/src/db/migrations.test.ts` | +1 (0008 columns and the partial unique index on `qr_codes`) | workerd | 2.1 |
| `packages/shared/src/assignments.test.ts` | 6 (server roles, note trimming, null current assignment, invalid input, bulk rules) | Node | 2.2 |
| `apps/api/src/modules/assignments/assignments.test.ts` | 26 (assign, many tables per waiter, counter may assign, kitchen/accountant 403, handover keeps history, no-op reassign, stale id 409, ineligible waiters 422 incl. other outlet/role/disabled/other tenant, validation, archived table, concurrent assigns and handovers leave one active row, waiter hands over own table, waiter cannot take/claim/unassign, bulk handover all and chosen tables, all-or-nothing, unassign idempotent, history paging, waiter picker counts, releases on disable/scope/role/table and outlet archive, cross-tenant 404s, branch-manager scope, expired → 402, DB partial unique, composite FKs and CHECKs) | workerd | 2.2 |
| `apps/api/src/db/migrations.test.ts` | +1 (0009 columns and partial unique index) | workerd | 2.2 |
| `packages/shared/src/menu.test.ts` | 19 (trimming and blank → null, defaults (5 % GST, no add-ons), 11 invalid item shapes incl. fractional/negative/too-high prices, GST steps, duplicate variant names, save needs version and every field, availability states, add-on min/max against options, duplicate option names) | Node | 2.4 |
| `apps/api/src/modules/menu/menu.test.ts` | 19 (category CRUD, order, unique names, archive only when empty, restore rules, 200-category cap; item create with variants and groups, validation of category/groups/prices/GST/variant ids, unique name per category; whole-item save keeps/adds/archives variants and replaces groups, no-op save, stale version 409, foreign variant 422, concurrent saves → 200 + 409; archive/restore; add-on group save, selection rules, archive keeps item links; archive-vs-create race never leaves an active item in an archived category; outlet menu order, sold-out and hidden per outlet, archived groups/items left out; every member reads, only all-outlet managers edit, branch manager sets availability only in own outlet, waiter/kitchen 403; cross-tenant 404/422; expired → 402 but photo removal allowed; photo upload/serve/replace/remove with R2 objects, invalid images, storage limit; DB composite FKs and CHECKs incl. menu photo key) | workerd | 2.4 |
| `apps/api/src/db/migrations.test.ts` | +1 (0010 tables, no leftover temporary tables or indexes, `tenant_profiles` still references `media_assets`, `media_assets` indexes and widened CHECK) | workerd | 2.4 |
| `apps/console/e2e/journey.spec.ts` | +3 (floor and tables with duplicate-code and seats errors, QR shown, new QR code, print sheet; guest opens the QR address and sees restaurant, outlet, table and floor, unknown code "not active"; owner assigns T1 to the waiter, waiter sees it in "My tables" and hands it to the owner, waiter cannot edit tables, owner sees the change and the history) + activity-log check for floor, QR, assignment and handover entries | Real Worker | 2.3 |
| `apps/console/src/lib/menu.test.ts` | 13 (GST % ↔ basis points as text, rejects, price summary for one or many sizes, list moves, outlet summary, choice rule wording) | Node | 2.5 |
| `apps/console/e2e/journey.spec.ts` | +1 (owner adds a category, an add-on group with two options and an item with Half/Full prices; a missing price is caught in the browser; photo served from R2; price edit after the photo raised the version; item marked sold out in the outlet and shown on the menu; waiter sees the menu without edit links or availability; six `menu.*` activity entries) | Real Worker, local D1/R2 | 2.5 |
| `apps/api/src/modules/public/public.test.ts` | +5 (menu for a working code without sign-in and without the tenant id; sold-out marked, hidden and archived left out; never another restaurant's menu; 404 for archived table, suspended restaurant, regenerated or unknown code; shares the per-IP allowance) | workerd | 2.6 |
| `apps/api/src/modules/guest/guest.test.ts` | 3 (`/t/<token>` answers with the guest page and `no-cache`/`no-referrer`/`nosniff`; 503 when the guest app is missing; only GET) | workerd | 2.6 |
| `apps/guest/src/menu.test.ts` | 7 (token from the address, ₹ formatting, price and add-on labels, choice rules, search by words ignoring case and accents, veg only) | Node | 2.6 |
| `apps/console/e2e/journey.spec.ts` | +1, and the 2.3 guest step now runs against the guest app (a second item; a guest on a Pixel 7 sees branding, table, sold-out dish, prices; veg only, search and "Show the whole menu"; dish sheet with add-on prices and the photo from R2; dish back in stock after a reload) | Real Worker, local D1/R2 | 2.6 |
| `apps/api/src/modules/dining/dining.test.ts` | 21 (first join opens the sitting, cookie flags, only the hash stored, nothing internal sent; second guest same sitting and numbers; same phone keeps its place and renames; 6 simultaneous joins → one sitting, numbers 1–6; moving tables ends the old place; waiter snapshot; unknown/malformed/extra-field/archived codes; 20-phone cap; per-IP limit; cross-site join 403; no cookie and forged cookie; names checked and cleared, 401 without a place; leaving keeps the sitting; activity at most every 5 min with cookie renewal; idle sitting expired and replaced; staff list with guests and waiter; waiter closes, guests told, audited, 409 on repeat, next join starts anew; two staff closing at once → 200 + 409 and one audit entry; kitchen 403, other outlet and other restaurant 404; table and outlet archive close sittings; DB allows one open sitting per table) | workerd | 2.7 |
| `apps/api/src/db/migrations.test.ts` | +1 (0011 columns, partial unique index, guest foreign keys) | workerd | 2.7 |
| `packages/shared/src/permissions.test.ts` | +1 (`table.session.close`) | Node | 2.7 |
| `apps/guest/src/table.test.ts` | 3 (people at the table, counts, every end reason worded) | Node | 2.7 |
| `apps/console/src/lib/format.test.ts` | +1 (`formatSince`) | Node | 2.7 |
| `apps/console/e2e/journey.spec.ts` | +1 (two phones join T1, one with a name, and see each other; waiter's Open tables shows both guests and the waiter; one guest leaves; waiter closes T1 with confirmation; the other phone is told the table was closed and can join again) + `dining_session.closed` in the activity log | Real Worker, local D1 | 2.7 |
| `apps/api/src/modules/customers/customers.test.ts` | 14 (off without a provider; send → verify → masked number, customer linked, staff see ✓ but not the number; only a hash stored, no code in responses; one customer per number per restaurant, separate per restaurant; 5 tries then 409; 10 simultaneous wrong tries count exactly 5; resend after 30 s, new code ends the old one, expiry; per-guest, per-number and per-IP limits; no place → 401, another guest's code → 404; number and code format; failed send expires the code; `dev` provider only in local/test, unknown provider off; remove number keeps the customer, verification kept when moving tables, new visit unverified; DB CHECK and uniqueness) | workerd | 2.8 |
| `apps/api/src/lib/otp.test.ts` | 4 (code format and spread, hash bound to the challenge, `OTP_PROVIDER` off/unknown, `dev` only in local/test) | workerd | 2.8 |
| `apps/api/src/db/migrations.test.ts` | +1 (0012 tables and foreign keys; `guest_sessions.customer_id` and its foreign key) | workerd | 2.8 |
| `apps/api/src/modules/dining/dining.test.ts` | updated (`phoneVerification` in the guest state) | workerd | 2.8 |
| `packages/shared/src/customers.test.ts` | 5 (number forms accepted and refused, masking, request/verify schemas) | Node | 2.8 |
| `apps/guest/src/table.test.ts` | +1 (`secondsUntil`) | Node | 2.8 |
| `apps/console/e2e/journey.spec.ts` | updated (Meera verifies 98765 43210 with the code the `dev` provider shows; the waiter sees "Meera ✓" and not the number) | Real Worker, local D1 | 2.8 |
| `apps/api/src/modules/orders/orders.test.ts` | 21 (server prices and snapshots; menu edits leave old orders unchanged; largest order 30 lines × 3 add-ons; total differs → 409; browser prices refused; sold-out, missing size or add-on and another restaurant's dish → 422; no place or closed table; idempotency: missing/bad key, replay, other body → 409, keys per guest, 5 simultaneous sends → one order, expired key reusable; 6 guests at once get #1–#6 and see each other's orders; numbering per outlet; in-batch menu guard; expired subscription → 402; monthly limit → 403 and usage; confirm and turn down with audit; simultaneous confirm and turn down → one 200, one 409; kitchen role 403, another outlet's waiter and strangers 404; DB CHECKs) | workerd | 2.9 |
| `apps/api/src/db/migrations.test.ts` | +1 (0013 tables, indexes and foreign keys) | workerd | 2.9 |
| `packages/shared/src/orders.test.ts` | 8 (pricing with add-ons and GST on top or included, choice rules, sold-out and missing dishes, quantity bounds, duplicate add-ons, schemas, idempotency key pattern) | Node | 2.9 |
| `apps/guest/src/cart.test.ts` | 8 (merging equal choices, separate lines for other choices, caps 20 and 30, quantities and removal, basket pricing with GST, lines the menu no longer allows, status text) | Node | 2.9 |
| `apps/console/e2e/journey.spec.ts` | updated (Meera orders two half Paneer Tikka with cheese dip, ₹440 + ₹22 GST; the waiter's Orders page shows it and confirms it; Meera's phone shows "Confirmed by the staff") + `order.confirmed` in the activity log | Real Worker, local D1 | 2.9 |
| `apps/api/src/modules/realtime/realtime.test.ts` | 11 (an order reaches the outlet's staff and the phones at that table only, guests get no data, events marked delivered; a refused order writes no event; join, rename, leave (4003) and staff close (4004); table archive closes phones and tells staff; assignment events; who may connect: not a WebSocket 400, no guest place 401, foreign origin 403, own origin 101, another outlet's waiter 404, kitchen staff 101, stranger 404; guest connect before/after joining and after leaving; 30-minute close (4001); retries with backoff and give-up after 10; cron sweep delivers and purges; database CHECKs) | workerd | 3.1 |
| `apps/api/src/modules/customers/customers.test.ts` | updated (one delivered `dining.guest_updated` event after verifying, without the number) | workerd | 3.1 |
| `apps/api/src/db/migrations.test.ts` | +1 (0014 columns and the partial index) | workerd | 3.1 |
| `packages/shared/src/realtime.test.ts` | 8 (reconnect delays and jitter, socket address, message parsing, live on hello, pings, growing reconnect delays reset once live, stop on leave/close codes, `stop()` cancels everything and ignores late messages) | Node | 3.1 |
| `apps/guest/src/live.test.ts` | 1 (which part of the page each event refreshes) | Node | 3.1 |
| `apps/console/e2e/journey.spec.ts` | updated (Meera's phone shows the second guest without reloading; the waiter's Orders page shows "New order #1 from table T1." and the order without Refresh; Meera's phone shows "Confirmed by the staff" without Refresh; Open tables and Meera's phone show the second guest leaving; Meera's phone shows the table closed without reloading) | Real Worker, local D1 | 3.1 |
| `apps/api/src/modules/orders/counter.test.ts` | 11 (settings default to staff confirmation for anyone who sees the outlet; the owner switches on and off with one audit entry per change and none for the same value; 422 on bad input; branch manager of the outlet may, counter, waiter, kitchen and accountant get 403, another outlet's manager and strangers 404; archived outlet 409; automatic orders stored confirmed at the placing time by nobody, not audited, cannot be decided again, not in the waiting list, event `autoConfirmed: 1`; staff mode stays default and waiting orders keep waiting after switching; one outlet's setting leaves another alone; DB CHECKs refuse a person on an automatic decision, a waiting or rejected automatic order and a later decision time, and unknown modes; counter view: waiting oldest first, today's counts from midnight India time with a test clock, open tables, automatic confirmations counted; who may read it) | workerd | 3.2 |
| `apps/api/src/db/migration-data.test.ts` | 1 (0015 applied to a database holding real orders, lines and add-ons made through the API: rows unchanged, `auto_confirmed = 0`, no foreign-key violations, foreign keys point at the final tables and still refuse bad rows, no temporary tables or indexes left) | workerd (second D1 binding `MIGRATION_DB`) | 3.2 |
| `apps/api/src/db/migrations.test.ts` | +1 (0015 columns, foreign keys, indexes, no leftovers) | workerd | 3.2 |
| `apps/api/src/modules/orders/orders.test.ts` | updated (helpers moved to `test/helpers/orders.ts`) | workerd | 3.2 |
| `packages/shared/src/subscriptions.test.ts`, `branches.test.ts`, `permissions.test.ts` | +1 `dayStartIst` (India midnight is 18:30 UTC), +1 settings schema, matrix row for `branch.settings.manage` | Node | 3.2 |
| `apps/console/src/lib/alerts.test.ts` | 7 (new orders only after the first load; overdue from 5 minutes; reminder at most once a minute; tab title; sound choice saved, blocked storage means off; chimes short and audible) | Node | 3.2 |
| `apps/guest/src/cart.test.ts` | +1, updated ("Confirmed" for automatic orders; notice after placing) | Node | 3.2 |
| `apps/console/e2e/journey.spec.ts` | +1 (Counter: sound switched on by a click plays the chime; a guest's order chimes, is highlighted, shows "(1) New order" in the tab and is confirmed from the Counter; the owner switches the outlet to automatic confirmation, the next order shows "sent and confirmed" on the phone with no chime, counts as confirmed automatically and reads "Confirmed automatically" on the Orders page; switched back; `branch.settings_updated` in the activity log). Sound is checked with a stand-in AudioContext; the 5-minute reminder is unit-tested only | Real Worker, local D1 | 3.2 |
| `apps/api/src/modules/kitchen/kitchen.test.ts` | 15 (stations: first is default, moving the default, audit; duplicate, empty and too many names; archived outlet 409; branch manager may, counter, waiter, kitchen manager and kitchen staff 403, another outlet and strangers 404; routes: validation per route, per outlet; queueing: on staff confirmation at the routed or default station, none for waiting or turned-down orders, on automatic confirmation, no station then the default for later orders; display permissions; steps: the whole way with who may make each step and the guest's progress, events, undo clears the time, two simultaneous moves → one 200 and one 409, a ticket moves all or nothing, 404 and 422 cases; archive waits until idle, removes routes, frees the name, dishes fall back to the default; DB CHECKs) | workerd | 3.3 |
| `apps/api/src/db/migration-data.test.ts`, `migrations.test.ts` | updated, +1 (0016 applied to a database with orders and events: events and orders unchanged, no FK violations, no kitchen items for old orders; 0016 columns, foreign keys, indexes, the new event type in the outbox CHECK) | workerd | 3.3 |
| `packages/shared/src/kitchen.test.ts`, `permissions.test.ts` | 7 (adjacent steps only; who may make each step; order progress from item states; station, route and move schemas) + matrix row for `order.serve` | Node | 3.3 |
| `apps/console/src/lib/kitchen.test.ts` | 8 (buttons per state never skip a step; serving for front-of-house and kitchen steps for the kitchen; ticket buttons; station filter; dishes by category; only changed routes, `null` for the default, split into requests of 100) | Node | 3.3 |
| `apps/guest/src/cart.test.ts` | +1 (wording follows the kitchen) | Node | 3.3 |
| `apps/console/e2e/journey.spec.ts` | +1 (the waiter sees Kitchen but not Kitchen stations; the owner adds Tandoor (default) and Fryer, a duplicate name is refused, routes Chicken Wings to the Fryer; a guest orders tikka and wings, the owner confirms at the Counter; the Kitchen page shows the ticket under All stations, only the tikka under Tandoor, only the wings under Fryer, older orders under No station; Start all, All ready, Undo and Ready again while the guest's phone shows Being prepared / Ready to serve / Partly ready live; the waiter's Kitchen page offers only serving, serves both, the ticket leaves both screens and the phone says Served; the Orders page shows Served; `station.created` and `station.routes_updated` in the activity log) | Real Worker, local D1 | 3.3 |
| `apps/api/src/modules/assistance/assistance.test.ts` | 9 (one open request per kind whoever asks and however often, simultaneous phones make one, events with audience, `table.updated` only for a bill; 401 / 422 / 404; only the table's waiter sees and answers it, everyone with `assistance.handle` for a table with no waiter, managers and the owner not at another waiter's table, kitchen staff 403, another outlet and strangers 404; live: only the waiter's connection hears the call (without `audience`), the guest's phone without data, a table with no waiter reaches every staff screen; handover moves requests; acknowledge then resolve, each once, two at once → 200 and 409, a new call after; guest cancel, another table 404, closed table hides and answers 409; the waiter screen's tables, guests, orders and calls; DB CHECKs and the unique index) | workerd | 3.4 |
| `apps/api/src/db/migration-data.test.ts`, `migrations.test.ts` | updated, +1 (0017 keeps every event and order, no FK violations; 0017 columns, foreign keys, the partial unique index, the new types in the outbox CHECK) | workerd | 3.4 |
| `apps/api/src/modules/realtime/realtime.test.ts` | helpers moved to `test/helpers/live.ts` (unchanged tests) | workerd | 3.4 |
| `packages/shared/src/permissions.test.ts` | +1 (matrix row for `assistance.handle`) | Node | 3.4 |
| `apps/console/src/lib/waiter.test.ts` | 4 (ready dishes of confirmed orders; new calls, none on the first look; call wording and per-table grouping; table summary) | Node | 3.4 |
| `apps/guest/src/help.test.ts`, `live.test.ts` | 2 + updated (request wording per kind and state; the open request of a kind; assistance events refresh the help panel, a closed table too) | Node | 3.4 |
| `apps/console/e2e/journey.spec.ts` | +1 (the owner hands T1 back to the waiter; the waiter's My tables shows the table's orders and no calls; a guest calls a waiter: the waiter sees it live with a notice and a badge on the table, the owner's screen does not; On my way shows "A waiter is on the way." on the phone; the guest asks for the bill, the call is done and the phone offers "Call a waiter" again; the waiter hands T1 to the owner and the bill request moves to the owner's screen, who closes it; a call cancelled by the guest leaves the list) | Real Worker, local D1 | 3.4 |
| `packages/shared/src/floor.test.ts` | 5 (order stages, turned-down orders left out, old orders without kitchen items count as served; free, and closed until the hold ends; seated / ordered / served from the orders; the bill first; an open sitting is never closed) | Node | 3.5 |
| `apps/api/src/modules/floor/floor.test.ts` | 3 (one table from free through seated, ordered (waiting, turned down, in the kitchen, ready), served, a call, bill requested (acknowledged and resolved), ordered again, closed with `freeAt` / `nextChangeAt`, free after the hold, seated again; counts per status; waiters; archived tables left out; kitchen staff see it, other outlets and strangers 404; every staff screen gets `table.updated` for a call at a waiter's table) | workerd | 3.5 |
| `apps/api/src/modules/assistance/assistance.test.ts` | updated (`table.updated` for every new request) | workerd | 3.5 |
| `apps/console/src/lib/floor.test.ts` | 3 (orders not yet served; tile line for open, closed and free tables; refresh delay after the next change) | Node | 3.5 |
| `apps/console/e2e/journey.spec.ts` | +1 (the Floor page in its own tab: T2 Free; a guest joins T2 → Seated with 1 guest; orders → Ordered, 1 waiting; confirmed at the Counter → 1 in the kitchen; Start and Ready on the Kitchen page → 1 ready; Served → Served; the guest asks for the bill → Bill requested; staff close T2 on Open tables → Closed, "Free again in 5 min", 1 Closed in the counts; all without reloading the floor) | Real Worker, local D1 | 3.5 |
| `apps/console/src/lib/home.test.ts` | 3 (the hero's table statuses are valid and come back round; every status shows at some point, at least 5 at once, tables inside the floor; scroll progress) | Node | Home page |
| `apps/console/src/lib/navigation.test.ts` | updated (after sign-in the console opens at `/dashboard`) | Node | Home page |
| `apps/console/e2e/journey.spec.ts` | +1, updated (a visitor opens `/`, follows the Floor anchor, signs in from the header, comes back from the login page and registers from the hero; after sign-in `/dashboard` is the console and the home page offers Open console; every console visit uses `/dashboard`) | Real Worker, local D1 | Home page |
| `apps/console/src/lib/nav.test.ts` | 7 (an owner's groups and links in order; links per role for a waiter and kitchen staff; the activity log only for staff covering every outlet; a restaurant awaiting approval sees only Dashboard and Subscription; platform pages for a super admin with or without a restaurant; unique addresses and a hint on every link; avatar initials) | Node | UI pass |
| `apps/console/e2e/journey.spec.ts` | updated (the waiter's role is read in the page, since the sidebar now shows it too) | Real Worker, local D1 | UI pass |
| `apps/console/src/lib/plans.test.ts` | 8 (price per period, monthly equivalent; saving rounded down and never negative; whole-rupee price text; every limit singular, plural and unlimited; every feature with included and built-yet flags; only known plan codes and periods read from the address; the plan asked for, else the default, else the first offered; sign-up links) | Node | 4.0 |
| `apps/api/src/modules/registration/registration.test.ts` | +3 (each plan on the price list becomes the new account's trial with exactly the listed prices, limits and features; no plan → the default; an unknown plan and a plan taken off the price list are refused at `planCode` and nothing is created) | workerd | 4.0 |
| `apps/console/e2e/journey.spec.ts` | updated (the home page's Pricing link and section list every plan from the API with its yearly price; Start free trial opens sign-up with the plan and period chosen; the owner arrives with Enterprise, switches to Professional, the choice survives a reload, and the account's subscription is Professional) | Real Worker, local D1 | 4.0 |
| `apps/api/src/modules/orders/staff-orders.test.ts` | 6 (a waiter's order opens the table, is confirmed as theirs, queued in the kitchen, audited once and announced; added to the sitting guests are in, sharing the outlet's numbers, seen by guests as taken by staff without a name; a replay returns the same order and a reused key for another order is refused, one order stored; key and the shown total required, nothing stored or opened when refused; kitchen staff 403, a waiter of another outlet 404, unknown table 404; archived table 409) | workerd | 4.1 |
| `apps/api/src/db/migration-data.test.ts` | +1 (0018 keeps every order, line, add-on and kitchen item and their links; every existing order came from a phone; an order with neither a phone nor staff is refused) | workerd | 4.1 |
| `apps/api/src/db/migrations.test.ts` | updated (`orders.taken_by_user_id`) | workerd | 4.1 |
| `packages/shared/src/permissions.test.ts` | +1 (`order.create`: owner, managers, counter, waiter) | Node | 4.1 |
| `apps/console/src/lib/pos.test.ts` | 5 (a dish asks for choices only with sizes or add-ons; finding dishes by name or category; the server's rule named for missing choices; the request body with a trimmed note; tables listed by floor with their status) | Node | 4.1 |
| `apps/console/src/lib/nav.test.ts` | updated (Take order for owner and waiter, not kitchen staff) | Node | 4.1 |
| `apps/console/e2e/journey.spec.ts` | +1 (the waiter opens Take order, cannot send without a table and a dish, chooses T2, adds Paneer Tikka Full with Cheese dip ×2 and a note, adjusts the quantity, sees the total, sends; the owner sees it confirmed with "Taken by Ravi Kumar" and the kitchen has the ticket) | Real Worker, local D1 | 4.1 |
| **Total** | **824** unit/integration (220 shared, 509 api, 71 console, 24 guest) + **22** end-to-end | | |

### External integrations
| Integration | Status |
|---|---|
| Cloudflare account (Workers Paid) | Not configured |
| Turnstile | Code ready (sign-up API + console widget). Site key (`VITE_TURNSTILE_SITE_KEY`, build time) and secret (`TURNSTILE_SECRET_KEY`) not configured; sign-up answers 503 outside local/test until the secret is set |
| Workers PBKDF2 iteration cap | Not verified on a deployed Worker (see D-030) |
| R2 bucket `dinegrid-media` | Binding `MEDIA` configured; local/test use Miniflare. The real bucket is created in the first deployment task |
| Super Admin account | Created with `pnpm --filter @dinegrid/api create-super-admin` (local tested; `--remote` needs `wrangler login` and a deployed database) |
| Payment gateway | Not selected |
| SMS / OTP (DLT registration) | Not selected. Code ready behind `OtpSender` (Task 2.8); `OTP_PROVIDER` is empty in staging and production, so phone verification is off there until a provider, its Worker secret and a DLT-registered template are set up |
| WhatsApp | Not selected |
| Email | Not selected |

### Tooling
| Tool | Version | Notes |
|---|---|---|
| Node.js | ≥ 22.12 (`.nvmrc` = 22) | required by Hono 5 |
| pnpm | 10.28.0 | pinned via `packageManager` |
| TypeScript | 6.0.x | not 7: see D-020 |
| Hono | 5.x | |
| Wrangler | 4.x | |
| Vitest + `@cloudflare/vitest-plugin` | 5.x / 1.x | |
| ESLint + typescript-eslint, Prettier | 10.x / 8.x, 3.x | |
| Drizzle ORM / drizzle-kit | 0.45.x / 0.31.x | stable line; 1.0 is still RC (D-028) |
| React / React Router / Vite | 19.x / 8.x / 8.x | console; no UI or state libraries (D-073). The guest app uses React and Vite only (no router) |
| Playwright | 1.63.0 (pinned) | console end-to-end tests |
| qrcode-generator | 2.0.x | console only: QR codes drawn as SVG (D-089) |
| CI | GitHub Actions `.github/workflows/ci.yml` | job `check`: typecheck, lint, format, schema drift + tenant-scope guard, unit tests; job `e2e`: Playwright against `wrangler dev` (builds the console, then the guest app) |

### Inputs needed from the owner
- An email provider (e.g. for invitation emails and password resets). Until then the console shows the invitation link to the inviter, who sends it to the person.
- Turnstile widget (site key + secret) for the production hostname, before deployment.
- Whether new restaurants need Super Admin approval (`REGISTRATION_REQUIRES_APPROVAL`). Currently `false`: a restaurant is active as soon as it signs up.
- Prices (monthly / quarterly / yearly) and limits (branches, staff, tables, orders, storage, feature flags) for Starter, Professional and Enterprise. **The seeded values are placeholders** (Starter ₹999/mo, 1 outlet, 10 staff; Professional ₹2,499/mo, 3 outlets, 40 staff; Enterprise ₹5,999/mo, unlimited) and are flagged as such; the Super Admin replaces them in the console, no code change needed.
- **Whether menu prices include GST** or GST is added on top. Task 2.9 assumes **added on top** (D-125): guests see "Prices do not include GST" and the order shows items, GST and total. If prices include GST, one constant (`PRICES_INCLUDE_TAX` in `apps/api/src/lib/config.ts`) changes it; orders already placed keep the way they were priced.
- Monthly order limits per plan (placeholders: Starter 3,000, Professional 15,000, Enterprise unlimited). They now stop phone orders when reached.
- An SMS provider for phone verification codes (MSG91, Gupshup, Twilio Verify or another) and **TRAI DLT registration** of the sender, header and code template; this can take days to weeks. Until then guest phone verification is off outside local development (D-117).
- Trial length (assumed 14 days), grace period after expiry (assumed 7 days), and the default sign-up plan (assumed Starter).

### Open decisions awaiting the owner
- Invoice number format (before 4.3): the proposal is `<outlet code>/<financial year>/<number>`, e.g. `BLR-01/26-27/000123`, a gapless series per outlet and financial year (D-015)
- Your Razorpay keys (4.5): each restaurant enters its own in the console; the server's encryption key is a Workers secret you set (D-189). Nothing is configured until you add them
