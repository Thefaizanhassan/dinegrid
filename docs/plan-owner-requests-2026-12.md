# Owner requests, December 2026: implementation plan

This plan covers the eleven owner requirements dated 2026-12-20. The work is split into phases. Each phase is finished, tested and documented before the next one starts. The checklist at the end is ticked only when an item is implemented, tested **and** documented. The same items are also listed in `docs/checklist.md`.

## What exists today (reviewed before planning)

| Area | Where | Relevant facts |
| --- | --- | --- |
| Registration | `modules/registration`, `pages/Register.tsx`, `shared/registration.ts` | `phone` is optional and stored on `users.phone_e164` for the owner. It is not shown anywhere. |
| Account page, Super Admin restaurant page | `pages/Account.tsx`, `pages/admin/AdminTenant.tsx`, `modules/platform` | Neither shows a phone number. |
| Staff order entry | `modules/orders/service.ts` (`takeStaffOrder`), `modules/staff/repo.ts` (`autoAssign`) | A table gets a waiter only when the outlet assigns automatically **and** a waiter is on duty. An order taken at the counter by a counter member therefore often leaves the table without a waiter. |
| Floor | `pages/Floor.tsx`, `modules/floor` | A list of tiles by floor with waiter hand-over (`WaiterControl`). Tables have `seats` but no position. The public home page has a CSS 3D floor (`components/home/Scenes.tsx`, `lib/home.ts` `chairPlaces`). |
| Closing a table | `modules/dining/service.ts` `closeDiningSession`, `pages/OpenTables.tsx` | Closes the sitting whatever its bills say. Orders stay in the database, but an unbilled sitting can no longer be billed from Bills. |
| Activity log | `components/AuditTable.tsx`, `modules/audit` | Order entries show only the summary stored in the audit row, not the dishes. |
| Copy buttons | Staff (invite link), Tables (QR link), Online payments (webhook URL), Super Admin reset link | They are written differently. Two give no feedback, and they fail silently when the clipboard API is missing. |
| Email | none | DineGrid sends no email. Password reset is a link a Super Admin makes (D-205). Invitations are links copied by hand. There is no email verification. |
| Invitations | `modules/invitations`, `pages/Staff.tsx`, `pages/AcceptInvite.tsx` | The email is required (`invitations.email NOT NULL`). The invited person signs up with that email. There is no name or phone. |
| Restaurant profile | `tenant_profiles`, `pages/Branding.tsx` | It has a website and contact details. It has no social links and no guest feedback. |
| Super Admin | `pages/admin/*`, `modules/platform` | Restaurants can be approved, suspended and reactivated. Their data cannot be cleared. |

## Delivery

Owner decision: each finished phase is delivered as one patch file. Nothing is committed or pushed.

## Phases and order

The phases are ordered by dependency and risk. Small, self-contained fixes come first. Email comes before invitations, because invitations need it. The 3D floor comes after the table-close rule, so the new view shows the same close prompt. The manual comes last, so it describes the finished application.

### Phase 1: small fixes (requirements 2, 3, 6, 9)

- **2. Phone number required at registration.**
  - `registrationSchema.phone` becomes required.
  - The register form marks it required and validates it on the client.
  - The owner's phone is shown on the Account page (from `/auth/me`) and on the Super Admin restaurant page (the owner's phone, from the platform tenant detail).
  - Restaurants registered before this show "Not given". No migration is needed, because the column exists.
  - Tests: registration (missing phone → 422; saved phone), platform detail returns the owner phone, `me` returns the phone.
- **3. A waiter for orders taken at the counter.**
  - **Owner decision:** when staff take an order and the table has no waiter, the table is given a waiter even if the outlet's automatic assignment is off. The order is: the person who took the order if they are an on-duty waiter, then the on-duty waiter with the fewest open tables. If no one is on duty, it falls back to the least busy active waiter of the outlet.
  - A waiter assigned by hand is never replaced.
  - The assignment is saved in the same batch as the order and announced like any assignment.
  - The order DTO and the Take order confirmation say who the waiter is, and Floor and My tables show it as today.
  - Tests: counter member takes an order with auto-assign off → a waiter is assigned and saved; nobody on duty → an active waiter is assigned; a hand-assigned waiter is kept.
- **6. Order details in the activity log.**
  - An order entry (`entityType = 'order'`) can be opened to show the order: number, table, source, status, each dish with its option, add-ons, quantity and price, the note and the totals. This reads `GET /tenant/orders/:id` with the reader's own permissions.
  - If the reader may not see orders, the entry says so.
  - Tests: console unit test for picking the order entries, and e2e (open an order entry in the activity log and see its dishes).
- **9. Copy buttons.**
  - One `CopyButton` component is used everywhere:
    - it uses the clipboard API, and falls back to a hidden text area where that API is missing;
    - it shows "Copied" or "Could not copy, select the link instead" and announces the result to screen readers;
    - it has the same size and alignment as the other buttons in its row.
  - The four places that copy links move to it, and the link text next to them wraps instead of overflowing on phones.
  - Tests: unit test for the fallback, e2e (copy the invite link and read the clipboard), visual check at 390, 820 and 1440 px.

