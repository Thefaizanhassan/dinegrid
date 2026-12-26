# DineGrid — Brand Guidelines
 
*Voice, visual identity, design system and UI conventions as they exist in the code today.*
 
**Sources of truth.** Tokens live in two files:
 
- `apps/console/src/home.css` holds the public site (prefix `mk-`); `site.css` holds its header menu, footer and features pages.
- `apps/console/src/styles.css` holds the console.
 
If this document and those files disagree, the files win, and this document is corrected.
 
---
 
## 1. Brand idea
 
**"Run every table from one live grid."**
 
DineGrid makes a busy restaurant floor legible. Every table has a state, every order has a place, and everyone sees the same picture at the same time. The brand should feel like a well-run pass at 8:30 pm:
 
- **calm** under pressure;
- **warm** like a dining room;
- **exact** like a kitchen ticket.
 
Three words: **Calm. Warm. Exact.**
 
---
 
## 2. Voice and tone
 
### Principles
 
| Principle | Means | Example |
|---|---|---|
| Plain | Everyday words a waiter or owner uses. No jargon, no "leverage", no "seamless" | "The counter confirms." not "Orders are validated by front-of-house." |
| Concrete | Name the table, the dish, the number | "Table T7 asks for the bill" |
| Honest | Say what is not done, and what needs setting up | "DineGrid does not contact the supplier. Copy the order, send it yourself, then mark it as sent." |
| Short | One idea per sentence. Front-load the action | "Close the table when the guests leave." |
| Kind | Errors say what happened and what to do. Never blame | "This dish was just marked sold out. Choose another or remove it." |
 
### Rules for product copy
 
- **Sentence case** for headings, buttons and labels: "Add recipe", not "Add Recipe".
- **Buttons are verbs** saying exactly what happens: "Register your restaurant", "Take order", "Check keys with Razorpay". Never "Submit" or "OK".
- **Messages after an action** say the result: "The recipe of Paneer Tikka · Half is saved: a portion costs ₹62.25."
- **Indian conventions:**
  - ₹ before the amount with no space;
  - Indian digit grouping (₹1,00,000) where amounts are formatted by the app;
  - GST, GSTIN, UPI, UTR as written by Indians;
  - British spelling (colour, organise).
- **People** are "guests" (not customers) at the table and "staff" in the restaurant. The business is a "restaurant" with "outlets". In code and admin screens, outlets are "branches".
- **Typography in copy:**
  - Use the middle dot `·` to join a dish and its option: "Paneer Tikka · Half".
  - Use typographic quotes (’ “ ”) in visible text.
- **No emoji in product UI.**
- **Never claim more than the product does.** A feature that needs a provider says so, and a planned feature is "coming later".
 
### Tone by audience
 
| Audience | Tone |
|---|---|
| Owner on the home page | Confident, warm, specific; short sentences with one serif-italic accent phrase per heading |
| Staff in the console | Neutral, fast, instructive; the shortest words that are still clear |
| Guest on their phone | Friendly and light ("Enjoy a game while you wait!"); never technical |
| Operator (Super Admin) | Precise; full detail and consequences |
 
---
 
## 3. Logo
 
The mark is **four diamonds in a 2 × 2 grid, one of them in Fire orange**. It reads as a table plan seen from above, with one table calling for attention. The wordmark "DineGrid" sits to its right in the display face, ink colour.
 
It is built in HTML and CSS (`.mk-logo`, `.mk-logo__mark`), so it is crisp at every size. There is no image file.
 
Rules:
 
- Keep the orange diamond. Never recolour it to another accent.
- The logo is used on paper today (header and footer). If it is ever placed on a dark panel, turn the ink diamonds and wordmark paper-white and keep the orange.
- Keep clear space at least the height of one diamond on every side.
- Do not stretch it, add shadows to it, or set the wordmark in another face.
- `mk-logo--small` is the footer size.
 
