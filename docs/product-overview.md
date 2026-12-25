# DineGrid — Product Overview & Capability Matrix
 
*The authoritative description of what DineGrid is and what it does today.*
*Status as of 24 December 2026 (Phase 7, analytics part). Release status per capability: [release-status.md](release-status.md). Engineering detail: [architecture.md](architecture.md), [checklist.md](checklist.md), [decisions.md](decisions.md).*
 
---
 
## 1. What DineGrid is
 
DineGrid is a multi-restaurant (multi-tenant) software service for restaurants, cafés and cloud kitchens in India. One installation serves many restaurants. Each restaurant's data is kept apart from every other restaurant's in the data layer, in database constraints and by an automatic check in CI.
 
It covers one service from the table to the bill:
 
1. **A guest scans the QR code** on their table and the restaurant's menu opens on their phone. Nothing to install.
2. **They order from the phone.** The server prices the order again and never trusts the browser's price.
3. **The counter confirms it**, or the outlet confirms phone orders automatically.
4. **The kitchen cooks by station**, and each dish moves through *preparing → ready → served*.
5. **The waiter is called to the table** when a guest taps *Call a waiter* or *Ask for the bill*.
6. **The bill is issued** with GST and a gapless invoice number. It is paid by cash, card, UPI or online (Razorpay), split if needed, and printed.
 
The owner and managers watch the whole floor change live on the **Floor** page.
 
### Who uses it
 
| User | Where | What they do |
|---|---|---|
| Guest | Guest app (`/t/<token>`, phone browser) | Join the table, order, track the order, call a waiter, ask for the bill, see the bill, pay online where enabled |
| Owner | Console | Everything for their restaurant, across all outlets |
| Restaurant manager / Branch manager | Console | Run the restaurant, or the outlets they are given |
| Counter | Console | Confirm orders, take orders, bills and payments |
| Waiter | Console (phone layout) | *My tables*, calls, take orders, serve, hand tables over |
| Kitchen manager / Kitchen staff | Console | Kitchen display per station |
| Accountant | Console | Outlets, financial figures and inventory, read-only |
| DineGrid operator (Super Admin) | Console `/admin` | Approve restaurants, plans and prices, integrations, legal pages, insights |
 
There are eight staff roles in total. The full matrix is in [roles-and-permissions.md](roles-and-permissions.md); a test checks that file against the code.
 
### Platform
 
The whole service runs on **Cloudflare**:
 
- **Workers** (Hono) serve the API, the console and the guest app.
- **D1** (SQLite) is the database.
- **R2** stores images.
- **Durable Objects** carry live updates over WebSockets.
 
Money is stored as integer paise. Every change is written atomically together with its audit entry.
 
---
 
## 2. Capability matrix
 
**Legend.** Every row below is implemented and covered by automated tests unless its row says otherwise.
 
| Mark | Meaning |
|---|---|
| ✅ | Works today |
| 🔑 | Built, but needs credentials or a provider that are not configured (see [release-status.md](release-status.md)) |
| 🟡 | Partly built |
| ⏳ | Planned, not built |
 
### 2.1 Restaurant account and administration
 
| Capability | State | Notes |
|---|---|---|
| Restaurant sign-up with a 14-day trial on a chosen plan | ✅ | The plan can be picked on the public price list. Turnstile protects sign-up; its keys are needed before deployment 🔑 |
| Outlets (branches), with GST state and GSTIN validation | ✅ | Plan limit on outlets, enforced under concurrency |
| Staff invitations by link, 8 roles, access limited to chosen outlets | ✅ | The invitation link is shown to the inviter. Email delivery is not connected 🔑 |
| Restaurant profile and branding (logo, banner, colours, font, theme, promotion) | ✅ | Images are stored in R2 and count toward plan storage |
| Subscription page with plan usage; move up a plan | ✅ | Paid in person or offline; there is no self-serve subscription checkout ⏳ |
| Activity log of every change | ✅ | |
| One login in several restaurants, with switching | ✅ | |
| Dashboard: today's orders, sales, collected, seated tables, 7-day trend, setup checklist | ✅ | |
| Legal and information pages (Terms, Privacy, Refunds, …) editable by the operator | ✅ | The starting texts are marked as drafts for legal review |
 
### 2.2 Tables, QR codes and waiters
 
| Capability | State | Notes |
|---|---|---|
| Floors and tables per outlet, one QR code per table, regenerate a code | ✅ | |
| QR code studio: stand designs, printable sheet, PNG download | ✅ | |
| Several guests per table, each joining from their own phone | ✅ | |
| Staff close a table; idle tables flagged | ✅ | |
| Waiter assignment: one waiter per table, many tables per waiter, handover with history | ✅ | |
| Staff on duty and automatic waiter assignment when guests sit | ✅ | Per-outlet setting |
| Staff notifications (bell) for assignments and calls | ✅ | In the app only; no push, SMS or WhatsApp |
 
### 2.3 Menu and guest app
 
