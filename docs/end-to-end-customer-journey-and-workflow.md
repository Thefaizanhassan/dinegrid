# End-to-end customer journey and workflow

How an order moves through DineGrid, from the guest's phone or a food ordering platform to
the kitchen, the bill and the closed table. Each step names the screen, the API call and the
test that covers it. Status words are the ones the product uses.

Labels used below:

- **Tested**: built and covered by automated tests (unit, API on the Workers runtime, or
  Playwright in a real browser).
- **Awaiting credentials**: built and tested against a stand-in; it needs a third party's
  account, keys or approval before it can run for real.
- **Manual**: done by a person in the product, by design.

Related: [roles-and-permissions.md](roles-and-permissions.md) (who may do what),
[integrations.md](integrations.md) (Zomato and Swiggy), [test-plan.md](test-plan.md).

---

## Scenario 1 — Dine-in guest, from the QR code to the closed table

| # | Who | What happens | Where | Status |
|---|---|---|---|---|
| 1 | Guest | Scans the table's QR code. It holds a long random token, never a restaurant or outlet id | `/t/<token>` → guest app `/g/` | Tested |
| 2 | Server | Resolves the token to its restaurant, outlet and table. An archived table, outlet or inactive restaurant is refused | `GET /api/v1/public/tables/:token` | Tested |
| 3 | Guest | Sees the restaurant's menu in its chosen design: categories, photos, veg/egg/non-veg marks, prices, sold-out dishes | `GET /api/v1/public/tables/:token/menu` | Tested |
| 4 | Guest | Joins the table with a name. The server sets an `HttpOnly` `__Host-dg_guest` cookie; the restaurant and table come from that, never from the browser. Where the outlet has an ordering area, the phone's location is checked here and at each order (D-249) | `POST /api/v1/guest/session` | Tested |
| 5 | Guest | Adds dishes, picks add-ons, writes a note. The basket shows the total | Guest app, Menu tab | Tested |
| 6 | Guest | Places the order. It carries an `Idempotency-Key` and the total the guest saw; the server prices it again and answers 409 with the new total if it differs | `POST /api/v1/guest/orders` | Tested |
| 7 | Server | Stores the order as **placed** and tells the counter and the table live (Durable Objects) | Outbox → realtime | Tested |
| 8 | Counter | Sees it on **Orders** / **Counter** with a sound, and **Confirms** it. Outlets can confirm automatically | `POST /api/v1/tenant/orders/:id/confirm` | Tested |
| 9 | Server | Splits the confirmed order into kitchen items, routed to stations (grill, bar…) | Kitchen items | Tested |
| 10 | Kitchen | Moves each item **queued → preparing → ready** on the kitchen screen | `POST /api/v1/tenant/kitchen/items/move` | Tested |
| 11 | Waiter | Sees ready items on **My tables** and marks them **served** | Same endpoint | Tested |
| 12 | Guest | The Orders tab follows every step live: placed, confirmed, in the kitchen, ready, served | Guest app, Orders tab | Tested |
| 13 | Guest | While the order is on its way, may play one of eight mini games. They run in the browser only and keep the order status at the top | Guest app, "Play a game" | Tested |
| 14 | Guest | May **Call waiter**; staff **acknowledge** and **resolve** it; the guest can take it back | `POST /api/v1/guest/assistance`, `/tenant/assistance/:id/…` | Tested |
| 15 | Guest | May order again; each order goes through steps 6–12 | — | Tested |
| 16 | Guest | Asks for the bill. The floor shows the table as **bill requested** | `POST /api/v1/guest/assistance` (`bill`) | Tested |
| 17 | Counter | Issues the bill: GST per dish, service charge (removable), discount with a reason (needs `bill.discount`), round-off, and the next gapless invoice number. The staff send the line count and total they saw; any change → 409 | `POST /api/v1/tenant/dining-sessions/:id/bills` | Tested |
| 18 | Counter | Records payment: cash (with change), card, UPI, several payers, part payments | `POST /api/v1/tenant/bills/:id/payments` | Tested |
| 19 | Guest | Or pays online with the restaurant's own Razorpay account. The browser's "paid" message is never trusted: the server checks the signature and asks Razorpay, and Razorpay's signed webhook also settles it | `POST /api/v1/guest/bills/:id/online-payments`, `/online-payments/:id/confirm`, `POST /api/v1/webhooks/razorpay/:token` | Awaiting credentials (tested with a stand-in) |
| 20 | Counter | Prints the receipt or the bill (browser print layout) | Bill page → Print | Tested |
| 21 | Counter | Closes the table once the bill is paid. The floor shows **closed**, then **free** after 5 minutes | `POST /api/v1/tenant/dining-sessions/:id/close` | Tested |
| 22 | Guest | Optional: verifies a phone number to keep past orders and the veg-only setting. Needs an SMS provider; off until one is set up | `POST /api/v1/guest/session/phone/code`, `/verify` | Awaiting credentials (tested with a stand-in sender) |