A restaurant's **own** logo replaces DineGrid's in the guest app and on printed bills. DineGrid stays in the background there.
 
---
 
## 4. Colour
 
### 4.1 Public site (`home.css`)
 
| Token | Hex | Use |
|---|---|---|
| `--mk-ink` | `#121614` | Text, dark panels, primary dark buttons |
| `--mk-ink-2` | `#2a302d` | Secondary dark surfaces |
| `--mk-mute` | `#5d625e` | Secondary text |
| `--mk-paper` | `#f6f3ee` | Page background (warm paper) |
| `--mk-paper-2` | `#ece7df` | Bands, sunken areas |
| `--mk-line` | `rgba(18,22,20,.12)` | Hairlines and the floor grid |
| `--mk-fire` | `#ff4f1f` | **Brand accent**: primary CTA, highlights, focus |
| `--mk-fire-2` | `#ff7a4d` | Gradient partner of Fire |
| `--mk-fire-ink` | `#c7360b` | Fire as text on light backgrounds (contrast) |
| `--mk-fire-deep` | `#d93c10` | Pressed / hover state of Fire |
 
### 4.2 Console (`styles.css`)
 
| Token | Hex | Use |
|---|---|---|
| `--ink` / `--ink-2` | `#16191a` / `#353a38` | Text |
| `--muted` / `--subtle` | `#5d625f` / `#676c69` | Secondary text (AA on paper and card) |
| `--paper` / `--card` / `--sunken` | `#f7f5f1` / `#ffffff` / `#f1eee8` | Backgrounds |
| `--line` / `--line-strong` / `--line-soft` | `#e7e3dc` / `#d7d2c9` / `#efebe5` | Borders |
| `--brand` / `--brand-strong` / `--brand-soft` | `#e8461b` / `#c2390f` / `#fdeee7` | Primary action, its hover, its tint |
| `--accent` | `#0f7a5c` | Secondary accent (green) |
| `--ok` / `--warn` / `--danger` / `--info` | `#0f7a4a` / `#9a5b00` / `#b42318` / `#1f5f8b` | Feedback, each with a `-soft` background |
 
The console's brand orange (`#e8461b`) is a slightly deeper Fire, chosen so that white text on buttons passes WCAG AA.
 
### 4.3 Table status colours
 
Table status is the product's core visual language. The same six states keep the same hue everywhere: home page, Floor page, badges.
 
| Status | Home page | Console | Meaning |
|---|---|---|---|
| Free | `#d8d4cc` | `#a9a59d` | Nobody seated |
| Seated | `#79b8a8` | `#2f8f7a` | Guests joined, nothing ordered |
| Ordered | `#ffb648` | `#d98a00` | Order in progress |
| Served | `#45ad6e` | `#1f9254` | Everything served |
| Bill requested | `#ff4f1f` | `#e8461b` | Needs attention: always the brand orange |
| Closed | `#8d918e` | `#6f7471` | Table closed recently |
 
The console values are deeper so that they work as text and borders on white. **Never use status colours for anything else.** Status is never shown by colour alone: a label or icon always goes with it.
 
### 4.4 Proportion
 
