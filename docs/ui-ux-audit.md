# UI/UX audit register, December 2026

What the application-wide UI/UX review found, what was changed, and what is still open. The rules that came out of it are in [DESIGN.md](../DESIGN.md).

**How it was measured.** The original build and the changed build were run side by side from the same data: a local copy with two outlets, long names, 197 dishes, about 50 open orders, amounts in lakhs, and an empty, a suspended and an expired restaurant. Every page was opened in a real browser (Chromium) for every role at up to five widths (320, 390, 820, 1280 and 1440 px). No production or staging data was used.

**Status words.** *Fixed*: changed and checked in the browser or by a test. *Open*: not changed, with the reason.

## 1. Before and after

| Measure | Before | After |
|---|---|---|
| Interaction checks written for the findings below | 0 of 22 | 22 of 22 |
| Role and edge-case checks (section 5) | not run | 46 of 46 |
| End-to-end journeys (`pnpm e2e`) | 46 of 46 | 46 of 46 |
| Pages that move while loading on a slow phone (CLS over 0.1; 19 pages at two widths) | 6 | 0 (highest 0.01) |
| Views that scroll sideways | 5 of 1,051 | 0 of 863 |
| Views titled only "DineGrid" | 1,010 of 1,051 | 0 of 863 |
| Main console script (gzip) | 298 kB | 144 kB |

## 2. Findings that blocked or slowed work (P1)

| # | Roles | Finding | Change | Status |
|---|---|---|---|---|
| 1 | Anyone with two or more outlets | The chosen outlet was lost on every page change | Remembered on the device and carried by the menu (`lib/outlet-memory.ts`) | Fixed |
| 2 | Counter, waiter, managers | *Prepare bill* and similar links opened the outlet picker, not the bill | Links carry the outlet | Fixed |
| 3 | All staff | Results of an action appeared at the top of the page, often off screen | Toasts, in view at any scroll position (`lib/toasts.ts`) | Fixed |
| 4 | Counter, waiter, kitchen | "Loading…" and messages inserted above lists moved buttons under the finger | Refreshing keeps the page as it is, with a thin bar at the top | Fixed |
| 5 | All staff | A network fault during the sign-in check looked like being signed out | The page says so and offers *Try again* | Fixed |
| 6 | Anyone with two or more outlets | After switching outlet, the old outlet's orders and buttons stayed for a moment | Old data goes at once (`of` in `useLoad`) | Fixed |
| 7 | Waiter, counter | The dish chooser was not a real dialog for the keyboard | Shared `Dialog` on the native element | Fixed |
| 8 | Waiter, counter, owner | A basket or half-filled form was lost without a word | `useUnsavedWork` asks first | Fixed |
| 9 | Owner, managers | *Edit* on Staff opened a form out of view; on phones a bill opened below the whole table list | The form opens as a dialog; the bill comes into view | Fixed |
| 10 | Owner, managers, Super Admin | Staff scrolled sideways on a laptop; Growth and a restaurant's page did at 320 px | Long e-mail addresses and outlet names wrap; grids fit 320 px | Fixed |
| 11 | Everyone | Pages jumped while loading: dashboard 0.58, registration 0.34, guest menu 0.31, orders 0.23, floor 0.14 | Space is kept for what is on its way | Fixed |

## 3. Findings that made it harder than needed (P2)

| # | Roles | Finding | Change | Status |
|---|---|---|---|---|
| 12 | All staff | Same tab title everywhere; focus and scroll stayed where they were on a new page | A title per page, focus on the content, scroll to the top, *Skip to the page* | Fixed |
| 13 | Owner | One menu group held 17 links; four pages shared an icon | Eight groups by kind of work, one icon per page. Access did not change | Fixed |
| 14 | Several | Seven screens used the browser's own confirm box; revoking an invitation asked nothing | `confirmAction` everywhere | Fixed |
| 15 | Cashier, owner, Super Admin | A failed refresh replaced an open bill, a restaurant or a subscription with an error | The page stays, with *Try again* | Fixed |
| 16 | All staff | The whole page slid in on every navigation; endless pulse on *Live* | Removed | Fixed |
| 17 | Design system | Two segmented controls, two message types, two tiles, a radius outside the brand guide, many breakpoints | One of each; tokens; three main widths | Fixed |
| 18 | Touch users | Hover styles stuck after a tap; grey flash; targets under 44 px | Hover only for a mouse, pressed states, larger touch areas | Fixed |
| 19 | Phone users | Page behind an open menu scrolled and could be reached by keyboard; station switch wrapped into a block; badge hid the bell | Page is inert and locked; the switch scrolls; small badge | Fixed |
| 20 | All staff | A page a role may not open showed controls that could only fail | Says why, who can help, and leads back. A suspended restaurant is named as such | Fixed |
| 21 | Branch manager and other read-only roles | *Save* was shown on Profile & branding and Reviews and did nothing | Hidden for read-only roles | Fixed |
| 22 | All staff | What *Live* means was only in a mouse tooltip | Pressing it explains it | Fixed |
| 23 | Owner, managers | No search in a long menu or staff list | *Find an item*, *Find a member* | Fixed |
| 24 | Counter, managers | *Turn down* did not move focus to the reason | The reason field has focus | Fixed |
| 25 | Everyone | One 1 MB script for every page | Pages load on demand | Fixed |
| 26 | Guest | First load was plain text; a failed help panel had no retry | Outline of the menu; *Try again* | Fixed |
| 27 | Guest | A choice above a group's maximum was ignored without a word | Further choices are disabled | Fixed |
| 28 | Guest | Sheets appeared with keyframes and vanished; the waiter button animated layout | One `Sheet` with an exit; moves by `transform` | Fixed |
| 29 | Guest | The join card flashed after a reload; changing tab did not move focus | Remembered for the visit; focus moves to the tab | Fixed |
| 30 | Guest | The games card touched the screen edges; "(optional)" fell on its own line | Aligned with the other cards; on the label's line | Fixed |