| Capability | State | Notes |
|---|---|---|
| One menu per restaurant: categories, items, veg / non-veg / egg marks, 1–10 price options, add-on groups with choice rules | ✅ | Nothing is deleted; things are archived |
| Item photos | ✅ | Stored in R2 |
| Availability per outlet (sold out, not sold here) | ✅ | |
| Guest menu with search, veg-only switch and sold-out dishes greyed | ✅ | No sign-in needed to browse |
| Four guest menu templates (Classic, Neon Chaat, Thali Royale, Ticket Counter) with a draft-and-publish studio | ✅ | Checked at phone, tablet and desktop widths |
| Guest app shell: tabs for Menu, Orders and Table; live order tracking | ✅ | |
| Guest phone verification (OTP) and customer account ("Welcome back") | 🔑 | Code is complete. No SMS provider or DLT template yet, so it is off outside local development |
| Mini games while the order is on its way (8 games) | ✅ | Loaded only when opened |
 
### 2.4 Ordering and real-time operations
 
| Capability | State | Notes |
|---|---|---|
| Phone ordering with server-side pricing; refused if the price changed | ✅ | The browser never sends prices |
| Idempotent orders (retries and double taps make one order) | ✅ | Tested with 5 simultaneous sends |
| Staff order entry (Take order) at a table | ✅ | Same pricing and idempotency as phone orders |
| Monthly order limit per plan | ✅ | |
| Live updates to staff screens and guests' phones | ✅ | Durable Objects; events written in the same batch as the change |
| Counter screen: orders waiting, chime, waiting-too-long flag; auto-confirm setting per outlet | ✅ | |
| Kitchen stations, dish routing, kitchen display with item states | ✅ | |
| Call a waiter and Ask for the bill, routed to the table's waiter | ✅ | Repeated taps never create a second request |
| Floor view with six derived table states | ✅ | Free, Seated, Ordered, Served, Bill requested, Closed |
| 3D floor view: chairs by seat count, live marks, hand-over from the table, tables arranged by drag or keyboard | ✅ | A switch beside the list, remembered per device |
| Order sources (Table QR, Staff, Zomato, Swiggy, Other) and fulfilment (Dine-in, Pickup, Delivery) | ✅ | Platform orders are typed in by staff |
| Automatic Zomato/Swiggy order intake | 🔑 | Signed webhook, approvals, mapping and status reports are built and tested. No partner is connected (needs an authorised integration partner) |
| Takeaway tickets, delivery management, reservations | ⏳ | Phase 7 |
 
### 2.5 Billing and payments
 
| Capability | State | Notes |
|---|---|---|
| Billing settings: GST on or off with one rate, optional service charge | ✅ | GST is added on top of menu prices (one constant changes this) |
| Bills with discount (with reason and permission), CGST/SGST, round-off | ✅ | |
| Invoices numbered per outlet and financial year without gaps (`BLR01/1`) | ✅ | Tax invoice when the outlet has a GSTIN |
| Cash (change worked out), card (approval code / last 4 digits only), UPI (UTR) | ✅ | A full card number is refused |
| Split and partial payments (equal shares or by items) | ✅ | |
| Online payment by the guest through the restaurant's own Razorpay account (Professional and Enterprise, checked by the server) | 🔑 | Built and tested with a stand-in. Needs `PAYMENT_CREDENTIALS_KEY` on the server and each restaurant's Razorpay keys; not yet tried against Razorpay test mode |
| Refunds and credit notes with their own gapless series | ✅ | |
| Print A4, 80 mm receipt and credit notes | ✅ | Browser print |
| Receipt by email or WhatsApp | ⏳ | No provider selected |
 
### 2.6 Inventory, recipes and food cost (Phase 5, Professional and Enterprise)
 
| Capability | State | Notes |
|---|---|---|
| Ingredients (g, ml, pieces; cost per kg, litre or piece) | ✅ | 5.1 |
| Stock per outlet: opening stock, reorder level, movement ledger, history | ✅ | 5.1. The balance always equals the sum of movements |
| Recipes per price option and per add-on option; portion cost; food cost % | ✅ | 5.2 |
| Automatic stock use when orders are confirmed; put back when a platform order is cancelled | ✅ | 5.3. Never blocks a sale: stock may go below zero and is flagged |
| Stock counts, wastage, adjustments, low-stock list | ✅ | 5.4. Low stock is also on the dashboard; no email or WhatsApp alert |
| Suppliers, purchase orders received in parts, weighted-average cost | ✅ | 5.5. The restaurant sends the order itself (copy the text); no supplier bills or payments |
| Food cost report (expected against actual use) | ✅ | 5.6. Per outlet, up to 92 days |

The plan feature `inventory` is checked by the server on every inventory read and write, and is listed as available on the plans (D-235).

**Worked example** (the same figures are checked by tests). Paneer costs ₹400 a kg. The month begins with 2 kg and 3 kg is bought. Ten half tikkas are sold at ₹180, each using 150 g: 1.5 kg expected, ₹600 of ₹1,800 = **33.3 %**. 200 g is thrown away and a count finds 3.1 kg. Really used: 2 + 3 − 3.1 = 1.9 kg, 400 g (₹160) more than the recipes explain, half of it recorded as waste. Actual food cost: ₹760 = **42.2 %**.
 