Staff can also take the order at the table for a guest without a phone
(`POST /api/v1/tenant/tables/:tableId/orders`); it is confirmed at once and joins the same
flow from step 9.

**Covered by:** `apps/console/e2e/journey.spec.ts` (the whole flow in a real browser with two
users), `apps/api/src/modules/{guest,orders,kitchen,assistance,billing,gateway,dining}`
tests, `apps/guest/src/tracking.test.ts`, `apps/guest/src/games/games.test.ts`.

---

## Scenario 2 — Zomato or Swiggy order, received automatically

Zomato and Swiggy do not publish an open order API. Restaurants receive their orders in a POS
through an **authorised integration partner** (for example UrbanPiper, Petpooja or LimeTray).
DineGrid offers that partner a signed webhook. It does not scrape partner dashboards, call
private endpoints or log in with a restaurant's platform password.

| # | Who | What happens | Status |
|---|---|---|---|
| 1 | Super Admin | Turns the provider (Zomato or Swiggy) on for the platform | Tested |
| 2 | Owner / restaurant manager | On **Settings → Integrations** asks for a connection for an outlet: store id, partner name, note | Tested |
| 3 | Super Admin | Approves (or turns down with a reason) | Tested |
| 4 | Owner | Presses **Connect**: gets the order address and a signing secret, shown once, stored encrypted | Tested |
| 5 | Owner | Gives both to the partner, who must agree to send orders to DineGrid | Awaiting partner |
| 6 | Partner | `POST /api/v1/webhooks/orders/<token>` with an HMAC-SHA256 signature, a timestamp and a delivery id | Tested with signed test deliveries |
| 7 | Server | Checks signature, time, connection, provider, restaurant and subscription; checks the amounts add up; stores the order as **placed** with source, fulfilment, customer, payment status | Tested |
| 8 | Server | A repeated delivery or the same platform order id is answered 200 and stored once | Tested |
| 9 | Counter | Sees it on **Orders** with the platform badge and confirms or turns it down; then kitchen steps as in Scenario 1 | Tested |
| 10 | Server | If the restaurant gave a status address, reports **accepted**, **rejected** or **cancelled**, signed, with retries (2, 4, 8 … 60 min, 6 tries) | Tested with a stand-in partner |
| 11 | Owner | Matches platform dishes that are not on the menu to menu dishes; later orders use the match | Tested |

**Manual alternative.** Until a partner is connected, or whenever a connection is suspended,
the counter types the order in (**Record platform order**, Scenario 3). Both routes end in the
same order list and kitchen.

**Covered by:** `apps/api/src/modules/integrations/integrations.test.ts`,
`packages/shared/src/integrations.test.ts`, and the e2e test "staff type in a Swiggy order…".

---

## Scenario 3 — Staff type in an order from a platform or the phone

