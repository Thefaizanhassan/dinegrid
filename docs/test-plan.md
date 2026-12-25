# Test plan

What is tested, how, and what still needs a real third party. The full list of test files is
in [checklist.md](checklist.md) → *Tests*; the order flow they cover is in
[end-to-end-customer-journey-and-workflow.md](end-to-end-customer-journey-and-workflow.md).

No test uses real customer data or real money: names, phones and order ids are made up
(`Test Customer`, `+91 90000 00000`), and payment gateways and partners are stand-ins.

## Levels

| Level | Tool | Runs on | What it proves |
|---|---|---|---|
| Unit | Vitest | Node | Pure rules: pricing, bills and GST, rounding, permissions, plan prices and limits, legal placeholders, the eight games |
| API / integration | Vitest + `@cloudflare/vitest-plugin` | The Workers runtime with D1, R2 and Durable Objects (Miniflare) | Every endpoint with real SQL: validation, roles (403), tenant isolation (404), idempotency, audit rows, outbox events, migrations keeping data |
| Console / guest logic | Vitest | Node | Screen helpers: navigation per role, order tracking steps, markdown, money input |
| End to end | Playwright (Chromium) | `wrangler dev` with the built console and guest app | Real users in real browsers: register, set up, scan, order, kitchen, waiter, bill, pay, close; platform orders and integrations; plan changes; games; legal pages |
| Static | TypeScript strict, ESLint, Prettier, `check-migrations`, `check-tenant-scope` | CI | Types, no unscoped tenant queries, schema matches migrations |

Run everything with `pnpm check` (static + unit + API) and `pnpm --filter console e2e`. CI
runs both on every push (`.github/workflows/ci.yml`).

## Mocked platform events

The partner webhook is tested by signing real HTTP requests with the connection's secret, the
same way a partner would (`integrations.test.ts`, e2e): new orders, the same delivery twice,
the same order with a new delivery id, a platform cancellation, forged and stale signatures,
wrong shapes, amounts that do not add up, suspended, revoked and provider-off connections, a
rotated secret. Status reports go to a stand-in partner that answers 503 then 200, to test
retries and signing. Razorpay is replaced by a stand-in that answers its order, payment and
refund calls; its webhook is signed with a test secret.

## Tenant isolation

`apps/api/src/modules/tenancy/isolation.test.ts`: restaurant B's owner tries 22 reads and 11
writes with restaurant A's ids (outlet, table, dish, order, sitting, bill, payment, members,
integrations…). Every answer is 404, and A's data is unchanged. Results are in
[roles-and-permissions.md](roles-and-permissions.md). Most module tests also check another
restaurant's ids → 404.

## Status of each feature

| Feature | Status |
|---|---|
| Restaurant sign-up, plans, trial, subscription, outlet and staff limits, price and limit overrides, plan upgrades | Implemented and tested |
| Outlets, tables, QR codes and designs, menu with photos and add-ons, staff and roles, waiter assignments | Implemented and tested |
| Guest join, menu, basket, orders, live tracking, call waiter, ask for the bill, account and veg only | Implemented and tested |
| Counter, auto-confirm, kitchen stations and screen, waiter view, floor | Implemented and tested |
| Bills, GST, service charge, discounts, invoice numbers, cash / card / UPI, split, refunds, credit notes, receipts | Implemented and tested |
| Unified orders: table QR, staff, Zomato, Swiggy, Other; manual platform capture | Implemented and tested |
| Zomato / Swiggy automatic intake through an authorised partner, approvals, mapping, status reports | Implemented and tested with signed test deliveries; **awaiting a partner agreement and its credentials** |
| Online payment through the restaurant's own Razorpay keys, online refunds | Implemented and tested with a stand-in; **awaiting each restaurant's Razorpay keys** (test mode not yet tried) |
| Phone verification by OTP | Implemented and tested with a stand-in sender; **awaiting an SMS provider and DLT template** |
| Mini games | Implemented and tested (logic unit tests; one game played in e2e; the other seven checked by hand) |
| Legal pages | Implemented and tested; **texts need a lawyer's review and the company's details** |
| Collecting the subscription fee from restaurants | **Manual**: the Super Admin marks the period; no billing gateway for DineGrid itself |
| Approving integration requests | **Manual** by design (Super Admin) |
| Printing | Browser print; no direct thermal-printer driver |
| Inventory, recipes, stock use, counts, purchase orders, food cost (Phase 5) | Implemented and tested, including simultaneous confirmations and deliveries. Not yet used by a real kitchen: check the first week's counts against the shelves |
| Sales, profit, operations and staff reports, running costs, attendance (Phase 7) | Implemented and tested against worked figures. Not yet used with a real month of trading: compare the first month with your own books |
| Customers, loyalty points, coupons, feedback follow-up (Phase 6) | Implemented and tested, including the same points or last coupon use at two tables at once, and refunds. **Sending offers is not built** (no message provider) |

## What a person should check before going live

1. Razorpay test mode with a real test key pair: pay, fail, refund, webhook.
2. An SMS provider's test route: OTP delivery and rate limits.
3. With the chosen partner's sandbox: a signed order, a cancellation, a status report.
4. Each game once on a phone (touch and sound).
5. Printing on the restaurant's printer.
