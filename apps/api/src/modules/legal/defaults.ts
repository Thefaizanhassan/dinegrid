import type { LegalSlug } from '@dinegrid/shared';

/**
 * DineGrid's starting text for each legal page (D-219). It describes how the software works
 * today and leaves every company detail as a `{{key}}` placeholder. It is a starting point
 * for the operator and their lawyer, not legal advice, and makes no certification or
 * compliance claims. The Super Admin edits it in the console; edits are stored in D1.
 */
const TERMS = `Last updated: {{effective_date}}

These terms are an agreement between **{{company_name}}** ({{company_id}}), registered at {{registered_address}} ("DineGrid", "we"), and the restaurant business that registers an account ("the restaurant", "you"). Guests who order at a restaurant through DineGrid deal with that restaurant; the section "Guests" below explains what applies to them.

## 1. What DineGrid provides
DineGrid is software for restaurants: table QR menus and ordering, an order counter, kitchen and waiter screens, a floor view, billing and invoices, payment recording, staff accounts and, where approved, connections to authorised order integration partners. We provide the software as a hosted service. We do not prepare, sell or deliver food, and we are not a party to any sale between a restaurant and its guests.

## 2. Responsibilities
**DineGrid is responsible for:**
- running the service with reasonable care and skill, and keeping each restaurant's data separate from every other restaurant's;
- protecting the account data we hold as described in the [Data Processing and Security](/legal/data-security) page;
- telling restaurants about planned changes that materially affect them.

**The restaurant is responsible for:**
- its menu, prices, taxes (including GST registration, rates and invoices issued in its name), food safety, allergens and licences;
- the orders it accepts, the food and service it provides, refunds to its guests and complaints about them;
- its payment gateway account: online payments go to the restaurant's own account with its payment provider, under that provider's terms;
- the people it invites as staff, what each of them is allowed to do, and keeping passwords private;
- having a lawful basis to give us any personal data it enters, and telling its guests how it uses their data.

## 3. Accounts and plans
Registrations are reviewed before activation. Each plan has the limits shown on the pricing page or agreed with you in writing. Fees, billing periods and any restaurant-specific price are shown on your Subscription page. Refunds of subscription fees follow the [Refund and Cancellation Policy](/legal/refunds).

## 4. Acceptable use
You agree to follow the [Acceptable Use Policy](/legal/acceptable-use). We may suspend an account that breaks it, that does not pay, or where suspension is needed to protect guests, other restaurants or the service; we will tell you why unless the law prevents it.

## 5. Integrations
Connections to order platforms are only made through authorised partners and only after approval, as set out in the [Integration Policy for Restaurants](/legal/integrations). DineGrid does not log in to partner dashboards with your credentials.

## 6. Your data
You own the data you put into DineGrid. You can ask for an export of it while your account is open and for {{data_retention}} after it closes, after which it is deleted except where we must keep it by law.

## 7. Availability and changes
We aim to keep the service available but do not promise it will be uninterrupted. We may change features; if a change removes something you rely on, we will give reasonable notice.

## 8. Liability
To the extent the law allows, our total liability for any claim is limited to the fees you paid us in the three months before the claim, and we are not liable for indirect losses or lost profits. Nothing here limits liability that cannot be limited by law.

## 9. Guests
Guests use DineGrid to view a restaurant's menu, order and pay at that restaurant. The restaurant is the seller and is responsible for the order, the food, the bill and any refund. Personal data is handled as described in the [Privacy Policy](/legal/privacy).

## 10. Law and disputes
These terms are governed by the laws of India. Courts at {{governing_city}} have jurisdiction. Questions: {{support_email}}.
`;

const PRIVACY = `Last updated: {{effective_date}}

This policy explains how **{{company_name}}** ("DineGrid", "we") handles personal data in the DineGrid service. Restaurants using DineGrid decide why and how their guests' data is used; for that data, the restaurant is responsible and DineGrid processes it on the restaurant's behalf.

## Who we are
{{company_name}}, {{registered_address}}. Privacy questions: {{privacy_email}}. Grievance officer: {{grievance_officer}} ({{grievance_email}}).

## Data we handle
**Restaurant staff and owners:** name, email address, password (stored only as a salted hash), role, the outlets they work at, and a record of important actions (the activity log).

**Guests at a table:** the name a guest types (optional), the table and order details, and, if the guest verifies a phone number, that number and their order history at that restaurant. One-time codes are stored only as hashes and expire. Where an outlet takes orders only from guests who are there, the phone's location is compared with the outlet's when the guest joins a table and orders; it is not stored. A restaurant may also save a customer's name, phone number and a note, with their visits, spending, loyalty points and whether they agreed to hear about offers. A customer can ask the restaurant to remove this; bills stay, without the customer's details.

**Billing and payments:** bills, invoices and payment records of the restaurant. Card or UPI details are entered with the restaurant's payment provider, not stored by DineGrid.

**Technical data:** IP address and request details in server logs and for rate limiting, used for security and to keep the service running.

## Why we use it
To provide the service the restaurant signed up for, to keep it secure, to answer support requests, and to meet legal obligations. We do not sell personal data and do not use guests' data for advertising.

## Who we share it with
- the restaurant the data belongs to;
- our hosting provider (Cloudflare), which runs the service and stores its data in {{hosting_regions}};
- the restaurant's payment provider, when the restaurant connects its own account;
- an SMS provider, when phone verification is switched on;
- an authorised order integration partner, only for restaurants that asked for and were approved for that connection;
- authorities, where the law requires it.

## How long we keep it
While the restaurant's account is open, and for {{data_retention}} after it closes, unless the law requires longer (for example tax records).

## Your choices
You may ask for access to, correction of, or deletion of your personal data, and withdraw consent where we rely on it. Guests should contact the restaurant first; you can also write to {{privacy_email}}. We will respond within the time the law requires.

## Cookies
See the [Cookie Policy](/legal/cookies).

## Changes
We will post changes here and update the date above.
`;

