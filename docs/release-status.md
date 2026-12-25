# DineGrid — Product Readiness & Release Status
 
*As of 24 December 2026, after Phase 6 (customers, loyalty, coupons, reviews). This file is updated when a task lands. It never marks something done that is not built and tested.*
 
---
 
## Contents
 
- [1. Summary](#1-summary)
- [2. Status categories](#2-status-categories)
- [3. Live — built and tested](#3-live--built-and-tested)
- [4. Configured — needs credentials or a provider](#4-configured--needs-credentials-or-a-provider)
- [5. Blocked — waiting on an outside party or a decision](#5-blocked--waiting-on-an-outside-party-or-a-decision)
- [6. In progress](#6-in-progress)
- [7. Planned](#7-planned)
- [8. Known gaps and caveats](#8-known-gaps-and-caveats)
- [9. Release readiness checklist](#9-release-readiness-checklist)
- [10. How status is verified](#10-how-status-is-verified)
 
---
 
## 1. Summary
 
### Phase status
 
| Phase | Scope | Status |
|---|---|---|
| 0 | Analysis and architecture | Done |
| 1 | SaaS foundation: restaurants, users, roles, outlets, plans, branding, Super Admin | Done |
| 2 | Tables, QR codes, waiters, menu, guest ordering | Done |
| 3 | Real-time operations: live updates, counter, kitchen display, waiter screen, floor | Done |
| 4 | Billing and payments: POS, bills with GST, invoices, payments, refunds, receipts | Done |
| 5 | Inventory, recipes, procurement, food cost | Done (5.1–5.6) |
| 6 | Customers / CRM, loyalty, coupons, reviews | Done (6.1–6.4); sending campaigns waits for a message provider |
| 7 | Analytics, staff performance; takeaway, delivery, reservations | Analytics and staff performance done (7.1–7.3); the rest planned |
| 8 | Production hardening, load tests, monitoring, backups | Planned |
 
### Deployment

Production runs at dinegrid.in and is deployed by the CI workflow from `main` once its checks pass. Every change is first verified locally and in CI:

- unit and integration tests in the Workers runtime;
- Playwright end-to-end tests against `wrangler dev`.
 
Test count: 1315 unit/integration tests and 46 end-to-end journeys.
 
---
 
## 2. Status categories
 
| Status | Meaning |
|---|---|
| **Live** | Built, tested, and works with no outside setup beyond deployment |
| **Configured** | Built and tested, but works only once credentials or a provider are supplied. Off by default, and says so on screen |
| **Blocked** | Cannot be finished until an outside party or decision unblocks it |
| **In progress** | The current phase; some tasks done, the rest scheduled |
| **Planned** | Agreed scope for a later phase; nothing built |
 
---
 
## 3. Live — built and tested
 
| Area | What works |
|---|---|
| Public site | Home page with the 3D floor, before-and-after of a service, a billing example, answers to common questions, pricing from the live price list, legal and information pages |
| Accounts | Sign-up with a 14-day trial on a chosen plan, sign-in, sessions, password change, several restaurants per login |
| Restaurant setup | Outlets with GSTIN validation, staff invitations (link), 8 roles with outlet scope, branding, subscription page, activity log, dashboard |
| Tables and QR | Floors, tables, QR codes, QR studio and printing, regenerate codes |
| Menu | Categories, items, sizes, add-ons, photos, availability per outlet, 4 guest templates with a studio |
| Guest app | Menu, join a table with several guests, order, live tracking, call a waiter, ask for the bill, see the bill, mini games |
| Operations | Live staff screens, counter confirmation (or automatic), kitchen stations and display, waiter *My tables*, assignments and handover, staff on duty, notifications in the app, floor view |
| Orders from platforms | Typed in by staff with source and fulfilment; duplicates refused |
| Billing | GST settings, service charge, discounts, gapless invoice numbers per outlet and year, cash / card / UPI, split and partial payments, refunds and credit notes, A4 and 80 mm printing |
| Inventory (Professional, Enterprise) | Ingredients and recipes with portion cost; stock per outlet with a ledger, used by confirmed orders by itself; counts, wastage, adjustments, low-stock list; suppliers and purchase orders received in parts with weighted-average cost; food cost report (5.1–5.6) |
| Operator | Restaurant approval and suspension, plans and prices, per-restaurant pricing and limits, integrations switches and approvals, insights, legal pages, password reset links, the owner's mobile number, order details in the activity log |
| Owner requests, Phase 1 (D-225) | Mobile number required at sign-up; a waiter for every order staff take; *Show order* in activity logs; copy buttons that work or say why not |
| Owner requests, Phases 2–4 (D-226 to D-228) | No table closes while an order waits or is not on an issued bill (*Prepare bill* prompt); email verification with an owner's account frozen until verified, *Forgot password?*, invitations by name and mobile with optional email, *Copy link* and *Send WhatsApp*; review links and guest feedback after the bill, turned on or off per restaurant. Real sending of email needs the setup in section 4 |
| Owner requests of 25 December, Phase 1 (D-244 to D-246) | The failed deployment's fault fixed (an older read no longer undoes newer state); staff set a password from the invitation link and start working without verifying an email, owners still verify; menu categories arranged by dragging |
| Owner requests of 25 December, Phase 2 (D-247, D-248) | Customer name and mobile number while taking an order, the same for counter and waiters, with known numbers recognised; the customer on the bill and in print; previous bills by day, number, table and customer; a UPI code for the exact amount due on every unpaid bill, switched per outlet |
| Owner requests of 25 December, Phase 3 (D-249) | Outlet settings: UPI code and location-based ordering on or off for each outlet; the outlet's position and an allowed distance; phones too far away can neither join a table nor order. Not yet tried on a real phone at a real outlet |
| Deleting (D-250, D-251) | The Super Admin deletes a restaurant account, or one outlet, with all its data, after typing its address name or code. Tested on a full restaurant locally; not yet used on production data |
| Owner requests, Phases 5–7 (D-229 to D-231) | Floor in 3D with chairs by seat count and tables to arrange; the Super Admin clears all data of a suspended restaurant; the restaurant setup manual |
 
---
 
## 4. Configured — needs credentials or a provider
 
Each of these is built and tested with a stand-in. Each stays off and says so until its credentials exist. **None is configured today.**
 
| Capability | What is needed | Who supplies it | What happens without it |
|---|---|---|---|
| Cloudflare deployment | A Cloudflare account on Workers Paid; D1 database, R2 bucket, domain | Owner | Nothing is public |
| Sign-up protection (Turnstile) | Site key (build time) and secret (Worker secret) for the production hostname | Owner | Sign-up answers 503 outside local and test |
| Online payments (Razorpay), Professional and Enterprise | Server secret `PAYMENT_CREDENTIALS_KEY`, and each restaurant's own Razorpay keys on *Online payments* | Owner (server); each restaurant (keys) | The *Pay online* button is not shown. Cash, card and UPI recorded by staff still work. Not yet tried against Razorpay test mode |
| Guest phone verification (OTP) | An SMS provider, its Worker secret, and a TRAI DLT-registered sender and template | Owner | Phone verification is off outside local development; guests order without it |
| Email (verification, password reset, invitations) | The sending domain onboarded to Cloudflare Email Service; `EMAIL_FROM` and `APP_BASE_URL` set (setup guide E.7) | Owner | The deploy with the `send_email` binding may fail; locally no email is sent and links are shown on screen. New accounts cannot be verified without it, so they stay limited to their Account page |
| Super Admin account in a deployed environment | `create-super-admin --remote` after `wrangler login` | Owner | No operator access |
 
---
 
## 5. Blocked — waiting on an outside party or a decision
 
| Item | Blocked by | Notes |
|---|---|---|
| Automatic Zomato / Swiggy order intake | An authorised integration partner and its credentials | Neither platform publishes an open order API. DineGrid does not scrape partner dashboards or automate logins. The intake (signed webhook, approvals, mapping, status reports) is built and tested with signed test deliveries |
| Invitation and password-reset emails | Choice of an email provider | Links are shown to the inviter or operator, who passes them on |
| WhatsApp notifications and receipts | Choice of a WhatsApp provider | Listed on Professional and Enterprise as *coming later* |
| Real plan prices and limits | Owner's figures | Seeded values (Starter ₹999/mo, Professional ₹2,499/mo, Enterprise ₹5,999/mo) are placeholders, flagged as such |
| GST treatment of menu prices | Owner's decision | Built as *added on top* (D-125); one constant switches it |
| Invoice number format | Owner's confirmation | Built as `BLR01/123` because GST allows 16 characters |
| Registration approval | Owner's decision | Currently a restaurant is active as soon as it signs up |
| Trial, grace period, default plan | Owner's confirmation | Assumed 14 days, 7 days, Starter |
 
---
 
## 6. In progress
 
Phase 7: analytics and staff performance are complete (D-240 to D-243, migration 0040). Takeaway and delivery, and reservations, start when the owner says so.

Left out of Phase 6 because it needs a provider: sending campaigns to customers who agreed, and a code to the customer's phone before their points are used. Quizzes and promotional games beyond the existing mini games are not built.

Left out of Phase 5 on purpose: low-stock alerts by email or WhatsApp, sending orders to suppliers, supplier bills and payments, transfers between outlets as one step (use an adjustment at each).

---

## 7. Planned
 
| Phase | Scope |
|---|---|
| 7 | Takeaway tickets and delivery, reservations |
| 8 | Hardening: load tests, monitoring and alerts, scheduled exports to R2 with tested restores, two-factor sign-in for the operator |
 
Also planned, without a phase yet:
 
- self-serve subscription checkout;
- receipts by email or WhatsApp;
- offline ordering (DineGrid is online-only by decision D-017).
 
---
 
## 8. Known gaps and caveats
 
These are said plainly so that no one promises them by mistake:
 
- **Plan features enforced on the server:** `inventory` and `online_payments` (Professional and Enterprise, D-224).
  - `qr_ordering`, `waiter_app` and `kitchen_display` are on every plan, so they need no check.
  - Plan **limits** (outlets, staff, tables, monthly orders, storage) are enforced.
  - The features listed as *coming later* (WhatsApp, API access, custom domain, priority support) are not built.
- **Stock does not yet move when orders are confirmed** (5.3).
- **Notifications reach staff only inside the console.** There is no push, SMS or email.
- **Online payments have not been run against Razorpay's own test mode.** Only a stand-in that follows Razorpay's documented API has been used.
- **The Workers PBKDF2 iteration cap is not verified on a deployed Worker** (D-030).
- **Legal pages carry starting texts** that need review by a lawyer before launch.
- **No production monitoring, backups schedule or load test yet** (Phase 8). D1 Time Travel gives 30-day recovery on the paid plan.
 
---
 
## 9. Release readiness checklist
 
Before the first real restaurant goes live:
 
- [ ] Cloudflare account, D1, R2, domain; deploy and run migrations (setup guide parts B and C)
- [ ] Turnstile keys for the production hostname
- [ ] `PAYMENT_CREDENTIALS_KEY` set; a test bill paid through Razorpay test mode end to end
- [ ] Real plan prices and limits entered by the operator
- [ ] Legal pages reviewed and company details filled in
- [ ] GST treatment, invoice format and registration approval confirmed
- [ ] SMS provider and DLT template, if phone verification is wanted at launch
- [ ] Sending domain onboarded to Cloudflare Email Service; a verification email received and its link used (setup guide E.7)
- [ ] Operator account created with `--remote`; first restaurant set up from the demo checklist ([local-demo.md](local-demo.md))

---

## 10. How status is verified
 
Every change runs `pnpm check`:
 
- file-name case guard;
- typecheck, lint and format;
- schema drift and tenant-scope guard;
- unit and integration tests in the Workers runtime.

It also runs the Playwright journeys. A feature is marked done in [checklist.md](checklist.md) only with its tests listed there.