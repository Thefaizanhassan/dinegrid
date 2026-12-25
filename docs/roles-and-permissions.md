# Roles and permissions

What each person may do in DineGrid, and how the server enforces it. The matrix below is generated from `packages/shared/src/permissions.ts`; `apps/console/src/lib/role-matrix.test.ts` fails if they ever differ (D-219).

## Who is who

| Who | How they are identified | What they reach |
|---|---|---|
| **Super Admin** (`platformRole = super_admin`) | Staff sign-in session (`__Host-dg_session`) | The **Platform** pages and `/api/v1/platform/*`: restaurants (approve, suspend, reactivate, clear all data of a suspended one, D-230, and delete a restaurant or one of its outlets for good, D-250, D-251; no restaurant role can delete either), plans and each restaurant's own price and limits, plan requests, integration providers and connections, legal pages, platform activity (with each order's details, read only, D-225). Not a restaurant's day-to-day screens unless also a member of it |
| **Restaurant member** (one of the eight roles below) | Staff sign-in session; the restaurant comes from the session, never from the browser | `/api/v1/tenant/*`, limited by the role's permissions and, for outlet-limited members, by their outlets |
| **Guest at a table** | `__Host-dg_guest` cookie, given when they join a table from its QR code | The table's menu, their table's orders and bill, calling a waiter, asking for the bill; their own verified account (name, preferences, their own orders) |
| **Visitor** | Nobody | The home page, pricing, registration, sign-in, legal pages, and a table's public QR look-up |
| **Integration partner** | HMAC signature with the secret issued for one restaurant's connection | Only `POST` of orders and status for that one connection, and only while it is approved and connected |

## Restaurant roles

<!-- prettier-ignore-start -->
<!-- matrix:start -->
| Permission | Owner | Restaurant manager | Branch manager | Counter staff | Waiter | Kitchen manager | Kitchen staff | Accountant |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `subscription.manage` | ✓ | — | — | — | — | — | — | — |
| `subscription.view` | ✓ | ✓ | — | — | — | — | — | — |
| `tenant.profile.manage` | ✓ | ✓ | — | — | — | — | — | — |
| `branch.view` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `branch.manage` | ✓ | ✓ | — | — | — | — | — | — |
| `branch.settings.manage` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `staff.view` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `staff.manage` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `menu.manage` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `table.manage` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `order.confirm` | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — |
| `order.create` | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — |
| `order.serve` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `order.external.capture` | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| `integration.manage` | ✓ | ✓ | — | — | — | — | — | — |
| `table.assign` | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| `table.handover.own` | ✓ | ✓ | — | — | ✓ | — | — | — |
| `table.session.close` | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — |
| `assistance.handle` | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — |
| `kitchen.update` | ✓ | ✓ | ✓ | — | — | ✓ | ✓ | — |
| `billing.settings.manage` | ✓ | ✓ | — | — | — | — | — | — |
| `bill.manage` | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — |
| `bill.discount` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `payment.cash` | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| `payment.gateway.manage` | ✓ | — | — | — | — | — | — | — |
| `refund.approve` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `report.financial.view` | ✓ | ✓ | ✓ | — | — | — | — | ✓ |
| `audit.view` | ✓ | ✓ | — | — | — | — | — | — |
| `inventory.view` | ✓ | ✓ | ✓ | — | — | ✓ | — | ✓ |
| `inventory.manage` | ✓ | ✓ | ✓ | — | — | ✓ | — | — |
| `feedback.view` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `feedback.manage` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `customer.view` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `customer.manage` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `promotion.manage` | ✓ | ✓ | — | — | — | — | — | — |
| `report.operations.view` | ✓ | ✓ | ✓ | — | — | ✓ | — | — |
| `report.staff.view` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `expense.manage` | ✓ | ✓ | ✓ | — | — | — | — | ✓ |
<!-- matrix:end -->
<!-- prettier-ignore-end -->

- Owner only: `subscription.manage` (choose or move up a plan) and `payment.gateway.manage` (enter the restaurant's own payment keys).
- **Branch manager**, **counter**, **waiter**, **kitchen** and **accountant** members are usually limited to some outlets. For an outlet outside their scope the server answers 404, as if it did not exist (D-023).
- Waiters see and act on the tables they are given (`table.handover.own`); assistance calls go to the table's waiter, or to anyone with `assistance.handle` when the table has none.

## How the server enforces it

1. **The restaurant comes from the session only** (`middleware/tenant.ts`, D-007). Headers, query strings and bodies naming a restaurant are ignored; membership is re-checked on every request, so removing someone or suspending a restaurant takes effect at once.
2. **One permission check** (`middleware/permissions.ts`): `authorize(ctx, permission, { branchId })` throws 403 when the role lacks the permission and 404 when the outlet is outside the member's scope. Routes check permissions, never role names.
3. **Tenant-scoped data access** (`db/tenant.ts`): every restaurant-owned query goes through a `TenantDb` built for the verified restaurant, which adds the restaurant to every read and write. `scripts/check-tenant-scope.mjs` (run in `pnpm check` and CI) fails if a repository function does not take `tdb: TenantDb` first, unless the file is marked as platform-wide or user-owned with a reason.
4. **Ids from other restaurants look missing**: an id that belongs to another restaurant gives 404, never 403, so ids cannot be probed.
5. **Guests** reach only the table and dining session their cookie belongs to; a verified customer reads only their own account and orders (another guest's order: 404).
6. **The console hides what a role cannot do**, but that is convenience only: every rule above is on the server.

## Tenant isolation: tests and results

Run on 2026-12-18 with `pnpm check` (all passed).

| What is checked | Where | Result |
|---|---|---|
| A sweep: the owner of restaurant B (every permission in B) tries 22 reads and 11 writes on restaurant A's outlet, floors, tables, menu item, order, dining session and bill (including confirm, cancel, archive, close, record a payment, refund) | `apps/api/src/modules/tenancy/isolation.test.ts` | All 33 answered **404**; A's order, menu item, outlet and bill were unchanged; B's own lists held nothing of A's |
| The restaurant is taken from the session; ids in headers, query or body are ignored; two restaurants each see only their own context; disabled memberships and suspended restaurants are refused at once | `apps/api/src/modules/tenancy/tenancy.test.ts` | Passed |
| Per-module cross-restaurant checks (outlets, members, tables, assignments, menu, orders, platform orders, billing, refunds, gateway keys, integrations, staff, plan overrides, realtime channels, public QR look-ups) | the `*.test.ts` file of each module under `apps/api/src/modules/` | Passed |
| Each permission is granted to exactly the expected roles | `packages/shared/src/permissions.test.ts` | Passed |
| The documented matrix equals the code | `apps/console/src/lib/role-matrix.test.ts` | Passed |
| Repositories are tenant-scoped (structural) | `apps/api/scripts/check-tenant-scope.mjs` | Passed |
| Live updates reach only the restaurant, outlet and table they belong to | `apps/api/src/modules/realtime/realtime.test.ts` | Passed |
| A customer opens only their own account and orders | `apps/api/src/modules/customers/accounts.test.ts` | Passed |
| Browser walk-through: a waiter sees only what a waiter may see; a suspended restaurant is locked until reactivated | `apps/console/e2e/journey.spec.ts` | Passed |