const COOKIES = `Last updated: {{effective_date}}

DineGrid uses a small number of cookies and browser storage items that the service needs to work. As shipped, it sets **no advertising cookies and no third-party analytics**. If that changes, this page will be updated first.

## Cookies
- **__Host-dg_session**: keeps restaurant staff signed in to the console. HttpOnly and secure; it ends when they sign out or the session expires.
- **__Host-dg_guest**: remembers a guest's place at a table so their orders and bill can be shown. HttpOnly and secure; it ends when the guest leaves the table or the table is closed.

## Browser storage
The guest app keeps a few things only on the guest's own phone: the basket before ordering, the menu filter, and, for the mini games, the sound setting and best scores. They are not sent to the server and can be cleared in the browser settings.

## Your choices
These cookies are strictly necessary: without them the console cannot keep staff signed in and guests cannot order at a table. Blocking them in the browser stops those features working.

Questions: {{privacy_email}}.
`;

const DATA_SECURITY = `Last updated: {{effective_date}}

This page explains, for restaurants, how DineGrid processes the personal data they put into the service, and what each side is responsible for. It describes the measures in the software today; it is not a certification.

## Roles
The **restaurant** decides why and how its staff's and guests' data is used. **{{company_name}}** processes that data only to provide the service, on the restaurant's instructions given through the service and these terms.

## What DineGrid does
- **Separation between restaurants:** every request is checked on the server against the restaurant and outlets of the signed-in person; a restaurant or outlet number sent by a browser is never trusted on its own.
- **Access by role:** staff see and do only what their role allows (owner, restaurant or outlet manager, counter, waiter, kitchen, accountant); the server enforces it.
- **Passwords** are stored as salted PBKDF2 hashes. One-time codes are stored as hashes and expire.
- **Payment keys** a restaurant enters for its own payment account are encrypted (AES-GCM) with a key held as a server secret, and are never sent back to a browser.
- **Integration secrets** for authorised partners are encrypted the same way; partner messages are checked by signature.
- **Traffic** is served over HTTPS. Sign-in, one-time codes and public look-ups are rate limited.
- **Activity log:** important changes are recorded with who made them and when.
- **Hosting:** Cloudflare Workers, D1, R2 and Durable Objects, in {{hosting_regions}}.

## What the restaurant does
- invites only the staff who need access, gives each the smallest role that works, and removes people who leave;
- keeps passwords private and payment provider accounts secure;
- tells its guests how it uses their data, and answers their requests;
- tells us at {{security_email}} without delay if it suspects an account has been misused.

## Sub-processors
Cloudflare (hosting); the restaurant's own payment provider (when connected by the restaurant); an SMS provider (when phone verification is switched on); authorised order integration partners (only for restaurants approved for them). We will tell restaurants before adding a new sub-processor.

## Incidents
If we become aware of a breach affecting a restaurant's data, we will tell that restaurant without undue delay with what we know, and help it meet its own obligations.

## End of service
A restaurant can ask for an export of its data. Data is deleted {{data_retention}} after the account closes, except where the law requires us to keep it.

Report a security issue: {{security_email}}.
`;

const REFUNDS = `Last updated: {{effective_date}}

## Orders and bills at a restaurant
When you order at a restaurant through DineGrid, you buy from **that restaurant**. Cancelling an order, refunds for food or service, and how a refund is paid back are decided by the restaurant under its own policy and the law. Ask the restaurant's staff first. A restaurant can record refunds and credit notes in DineGrid; money paid online is returned through the restaurant's own payment provider.

Orders placed through Zomato, Swiggy or another platform are subject to that platform's cancellation and refund terms.

## DineGrid subscriptions (for restaurants)
- **Trial:** no charge during the trial; nothing is billed unless a plan is chosen.
- **Cancelling:** a restaurant may stop its subscription at the end of a billing period by writing to {{support_email}}. The account stays usable until the period ends.
- **Refunds:** fees for a period already started are not refunded, except where the service was unavailable for a significant part of it because of us, or where the law requires a refund. Ask within {{refund_days}} days of the charge.
- **Moving up a plan** takes effect once the payment is arranged; moving down takes effect from the next billing period.

Questions: {{support_email}}.
`;