| # | Who | What happens | Status |
|---|---|---|---|
| 1 | Counter / manager | **Orders → Record platform order**: source (Zomato, Swiggy, or *Other* with its name, e.g. a phone order), fulfilment (delivery, takeaway), platform order id, customer, dishes from the menu or typed in with a food type, charges, payment status | Tested |
| 2 | Server | Checks the amounts add up; refuses the same platform order id twice for the same source (409 with the existing order's number); confirms it and sends it to the kitchen | Tested |
| 3 | Kitchen | Prepares it; the kitchen screen shows the source and the customer | Tested |
| 4 | Counter | Updates the payment status, or **cancels** it with a reason (once); a cancelled order leaves the kitchen screen | Tested |
| 5 | Owner | The dashboard counts orders by source | Tested |

`POST /api/v1/tenant/orders/platform`, `PATCH /api/v1/tenant/orders/:id/platform-payment`,
`POST /api/v1/tenant/orders/:id/cancel`. Waiters, kitchen staff and accountants cannot record
them (403). **Covered by:** `apps/api/src/modules/orders/platform-orders.test.ts`, e2e.

---

## Scenario 4 — Super Admin enables an integration for a restaurant

1. **Platform → Integrations**: turn the provider on. While it is off, restaurants cannot ask
   and every delivery is refused 403 (enforced by the API, not only hidden).
2. **Requests**: each shows the restaurant, outlet, partner, store id and note. **Approve**, or
   **Turn down** with a reason the restaurant sees.
3. The restaurant connects (Scenario 2, step 4).
4. Afterwards: **Suspend** with a reason (deliveries refused, secret kept), **Resume**, or
   **Revoke** (secret thrown away; the restaurant must ask again).
5. Each connection shows orders received, repeats ignored, refused deliveries, failed status
   reports, last order, last problem and its history. Every decision is in the activity log.

Only a Super Admin can do this (`/api/v1/platform/integration*`); a restaurant owner gets 403.
**Status:** Tested (API and e2e).

---

## Scenario 5 — Cancellations and failures

| Case | What DineGrid does | Status |
|---|---|---|
| Staff turn down a guest order | **Rejected** with a reason the guest sees; nothing reaches the kitchen | Tested |
| Guest presses "Place order" twice, or the network repeats it | Same `Idempotency-Key` → the same order, header `Idempotent-Replayed: true`; the key reused for a different order → 409 | Tested |
| Prices changed while the basket was open | 409 with the new total; the guest confirms again | Tested |
| Dish sold out or archived meanwhile | 422; the guest sees which | Tested |
| Platform cancels an order (`order.cancelled`) | **Cancelled**; leaves the kitchen screen; not reported back | Tested |
| Restaurant cancels a platform order | **Cancelled** with a reason; reported to the partner when a status address is set | Tested |
| A table's own order sent to "cancel" | 409: only platform orders are cancelled; dine-in orders are turned down, or refunded and credited after billing | Tested |
| Forged, stale or unsigned partner delivery | 401, not stored as an order | Tested |
| Delivery to a suspended, revoked or provider-off connection | 403 | Tested |
| Platform amounts that do not add up | 422 with the fields | Tested |
| Restaurant subscription ended | 402 to the partner; staff screens say so | Tested |
| Partner status address down | Retried 6 times with growing waits, then shown as failed on the connection | Tested with a stand-in |
| Guest says "I paid" online but the payment did not go through | The bill stays unpaid until the server sees the payment at Razorpay | Tested with a stand-in |
| Bill changed between view and issue | 409; the counter reloads | Tested |
| Paid too much, wrong dish, or guest complaint after paying | **Refund** (cash, card, UPI, or online through Razorpay) up to what was paid, with a reason; **credit note** with its own number; failed online refunds can be retried | Tested (online refunds with a stand-in) |
| Two staff act on the same order at once | The second gets 409; the screen reloads | Tested |
| Staff of another restaurant use this restaurant's ids | 404 on every read and write; nothing changes (see roles-and-permissions.md) | Tested |
