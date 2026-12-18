# Order aggregator integrations (Zomato, Swiggy)

Decisions D-215 (platform orders, manual capture) and D-216 (integrations). This guide is for
the DineGrid team, restaurant owners and the integration partner who sends orders.

## 1. What is and is not possible

Zomato and Swiggy do **not** publish an open API for restaurant orders. Restaurants receive
their orders in a POS through an **authorised integration partner**: a POS or aggregator
partner such as UrbanPiper, Petpooja or LimeTray, which the platforms work with. DineGrid does
not have such a partnership today. So:

| Way an order reaches DineGrid | Status |
|---|---|
| Staff type it in (**Record platform order**) | Built and tested. Works today with no credentials |
| An authorised partner (or the restaurant's own middleware) posts it to DineGrid's signed webhook | Built and tested with signed test deliveries. **Not live** until a partner agrees to send to it |
| DineGrid talks to Zomato or Swiggy directly | Not built. Needs a direct agreement with the platform, which DineGrid does not have |

DineGrid never scrapes partner dashboards, never uses undocumented endpoints and never logs in
with a restaurant's Zomato or Swiggy password.

## 2. How it fits together

```
Zomato / Swiggy ──► authorised partner ──► POST /api/v1/webhooks/orders/<token>  (signed)
                                                 │
                                                 ▼
                          DineGrid: signature, replay window, connection approved,
                          provider on, restaurant active, subscription usable,
                          shape and totals checked ──► order "placed" (source zomato/swiggy)
                                                 │
                           staff accept / turn down on Orders or Counter
                                                 │
                     kitchen (once) ◄────────────┴──► status report queued
                                                          │ scheduled sweep, signed, retried
                                                          ▼
                                                 partner's callback address (optional)
```

* Platform orders have a **source** (`zomato`, `swiggy`, `other`) and a **fulfilment**
  (`delivery`, `takeaway` shown as Pickup, `dine_in`), separate from each other.
* The platform's amounts are stored as sent. DineGrid checks that dishes + tax + packaging +
  delivery − discount = total and refuses the order if not; it never recalculates them and
  never takes payment for them.
* One platform order is recorded once per restaurant: a database unique index on
  (restaurant, source, platform name, platform order id). The partner sending it twice, a
  retry of the same delivery, or staff also typing it in all give back the order already
  recorded.
* An order from a partner arrives **placed**: staff accept it (it then goes to the kitchen
  once) or turn it down, exactly like a phone order.

## 3. Super Admin workflow

**Platform → Integrations** (`/admin/integrations`):

1. **Providers.** Turn Zomato or Swiggy on or off for every restaurant. Off: restaurants
   cannot ask for a connection and deliveries to existing connections are refused (403).
2. **Requests.** Each restaurant's request shows the outlet, the partner, the store id and
   its note. **Approve**, or **Turn down** with a reason.
3. **Later.** **Suspend** (with a reason; deliveries refused, the secret kept) and **Resume**,
   or **Revoke** (the secret is thrown away; the restaurant must ask again).
4. Each connection shows its use (orders, repeats ignored, refused deliveries, failed status
   reports), last order, last message, last problem, recent deliveries with their errors and
   its history. Every decision is in the activity log.

All of this is enforced by the API (`/api/v1/platform/integration*`, Super Admin only), not
just hidden in the screen.

## 4. Restaurant setup

**Settings → Integrations** (`/integrations`; owner and restaurant manager:
`integration.manage`). Choose the outlet.

1. On the Zomato or Swiggy card, enter the outlet's **store id** (as the partner names it)
   and the **integration partner**, and press **Ask for this connection**.
2. Wait for DineGrid support to approve it. Until then, and whenever a connection is
   suspended, type orders in with **Record platform order**.
3. Once approved, press **Connect**. DineGrid shows the **order address** and the **signing
   secret**. The secret is shown **once**: give both to your partner straight away. It is
   stored encrypted and shown afterwards only as its last 4 characters.
4. Optional: a **status report address** (https) at your partner, where DineGrid reports
   accepted, turned-down and cancelled orders.
5. **Make a new secret** if it may have leaked (the old one stops working at once);
   **Disconnect** to stop receiving orders.
6. **Platform dishes and your menu**: dishes the partner sent that are not matched to your
   menu are listed; match each to your dish so later orders show it. Orders already received
   keep what they had, and nothing is repriced.

The server needs its `PAYMENT_CREDENTIALS_KEY` secret (setup guide) to store connection
secrets; without it, **Connect** answers 503 and the page says so.

## 5. Contract for the partner

**Address:** `POST https://<your DineGrid host>/api/v1/webhooks/orders/<token>` (shown to the
restaurant). Body: JSON, at most 128 KB.

**Headers**

| Header | Value |
|---|---|
| `Content-Type` | `application/json` |
| `X-DineGrid-Timestamp` | Unix time in seconds. Refused if more than 300 seconds from DineGrid's clock |
| `X-DineGrid-Delivery` | Your unique id for this message: 1–64 of `A-Z a-z 0-9 _ . : -`. Retries of the same message reuse it |
| `X-DineGrid-Signature` | `v1=` + lower-case hex HMAC-SHA256 of `<timestamp>.<raw body>` with the signing secret |

**New order**

```json
{
  "event": "order.created",
  "order": {
    "externalOrderId": "ZM-7842913015",
    "fulfilment": "delivery",
    "customerName": "Test Customer",
    "customerPhone": "+91 90000 00000",
    "lines": [
      { "platformItemRef": "zm-item-77", "name": "Paneer Tikka (Full)", "foodType": "veg",
        "quantity": 2, "unitPriceMinor": 38000,
        "modifiers": [{ "name": "Extra cheese", "priceMinor": 3000 }], "note": "Less spicy" }
    ],
    "taxMinor": 4100,
    "packagingChargeMinor": 2000,
    "deliveryChargeMinor": 0,
    "discountMinor": 0,
    "totalMinor": 88100,
    "paymentStatus": "paid_online",
    "paymentMethod": "UPI",
    "note": "Ring the bell"
  }
}
```

Amounts are integer paise. `foodType` (`veg`, `egg`, `non_veg`) is required for a dish not
matched to the menu. `paymentStatus` is one of `paid_online`, `cash_on_delivery`,
`pay_at_pickup`, `paid_at_pickup`, `unknown`. The full schema is
`platformOrderBodySchema` in `packages/shared/src/channels.ts`.

**Cancelled on the platform**

```json
{ "event": "order.cancelled", "externalOrderId": "ZM-7842913015", "reason": "Customer cancelled" }
```

**Answers**

| Status | Meaning | Retry? |
|---|---|---|
| 201 | Accepted: `{ outcome: "accepted", orderId, number }` | No |
| 200 | Already handled (same delivery id, or the same order): `outcome` `accepted` or `duplicate` | No |
| 400 | Not JSON, or a bad delivery id | Fix it |
| 401 | Missing or stale timestamp, or a bad signature | Fix it |
| 402 | The restaurant's subscription has ended | Later |
| 403 | Not connected, suspended, revoked, provider off or restaurant inactive | No |
| 404 | Unknown address; or an `order.cancelled` for an order DineGrid does not have | No |
| 409 | Conflict | No |
| 422 | Wrong shape, or amounts that do not add up (`details.fields` says which) | Fix it |
| 5xx | DineGrid could not store it | Yes, with the same delivery id |

Every signed delivery is recorded with its outcome and body (cut to 16 KB). Unsigned requests
are not recorded, only logged.

**Status reports to the partner** (when the restaurant sets an address): DineGrid `POST`s

```json
{ "event": "order.status", "externalOrderId": "ZM-7842913015", "status": "accepted", "reason": null, "at": 1765958400000 }
```

with the same three headers, signed with the same secret (`X-DineGrid-Delivery` is the
report's id). `status` is `accepted`, `rejected` or `cancelled` (cancelled by the restaurant;
cancellations that came from the platform are not reported back). Any 2xx answer counts as
received. Otherwise DineGrid retries with growing waits (2, 4, 8 … up to 60 minutes) up to 6
times, then shows the failure on the connection. Whether the platform acts on the report is
up to the partner. Ready and picked-up statuses are not reported yet.

## 6. What is needed to go live

1. An agreement with an authorised integration partner (or the platform) to send orders to
   this webhook and, if wanted, to accept status reports. DineGrid has none today.
2. The partner's confirmation of their order format, so that their fields are mapped to the
   contract above (an adapter in front of the webhook if they cannot send it as is).
3. `PAYMENT_CREDENTIALS_KEY` set in each environment.
4. A test with the partner's sandbox and a test restaurant, before any real outlet.

Sources for section 1 (vendor statements, checked 2026-12-17): urbanpiper.com;
blog.petpooja.com (Swiggy inside your restaurant order management system);
limetray.com/restaurant-integrations/swiggy-integrations;
limetray.com/blog/zomato-swiggy-api-online-ordering-integrations-guide.