const ACCEPTABLE_USE = `Last updated: {{effective_date}}

Restaurants and their staff must not use DineGrid to:
- break any law, including food safety, consumer, tax and data protection law;
- enter other people's personal data without a lawful reason, or use guests' data for purposes they were not told about;
- upload content that is unlawful, misleading, infringing or offensive, including menu photos the restaurant has no right to use;
- try to reach another restaurant's data, test or bypass security, or overload the service;
- share accounts or passwords, or let people who have left keep access;
- give DineGrid credentials for third-party dashboards, or ask us to scrape or automate other services;
- resell or copy the service without our written permission.

We may remove content or suspend accounts that break this policy, as described in the [Terms of Service](/legal/terms). Report misuse to {{support_email}}.
`;

const INTEGRATIONS = `Last updated: {{effective_date}}

This policy explains how DineGrid connects restaurants with order platforms such as Zomato and Swiggy.

## How connections work
- Zomato and Swiggy do not offer DineGrid a public order API. Orders can arrive automatically only through an **authorised integration partner** that has an agreement with the platform.
- A connection is made **only after** the restaurant asks for it on its Integrations page and the DineGrid Super Admin approves it.
- Partner messages are accepted only when correctly signed with the secret issued for that restaurant.
- Until a connection is live, staff can type platform orders into DineGrid themselves ("manual capture").

## What DineGrid will not do
- log in to a platform's restaurant dashboard with the restaurant's username or password;
- scrape partner dashboards or use private, undocumented endpoints;
- claim that an integration is working when it is not connected.

## Restaurant responsibilities
- hold a valid account with the platform and, where needed, with the integration partner, and accept their terms;
- keep dish matching (platform dish ↔ DineGrid dish) correct, prices included;
- accept, prepare and hand over platform orders and update their status;
- handle the platform's cancellations, refunds and payouts under the platform's terms.

## DineGrid responsibilities
- verify and record each incoming order once, never twice;
- show its source (Zomato, Swiggy, other) clearly to staff;
- send status updates back to the partner where the connection supports it;
- let the Super Admin suspend a connection that misbehaves.

Questions: {{support_email}}.
`;

const CONTACT = `## Support
- Email: {{support_email}}
- Phone: {{support_phone}}
- Hours: {{support_hours}}

Restaurant staff can also ask their restaurant's owner or manager, who can see every setting for the restaurant.

## Guests
For questions about an order, a bill, a refund or the food, please ask the restaurant's staff: the restaurant is responsible for them.

## Grievances
Grievance officer: {{grievance_officer}}, {{grievance_email}}. Please include your restaurant's name and, for a guest, the restaurant and date of the visit.

## Privacy and security
- Privacy: {{privacy_email}}
- Security issues: {{security_email}}

## Postal address
{{company_name}}, {{registered_address}}
`;

const ABOUT = `DineGrid is software for restaurants, run by {{company_name}}.

Guests scan the QR code on their table, see the restaurant's menu, order from their phone and follow the order as the kitchen prepares it. Staff see new orders at the counter, the kitchen sees what to cook at each station, waiters are told which tables need them, and the bill, payments and invoices are prepared in the same place. Orders typed in by staff, and from authorised order platform partners, arrive in the same list.

Each restaurant has its own account, staff, outlets, menu and data. DineGrid does not sell food or take orders for itself: every order is between a guest and the restaurant.

Contact: {{support_email}}.
`;

const DISCLAIMER = `Last updated: {{effective_date}}

- **Menus, prices, photos, allergens and dietary marks** (such as vegetarian) are entered by each restaurant. DineGrid does not check them. Ask the restaurant's staff if you have an allergy or dietary need.
- **Taxes and invoices** are calculated from the settings each restaurant enters and are issued in the restaurant's name. The restaurant is responsible for them being correct.
- **Order status** shows what the restaurant's staff and kitchen have recorded. It is not a promise of a time.
- **Mini games** are for fun while you wait. No prizes, no purchases, and nothing in them affects your order or bill.
- **These pages** are general information and not legal advice.
`;

export const DEFAULT_LEGAL: Record<LegalSlug, string> = {
  terms: TERMS,
  privacy: PRIVACY,
  cookies: COOKIES,
  'data-security': DATA_SECURITY,
  refunds: REFUNDS,
  'acceptable-use': ACCEPTABLE_USE,
  integrations: INTEGRATIONS,
  contact: CONTACT,
  about: ABOUT,
  disclaimer: DISCLAIMER,
};