## 4. Wording and polish (P3)

| # | Finding | Change | Status |
|---|---|---|---|
| 31 | Large sales read "₹1234.5k" | Lakh and crore | Fixed |
| 32 | Lower-case status names in admin filters; "Branch name is required" under *Outlet name*; "0 s worked" | Plain labels that match the field | Fixed |

## 5. What was tested for each role

| Role | Pages opened | Work walked through |
|---|---|---|
| Super Admin | All `/admin` pages, 5 widths | Search with no result, failed load and retry, 320 px, status filter; approve, suspend, price, legal pages and deletion in the end-to-end journey |
| Owner | All restaurant pages, 5 widths | Search in menu and staff, unsaved changes, form errors, outlet switch, bill, print, reports |
| Branch manager | All restaurant pages, at 390 and 1440 px, as for the roles below | Counter on a phone, assignments on a tablet, read-only branding, refused page |
| Counter staff | All restaurant pages | Confirm and turn down, bills on a phone, refresh while offline |
| Waiter | All restaurant pages | My tables, notifications, taking an order by keyboard and on a phone on its side |
| Kitchen staff | All restaurant pages | Tickets at three widths, start a dish, slow network |
| Guest | Menu, order, table and help at 4 widths | Join, order, reload, choice limits, call a waiter after a failure, offline order, phone on its side |
| Restaurant manager, Kitchen manager, Accountant | All restaurant pages | Access and layout only |

## 6. Second pass over the Super Admin (26 December 2026)

Asked for after the review above, together with plan discounts (D-253) and social links (D-254). Checked in the browser at 1440, 820, 390 and 320 px: no page scrolls sideways.

| Page | What was wrong | Now |
|---|---|---|
| A restaurant's page | One page of about 4,000 px: price, trading, team, outlets and activity in a row, and *Delete* beside *Approve* | Six tabs kept in the address. Suspending, clearing and deleting sit in a section of their own, each with what it does |
| Subscription, own price, limits | Forms opened inside the page, far from the button | Dialogs with the same foot everywhere. The subscription dialog shows the amount to collect |
| Restaurants | Search and status were lost on *Back*; no count | Both are in the address; the number of results is shown |
| Plans and pricing | Only the monthly price was easy to see; internal codes shown; features that are not released looked included | Three prices of equal weight with their discount, a live "Restaurants pay" line, "(later)" on unreleased features |
| Integrations | Named after one section; a provider was switched off for everyone with one tap | *Integrations*, with a confirmation before switching off or revoking |
| Legal pages | 15 unsorted fields before the pages; the page editor squeezed its text into a narrow column | Pages first, fields in four groups with a count, the text at full width |
| Growth | Tables and tiles with uneven spacing; waiting approvals easy to miss | Even sections, and a line that leads to the restaurants waiting for approval |
| Platform activity | One list of some 100 actions; "Open restaurant" in place of a name; empty details | Actions in groups, the restaurant's name, only details that say something |
| Every table, 641 to 900 px wide (whole console) | The columns did not fill the table's box | They do |
| Registration form | The security check was asked for before wrong fields were named; a corrected address kept its old error | Wrong fields first, the first one gets the focus; the live check replaces the old error |

## 7. Open

| Item | Why it is open |
|---|---|
| Orders and Bills load a whole day at once | Needs paging in the API, which this review was not to change |
| *Back* on a long list returns to the top of it | Lists load again on every visit; keeping the place needs a cache of loaded lists |
| Billing settings, Outlets and Profile & branding are in the menu of roles that can only read them | Whether to hide them is an owner's decision |
| Tables on the 3D floor move by `left` and `top` when arranged | The 3D scene depends on it. It is rare and not slow today |
| Not checked on real phones: safe areas around a notch, the on-screen keyboard, sticky hover, screen readers | Only emulated phones were available |
| Not checked: live Razorpay payments, SMS, e-mail, printers, delivery partners | They need outside accounts |
