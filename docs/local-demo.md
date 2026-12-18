# Local demo: server, phones, demo data and sign-ins

For development and demos on your own computer only. Nothing here is deployed: the seed refuses any server whose environment is not `local` or `test` (`--allow-staging` for a staging server), and the demo passwords below must never be used anywhere else.

## Start

First time (or after deleting the local state):

```bash
pnpm install
```

```bash
pnpm db:migrate:local
```

Then start the server and leave it running:

```bash
pnpm dev
```

In a second terminal, fill the database with the demo restaurant:

```bash
pnpm seed:demo
```

`pnpm dev` builds the console and the guest app when a source file is newer than the build, then serves everything from the Worker over HTTPS on port 8787. It prints:

- **On this computer:** `https://localhost:8787`
- **On phones on the same Wi-Fi:** `https://<this computer's network address>:8787`. QR codes point here.

`pnpm dev:all` adds the console (http://localhost:5173) and guest (:5174) dev servers with hot reload, and rebuilds the guest app on every change so phones see it after a reload.

## Demo sign-ins

All at `https://localhost:8787/login` (or the network address). Restaurant: **Zahra Food Restaurant**, outlet **Zahra Food Restaurant, Indiranagar** (`ZFR01`).

| Role | Email | Password |
|---|---|---|
| Owner | `owner@demo.dinegrid.test` | `demo-owner-2026` |
| Restaurant manager | `manager@demo.dinegrid.test` | `demo-manager-2026` |
| Branch manager | `branch@demo.dinegrid.test` | `demo-branch-2026` |
| Counter staff | `counter@demo.dinegrid.test` | `demo-counter-2026` |
| Waiter | `waiter@demo.dinegrid.test` | `demo-waiter-2026` |
| Kitchen manager | `chef@demo.dinegrid.test` | `demo-chef-2026` |
| Kitchen staff | `kitchen@demo.dinegrid.test` | `demo-kitchen-2026` |
| Accountant | `accounts@demo.dinegrid.test` | `demo-accounts-2026` |
| Super Admin (platform) | `admin@demo.dinegrid.test` | `demo-admin-2026` |

Staff are real accounts made through the normal invitation flow, with the permissions of their role. Guests need no account: scan a table's QR code.

## What the seed makes

From [`scripts/demo/demo.json`](../scripts/demo/demo.json) and [`scripts/demo/menu.json`](../scripts/demo/menu.json):

- Restaurant profile, logo, banner and colours; GST 5 %, no service charge.
- One outlet with floors **Ground floor** (T1–T4) and **Terrace** (R1, R2), each table with a QR code.
- Eight kitchen stations: Curry & Gravy (default), Tandoor & Grill, Biryani, Fry & Snacks, Rolls & Wraps, Indian Breads, Desserts, Beverages. Every dish is routed to its station.
- Staff for every role above, plus the Super Admin.
- The menu: 10 categories, 27 dishes with Quarter / Half / Full or single prices, 12 add-on groups and 25 dish photos.

Run it as often as you like: it finds everything by name (email, outlet code, table code, category and dish name) and only creates what is missing or updates what differs. A second run reports "up to date" and creates nothing. `--replace-images` uploads the photos again; `--url https://…` seeds another local server.

To start again from nothing:

```bash
rm -rf apps/api/.wrangler/state
```

```bash
pnpm db:migrate:local
```

Then start `pnpm dev` and run `pnpm seed:demo` again.

## The demo menu

`scripts/demo/menu.json` is the **Zahra Food Restaurant test menu supplied by the project owner** (`Testing_menu.zip`). Names, categories, prices, add-on groups, their assignments and kitchen stations are copied from it. Photos are in `scripts/demo/images/`, resized for the web (at most 1000 px, JPEG), each matched to its dish by looking at the photo. Prices in the file are in rupees; the seed stores paise.

What the supplied menu did not say, and how it is filled:

- **No photo** for Chicken Lollipop and Malai Tikka Roll: they have none.
- The photo for **Turkish Chicken Roll** (`TURKISH CHICKEN ROLE.jpeg`) shows a wrapper printed "Chicken Malai Boti Roll". It is the only roll photo besides Chicken Tikka Roll and was named for this dish, so it is used here; replace it if that matters.
- The Chicken Biryani dish is named **Hyderabadi Dum Biryani** as in the menu; the stations list calls it "Hyderabadi Chicken Dum Biryani". It is routed to Biryani.
- **Food types:** meat dishes, rolls, kebabs, Shami Burger and the meat fillings are non-veg; breads, desserts, chai and the other add-ons are veg; Boiled Egg is egg. The mayos are marked veg (eggless).
- **Add-on choices:** groups marked single selection (Cold Drinks, Spice Level, Sugar Level) allow 0–1; "max 4" groups allow 0–4; the others allow any number of their options, from none to all. None is required.
- Main Course carries "Available from 3 PM" as its description. The menu has no timed availability, so it is a note for guests and nothing hides the dishes before 3 PM.
- The outlet address, contact phone and email are made up for the demo; the restaurant name, promotion line and colours come from the supplied logo and banner.

## Waiters on duty, notifications and customer accounts

- The seed puts the demo waiter on duty. Scan a table as a guest and join: the table goes to the waiter on duty, and their bell (top bar on a phone, sidebar on a computer) says "Table … is yours". Owner and manager see who is on duty on **Waiter assignments**, and can switch automatic assignment off or send table alerts to everyone there.
- Sign in as `waiter@…` and switch **I am on duty** off on **My tables**: their tables are released (or handed to another waiter on duty).
- On the guest page, tap the account button at the top right and sign in with any Indian mobile number (local runs show the code on screen). The account shows your name, the number (masked), a *veg only* setting the menu follows, and your current and previous orders, each opening to its details. Sign in with the same number at a later visit to see "Welcome back".
- After placing an order the guest app opens **Orders** and follows it live; confirm it on **Counter** and move it on **Kitchen** to watch the steps change. The waiter button sits where **Guest menu design → Customise → Call a waiter and Leave table** puts it (bottom bar, floating, or top bar).

## Phones

QR codes made by `pnpm dev` open on a phone on the same Wi-Fi. When they do not:

- **The address is wrong.** QR codes point to the network address `pnpm dev` prints. If this computer has several (Wi-Fi, Ethernet, VPN), it picks a home-network address (192.168…, then 10…, then 172.16–31…). Choose another with `pnpm dev --host 192.168.1.20` (or a hostname your network resolves), then show or print the codes again. Codes already printed keep the address they were made with.
- **The browser warns about the certificate.** The certificate is Wrangler's self-signed one; continue once on each device (Safari: Show Details, visit this website; Chrome: Advanced, Proceed). The guest and sign-in cookies need HTTPS, so plain `http://` addresses do not work.
- **The phone cannot reach the computer.** Some guest and office networks keep devices apart. Use a phone hotspot or a home Wi-Fi network, and allow port 8787 in this computer's firewall.
- **The menu cannot be shown right now.** The guest app is missing or out of date: restart `pnpm dev` (it builds when needed) or run `pnpm build`.

Locally, live updates on a phone use the same address over WebSockets; if a network blocks them, the pages still work and catch up when reloaded.

## Deployed

Staging and production never use any of this: `GUEST_BASE_URL` is set per environment (`docs/setup-and-deployment.md`, section F) to the public HTTPS address that serves `/t/<token>`, and there are no demo accounts or seed.