- Warm paper and ink carry about 85 % of any screen.
- Fire is the single loud colour. Use it for one primary action per view and for "needs attention".
- Avoid purple, blue gradients and neon (except inside the *Neon Chaat* guest template, which is a restaurant's choice).
 
---
 
## 5. Typography
 
| Role | Face | Where | Licence |
|---|---|---|---|
| Display | **Bricolage Grotesque** | Headings on the public site, console page titles (`--mk-display`, `--font-display`) | SIL OFL, self-hosted `/fonts` |
| Accent | **Instrument Serif Italic** | One short phrase per marketing heading, in Fire ("from one *live grid.*") | SIL OFL, self-hosted |
| Body | System UI stack (`system-ui, -apple-system, 'Segoe UI', Roboto, …`) | All running text and UI | System |
| Mono | `ui-monospace, SFMono-Regular, Menlo, Consolas` | Codes, invoice numbers, keys | System |
 
Fonts are self-hosted. No requests go to font CDNs. The OFL files ship next to the fonts.
 
Console type scale (`--text-*`):
 
```
2xs .70rem · xs .80 · sm .85 · md .92 · base 1 · lg 1.1 · xl 1.3 · 2xl 1.5 · 3xl 1.75 · 4xl 1.9rem
```
 
Marketing headings are fluid (`clamp()`), tight (line-height ≈ 1.0), with slight negative tracking.
 
Rules:
 
- Use one serif-italic accent per heading at most. Never set body copy in the serif.
- Use numerals with tabular figures in tables and totals.
- Uppercase is only for small kickers with letter-spacing ("BUILT FOR SERVICE").
 
---
 
## 6. Shape, depth and motion
 
**Radius:**
 
| Element | Radius |
|---|---|
| Badges | 6 px (`--radius-xs`) |
| Inputs | 8 px (`--radius-sm`) |
| Cards | 12 px (`--radius-md`) |
| Large panels | 16 px (`--radius-lg`) |
| Marketing tiles | 20 px (`--radius-xl`) |
| Console buttons, tabs and menus | 8 px (`--radius`, the same as inputs) |
| Buttons on the public site | Pill-shaped |
 
**Shadow:** soft, warm and low (`--shadow-xs` to `--shadow-lg`). Use depth to separate layers, not to decorate.
 
**Focus:**
 
- Public site: 2 px Fire outline.
- Console: `--ring`, a 3 px Fire glow at 18 %.
 
Focus is always visible.
 
**Motion:**
 
- One easing, `cubic-bezier(.2,.7,.1,1)`.
- Durations: 140 ms for small changes, 220 ms for panels, up to 0.9 s for entrances.
- Motion explains a change (a table changing status, a ticket arriving). It is never decoration alone.
- **`prefers-reduced-motion` turns animation off everywhere.**
 
### The 3D floor (signature visual)
 
The hero shows a restaurant floor in CSS 3D, with no images and no 3D library:
 
- **Tables:** square tables on four legs, round tables on a pedestal, and a long table for eight.
- **Chairs** are placed around each table by `chairPlaces()` in `lib/home.ts`.
- **Place settings** appear once guests sit, and fill with food once a table is served.
- **Status:** each table shows its status as a coloured top, a soft glow and a labelled pin.
- **Setting:** a rug under the centre table, and a faint grid on the floor plate.
- **Interaction:** the floor tilts gently with the pointer.
 
Floating product cards sit around the floor:
 
- the guest's phone;
- a kitchen ticket;
- a "Table T7 asks for the bill" toast.
 
These cards show real product screens and real wording.
 
Rules:
 
- Tables only show the six real statuses.
- Product mock-ups use only features that exist.
- Keep chairs and tables in warm neutrals so status colour stays the signal.
 
### The example invoice
 
The **Billing and payments** section shows a printed tax invoice lying on a counter top, tilted, with a torn bottom edge; it straightens on hover.
 
- Its figures come from `receiptBill()` in `lib/home.ts`, which runs the same `computeBill` the server uses, so the tax, round-off and total are what DineGrid would print. Change the dishes in `RECEIPT_LINES`, never the totals.
- Two chips float beside it ("Split 2 ways" in ink, "Paid in full" in white with a green dot), echoing the floor's pins.
 
### Page order and claims
 
Hero, A busy night (before and after), How it works, Kitchen, Floor, Billing and payments, Features, numbers, Pricing, Questions, Start. Every claim on the page must be true of the product today: online payments are named as Professional and Enterprise, and Zomato and Swiggy as manual entry unless an authorised partner connection exists.
 
---
 
## 7. UI conventions (console)
 
### Layout
 
- Navigation is grouped by the work it belongs to: **Service, Menu, Guests, Stock & reports, Team, Restaurant, Settings, Account**. Every page has its own icon, and a person sees only the groups their role needs.
- The chosen outlet is remembered on the device and follows the person from page to page.
- Three widths change the layout: 900 px (the sidebar becomes a slide-out menu), 760 px and 640 px (one column, cards instead of tables). Do not add others.
- On phones the navigation becomes a slide-out menu. Waiter screens are designed phone-first.
- Each page has a `PageHeader` with the title and its main action.
- Sections use a `.section__head` with that section's actions.
- Create and edit forms appear on demand ("Add …" or "Edit" opens them) in a `Dialog`, or in place when the list beside them must stay in view. They are never opened somewhere off screen.
- Use the narrow form width for simple settings.
 
### Components
 
| Pattern | Rule |
|---|---|
| Buttons | One primary (brand) per area; secondary is outlined; destructive is quiet (`quiet-danger`) until confirmed |
| Segmented control | `Segmented` for a choice of a few views (Stock / Ingredients / Recipes); on phones it scrolls sideways |
| Dialog | `Dialog`, on the browser's own `<dialog>`: focus goes in and comes back, Escape closes it, and on phones it rises from the bottom |
| Confirmation | `confirmAction` for anything that cannot be undone, with a verb on the button ("Make new code") and the safe answer first in focus. Never the browser's own box |
| Unsaved work | `useUnsavedWork` asks before typed text or a basket is lost |
| Tables | `.table`, with `table--stack` turning rows into labelled cards on phones; the actions column has `aria-label="Actions"` |
| Fields | `TextField` / `SelectField` with a visible label, a hint below and the error under the field, from the server's `fields[].path` |
| Feedback | The result of an action is a toast, in view wherever the page is scrolled to, in words that state the result. `Alert` is for something that stays true on the page (a warning, a failed load, a form's error) |
| Status | `StatusBadge` with label and colour |
| Loading | `LoadState`: the first load holds the place of the content; later ones keep what is on the page and show only the thin bar at the top. A failed load says so and offers **Try again** |
| Empty | Always present: a sentence that says what will appear and how to start |
| Plan-gated screens | Show what the plan lacks and who can upgrade; the server enforces it too |
 
### Accessibility
 
- Text meets WCAG AA contrast, including secondary text.
- Touch targets are at least 44 px on touch screens.
- Every control has a label. Icon-only buttons have `aria-label`.
- `.visually-hidden` is used for context that screen readers need.
- Live updates never steal focus.
 
### Numbers and data
 
- Money is shown in rupees with paise where they matter ("₹62.25"), and whole rupees on bills after round-off.
- Quantities are shown in kg, L or pieces, and typed in g, ml or pieces.
- Percentages have one decimal ("34.6%").
- Times are relative where it helps ("3 min"). Dates are Indian order (19 Dec 2026). Times are in IST.
 
---
 
## 8. The guest app
 
The guest app wears the **restaurant's** brand, not DineGrid's:
 
- its logo, banner, colours, font and theme;
- one of four templates.
 
DineGrid provides the rules:
 
- **Contrast:** the studio refuses colour pairs that fail contrast.
- **Layout:** large touch targets, a sticky order button, and the veg / non-veg / egg marks in their standard green / red / yellow-brown.
- **Navigation:** bottom tabs for Menu, Orders and Table.
 
---
 
## 9. Do and don't
 
| Do | Don't |
|---|---|
| Show the real product, with real states and wording | Use stock photos of people pointing at screens |
| Lead with the table and the service | Lead with "AI" or buzzwords |
| Use Fire for the one thing that matters | Use Fire for decoration, or several Fire elements competing |
| Say "coming later" for planned features | Show a planned feature as available |
| Keep copy short and specific | Use "seamless", "revolutionary", "best-in-class" |