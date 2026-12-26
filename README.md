# DineGrid

DineGrid is a multi-restaurant (multi-tenant) software service for restaurants in India: restaurant management, point of sale, QR-code table ordering, kitchen display, billing with GST, and a waiter interface. One DineGrid installation serves many restaurants; each restaurant's data is kept strictly separate from every other's.

It runs entirely on **Cloudflare**: a single Worker serves the API and the web console, with D1 (SQLite) as the database, R2 for images and Durable Objects for live updates. Later phases add Queues (background work) and KV.

**Status:** Phases 1 to 4 are complete: SaaS foundation; tables, QR codes, waiters, menu and ordering from the phone; real-time operations (live updates, counter, kitchen display, waiter screen, floor view); billing and payments (bills, GST, Razorpay with each restaurant's own keys, split payments, refunds, printed bills). Guest menu templates (Classic, Neon Chaat, Thali Royale, Ticket Counter) with a draft-and-publish studio, and a QR code studio with table stands and PNG downloads, are done (D-208). The Floor page also shows the room in 3D with tables to arrange (D-229), and a Super Admin can clear all data of a suspended restaurant (D-230). `pnpm dev` serves everything over HTTPS so QR codes open on phones on the same Wi-Fi, and `pnpm seed:demo` adds a demo restaurant with sign-ins for every role ([docs/local-demo.md](docs/local-demo.md), D-209). Waiters go on duty and are given tables fairly and automatically, staff get in-app notifications with read state (D-210), the verified phone number is the guest's account with order history (D-211), the templates were checked on phone, tablet and desktop, every console screen was audited and fixed for phone, tablet and desktop (D-212), the guest app was audited across all four templates and preview modes on phones, tablets and desktops (D-213), and it now works as a mobile app with bottom tabs, live order tracking, a configurable waiter button and a customer account with order details and a veg-only setting (D-214). Every order now shows where it came from (Table QR, Staff, Zomato, Swiggy, other platform) and how it is fulfilled, and staff can type in platform orders for the kitchen without duplicates (D-215). Zomato and Swiggy orders can also arrive from an authorised integration partner through a signed webhook, with Super Admin approval per restaurant, dish matching and status reports back; no partner is connected yet (D-216, [docs/integrations.md](docs/integrations.md)). The Super Admin can give a restaurant its own price (custom, discount or increase from a date, with history) and its own limits, and owners can move up a plan (D-217). While an order is on its way, guests can play one of eight light mini games without leaving their order (D-218). Editable legal and information pages (terms, privacy, cookies, data processing and security, refunds, acceptable use, integration policy, contact, about, disclaimer) with placeholders for the operator's details are at `/legal` (D-219). The customer journey, the role matrix with tenant isolation results and the test plan are documented and checked by tests (D-220). Phase 5 (inventory) has started: ingredients and each outlet's stock with a movement ledger, opening stock, reorder levels and history work on Professional and Enterprise (5.1, D-222), and so do recipes with the portion cost and food cost % of every dish option and add-on (5.2, D-223); automatic use of stock when orders are confirmed, counts, suppliers and the food cost report are next. A file-name case guard keeps the build working on macOS and Windows (D-221). See the [implementation checklist](docs/checklist.md) for exactly what works.

---

## What works today

**Public home page** (`/`, no sign-in)
- A product page for restaurant owners: what DineGrid does and how a service flows through it, shown with drawn product screens in 3D (a restaurant floor whose tables change status, the guest's phone menu, kitchen tickets by station, the console's Floor page), the features, and the three steps to start
- A before-and-after of a busy service, a billing example whose GST figures are worked out by the real bill engine, and answers to the questions owners ask first (app, hardware, internet, online payments, Zomato and Swiggy, data, end of trial)
- A **Pricing** section with every plan open for sign-up (Starter, Professional, Enterprise): monthly, quarterly and yearly prices with the saving, limits and features, straight from the live price list the Super Admin manages. **Start free trial** opens registration with that plan already chosen
- **Register your restaurant** and **Sign in** buttons; a signed-in visitor gets **Open console**. The console itself starts at `/dashboard`
- Built with HTML and CSS only (no images or 3D library), self-hosted open-licence fonts, works on phones and respects "reduce motion"
- **Features** (`/features`): a page for each of 15 features, from QR ordering and location-based ordering to inventory. Each says what it does, what it changes for the restaurant, how it is used, what it depends on and which plans have it, read from the live price list
- One header and footer on every public page. The footer has the **registration form** itself, links to features and policies, and DineGrid's Instagram, Facebook and LinkedIn, which the Super Admin sets

**For restaurant owners and staff** (web console)
- A calm, consistent interface: navigation grouped by Service, Menu, Restaurant and Account with icons, shortcuts on the dashboard, clear empty and loading states, and a full phone layout with a slide-out menu, so managers and waiters can work from a phone
- Register a restaurant with a free 14-day trial on one of three plans: Starter, Professional, Enterprise. The plan can be chosen on the price list or on the form, is kept if the page reloads, and becomes the account's subscription
- Outlets (branches) with address, GST state and GSTIN validation
- Staff invitations by link, eight roles (owner, restaurant manager, branch manager, counter, waiter, kitchen manager, kitchen staff, accountant), access limited to chosen outlets
- Restaurant profile and branding: logo, banner, colours, font, theme, promotion message
- Subscription status and plan usage; an activity log of every change
- Work in several restaurants with one account and switch between them

**For the DineGrid operator (Super Admin)**
- Approve, suspend and reactivate restaurants
- Edit plan prices, limits and features; put a discount (percentage or amount) on the monthly, quarterly or yearly price of a plan, shown at once on the price list, at sign-up and to the restaurants on it
- Record a restaurant's subscription after an offline payment, with the amount to collect
- Add, change or remove DineGrid's Instagram, Facebook and LinkedIn links
- Platform-wide activity log

**Tables, QR codes and waiters (Phase 2)**
- Floors and tables per outlet, each table with its own QR code; regenerate a code if a sticker is copied or damaged
- A printable sheet of QR cards (all tables or one), printed from the browser
- Scanning a code opens the guest app on the phone (see Menu below)
- **Several guests per table:** each guest taps "Join table" on their own phone (a first name is optional) and sees who else is at the table; the first one opens the table's sitting. Staff see every open table of an outlet on the **Open tables** page (guests, waiter, since when, idle tables) and close a table when the guests leave, which frees it for the next guests. Archiving a table or outlet closes it too
- **Optional phone verification:** a guest at a table can verify their mobile number with a 6-digit code. The number becomes a customer of that restaurant only (for history and loyalty later); staff see a ✓ next to the guest, never the number, and the guest can remove it. **No SMS provider is connected yet**, so this is switched off in staging and production; in local development the code is shown on screen instead of being sent
- **Ordering from the phone:** once a guest has joined the table they pick a size, add-ons, quantity and a note for the kitchen, collect dishes in a basket kept on the phone, and place the order. The server prices it again from the current menu (the phone sends no prices) and refuses it if the price changed; every order keeps a copy of what was ordered at what price, so later menu changes never alter it. Sending twice (a poor connection, a double tap) never makes two orders. Every guest at the table sees the table's orders and whether staff have confirmed them. Staff see an outlet's orders on the **Orders** page and confirm them or turn them down with a reason the guest sees. GST is currently added on top of menu prices (the owner's choice is pending; one setting changes it). Orders do not go to a kitchen screen yet (Phase 3)
- **Live updates (Phase 3):** staff screens (Orders, Open tables, Waiter assignments, My tables) and guests' phones update by themselves: a new order appears on the Orders page with a "New order" notice, and the guest sees "Confirmed by the staff" a moment after the waiter taps Confirm, without anyone refreshing. Every change is stored together with an event, and events are delivered over WebSockets through Cloudflare Durable Objects (one per outlet for staff, one per table sitting for phones); an event that could not be delivered is retried by a job that runs every minute. Events only say *what* changed, and each screen reads the new data through the normal API, so permissions are always checked; staff of another outlet and guests at another table receive nothing. A "Live" marker shows when a page is connected; Refresh still works when it is not
- **Counter verification (Phase 3):** the **Counter** page shows the orders waiting for confirmation, oldest first, with today's numbers (orders, confirmed by staff, confirmed automatically, turned down) and open tables. A new order chimes and is highlighted, the browser tab shows how many wait, and an order left waiting for 5 minutes is flagged with a reminder chime. Sound is switched on with one click (browsers require it) and remembered. Each outlet's managers choose whether staff confirm every phone order (the default) or orders are confirmed automatically when placed; the server applies the choice, so guests then see their order confirmed at once and nothing waits at the counter
- **Kitchen display (Phase 3):** each outlet sets up its kitchen stations (Tandoor, Bar, Desserts, …) on the **Kitchen stations** page and chooses which station makes each dish (one dish at a time or a whole category); the first station takes every dish without a route. When an order is confirmed, its dishes appear on the **Kitchen** page at their stations, oldest first, live. The kitchen taps Start and Ready (per dish or per order), front-of-house staff tap Served, and a mistaken tap is undone one step back. Dishes never skip a step, and two people tapping the same button at once change it only once. The Orders page shows how far each order has got, and the guest's phone says "Being prepared", "Partly ready", "Ready to serve" and "Served" as it happens
- **Calling a waiter and the waiter's phone (Phase 3):** a guest at the table taps **Call a waiter** or **Ask for the bill**; tapping again, or another phone at the table asking, does not make a second request, and the guest sees "Waiter called", "A waiter is on the way" or "Bill requested" and can cancel. The call reaches only that table's waiter, instantly, or everyone who answers calls when the table has no waiter, and it moves with the table when the waiter hands it over. The waiter's **My tables** page works on a phone: calls first ("On my way", "Done"), then each of their tables with its guests, its orders and how far the kitchen has got, a **Served** button for dishes waiting at the pass, and handover to a colleague; a new call shows a notice and vibrates the phone where the browser allows
- **Floor view (Phase 3):** the **Floor** page shows every table of an outlet, floor by floor, as **Free**, **Seated**, **Ordered**, **Served**, **Bill requested** or **Closed**, with the number of guests and how long they have been there, orders still waiting or in the kitchen, a "Waiter called" mark and the table's waiter, plus a count of tables in each state. The server works the status out from the table's guests, orders, kitchen and requests every time (it is never typed in or stored, so it is always right), and the page changes by itself as things happen. A table shows Closed for 5 minutes after staff close it, while it is cleared, then Free
- Waiter table assignments: one waiter per table, many tables per waiter; managers assign, waiters hand their tables to a colleague (one or all at shift end) from "My tables", with full history

**Menu (Phase 2)**
- One menu per restaurant shared by its outlets: categories, items with veg / non-veg / egg marks, GST rate and prices per size or portion, and add-on groups (extras, choices) with their own prices
- Item photos, stored in R2 and counted toward the plan's storage
- Console screens to manage it all: the Menu page (categories and items), an item editor with prices per size, add-ons and photo, an Add-on groups page, and a Menu availability page per outlet
- Each outlet can mark an item sold out, or not sold there; branch managers do this for their own outlets
- **Guest app:** scanning a table's QR code opens a small, phone-first page in the restaurant's colours with its logo and banner, the table, and the outlet's menu as it is right now: sections, search, a "veg only" switch, sold-out dishes greyed out, and each dish's photo, prices and add-ons on tap. No sign-in or app install
- Nothing is deleted: items, variants and options are archived, so past orders keep their meaning

**Built in from the start**
- Tenant isolation enforced in the data layer, in database constraints and by an automatic CI check
- Plan limits that hold even when many requests arrive at once
- Every change and its audit-log entry written together, atomically
- Money stored as integer paise; never floating point
- Secure sessions (HttpOnly cookies, hashed tokens), rate limits, cross-site request protection, Cloudflare Turnstile on sign-up

**Customers and offers** (Phase 6, Professional and Enterprise; feedback on every plan)
- Customers with visits, spending, favourite dishes, bills and groups (new, regular, frequent, high value, inactive); consent to offers; removal for good on request
- Loyalty points and membership tiers: earned when a bill is paid, used on the **Bills** page, taken back by refunds
- Coupons with dates, outlets, minimum and limits, checked by the server
- Guest feedback on food, service and ambience, followed up with a status and an internal note; averages and trends. Offers are **not** sent out: no message provider is connected

**Reports and staff performance** (Phase 7, Professional and Enterprise)
- Sales by period, outlet, category, dish, payment method and source; profit with recorded and estimated costs told apart; running costs
- Busy hours, lost orders, kitchen times, table turnover; what each person did and the hours they worked
- CSV for Excel, print or save as PDF

## Roadmap

| Phase | Scope | State |
|---|---|---|
| 1 | SaaS foundation: restaurants, users, roles, outlets, staff, plans, branding, Super Admin, console | Done |
| 2 | Floors and tables, QR codes, waiter table assignments and handover, menu, guest QR ordering, multi-guest tables, OTP, order placement | Done |
| 3 | Live updates, counter verification, kitchen display, waiter app, table status | Done |
| 4 | POS, bills with GST, invoices, payments (cash, UPI, gateway), refunds, receipts | Done (4.0–4.8) |
| 5 | Inventory, recipes, suppliers, purchase orders, food cost | Done (5.1–5.6) |
| 6 | Customers, loyalty, coupons, reviews | Done (6.1–6.4) |
| 7 | Analytics, staff performance; takeaway, delivery, reservations | Analytics and staff performance done (7.1–7.3); the rest planned |
| 8 | Hardening, load tests, monitoring | Planned |

---

## How it fits together

```
 Browser (console)  /  Guest's phone (guest app)
        │  same address: /  → console files   /t/<token> → guest app   /api/* → API
        ▼
 Cloudflare Worker "dinegrid-api" (Hono)
   ├─ middleware: request id, errors, CSRF, session, tenant context, permissions
   ├─ modules: auth, registration, tenancy, branches, members, invitations,
   │           platform, plans, subscriptions, profile, media, audit, …
   ├─ D1 (DB)     – all data, accessed through a tenant-scoped layer
   ├─ R2 (MEDIA)  – logos, banners and menu photos
   ├─ Durable Objects – BranchHub (staff screens of one outlet) and
   │                    DiningSessionHub (phones at one table): live WebSockets
   ├─ Cron (every minute) – delivers live-update events left over, purges old ones
   └─ ASSETS      – built console and guest app files
```

- **API:** Hono on Cloudflare Workers, TypeScript, Drizzle ORM, zod validation.
- **Console:** React, React Router and Vite; plain CSS. Served by the same Worker.
- **Guest app:** React and Vite, no router, kept small for phones on slow networks (about 77 KB compressed). Served by the same Worker at `/t/<token>`.
- **Shared package:** validation schemas, permissions, error codes and money helpers used by the API, the console and the guest app, so the rules are written once.

## Repository layout

```
apps/api            The Cloudflare Worker: API, database schema and migrations, scripts
  src/modules/      One folder per feature (routes → service → repo)
  src/db/schema/    Database tables (TypeScript, source for migrations)
  migrations/       Generated SQL migrations — the only way the database structure changes
  scripts/          create-super-admin, migration drift check, tenant-isolation guard
  wrangler.jsonc    Worker configuration: bindings, vars, staging/production environments
apps/console        Web console for restaurants and the Super Admin (React + Vite)
  e2e/              Playwright browser tests against the real Worker (console and guest app)
apps/guest          Guest app opened by table QR codes (React + Vite), built into the console's dist/g
packages/shared     Schemas, permissions, error codes, money helpers shared by the API and both apps
docs/               Architecture, setup and deployment, database, checklist, decisions
```

---

## Quick start (local)

Requirements: Node.js 22.12+ and pnpm 10 (`corepack enable`). No Cloudflare account is needed.

```bash
pnpm install
```

```bash
pnpm db:migrate:local
```

```bash
SUPER_ADMIN_PASSWORD='choose-a-long-password' pnpm --filter @dinegrid/api create-super-admin --email you@example.com --name "Your Name"
```

```bash
pnpm dev
```

It builds the console and the guest app when needed and prints two addresses: <https://localhost:8787> for this computer and `https://<network address>:8787` for phones on the same Wi-Fi (QR codes point there). The certificate is self-signed: continue past the browser's warning once. Open the address for the public home page, then **Register** a restaurant or **Sign in**. The console starts at `/dashboard`.

For a ready restaurant with staff for every role and a full menu, run this in a second terminal (sign-ins in [docs/local-demo.md](docs/local-demo.md)):

```bash
pnpm seed:demo
```

**The full guide** — every setup step, every database table and the migration that creates it, which SQL runs where, the first deployment to Cloudflare, later deployments and troubleshooting — is in **[docs/setup-and-deployment.md](docs/setup-and-deployment.md)**.

## Common commands

| Command | What it does |
|---|---|
| `pnpm dev` | Everything on <https://localhost:8787> and the local network (local database, no Turnstile); QR codes open on phones |
| `pnpm dev:all` | `pnpm dev` plus the console (:5173) and guest (:5174) dev servers with hot reload |
| `pnpm seed:demo` | Demo restaurant, staff for every role and menu, repeatable without duplicates (local only) |
| `pnpm build` | Build the console and then the guest app (served by the API at <http://localhost:8787>) |
| `pnpm db:migrate:local` | Create or update the local database |
| `pnpm check` | Typecheck, lint, format, migration and isolation checks, all tests (same as CI) |
| `pnpm e2e` | Browser tests (Playwright) against a fresh local stack |
| `pnpm deploy:staging` / `pnpm deploy:production` | Build the console and the guest app and deploy (after the setup in the guide) |

## Testing

- **Unit and integration tests** run inside the real Workers runtime (`workerd`) with a fresh D1 database per test file, via `@cloudflare/vitest-plugin`. They cover permissions, tenant isolation, concurrency (duplicate and simultaneous requests), database constraints and audit entries.
- **Browser tests** (Playwright) run a restaurant's first day end to end: register, approval, outlet, invitation, a waiter joining, branding upload, menu, guests joining a table and ordering, the waiter confirming live, closing the table, the counter's alerts, the kitchen display, calling a waiter and asking for the bill, the live floor view, suspension.
- **CI** (GitHub Actions) runs both on every pull request and on `main`.

## Documentation

| Document | What it covers |
|---|---|
| [Setup and deployment](docs/setup-and-deployment.md) | Local setup, tables and migrations, which SQL runs where, Cloudflare deployment |
| [Restaurant setup manual](docs/restaurant-setup-manual.md) | For owners: setting up step by step, every feature, what each role sees |
| [Design standards](DESIGN.md) | Principles, tokens and shared components of the screens |
| [UI/UX audit register](docs/ui-ux-audit.md) | What the December 2026 review found, fixed and left open |
| [Database](docs/database.md) | Changing the schema, migration rules, rollback strategy |
| [Architecture](docs/architecture.md) | Design, data model, security, roadmap |
| [Checklist](docs/checklist.md) | What is done: migrations, endpoints, screens, tests |
| [Decisions](docs/decisions.md) | Every technical decision and assumption, with dates |
| [Integrations](docs/integrations.md) | Zomato and Swiggy: what is possible, Super Admin and restaurant setup, the partner contract |
| [Customer journey](docs/end-to-end-customer-journey-and-workflow.md) | Dine-in, platform and manual orders, integration approval, cancellations and failures, step by step |
| [Roles and permissions](docs/roles-and-permissions.md) | Who may do what, how the server enforces it, tenant isolation results |
| [Test plan](docs/test-plan.md) | Test levels, mocked platform events, what is tested and what awaits credentials |

## Security notes

- Secrets (Turnstile secret, later payment and messaging keys) are Worker secrets, set with `wrangler secret put`; they are never in the repository or the console.
- A restaurant id or outlet id sent by the browser is never trusted: the restaurant comes from the signed-in session, and every outlet is checked against it.
- Payments (Phase 4) will only be marked paid from verified gateway webhooks, never from the browser.