### 2.7 Customers, loyalty, coupons and feedback (Phase 6)

| Capability | State | Notes |
|---|---|---|
| Customers: visits, spending, favourite dishes, bills, note, groups | ✅ | Professional and Enterprise. Guests who verified their number, or added by staff |
| Consent to offers, off by default, changed by the guest at any time | ✅ | Lists who agreed |
| Sending offers and campaigns | ⏳ | No message provider selected; DineGrid sends nothing |
| Loyalty points and tiers | ✅ | Professional and Enterprise. Earned when a bill is paid, taken back by refunds |
| Coupons with dates, outlets, minimum and limits | ✅ | Professional and Enterprise. Staff type the code on the bill |
| Feedback on food, service and ambience; complaints followed up; averages and trends | ✅ | Every plan |

Guests verifying their own number needs an SMS provider in production; until then staff add customers by phone on **Bills**.

### 2.8 Reports and staff performance

| Capability | State | Notes |
|---|---|---|
| Sales by day, week, month, year, outlet, category, dish, payment method and source | ✅ | Professional and Enterprise |
| All outlets in one report | ✅ | Enterprise; Professional sees one outlet at a time |
| Profit: ingredient cost, wastage, food cost %, gross profit, margin by dish | ✅ | Recorded and estimated costs are labelled. As good as the recipes behind it |
| Estimated operating profit from monthly running costs | ✅ | The restaurant enters rent, salaries and so on |
| Busy hours, orders lost, kitchen times, table turnover and stay | ✅ | Kitchen times depend on staff tapping dishes as they cook |
| Staff: tables, orders, dishes, calls, bills, discounts, time worked | ✅ | No score or ranking; not payroll |
| Attendance: shifts from duty or **Start shift**, corrected by managers | ✅ | No location or biometric check |
| CSV for Excel; print or save as PDF | ✅ | |

### 2.9 Operator (Super Admin)
 
| Capability | State | Notes |
|---|---|---|
| Approve, suspend, reactivate restaurants | ✅ | |
| Clear all data of a suspended restaurant, invoices and staff accounts included | ✅ | Needs its address name typed and a reason; cannot be undone |
| Delete a restaurant account with all its data | ✅ | Any status; address name typed and a reason; only a platform record stays (D-250) |
| Delete one outlet with all its data | ✅ | The restaurant, menu, customers and other outlets stay; outlet code typed and a reason (D-251) |
| Plans: prices (monthly, quarterly, yearly), limits, features | ✅ | Seeded prices and limits are **placeholders** |
| A restaurant's own price, discount and limits, with history | ✅ | |
| Record a subscription after an offline payment | ✅ | |
| Integrations: Zomato and Swiggy on or off, approve requests | ✅ | |
| Insights: growth, usage per restaurant | ✅ | |
| Password reset link for a user | ✅ | Shown to the operator; not emailed |
| Two-factor sign-in for the operator | ⏳ | Phase 8 |
 
### 2.10 Later phases (not built)
 
| Phase | Scope |
|---|---|
| 7 | Takeaway and delivery, reservations |
| 8 | Production hardening: load tests, monitoring, scheduled backups, operator two-factor sign-in |
 
---
 
## 3. Built-in guarantees
 
These hold everywhere in the product and are tested:
 
- **Tenant isolation.** The browser never chooses the restaurant or outlet; the server takes them from the signed-in membership. A cross-tenant sweep test tries other restaurants' records and must get 404 or 403.
- **Server-side truth for money.** Prices, totals and payments are computed and confirmed on the server. An online payment counts only after Razorpay's signed webhook or a server-side check.
- **No duplicates.** Orders, bills, payments and requests are protected by idempotency keys and database uniqueness. Concurrent presses are tested.
- **Atomic changes.** Each change, its audit entry and its live-update event are written in one D1 batch.
- **Integer money.** Paise in the database and in calculations; nothing is stored as a fraction.
- **Secrets stay on the server.** Gateway secrets are encrypted at rest. The console shows only the last 4 characters. No secrets are logged.
- **Accessibility and motion.** Focus rings, labelled controls, WCAG AA text contrast on the console, and *reduce motion* respected on every page.
 
---
 
## 4. Where to find things
 
| Need | Document |
|---|---|
| What is live, blocked or planned | [release-status.md](release-status.md) |
| Visual identity and UI conventions | [brand-guidelines.md](brand-guidelines.md) |
| Audiences, value, messages, objections | [positioning-and-messaging.md](positioning-and-messaging.md) |
| A guest's and a restaurant's journey, step by step | [end-to-end-customer-journey-and-workflow.md](end-to-end-customer-journey-and-workflow.md) |
| Roles and permissions | [roles-and-permissions.md](roles-and-permissions.md) |
| Zomato / Swiggy | [integrations.md](integrations.md) |
| Running it locally, deploying it | [setup-and-deployment.md](setup-and-deployment.md), [local-demo.md](local-demo.md) |
| Tests | [test-plan.md](test-plan.md), [checklist.md](checklist.md) |