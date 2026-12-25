# Owner requests, 25 December 2026: implementation plan

This plan covers the six priorities the owner sent on 2026-12-25, with the failed deployment log and the UPI linking specification (NPCI, version 1.6). The work is split into three phases. A phase starts only when the one before it is finished, tested and documented. An item is ticked only when all three are true.

## Phases

| Phase | Requirements | Why together |
| --- | --- | --- |
| 1 | Priority 1 (failed deployment), Priority 3 (email verification by role), Priority 6 (category order by dragging) | The deployment must be unblocked first. The other two are self-contained. |
| 2 | Priority 2 (customer on orders and bills), Priority 4 (UPI QR on bills), the bill QR switch from Priority 5A | All of them change the bill and its print. |
| 3 | Priority 5 (outlet feature controls, outlet location, ordering area) | It changes how guests join and order, so it is tested alone. The final regression follows it. |

Each phase is delivered as one patch file. Nothing is committed or pushed from the work session.

## Phase 1

- [x] **1. Failed deployment.** Find the root cause of the failed end-to-end test, fix it where it is, and add a test for it.
- [x] **3. Staff do not verify their email.** An invitation link leads straight to choosing a name and password, and then into the restaurant. No verification email, no frozen account.
- [x] **3. Owners still verify.** A person who registers a restaurant stays frozen until the emailed link is opened. The server decides this from the role, not the browser.
- [x] **6. Category order.** Drag categories (mouse, touch or keyboard) and save. The server stores the whole order at once, and every place that lists categories follows it.

## Phase 2

- [x] **2A. Take order.** Optional customer name and phone. A phone number the restaurant already knows brings the customer back.
- [x] **2B. Waiters.** The same fields, from the same component, in the waiter's workflow.
- [x] **2C. Name on the bill.** The customer given while ordering is on the bill, on screen and in print.
- [x] **2D. Previous bills.** Earlier bills can be found by date, number and customer.
- [x] **4A. UPI settings.** One UPI ID and payee name for the restaurant. The payee name is the restaurant's name unless changed.
- [x] **4B. UPI QR on every bill.** The code carries the UPI ID, the payee name and the exact amount due on that bill, and is printed with it.
- [x] **5A (part). Bill QR switch.** On or off per outlet.

## Phase 3

- [x] **5A. Outlet feature controls.** One place per outlet with the switches, for the roles that may change that outlet.
- [x] **5B. Outlet location.** The outlet's position, and an allowed distance of 100, 200, 300, 400 or 500 metres or any custom distance.
- [x] **5C. Ordering area.** With the switch on, a guest must share a location inside the area to join a table and to order. With it off, nothing changes.
- [x] **Final regression** over everything above.

## Rules that apply throughout

- Every rule is enforced on the server. The screens only show it.
- Permissions and outlet separation use the existing roles and `authorize` checks.
- A scanned UPI code never marks a bill paid. Staff record the payment after they see it arrive.