### Phase 2: no table closes with an unbilled order (requirement 5)

- **Server rule.** A sitting may be closed only when every order that was not turned down is on a bill that was issued or paid, or the sitting has no orders. Otherwise closing answers 409 `BILL_REQUIRED` with the number of orders not yet billed.
  - The check is guarded inside the close batch, so an order sent at the same moment cannot slip through.
  - Closing a table from **any** screen (Open tables, Floor, My tables) goes through this rule.
- **Prompt.** The console shows "This table has orders without a bill" with **Prepare bill** (opens Bills at that table's sitting) and **Cancel**. Nothing is closed and no order is lost.
- **Idle sweeps.** An automatic close of an idle sitting follows the same rule: a sitting with unbilled orders stays open and shows on Floor as waiting for a bill.
- **Tests:** API (close refused with an unbilled order; allowed after the bill is issued; allowed for a sitting with only turned-down orders; idle sweep keeps it open), e2e (staff take an order, try to close, get the prompt, prepare the bill, close).

### Phase 3: transactional email (requirement 10) and the staff invitation (requirement 11)

- **Configuration.**
  - A `send_email` binding `EMAIL` in `wrangler.jsonc` for staging and production.
  - `EMAIL_FROM` (`DineGrid <no-reply@dinegrid.in>`) and `APP_BASE_URL` (`https://dinegrid.in`) are vars.
  - Locally there is no binding: emails are not sent, and the log records the kind of email and the recipient's domain, never the link.
  - The setup guide gets a section on onboarding the domain to Cloudflare Email Service.
- **Mailer** (`lib/email.ts`):
  - plain-text and HTML templates, with the HTML built from escaped values;
  - one `sendEmail` that never throws into the request; a failure is logged and reported to the caller as "not sent";
  - tests use a recording fake binding.
- **Email verification.**
  - Migration 0034 adds `users.email_verified_at` and `email_verification_tokens`. A token is random and 32 bytes; only its SHA-256 is stored; it works once and lasts 30 minutes; a new token ends older ones.
  - Registration sends the verification email using the given template.
  - `GET /verify-email?token=…` (the console page) posts the token to `POST /api/v1/auth/verify-email`, which marks the account verified.
  - **Owner decision:** until the email is verified, the account is frozen. The console shows only the Account section, where the person can change their email address (a new link goes to the new address) and use **Send the link again**, which is rate-limited.
  - The freeze is enforced by the server, not only hidden in the console: every tenant and platform route answers 403 `EMAIL_NOT_VERIFIED`, except sign-in and sign-out, `/auth/me`, verifying, resending and changing the email.
  - Once the link is used, everything works as before.
  - Accounts that exist when the migration runs are marked verified, so live restaurants and their staff are not locked out on deploy.
  - Accepting an invitation from an emailed link counts as verifying that address.
  - Tests: token stored hashed, expiry, single use, resend rate limit, verified flag in `/auth/me`, the freeze on a tenant route, change email.
- **Password reset by email.**
  - **Forgot password?** on the sign-in page sends a reset link to an existing account.
  - The answer is always the same, so it never reveals whether an account exists.
  - It is rate-limited per address and per IP and reuses the D-205 tokens and the `/reset-password#…` page.
  - The Super Admin's **Make reset link** also emails the link when email is configured.
  - Tests: link sent for an existing account, same answer for an unknown one, rate limit, link works once.
- **Invitations (11).**
  - Migration 0034 also rebuilds `invitations`: `name` (required), `phone_e164` (required), and `email` becomes optional. The pending-invitation index stays unique per email when one is given.
  - Form fields:
    - Name (required)
    - Mobile number (required)
    - Email (optional)
    - Role
    - Outlets
  - Creating the invitation shows **Copy link** and **Send WhatsApp**. Send WhatsApp opens `https://wa.me/<digits>?text=…` with the given message, using the name, restaurant, role label and link.
  - If an email was given, the invitation is emailed and the screen says whether it was sent.
  - Accepting an invitation without an email asks for the person's email.
  - Accepting through an emailed link marks that email verified.
  - Tests: API (name and phone required, email optional, email sent only when given, accept without email asks for one), console unit test for the WhatsApp link and message, e2e (invite without email, copy link, accept).

### Phase 4: social links and guest feedback (requirement 1)

> As built (D-228): the settings are in their own `review_settings` table, settings and feedback share one **Reviews & feedback** page, and guests see the section once their bill is **issued** (closing a table ends the guests' sessions, so there is no phone to show it to after closing). New accounts from invitations start unverified (D-227).

- **Profile settings.** Migration 0035 adds to `tenant_profiles`:
  - `social_enabled` (off by default);
  - `google_review_url`, `instagram_url`;
  - `social_links`, a JSON list of up to 5 `{label, url}`, https only.
- **Feedback table.** Migration 0035 also adds `guest_feedback`: tenant, outlet, sitting, optional rating 1 to 5, message up to 1,000 characters, created_at. There is one per guest session per sitting, and it is rate-limited.
- **Console.** A **Reviews and feedback** section on Branding with an on/off switch, the Google review and Instagram links, other links ("suggest another link": label and URL), and a preview. A **Feedback** page lists what guests wrote, per outlet, with permission `feedback.view` for owner and managers.
- **Guest app.** When the feature is on, the guest sees "Thanks for visiting" with **Leave a Google review**, **Instagram** and the other links, and a feedback box. This appears once the bill is paid or the table is closed, and from the account tab during the sitting.
- **Tests:** API (settings validation, https only, feature off → no links in the guest payload, feedback once per sitting, tenant isolation), guest unit test, e2e (turn on, pay or close, see the links, send feedback, read it in the console).

### Phase 5: 3D floor view (requirement 4)

> As built (D-229): as planned.

- **Positions.** Migration 0036 adds `dining_tables.pos_x` and `pos_y` (nullable, 0 to 1,000) and an `arranged_at` per floor.
  - `PUT /tenant/branches/:id/floors/:floorId/layout` saves positions, with permission `table.manage`.
  - Tables without a position are laid out in a grid until moved.
- **View.**
  - The Floor page gets a **List | 3D** switch at the top right, remembered per device. The current list is unchanged.
  - The 3D view reuses the home page's table, chair and status styles: chairs equal to `seats` around each table; a round table for fewer than 4 seats; a square table for 4; a long table for 5 or more.
  - Selecting a table opens a side panel with what the tile shows today: status, time, orders, waiter with the existing hand-over control, Take order, and Close (with the Phase 2 prompt).
  - Live order, staff-request and waiter-called notifications appear as pins on the table and as the existing alerts.
- **Moving tables.** **Arrange tables** lets people with `table.manage` drag tables, with a keyboard alternative (arrow keys move the selected table), then **Save layout** or **Cancel**.
- **Tests:** unit (table shape and chair count per seat count, grid fallback, position clamping), API (layout save validation, other outlet 404, permission), e2e (switch to 3D, see a 6-seat table with 6 chairs, move a table and save, hand over a waiter from the panel), visual check at three widths.

### Phase 6: clear a restaurant's data (requirement 8)

> As built (D-230): the status is `closed` with a `cleared_at` time, not a new `cleared` status, and an interrupted clearing can be finished.

- **Super Admin action (owner decision: delete everything).** A Super Admin can clear all the data of a selected restaurant.
  - Confirming requires typing the restaurant's address name (slug) and a reason.
  - It is refused for an active restaurant until it has been suspended, so it cannot be clicked by accident.
- **What it removes.** A server routine deletes every row with that `tenant_id` in dependency order, in D1 batches, and the restaurant's R2 media.
  - It also removes the restaurant's members' accounts when they belong to no other restaurant and are not Super Admins.
  - It keeps the platform audit entry and the tenant row, marked `cleared`, so the action stays on record.
  - Its D-number decision records which tables are cleared and that tax records (invoices) are removed with it.
- **Tests:** API (only Super Admin; a slug mismatch is refused; an active restaurant is refused; after clearing, no row of that tenant remains in any table (checked against the schema list) and other restaurants are untouched), e2e.

### Phase 7: setup manual (requirement 7) and final review

- **Manual.** `docs/restaurant-setup-manual.md` is a step-by-step guide in the order given, with what each screen does, where to find it and what the owner should check:
  1. logo and colours
  2. outlet
  3. tables
  4. QR codes
  5. staff
  6. menu categories
  7. dishes and add-ons
  8. settings
  9. kitchen stations
  10. dish routing

  It then describes every feature and a table of what each role sees, checked against `ROLE_PERMISSIONS` and the navigation.
- **Final review.** Check every requirement against this checklist, run the full check and e2e, and update the docs (README, checklist, decisions, release status, product overview, roles and permissions, setup and deployment).

## Checklist

| # | Requirement | Phase | Implemented | Tested | Documented |
| --- | --- | --- | --- | --- | --- |
| 1 | Social links and guest feedback | 4 | ☑ | ☑ | ☑ |
| 2 | Phone required at registration; shown to the owner and the Super Admin | 1 | ☑ | ☑ | ☑ |
| 3 | Waiter assigned automatically for orders taken at the counter | 1 | ☑ | ☑ | ☑ |
| 4 | 3D floor view with chairs by seat count, movable tables, hand-over and alerts | 5 | ☑ | ☑ | ☑ |
| 5 | No table closes with orders not billed | 2 | ☑ | ☑ | ☑ |
| 6 | Order details in the activity log | 1 | ☑ | ☑ | ☑ |
| 7 | Restaurant setup manual | 7 | ☑ | ☑ | ☑ |
| 8 | Super Admin clears a restaurant's data | 6 | ☑ | ☑ | ☑ |
| 9 | Copy buttons fixed everywhere | 1 | ☑ | ☑ | ☑ |
| 10 | Cloudflare Email Service: verification, password reset, invitations | 3 | ☑ | ☑ | ☑ |
| 11 | Staff invitation with name, mobile, optional email, Copy link and WhatsApp | 3 | ☑ | ☑ | ☑ |
