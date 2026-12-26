import { devices, expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/**
 * One restaurant's first day, through the real UI and API:
 * the public home page → register → Super Admin approves and sets the plan → outlet → invite → staff member joins
 * → floors, tables and QR codes → a guest scans a code → waiter assignment and handover
 * → branding with a logo → the menu, add-ons and outlet availability → a guest browses the
 * menu on a phone → two guests join a table, one verifies a phone number, and the waiter closes it → the
 * counter screen's alerts and automatic confirmation → kitchen stations, the kitchen display and
 * serving → a guest calls a waiter and asks for the bill → the live floor view → a waiter takes
 * an order at a table → bills, payments and the guest's view of them → sign out and in →
 * suspension and reactivation.
 */

const ADMIN = {
  email: process.env.E2E_ADMIN_EMAIL ?? 'admin@e2e.dinegrid.test',
  password: process.env.E2E_ADMIN_PASSWORD ?? 'e2e-admin-password',
};
const run = Date.now().toString(36);
const OWNER = {
  name: 'Asha Rao',
  email: `owner-${run}@e2e.dinegrid.test`,
  password: 'owner-password-1',
};
const RESTAURANT = `Masala House ${run}`;
const SLUG = `masala-house-${run}`;
const WAITER = {
  name: 'Ravi Kumar',
  email: `waiter-${run}@e2e.dinegrid.test`,
  password: 'waiter-password-1',
};
const LOGO = fileURLToPath(new URL('./fixtures/logo.png', import.meta.url));
const DISH = fileURLToPath(new URL('./fixtures/dish.png', import.meta.url));
/** jsQR, put into the page to read the QR codes the console draws, as a phone would. */
const JSQR = createRequire(import.meta.url).resolve('jsqr/dist/jsQR.js');

test.describe.configure({ mode: 'serial' });

let owner: Page;
let admin: Page;
let waiter: Page;
let acceptUrl: string;
let qrPath: string;

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  // The registration form in the footer has an email and a password field too.
  const card = page.locator('form.auth-card');
  await card.getByLabel('Email').fill(email);
  await card.getByLabel('Password').fill(password);
  await card.getByRole('button', { name: 'Sign in' }).click();
}

/** One part of a restaurant's page in the Super Admin (Overview, Plan and price, …). */
function tab(page: Page, name: string) {
  return page
    .getByRole('group', { name: 'Parts of this restaurant' })
    .getByRole('button', { name: new RegExp(`^${name}`) });
}

/** The guest app's bottom bar (D-214): Menu, Orders and Table. */
async function guestTab(page: Page, name: 'Menu' | 'Orders' | 'Table') {
  await page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .click();
}

/** The guest has joined: the Table tab says where they sit; back to the menu after. */
async function expectSeated(page: Page, code: string) {
  await guestTab(page, 'Table');
  await expect(page.getByRole('heading', { name: `You are at table ${code}` })).toBeVisible();
  await guestTab(page, 'Menu');
}

/** After ordering, the Orders tab follows the order (D-214). */
function tracker(page: Page, number: number | string) {
  return page.locator('section.tracker').filter({ hasText: `Order #${number} ·` });
}

/** The waiter button in the bottom bar opens calls, the bill and leaving the table. */
async function openHelp(page: Page) {
  await page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('button', { name: 'Waiter' })
    .click();
  return page.getByRole('dialog').getByRole('region', { name: 'Need anything?' });
}

async function newPage(browser: Browser) {
  const context = await browser.newContext();
  return context.newPage();
}

test.beforeAll(async ({ browser }) => {
  owner = await newPage(browser);
  admin = await newPage(browser);
});

test.afterAll(async () => {
  await waiter?.context().close();
  await owner.context().close();
  await admin.context().close();
});

/**
 * A new account lands on Account until its email is verified (D-227). Local runs have no
 * email service, so the page offers the link itself (development only); "Send the link
 * again" says why nothing was emailed.
 */
async function verifyEmail(page: Page) {
  await expect(page.getByRole('heading', { name: 'Verify your email address' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send the link again' }).click();
  await expect(page.getByText('Email is not set up on this server yet.')).toBeVisible();
  await page.getByRole('link', { name: 'open the verification link' }).click();
  await expect(
    page.getByText('Your email address is verified. Welcome to DineGrid!'),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/verify-email$/);
  await page.getByRole('link', { name: 'Open the console' }).click();
}

test('a visitor reads the public home page and finds sign-in and registration', async () => {
  await owner.goto('/');
  await expect(owner).toHaveURL(/\/$/);
  await expect(owner.getByRole('heading', { level: 1 })).toContainText('Run every table');
  await expect(owner).toHaveTitle(/DineGrid/);
  // Headings on the dark sections are light, not the console's dark ink.
  for (const name of [/Every station sees/, /Open your first table/]) {
    await expect(owner.getByRole('heading', { name })).not.toHaveCSS('color', 'rgb(22, 25, 26)');
  }
  // The page's anchors lead to its own sections.
  await owner
    .getByRole('navigation', { name: 'Website' })
    .getByRole('link', { name: 'How it works' })
    .click();
  await expect(owner).toHaveURL(/#flow$/);
  await expect(owner.getByRole('heading', { name: /Scan, order, cook, serve/ })).toBeInViewport();
  // Staff sign in from the header; the login page leads back home.
  await owner.getByRole('banner').getByRole('link', { name: 'Sign in' }).click();
  await expect(owner).toHaveURL(/\/login$/);
  await owner.getByRole('link', { name: /Back to the DineGrid home page/ }).click();
  await expect(owner).toHaveURL(/\/$/);
  // Restaurant owners register from the hero.
  await owner.getByRole('link', { name: 'Register your restaurant' }).first().click();
  await expect(owner).toHaveURL(/\/register$/);
  await expect(owner.getByRole('heading', { name: 'Register your restaurant' })).toBeVisible();

  // The price list shows the plans offered for sign-up, straight from the API.
  const offered = (await (await owner.request.get('/api/v1/plans')).json()).data.plans as {
    code: string;
    name: string;
    priceYearlyMinor: number;
  }[];
  expect(offered.length).toBeGreaterThan(0);
  const rupees = (minor: number) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
    }).format(minor / 100);
  await owner.goto('/');
  await owner
    .getByRole('navigation', { name: 'Website' })
    .getByRole('link', { name: 'Pricing' })
    .click();
  await expect(owner).toHaveURL(/#pricing$/);
  const pricing = owner.getByRole('region', { name: /Pick a plan/ });
  const plans = pricing.getByRole('list', { name: /^Plans/ }).getByRole('listitem', {
    name: /./,
  });
  await expect(plans).toHaveCount(offered.length);
  await pricing.getByRole('button', { name: /^Yearly/ }).click();
  await expect(pricing.getByRole('button', { name: /^Yearly/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  for (const plan of offered) {
    const card = pricing.getByRole('listitem', { name: plan.name, exact: true });
    const price = rupees(plan.priceYearlyMinor).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await expect(card).toContainText(new RegExp(`${price}\\s*/ year`));
  }
  // Choosing a plan opens the sign-up form with that plan and period already chosen.
  await pricing.getByRole('link', { name: 'Start a free trial of Professional' }).click();
  await expect(owner).toHaveURL(/\/register\?plan=professional&period=yearly$/);
  await expect(owner.getByRole('radio', { name: /Professional/ })).toBeChecked();
  await expect(owner.getByRole('button', { name: 'Yearly' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(owner.getByText(/free trial of Professional/)).toBeVisible();
});

test('a visitor is sent to sign in, and wrong passwords are refused', async () => {
  await owner.goto('/branches');
  await expect(owner).toHaveURL(/\/login\?next=%2Fbranches/);
  await signIn(owner, 'nobody@e2e.dinegrid.test', 'not-the-password');
  await expect(owner.getByRole('alert')).toContainText(/invalid|incorrect/i);
});

test('an owner registers a restaurant and waits for approval', async () => {
  // Arriving with another plan chosen, the owner switches to Professional; the choice is
  // kept in the address, so a reload keeps it.
  await owner.goto('/register?plan=enterprise');
  await expect(owner.getByRole('radio', { name: /Enterprise/ })).toBeChecked();
  await owner.getByRole('radio', { name: /Professional/ }).check();
  await expect(owner).toHaveURL(/plan=professional/);
  await owner.reload();
  await expect(owner.getByRole('radio', { name: /Professional/ })).toBeChecked();
  await expect(owner.getByText(/free trial of Professional/)).toBeVisible();
  await owner.getByLabel('Restaurant name').fill(RESTAURANT);
  await expect(owner.getByLabel(/Restaurant address/)).toHaveValue(SLUG);
  await expect(owner.getByText(`${SLUG} is available`)).toBeVisible();
  await owner.getByLabel('Your name').fill(OWNER.name);
  await owner.getByLabel('Email').fill(OWNER.email);
  await owner.getByLabel('Password').fill('short');
  await owner.getByRole('button', { name: 'Create restaurant' }).click();
  await expect(owner.getByText('Password must be at least 10 characters')).toBeVisible();
  await expect(owner.getByText('Mobile number is required')).toBeVisible();
  await owner.getByLabel('Mobile number').fill('98765 43210');

  await owner.getByLabel('Password').fill(OWNER.password);
  await owner.getByRole('button', { name: 'Create restaurant' }).click();
  // Until the email is verified only Account works (D-227).
  await verifyEmail(owner);
  await expect(owner.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await expect(owner.getByText(/waiting for approval/)).toBeVisible();
  // While pending, only the dashboard and subscription are offered.
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Outlets' })).toHaveCount(0);
  await nav.getByRole('link', { name: 'Subscription' }).click();
  await expect(owner.getByRole('heading', { name: 'Professional' })).toBeVisible();
  await expect(owner.getByText('Free trial').first()).toBeVisible();
});

test('the Super Admin approves the restaurant and records a paid plan', async () => {
  await signIn(admin, ADMIN.email, ADMIN.password);
  // The Super Admin lands on the growth figures, then opens the restaurant list.
  await expect(admin.getByRole('heading', { name: 'Growth' })).toBeVisible();
  await expect(admin.getByText('Orders, last 30 days')).toBeVisible();
  await admin
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Restaurants' })
    .click();
  await expect(admin.getByRole('heading', { name: 'Restaurants' })).toBeVisible();
  await admin.getByLabel('Search').fill(SLUG);
  await admin.getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('link', { name: RESTAURANT }).click();
  await expect(admin.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await admin.getByRole('button', { name: 'Approve' }).click();
  await expect(admin.getByText(`${RESTAURANT} is approved.`)).toBeVisible();

  await admin.getByRole('button', { name: 'Change subscription' }).click();
  const form = admin.getByRole('dialog', { name: 'Set subscription' });
  await form.getByLabel('Status').selectOption('active');
  await form.getByLabel('Plan').selectOption('professional');
  await form.getByLabel('Billing period').selectOption('yearly');
  const nextYear = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  // What to collect: the plan's yearly price, there being no discount and no own price.
  await expect(form.getByText('To collect for one year')).toBeVisible();
  await form.getByLabel('Paid until').fill(nextYear);
  await form.getByLabel('Note (optional)').fill('Paid by bank transfer');
  await form.getByRole('button', { name: 'Save subscription' }).click();
  await expect(admin.getByText('Subscription saved.')).toBeVisible();
  await expect(admin.getByText(/Professional · Active/)).toBeVisible();
});

test('the owner adds an outlet', async () => {
  await owner.goto('/dashboard');
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Outlets' }).click();
  await owner.getByRole('button', { name: 'Add outlet' }).click();
  await owner.getByLabel('Outlet name').fill('Indiranagar');
  await owner.getByLabel('Outlet code').fill('blr-01');
  await owner.getByLabel('Address', { exact: true }).fill('12, 100 Feet Road');
  await owner.getByLabel('City').fill('Bengaluru');
  await owner.getByLabel('State').selectOption({ label: 'Karnataka' });
  await owner.getByLabel('PIN code').fill('560038');
  await owner.getByLabel('GSTIN (optional)').fill('27AAPFU0939F1ZV');
  await owner.getByRole('button', { name: 'Create outlet' }).click();
  // Client-side check: a Maharashtra GSTIN for a Karnataka outlet.
  await expect(owner.getByText('GSTIN does not belong to the selected state')).toBeVisible();
  await owner.getByLabel('GSTIN (optional)').fill('');
  await owner.getByRole('button', { name: 'Create outlet' }).click();
  await expect(owner.getByText('Indiranagar saved.')).toBeVisible();
  await expect(owner.getByRole('cell', { name: 'BLR-01' })).toBeVisible();
});

test('the owner invites a waiter for that outlet', async () => {
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Staff' })
    .click();
  await owner.getByRole('button', { name: 'Invite staff' }).click();
  await owner.getByLabel('Role').selectOption('waiter');
  await owner.getByRole('button', { name: 'Create invitation' }).click();
  // Name and mobile number are required; the email is optional (D-227).
  await expect(owner.getByText('Choose at least one branch')).toBeVisible();
  await expect(owner.getByText('Mobile number is required')).toBeVisible();
  await owner.getByLabel('Name', { exact: true }).fill(WAITER.name);
  await owner.getByLabel('Mobile number').fill('91234 56789');
  await owner.getByLabel('Email (optional)').fill(WAITER.email);
  await owner.getByLabel('Indiranagar (BLR-01)').check();
  await owner.getByRole('button', { name: 'Create invitation' }).click();
  await expect(owner.getByText(`Invitation created for ${WAITER.name}.`)).toBeVisible();
  // No email service in local runs: the page says so, and the link is there to share.
  await expect(owner.getByText(/Email is not set up yet; share the link/)).toBeVisible();
  acceptUrl = await owner.getByLabel('Invitation link').inputValue();
  expect(acceptUrl).toMatch(/\/accept-invite#token=[\w-]{20,}$/);
  // The copy button really copies (D-225).
  await owner.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await owner.getByRole('button', { name: 'Copy link' }).click();
  await expect(owner.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await owner.evaluate(() => navigator.clipboard.readText())).toBe(acceptUrl);
  // Send WhatsApp opens wa.me with the owner's message (stubbed: no traffic leaves the test).
  await owner
    .context()
    .route('https://wa.me/**', (route) =>
      route.fulfill({ contentType: 'text/plain', body: 'WhatsApp' }),
    );
  const [whatsapp] = await Promise.all([
    owner.context().waitForEvent('page'),
    owner.getByRole('button', { name: 'Send WhatsApp' }).click(),
  ]);
  const wa = new URL(whatsapp.url());
  expect(wa.origin + wa.pathname).toBe('https://wa.me/919123456789');
  expect(wa.searchParams.get('text')).toBe(
    `Hi ${WAITER.name}!\n\nYou've been invited to join ${RESTAURANT} on DineGrid as a Waiter.\n\n` +
      `Click below to accept your invitation:\n${acceptUrl}\n\nWelcome to the team!`,
  );
  await whatsapp.close();
  await expect(owner.getByRole('cell', { name: WAITER.email })).toBeVisible();
  await expect(owner.getByRole('cell', { name: '+91 91234 56789' })).toBeVisible();
});

test('the waiter accepts and sees only what a waiter may see', async ({ browser }) => {
  waiter = await newPage(browser);
  await waiter.goto(acceptUrl);
  await expect(waiter.getByText(RESTAURANT)).toBeVisible();
  await waiter.getByLabel('Your name').fill(WAITER.name);
  await waiter.getByLabel('Choose a password').fill(WAITER.password);
  await waiter.getByRole('button', { name: 'Create account and join' }).click();
  // Staff go straight in: no verification email, no frozen account (D-245).
  await expect(waiter.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await expect(waiter.getByRole('main').getByText('Waiter', { exact: true })).toBeVisible();
  const nav = waiter.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Outlets' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Staff' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Activity log' })).toHaveCount(0);
  // Typing the address does not get past the server either.
  await waiter.goto('/staff');
  await expect(waiter.getByRole('alert')).toContainText(/permission|not allowed|forbidden/i);
  // The same link cannot be used twice.
  await waiter.goto(acceptUrl);
  await expect(waiter.getByRole('alert')).toBeVisible();

  await owner.reload();
  await expect(owner.getByRole('cell', { name: /Ravi Kumar/ })).toBeVisible();
});

test('the owner sets up floors and tables with QR codes', async () => {
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Tables & QR' })
    .click();
  // One outlet: chosen automatically.
  await expect(owner).toHaveURL(/\/tables\?outlet=/);
  await expect(owner.getByText('Add a floor first')).toBeVisible();
  await owner.getByRole('button', { name: 'Add floor' }).click();
  await owner.getByLabel('New floor name').fill('Ground floor');
  await owner.getByRole('button', { name: 'Save floor' }).click();
  await expect(owner.getByText('Floor Ground floor added.')).toBeVisible();

  await owner.getByRole('button', { name: 'Add table' }).click();
  for (const code of ['t1', 't2']) {
    await owner.getByLabel('Table code').fill(code);
    await owner.getByRole('button', { name: 'Save table' }).click();
    await expect(
      owner.getByText(`Table ${code.toUpperCase()} added with its QR code.`),
    ).toBeVisible();
  }
  await owner.getByLabel('Table code').fill('T1');
  await owner.getByRole('button', { name: 'Save table' }).click();
  await expect(owner.getByText('Another table of this outlet has this code')).toBeVisible();
  await owner.getByLabel('Seats').fill('99');
  await owner.getByLabel('Table code').fill('T3');
  await owner.getByRole('button', { name: 'Save table' }).click();
  await expect(owner.getByText('At most 50 seats')).toBeVisible();

  await owner.getByRole('button', { name: 'QR code of table T1' }).click();
  await expect(owner.getByRole('img', { name: 'QR code for table T1' })).toBeVisible();
  const href = await owner.getByRole('link', { name: /\/t\// }).getAttribute('href');
  expect(href).toMatch(/\/t\/[\w-]{32}$/);
  qrPath = new URL(href ?? '').pathname;

  await owner.getByRole('button', { name: 'New QR code for table T2' }).click();
  await owner.getByRole('alertdialog').getByRole('button', { name: 'Make new code' }).click();
  await expect(owner.getByText('New QR code made for table T2.', { exact: false })).toBeVisible();

  await owner.getByRole('link', { name: 'Print QR codes' }).click();
  await expect(owner).toHaveURL(/\/tables\/print\?outlet=/);
  await expect(owner.getByRole('img', { name: /QR code for table T[12]/ })).toHaveCount(2);
  await expect(owner.getByText('Table T1', { exact: true })).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Print' })).toBeVisible();
});

test('a guest scanning the QR code sees the restaurant and the table', async ({ browser }) => {
  const guest = await newPage(browser);
  await guest.goto(qrPath);
  await expect(guest.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await expect(guest.getByText('Indiranagar')).toBeVisible();
  await expect(guest.getByText('Table T1', { exact: true }).first()).toBeVisible();
  await expect(guest.getByText('Ground floor')).toBeVisible();
  await expect(guest.getByText('The menu is not available yet.')).toBeVisible();
  await guest.goto(`/t/${'A'.repeat(32)}`);
  await expect(guest.getByRole('heading', { name: 'This QR code is not active' })).toBeVisible();
  await guest.context().close();
});

test('the owner gives a table to the waiter, who hands it back', async () => {
  await owner.goto('/dashboard');
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Waiter assignments' })
    .click();
  await owner
    .getByLabel('Waiter for table T1')
    .selectOption({ label: `${WAITER.name} (off duty, 0 tables)` });
  await owner.getByRole('button', { name: 'Assign table T1' }).click();
  await expect(owner.getByText(`Table T1 is now served by ${WAITER.name}.`)).toBeVisible();

  const nav = waiter.getByRole('navigation', { name: 'Main' });
  await waiter.goto('/dashboard');
  await expect(nav.getByRole('link', { name: 'Waiter assignments' })).toHaveCount(0);
  await nav.getByRole('link', { name: 'My tables' }).click();
  await expect(waiter.getByRole('heading', { name: 'Table T1' })).toBeVisible();
  await waiter
    .getByLabel('Hand table T1 to')
    .selectOption({ label: `${OWNER.name} (off duty, 0 tables)` });
  await waiter.getByRole('button', { name: 'Hand over', exact: true }).click();
  await expect(waiter.getByText(`Table T1 handed over to ${OWNER.name}.`)).toBeVisible();
  await expect(waiter.getByText('No tables are assigned to you in this outlet.')).toBeVisible();
  // A waiter sees tables but cannot change them.
  await nav.getByRole('link', { name: 'Tables & QR' }).click();
  await expect(waiter.getByRole('cell', { name: 'T1', exact: true })).toBeVisible();
  await expect(waiter.getByRole('button', { name: 'Add floor' })).toHaveCount(0);

  await owner.reload();
  const row = owner.getByRole('row', { name: /T1/ });
  await expect(row.getByRole('cell', { name: OWNER.name })).toBeVisible();
  await owner.getByRole('button', { name: 'History of table T1' }).click();
  await expect(owner.getByText(`${WAITER.name} from`)).toBeVisible();
  await expect(owner.getByText(/\(Handed over\)/)).toBeVisible();
});

test('the owner sets branding with a logo', async () => {
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Profile & branding' })
    .click();
  await owner.getByLabel('Upload logo').setInputFiles(LOGO);
  const logo = owner.getByRole('img', { name: `Logo of ${RESTAURANT}` });
  await expect(logo).toBeVisible();
  // The image really loads from R2 through the media route.
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(128);

  await owner.getByLabel('Promotion message').fill('20% off on weekdays');
  await owner.getByLabel('Website').fill('not a url');
  await owner.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(owner.getByText(/full web address/)).toBeVisible();
  await owner.getByLabel('Website').fill('https://masala.example.com');
  await owner.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(owner.getByText('Profile saved.')).toBeVisible();

  await owner.reload();
  await expect(owner.getByLabel('Promotion message')).toHaveValue('20% off on weekdays');
  await expect(owner.getByRole('img', { name: `Logo of ${RESTAURANT}` })).toBeVisible();

  // Reviews and feedback after service (D-228): https links only, then turned on.
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Reviews & feedback' })
    .click();
  await expect(owner.getByText('No feedback yet.', { exact: false })).toBeVisible();
  await owner.getByLabel('Show reviews and feedback to guests after service').check();
  await owner.getByLabel('Google review link').fill('http://g.page/masala');
  await owner.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(owner.getByText('Use a full https:// address')).toBeVisible();
  await owner.getByLabel('Google review link').fill('https://g.page/r/masala-house/review');
  await owner.getByRole('button', { name: 'Add a link' }).click();
  await owner.getByLabel('Link 1 name').fill('Zomato');
  await owner.getByLabel('Link 1 address').fill('https://www.zomato.com/masala-house');
  await owner.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    owner.getByText('Saved. Guests see these links once their bill is issued.'),
  ).toBeVisible();
});

test('the owner builds the menu with add-ons, a photo and outlet availability', async () => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Menu', exact: true }).click();
  await expect(owner.getByText('No categories yet.')).toBeVisible();
  await owner.getByRole('button', { name: 'Add category' }).click();
  await owner.getByLabel('New category name').fill('Starters');
  await owner.getByRole('button', { name: 'Save category' }).click();
  await expect(owner.getByText('Category Starters added.')).toBeVisible();

  await owner.getByRole('link', { name: 'Add-on groups' }).click();
  await owner.getByRole('button', { name: 'Add group' }).click();
  await owner.getByLabel('Group name').fill('Dips');
  await owner.getByLabel('Most choices').fill('2');
  await owner.getByLabel('Option 1 name').fill('Mint chutney');
  await owner.getByRole('button', { name: 'Add another option' }).click();
  await owner.getByLabel('Option 2 name').fill('Cheese dip');
  await owner.getByLabel('Option 2 price (₹)').fill('30');
  await owner.getByRole('button', { name: 'Add group' }).click();
  await expect(owner.getByText('Dips added.')).toBeVisible();
  await expect(owner.getByRole('cell', { name: 'Optional, up to 2' })).toBeVisible();

  await owner.getByRole('link', { name: 'Back to the menu' }).click();
  await owner.getByRole('link', { name: 'Add item' }).click();
  await owner.getByLabel('Item name').fill('Paneer Tikka');
  await owner.getByLabel('Variant 1 name').fill('Half');
  await owner.getByLabel('Variant 1 price (₹)').fill('180');
  await owner.getByRole('button', { name: 'Add another price' }).click();
  await owner.getByLabel('Variant 2 name').fill('Full');
  await owner.getByLabel('Dips').check();
  await owner.getByRole('button', { name: 'Add item' }).click();
  // Checked in the browser first; the server checks again.
  await expect(owner.getByText('Enter a price')).toBeVisible();
  await owner.getByLabel('Variant 2 price (₹)').fill('320');
  await owner.getByRole('button', { name: 'Add item' }).click();
  await expect(owner.getByText('Paneer Tikka added. You can add a photo now.')).toBeVisible();

  await owner.getByLabel('Upload photo').setInputFiles(DISH);
  const photo = owner.getByRole('img', { name: 'Photo of Paneer Tikka' });
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(240);
  // The photo raised the item's version; saving the form afterwards still works.
  await owner.getByLabel('Variant 1 price (₹)').fill('190');
  await owner.getByRole('button', { name: 'Save item' }).click();
  await expect(owner.getByText('Paneer Tikka saved.')).toBeVisible();
  const row = owner.getByRole('row', { name: /Paneer Tikka/ });
  await expect(row.getByRole('cell', { name: 'Half ₹190.00 · Full ₹320.00' })).toBeVisible();
  await expect(row.getByRole('cell', { name: 'Dips' })).toBeVisible();

  await owner.getByRole('link', { name: 'Add item' }).click();
  await owner.getByLabel('Item name').fill('Chicken Wings');
  await owner.getByLabel('Food type').selectOption('non_veg');
  await owner.getByLabel('Variant 1 price (₹)').fill('260');
  await owner.getByRole('button', { name: 'Add item' }).click();
  await expect(owner.getByText('Chicken Wings added. You can add a photo now.')).toBeVisible();

  await nav.getByRole('link', { name: 'Menu availability' }).click();
  await owner.getByLabel('Availability of Paneer Tikka').selectOption('sold_out');
  await expect(owner.getByText('Paneer Tikka: sold out at Indiranagar.')).toBeVisible();
  await nav.getByRole('link', { name: 'Menu', exact: true }).click();
  await expect(owner.getByText('Sold out in 1 outlet')).toBeVisible();

  // The waiter reads the menu but cannot change it.
  const waiterNav = waiter.getByRole('navigation', { name: 'Main' });
  await waiter.goto('/dashboard');
  await waiterNav.getByRole('link', { name: 'Menu', exact: true }).click();
  await expect(waiter.getByText('Paneer Tikka')).toBeVisible();
  await expect(waiter.getByRole('link', { name: 'Add item' })).toHaveCount(0);
  await expect(waiter.getByRole('link', { name: 'Edit Paneer Tikka' })).toHaveCount(0);
  await expect(waiterNav.getByRole('link', { name: 'Menu availability' })).toHaveCount(0);
});

test('the owner drags the categories into order and the menu follows', async () => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Menu', exact: true }).click();
  await owner.getByRole('button', { name: 'Add category' }).click();
  await owner.getByLabel('New category name').fill('Drinks');
  await owner.getByRole('button', { name: 'Save category' }).click();
  const order = owner.getByRole('main').getByRole('heading', { level: 3 });
  await expect(order).toHaveText(['Starters', 'Drinks']);

  // Drag Drinks above Starters (D-246).
  const drinks = await owner.getByRole('button', { name: /^Move Drinks/ }).boundingBox();
  const starters = await owner.getByRole('button', { name: /^Move Starters/ }).boundingBox();
  if (!drinks || !starters) throw new Error('no drag handles');
  await owner.mouse.move(drinks.x + drinks.width / 2, drinks.y + drinks.height / 2);
  await owner.mouse.down();
  await owner.mouse.move(starters.x + starters.width / 2, starters.y - 5, { steps: 5 });
  await owner.mouse.up();
  await expect(owner.getByText('The new order is not saved yet.')).toBeVisible();
  await owner.getByRole('button', { name: 'Save order' }).click();
  await expect(owner.getByText('Category order saved.')).toBeVisible();
  await expect(order).toHaveText(['Drinks', 'Starters']);
  await owner.reload();
  await expect(order).toHaveText(['Drinks', 'Starters']);
  await nav.getByRole('link', { name: 'Menu', exact: true }).click();

  // The arrow keys do the same; Undo forgets an order that was not saved.
  await owner.getByRole('button', { name: /^Move Drinks/ }).press('ArrowDown');
  await owner.getByRole('button', { name: 'Undo' }).click();
  await expect(owner.getByRole('button', { name: 'Move Drinks, position 1 of 2' })).toBeVisible();
  await owner.getByRole('button', { name: 'Archive category Drinks' }).click();
  await expect(owner.getByText('Category Drinks archived.')).toBeVisible();
});

test('a guest browses the outlet menu on a phone', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const guest = await context.newPage();
  await guest.goto(qrPath);
  await expect(guest.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await expect(guest.getByText('Table T1', { exact: true }).first()).toBeVisible();
  const starters = guest.getByRole('region', { name: 'Starters' });
  const paneer = starters.getByRole('button', { name: /Paneer Tikka/ });
  const wings = starters.getByRole('button', { name: /Chicken Wings/ });
  await expect(paneer).toContainText('Half ₹190 · Full ₹320');
  await expect(paneer).toContainText('Sold out');
  await expect(wings).toContainText('₹260');

  await guest.getByLabel('Veg only').check();
  await expect(wings).toHaveCount(0);
  await guest.getByLabel('Veg only').uncheck();
  await guest.getByLabel('Search the menu').fill('wings');
  await expect(paneer).toHaveCount(0);
  await expect(wings).toBeVisible();
  await guest.getByLabel('Search the menu').fill('biryani');
  await guest.getByRole('button', { name: 'Show the whole menu' }).click();
  await expect(paneer).toBeVisible();

  await paneer.click();
  const sheet = guest.getByRole('dialog', { name: /Paneer Tikka/ });
  await expect(sheet.getByText('Sold out right now')).toBeVisible();
  await expect(sheet.getByText('Optional, up to 2')).toBeVisible();
  await expect(sheet.getByRole('listitem').filter({ hasText: 'Cheese dip' })).toContainText('+₹30');
  const photo = sheet.getByRole('img', { name: 'Photo of Paneer Tikka' });
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(240);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);

  // Back in stock: the guest sees it on the next visit, with no sign-in anywhere.
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Menu availability' })
    .click();
  await owner.getByLabel('Availability of Paneer Tikka').selectOption('available');
  await expect(owner.getByText('Paneer Tikka: available at Indiranagar.')).toBeVisible();
  await guest.reload();
  await expect(paneer).toBeVisible();
  await expect(paneer).not.toContainText('Sold out');
  await context.close();
});

test('two guests join a table, order live with the waiter, and the waiter closes it', async ({
  browser,
}) => {
  const phones = await Promise.all([
    browser.newContext({ ...devices['Pixel 7'] }),
    browser.newContext({ ...devices['Pixel 7'] }),
  ]);
  const [meera, second] = await Promise.all(phones.map((c) => c.newPage()));
  if (!meera || !second) throw new Error('no phone');

  // Reading the menu alone does not open the table; joining is a deliberate tap.
  await meera.goto(qrPath);
  const join = meera.getByRole('region', { name: 'Join table T1' });
  await join.getByLabel(/Your first name/).fill('Meera');
  await join.getByRole('button', { name: 'Join table' }).click();
  await guestTab(meera, 'Table');
  await expect(meera.getByRole('heading', { name: 'You are at table T1' })).toBeVisible();
  await expect(meera.getByText('1 person at this table: You (Meera)')).toBeVisible();

  // Optional phone sign-in from the account button (D-214). Local runs use the development
  // provider: no SMS is sent and the page shows the code.
  await meera.getByRole('button', { name: 'Account and sign in' }).click();
  const verifyPhone = meera.getByRole('group', { name: /Sign in with your phone/ });
  await verifyPhone.getByLabel('Mobile number').fill('98765 43210');
  await verifyPhone.getByRole('button', { name: 'Send code' }).click();
  await expect(verifyPhone.getByText('We sent a 6-digit code to +91 ••••••3210.')).toBeVisible();
  const devCode = await verifyPhone.getByRole('note').locator('strong').textContent();
  await verifyPhone.getByLabel('Code').fill(devCode ?? '');
  await verifyPhone.getByRole('button', { name: 'Verify', exact: true }).click();
  const account = meera.locator('.account');
  await expect(account).toContainText('+91 ••••••3210');
  // The number is her account with the restaurant (D-211), first saved now.
  await expect(
    meera.getByText('You are saved as a guest of this restaurant, Meera.'),
  ).toBeVisible();
  await guestTab(meera, 'Table');

  // Live updates (Task 3.1): Meera's phone shows the second guest without reloading.
  await second.goto(qrPath);
  await second.getByRole('button', { name: 'Join table' }).click();
  await guestTab(second, 'Table');
  await expect(second.getByText('2 people at this table: You and Meera')).toBeVisible();
  await expect(meera.getByText('2 people at this table: You (Meera) and Guest 2')).toBeVisible();

  // The waiter keeps the Orders page open; new orders appear on it by themselves.
  await waiter
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Orders' })
    .click();
  await expect(waiter.getByText(/No new orders/)).toBeVisible();
  await expect(waiter.getByText('Live', { exact: true })).toBeVisible();

  // Meera orders from her phone: two half plates of Paneer Tikka with cheese dip. The
  // phone shows the price; the server prices the order again before taking it.
  await guestTab(meera, 'Menu');
  await meera
    .getByRole('region', { name: 'Starters' })
    .getByRole('button', { name: /Paneer Tikka/ })
    .click();
  const dish = meera.getByRole('dialog', { name: /Paneer Tikka/ });
  await dish.getByRole('radio', { name: /Half/ }).check();
  await dish.getByRole('checkbox', { name: /Cheese dip/ }).check();
  await dish.getByRole('button', { name: 'One more' }).click();
  await dish.getByRole('button', { name: 'Add to order · ₹440' }).click();
  await expect(dish).toHaveCount(0);
  await meera.getByRole('button', { name: /View order · 2 items · ₹462/ }).click();
  const basket = meera.getByRole('dialog', { name: 'Your order' });
  await expect(basket).toContainText('Cheese dip');
  await basket.getByRole('button', { name: 'Place order · ₹462' }).click();
  // The phone moves to the Orders tab and follows the order step by step (D-214).
  const meeraTracker = tracker(meera, 1);
  await expect(meeraTracker).toContainText('Waiting for the restaurant');
  await expect(meeraTracker.locator('[aria-current="step"]')).toContainText('Confirmed');
  const meeraOrders = meera.getByRole('region', { name: 'Orders at this table' });
  await expect(meeraOrders).toContainText('Sent, waiting for the staff');
  await expect(meera.getByRole('button', { name: /View order/ })).toHaveCount(0);

  // It reaches the waiter's screen without a refresh; the confirmation reaches Meera's phone
  // the same way.
  await expect(waiter.getByText('New order #1 from table T1.')).toBeVisible();
  const order = waiter.getByRole('listitem', { name: 'Order #1' });
  await expect(order).toContainText('Table T1');
  await expect(order).toContainText('Meera');
  await expect(order).toContainText('2 × Paneer Tikka (Half)');
  await expect(order).toContainText('Cheese dip');
  await expect(order).toContainText('Total ₹462.00');
  await order.getByRole('button', { name: 'Confirm order #1' }).click();
  await expect(waiter.getByText('Order #1 for table T1 is confirmed.')).toBeVisible();
  await expect(waiter.getByText(/No new orders/)).toBeVisible();
  await waiter.getByRole('button', { name: 'Confirmed', exact: true }).click();
  await expect(waiter.getByRole('listitem', { name: 'Order #1' })).toContainText(
    `Confirmed by ${WAITER.name}`,
  );
  await expect(meeraOrders).toContainText('Confirmed by the staff');
  await expect(meeraTracker).toContainText('Confirmed by the staff');
  // Her account lists the order with this visit, and opens it in full.
  await meera.getByRole('button', { name: 'Your account' }).click();
  await expect(account).toContainText('1 visit');
  const current = meera.getByRole('region', { name: 'Current orders' });
  await expect(current.getByRole('listitem')).toHaveCount(1);
  await expect(current.getByRole('listitem')).toContainText(
    /This visit\s*Order #1 · 2 items\s*Indiranagar · Table T1\s*₹462/,
  );
  await current.getByRole('button', { name: /Order #1/ }).click();
  await expect(current).toContainText('2 × Paneer Tikka (Half) · Cheese dip');
  // Her own setting: the menu opens with Veg only on.
  await meera.getByRole('switch', { name: /vegetarian dishes only/ }).click();
  await expect(meera.getByText('Saved.')).toBeVisible();
  await guestTab(meera, 'Menu');
  await expect(meera.getByRole('checkbox', { name: 'Veg only' })).toBeChecked();
  await meera.getByRole('checkbox', { name: 'Veg only' }).uncheck();
  await guestTab(meera, 'Table');

  await waiter
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Open tables' })
    .click();
  const row = waiter.getByRole('row').filter({ hasText: 'T1' });
  await expect(row).toContainText('2 guests');
  await expect(row).toContainText('Meera ✓, Guest 2');
  await expect(row).not.toContainText('3210');
  // The waiter handed T1 back to the owner earlier.
  await expect(row).toContainText('Asha Rao');

  // The second guest leaves; the table stays open for Meera, and both screens show it.
  await expect(waiter.getByText('Live', { exact: true })).toBeVisible();
  await second.getByRole('button', { name: 'Leave table' }).click();
  await second.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(second.getByText('You left the table.')).toBeVisible();
  await expect(row).toContainText('1 guest');
  await expect(meera.getByText('1 person at this table: You (Meera)')).toBeVisible();

  // Order #1 is not billed yet, so the table does not close (D-226): the waiter bills it first.
  await row.getByRole('button', { name: 'Close table T1' }).click();
  await row.getByRole('button', { name: 'Close T1' }).click();
  const prompt = row.getByRole('alertdialog', { name: 'This table has orders without a bill' });
  await expect(prompt).toContainText('Order #1 is not on a bill yet.');
  await expect(row).toContainText('1 guest');
  await prompt.getByRole('link', { name: 'Prepare bill' }).click();
  const t1Bill = waiter.getByRole('region', { name: 'Bill', exact: true });
  await expect(t1Bill).toContainText('Paneer Tikka (Half)');
  await t1Bill.getByRole('button', { name: /^Issue bill for ₹/ }).click();
  await expect(t1Bill.getByText(/^Bill BLR01\/1 · \d{4}-\d{2} is issued for ₹/)).toBeVisible();
  await waiter
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Open tables' })
    .click();
  await row.getByRole('button', { name: 'Close table T1' }).click();
  await row.getByRole('button', { name: 'Close T1' }).click();
  await expect(waiter.getByText('Table T1 is closed and free for the next guests.')).toBeVisible();
  await expect(waiter.getByText(/No table is open/)).toBeVisible();

  // Meera's phone learns it at once, and may start a new visit.
  await expect(
    meera.getByText('Your table has been closed. Thank you for visiting!'),
  ).toBeVisible();
  await expect(meera.getByRole('button', { name: 'Join table' })).toBeVisible();
  await Promise.all(phones.map((c) => c.close()));
});

test('the counter chimes for a new order, and the owner lets orders confirm themselves', async ({
  browser,
}) => {
  // Browsers in tests have no speakers: a stand-in AudioContext records the notes played.
  await owner.addInitScript(() => {
    const w = window as unknown as { __tones: number[]; AudioContext: unknown };
    w.__tones = [];
    const param = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} };
    class FakeAudioContext {
      state = 'suspended';
      currentTime = 0;
      destination = {};
      resume() {
        this.state = 'running';
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
      createGain() {
        return { gain: param, connect: (to: unknown) => to };
      }
      createOscillator() {
        const frequency = { value: 0 };
        return {
          type: 'sine',
          frequency,
          connect: (to: unknown) => to,
          start: () => w.__tones.push(frequency.value),
          stop() {},
        };
      }
    }
    w.AudioContext = FakeAudioContext;
  });
  const tones = () =>
    owner.evaluate(() => (window as unknown as { __tones: number[] }).__tones.length);

  await owner.goto('/dashboard');
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Counter' })
    .click();
  await expect(owner).toHaveURL(/\/counter\?outlet=/);
  await expect(owner.getByText(/No orders are waiting/)).toBeVisible();
  await expect(owner.getByText('Live', { exact: true })).toBeVisible();
  await expect(owner).toHaveTitle('Counter · DineGrid');
  // Sound needs a click first (browser rule); turning it on plays the chime once.
  await owner.getByRole('button', { name: 'Turn on sound' }).click();
  await expect(owner.getByRole('button', { name: 'Sound on' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(tones).toBe(2);

  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const phone = await context.newPage();
  await phone.goto(qrPath);
  await phone.getByRole('button', { name: 'Join table' }).click();
  await expectSeated(phone, 'T1');
  async function orderTikka() {
    await guestTab(phone, 'Menu');
    await phone
      .getByRole('region', { name: 'Starters' })
      .getByRole('button', { name: /Paneer Tikka/ })
      .click();
    const dish = phone.getByRole('dialog', { name: /Paneer Tikka/ });
    await dish.getByRole('radio', { name: /Half/ }).check();
    await dish.getByRole('button', { name: /Add to order/ }).click();
    await phone.getByRole('button', { name: /View order/ }).click();
    await phone
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ })
      .click();
  }

  // Staff confirm phone orders (the default): the counter chimes, highlights the order and
  // shows the count in the browser tab.
  await orderTikka();
  await expect(tracker(phone, 2)).toContainText('Waiting for the restaurant');
  // While it waits, the guest opens a game (D-218); the order keeps updating above it.
  await phone.getByRole('button', { name: 'Play a game' }).click();
  const games = phone.getByRole('dialog', { name: 'Pick a game' });
  await expect(games.locator('.games__order')).toContainText(
    'Order #2: Waiting for the restaurant',
  );
  await games.getByRole('button', { name: /Tic-Tac-Toe/ }).click();
  const ttt = phone.getByRole('dialog', { name: /Tic-Tac-Toe/ });
  await ttt.getByRole('button', { name: 'Square 5', exact: true }).click();
  await expect(ttt.getByRole('button', { name: 'Square 5, X' })).toBeDisabled();
  await expect(ttt.getByRole('button', { name: /, O$/ })).toHaveCount(1);
  await expect(owner.getByText('New order #2 from table T1 needs confirming.')).toBeVisible();
  const card = owner.getByRole('listitem', { name: 'Order #2' });
  await expect(card).toHaveClass(/order--fresh/);
  await expect(owner).toHaveTitle('(1) New order · Counter · DineGrid');
  await expect.poll(tones).toBe(4);
  const summary = owner.getByRole('list', { name: 'Summary' });
  await expect(summary.getByRole('listitem').filter({ hasText: /^1Waiting/ })).toBeVisible();
  await card.getByRole('button', { name: 'Confirm order #2' }).click();
  await expect(owner.getByText('Order #2 for table T1 is confirmed.')).toBeVisible();
  await expect(ttt.locator('.games__order')).toContainText('Confirmed by the staff');
  await ttt.getByRole('button', { name: /Back to your order/ }).click();
  await expect(ttt).toBeHidden();
  await expect(tracker(phone, 2)).toContainText('Confirmed by the staff');
  await expect(owner.getByText(/No orders are waiting/)).toBeVisible();
  await expect(owner).toHaveTitle('Counter · DineGrid');

  // The owner stops asking staff to confirm: the next order is confirmed by the server at
  // once, nothing waits and nothing chimes.
  await owner.getByLabel('Phone orders').selectOption('auto');
  await expect(owner.getByText(/New phone orders are now confirmed automatically/)).toBeVisible();
  await expect(
    owner.getByText(/Nothing waits: phone orders are confirmed automatically/),
  ).toBeVisible();
  await orderTikka();
  await expect(tracker(phone, 3)).toContainText('Order confirmed');
  const phoneOrders = phone.getByRole('region', { name: 'Orders at this table' });
  await expect(phoneOrders.getByRole('listitem').first()).toContainText('Confirmed');
  await expect(
    summary.getByRole('listitem').filter({ hasText: /^1Confirmed automatically$/ }),
  ).toBeVisible();
  expect(await tones()).toBe(4);
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Orders' })
    .click();
  await owner.getByRole('button', { name: 'Confirmed', exact: true }).click();
  await expect(owner.getByRole('listitem', { name: 'Order #3' })).toContainText(
    'Confirmed automatically',
  );

  // Back to staff confirmation for the rest of the day.
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Counter' })
    .click();
  await owner.getByLabel('Phone orders').selectOption('staff');
  await expect(owner.getByText('Staff now confirm each new phone order.')).toBeVisible();
  await context.close();
});

test('the kitchen prepares an order at its stations and the waiter serves it', async ({
  browser,
}) => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  const waiterNav = waiter.getByRole('navigation', { name: 'Main' });
  // A waiter serves food but does not run the kitchen or set up its stations.
  await waiter.goto('/dashboard');
  await expect(waiterNav.getByRole('link', { name: 'Kitchen', exact: true })).toBeVisible();
  await expect(waiterNav.getByRole('link', { name: 'Kitchen stations' })).toHaveCount(0);

  // The owner adds two stations: the first takes every dish without a route, and the
  // wings go to the fryer.
  await nav.getByRole('link', { name: 'Kitchen stations' }).click();
  await expect(owner.getByText(/No stations yet/)).toBeVisible();
  await owner.getByRole('button', { name: 'Add station' }).click();
  await owner.getByLabel('First station').fill('Tandoor');
  await owner.getByRole('button', { name: 'Save station' }).click();
  await expect(
    owner.getByText('Tandoor is added and takes every dish without a route.'),
  ).toBeVisible();
  await owner.getByRole('button', { name: 'Add station' }).click();
  await owner.getByLabel('New station').fill('Tandoor');
  await owner.getByRole('button', { name: 'Save station' }).click();
  await expect(owner.getByText('Another station of this outlet has this name')).toBeVisible();
  await owner.getByLabel('New station').fill('Fryer');
  await owner.getByRole('button', { name: 'Save station' }).click();
  await expect(owner.getByText('Fryer is added. Route dishes to it below.')).toBeVisible();
  await expect(owner.getByRole('listitem', { name: 'Station Tandoor' })).toContainText('Default');
  const wingsRoute = owner.getByLabel('Chicken Wings', { exact: true });
  await expect(wingsRoute).toHaveValue('');
  await wingsRoute.selectOption({ label: 'Fryer' });
  await expect(owner.getByText('1 dish changed')).toBeVisible();
  await owner.getByRole('button', { name: 'Save routes' }).click();
  await expect(owner.getByText(/Routes are saved for 1 dish/)).toBeVisible();
  await expect(owner.getByRole('listitem', { name: 'Station Fryer' })).toContainText(
    '1 dish routed here',
  );

  // A guest orders a tikka and the wings; the owner confirms at the counter.
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const phone = await context.newPage();
  await phone.goto(qrPath);
  await phone.getByRole('button', { name: 'Join table' }).click();
  await expectSeated(phone, 'T1');
  const starters = phone.getByRole('region', { name: 'Starters' });
  await starters.getByRole('button', { name: /Paneer Tikka/ }).click();
  const tikka = phone.getByRole('dialog', { name: /Paneer Tikka/ });
  await tikka.getByRole('radio', { name: /Half/ }).check();
  await tikka.getByRole('button', { name: /Add to order/ }).click();
  await expect(tikka).toHaveCount(0);
  await starters.getByRole('button', { name: /Chicken Wings/ }).click();
  await phone
    .getByRole('dialog', { name: /Chicken Wings/ })
    .getByRole('button', { name: /Add to order/ })
    .click();
  await phone.getByRole('button', { name: /View order · 2 items/ }).click();
  await phone
    .getByRole('dialog', { name: 'Your order' })
    .getByRole('button', { name: /Place order/ })
    .click();
  await expect(tracker(phone, 4)).toContainText('Waiting for the restaurant');
  const phoneOrder = phone
    .getByRole('region', { name: 'Orders at this table' })
    .getByRole('listitem')
    .filter({ hasText: 'Order #4' });

  await nav.getByRole('link', { name: 'Counter' }).click();
  await owner
    .getByRole('listitem', { name: 'Order #4' })
    .getByRole('button', { name: 'Confirm order #4' })
    .click();
  await expect(owner.getByText('Order #4 for table T1 is confirmed.')).toBeVisible();
  await expect(phoneOrder).toContainText('Confirmed by the staff');

  // The kitchen display: each station sees only its own dishes. Orders confirmed before
  // the stations existed wait under "No station".
  await nav.getByRole('link', { name: 'Kitchen', exact: true }).click();
  await expect(owner).toHaveURL(/\/kitchen\?outlet=/);
  await expect(owner.getByText('Live', { exact: true })).toBeVisible();
  const ticket = owner.getByRole('listitem', { name: 'Order #4' });
  await expect(ticket).toContainText('1 × Paneer Tikka (Half)');
  await expect(ticket).toContainText('1 × Chicken Wings');
  await owner.getByRole('button', { name: 'Tandoor' }).click();
  await expect(owner).toHaveURL(/station=/);
  await expect(ticket).toContainText('Paneer Tikka');
  await expect(ticket).not.toContainText('Chicken Wings');
  await owner.getByRole('button', { name: 'Fryer' }).click();
  await expect(ticket).toContainText('Chicken Wings');
  await expect(ticket).not.toContainText('Paneer Tikka');
  await owner.getByRole('button', { name: 'No station' }).click();
  await expect(owner.getByRole('listitem', { name: 'Order #1' })).toBeVisible();
  await expect(ticket).toHaveCount(0);
  await owner.getByRole('button', { name: 'All stations' }).click();

  // One step at a time; the guest's phone follows along live.
  await ticket.getByRole('button', { name: 'Start all' }).click();
  await expect(ticket.getByText('Preparing')).toHaveCount(2);
  await expect(phoneOrder).toContainText('Being prepared');
  await ticket.getByRole('button', { name: 'All ready' }).click();
  await expect(phoneOrder).toContainText('Ready to serve');
  // A tap by mistake is undone with one step back.
  await ticket.getByRole('button', { name: 'Undo: 1 × Chicken Wings' }).click();
  await expect(phoneOrder).toContainText('Partly ready');
  await ticket.getByRole('button', { name: 'Ready: 1 × Chicken Wings' }).click();
  await expect(phoneOrder).toContainText('Ready to serve');

  // The waiter's kitchen screen offers only serving, and the ticket leaves once served.
  await waiterNav.getByRole('link', { name: 'Kitchen', exact: true }).click();
  const waiterTicket = waiter.getByRole('listitem', { name: 'Order #4' });
  await expect(waiterTicket).toContainText('Ready');
  await expect(waiter.getByRole('button', { name: /^Start/ })).toHaveCount(0);
  await waiterTicket.getByRole('button', { name: 'Served: 1 × Paneer Tikka (Half)' }).click();
  await expect(waiterTicket).not.toContainText('Paneer Tikka');
  await waiterTicket.getByRole('button', { name: 'Served: 1 × Chicken Wings' }).click();
  await expect(waiterTicket).toHaveCount(0);
  await expect(phoneOrder).toContainText('Served');
  // The owner's display drops it live too.
  await expect(ticket).toHaveCount(0);

  await waiterNav.getByRole('link', { name: 'Orders' }).click();
  await waiter.getByRole('button', { name: 'Confirmed', exact: true }).click();
  const served = waiter.getByRole('listitem', { name: 'Order #4' });
  await expect(served.locator('.order__badges')).toContainText('Served');
  await context.close();
});

test('the owner adds ingredients, sets an outlet’s opening stock and costs a recipe; the waiter has no inventory', async () => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await waiter.goto('/dashboard');
  await expect(
    waiter.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Inventory' }),
  ).toHaveCount(0);

  await nav.getByRole('link', { name: 'Inventory' }).click();
  await owner.getByRole('button', { name: 'Ingredients' }).click();
  await expect(owner.getByText('No ingredients yet.')).toBeVisible();
  await owner.getByRole('button', { name: 'Add ingredient' }).click();
  await owner.getByLabel('Name').fill('Paneer');
  await owner.getByLabel('Category').fill('Dairy');
  await owner.getByLabel('Cost per kg (₹)').fill('400');
  await owner.getByRole('button', { name: 'Save ingredient' }).click();
  await expect(owner.getByText('Paneer is added.', { exact: false })).toBeVisible();
  await expect(owner.getByRole('row', { name: /Paneer/ })).toContainText('₹400 per kg');

  // Stock is per outlet: 2.5 kg on the shelf, low at 1 kg or less.
  await owner.getByRole('button', { name: 'Stock at an outlet' }).click();
  const row = owner.getByRole('row', { name: /Paneer/ });
  await expect(row).toContainText('Not set');
  await row.getByRole('button', { name: 'Set opening stock' }).click();
  await owner.getByLabel('Opening stock of Paneer (kg)').fill('2.5');
  await owner.getByLabel('Reorder level (kg)').fill('1');
  await owner.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(owner.getByText('Opening stock of Paneer is 2.5 kg.')).toBeVisible();
  await expect(row).toContainText('2.5 kg');
  await expect(row).toContainText('₹1,000');
  await expect(row.getByRole('button', { name: 'Set opening stock' })).toHaveCount(0);
  await row.getByRole('button', { name: 'History' }).click();
  await expect(owner.getByLabel('History of Paneer')).toContainText('Opening stock');

  // Recipes: one Half portion of Paneer Tikka uses 150 g of paneer: ₹60 of ₹190, 31.6%.
  await owner.getByRole('button', { name: 'Recipes' }).click();
  await owner.getByRole('button', { name: 'Add recipe of Paneer Tikka · Half' }).click();
  const recipe = owner.getByRole('form', { name: 'Recipe of Paneer Tikka · Half' });
  await recipe.getByRole('button', { name: 'Add ingredient' }).click();
  await recipe.getByLabel('Ingredient 1', { exact: true }).selectOption({ label: 'Paneer' });
  await recipe.getByLabel('Quantity (g)').fill('150');
  await expect(recipe).toContainText('Portion cost ₹60.00 · food cost 31.6%');
  await recipe.getByRole('button', { name: 'Save recipe' }).click();
  await expect(
    owner.getByText('The recipe of Paneer Tikka · Half is saved: a portion costs ₹60.00.'),
  ).toBeVisible();
  const half = owner.getByRole('row', { name: /Paneer Tikka · Half/ });
  await expect(half).toContainText('Paneer 150 g');
  await expect(half).toContainText('31.6%');
});

test('the owner counts stock, records waste and receives a purchase order in two parts', async () => {
  // Tasks 5.4 and 5.5. The page is still open on Recipes, with 2.5 kg of paneer in stock.
  const tab = (name: string) => owner.getByRole('group', { name: 'Show' }).getByText(name);
  await tab('Stock at an outlet').click();
  const paneer = owner.getByRole('row', { name: /^Paneer/ });
  await paneer.getByRole('button', { name: 'Waste or adjust' }).click();
  const waste = owner.getByRole('form', { name: 'Waste or adjust Paneer' });
  await waste.getByLabel('Quantity (kg)').fill('0.5');
  await waste.getByLabel('Reason').fill('Left out overnight');
  await waste.getByRole('button', { name: 'Save' }).click();
  await expect(owner.getByText('Paneer: 2 kg in stock now.')).toBeVisible();

  await owner.getByRole('button', { name: 'Count stock' }).click();
  const count = owner.getByRole('form', { name: 'Stock count' });
  await count.getByLabel('Paneer counted (kg)').fill('0.9');
  await expect(count.getByRole('row', { name: /Paneer/ })).toContainText('−1.1 kg');
  await count.getByRole('button', { name: 'Save count' }).click();
  await expect(owner.getByText('Count saved for 1 ingredient.')).toBeVisible();
  await expect(paneer).toContainText('900 g');
  await expect(paneer).toContainText(/low/i);

  // Low stock is on the dashboard too.
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Dashboard' }).click();
  const low = owner.locator('.dash-card', { hasText: 'Low stock' });
  await expect(low).toContainText('Paneer');
  await expect(low).toContainText('900 g');
  await low.getByRole('link', { name: 'Paneer' }).click();

  await tab('Suppliers').click();
  await owner.getByRole('button', { name: 'Add supplier' }).click();
  await owner.getByLabel('Supplier name').fill('Fresh Dairy');
  await owner.getByLabel('Mobile number (optional)').fill('98450 12345');
  await owner.getByRole('button', { name: 'Save supplier' }).click();
  await expect(owner.getByText('Fresh Dairy is added.')).toBeVisible();

  await tab('Purchase orders').click();
  await owner.getByRole('button', { name: 'New order' }).click();
  const draft = owner.getByRole('form', { name: 'New purchase order' });
  await draft.getByLabel('Supplier').selectOption({ label: 'Fresh Dairy' });
  await draft.getByLabel('Ingredient 1').selectOption({ label: 'Paneer' });
  await draft.getByLabel('Quantity (kg)').fill('3');
  await draft.getByLabel('Price per kg (₹)').fill('450');
  await expect(draft).toContainText('Total ₹1,350.00');
  await draft.getByRole('button', { name: 'Save draft' }).click();
  await expect(owner.getByText('Purchase order #1 is saved as a draft.')).toBeVisible();
  const order = owner.getByRole('region', { name: 'Purchase order #1' });
  await order.getByRole('button', { name: 'Mark as sent' }).click();
  await order.getByRole('button', { name: 'Receive delivery' }).click();
  await order.getByLabel('Paneer received (kg)').fill('0.9');
  await order.getByRole('button', { name: 'Add to stock' }).click();
  await expect(owner.getByText('The rest is still to come.', { exact: false })).toBeVisible();
  await expect(order).toContainText('Received');
  await order.getByRole('button', { name: 'Receive delivery' }).click();
  await order.getByRole('button', { name: 'Add to stock' }).click();
  await expect(
    owner.getByText('Purchase order #1 is fully received.', { exact: false }),
  ).toBeVisible();

  // 900 g at ₹400 and 900 g at ₹450 → ₹425; then 2.1 kg more at ₹450 → ₹438.46.
  await tab('Ingredients').click();
  await expect(owner.getByRole('row', { name: /Paneer/ })).toContainText('₹438.46 per kg');
  await tab('Stock at an outlet').click();
  await expect(paneer).toContainText('3.9 kg');
});

test('a guest calls a waiter and asks for the bill; only the table’s waiter answers', async ({
  browser,
}) => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  const waiterNav = waiter.getByRole('navigation', { name: 'Main' });
  // The owner hands table T1 back to the waiter.
  await nav.getByRole('link', { name: 'Waiter assignments' }).click();
  await owner
    .getByLabel('Waiter for table T1')
    .selectOption({ label: `${WAITER.name} (off duty, 0 tables)` });
  await owner.getByRole('button', { name: 'Hand over table T1', exact: true }).click();
  await expect(owner.getByText(`Table T1 is now served by ${WAITER.name}.`)).toBeVisible();

  // The waiter's phone: their table with its guests and orders, and no calls yet.
  await waiterNav.getByRole('link', { name: 'My tables' }).click();
  await expect(waiter.getByText('Live', { exact: true })).toBeVisible();
  const card = waiter.getByRole('listitem', { name: 'Table T1' });
  await expect(card).toContainText('Order #4');
  await expect(card).toContainText('Served');
  const calls = waiter.getByRole('region', { name: /^Calls/ });
  await expect(calls).toContainText('No one is waiting for you.');
  // The owner answers calls too, but not at another waiter's table.
  await nav.getByRole('link', { name: 'My tables' }).click();
  await expect(owner.getByText('Live', { exact: true })).toBeVisible();
  const ownerCalls = owner.getByRole('region', { name: /^Calls/ });
  await expect(ownerCalls).toContainText('No one is waiting for you.');

  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const phone = await context.newPage();
  await phone.goto(qrPath);
  await phone.getByRole('button', { name: 'Join table' }).click();
  await expectSeated(phone, 'T1');
  const help = await openHelp(phone);
  await help.getByRole('button', { name: 'Call a waiter' }).click();
  await expect(help).toContainText('Waiter called. Someone will be with you shortly.');

  // It reaches the waiter live, and nobody else.
  await expect(waiter.getByText('New: Table T1 calls a waiter')).toBeVisible();
  const call = calls.getByRole('listitem', { name: 'Table T1 calls a waiter' });
  await expect(call).toBeVisible();
  await expect(card.locator('.order__badges')).toContainText('Calling');
  await expect(ownerCalls).toContainText('No one is waiting for you.');

  await call.getByRole('button', { name: 'On my way' }).click();
  await expect(help).toContainText('A waiter is on the way.');
  await expect(call).toContainText(`${WAITER.name} is on the way`);

  await help.getByRole('button', { name: 'Ask for the bill' }).click();
  await expect(help).toContainText('Bill requested.');
  const bill = calls.getByRole('listitem', { name: 'Table T1 asks for the bill' });
  await expect(bill).toBeVisible();
  await call.getByRole('button', { name: 'Done' }).click();
  await expect(call).toHaveCount(0);
  await expect(help.getByRole('button', { name: 'Call a waiter' })).toBeVisible();

  // Handing the table over hands over its open bill request too.
  await card
    .getByLabel('Hand table T1 to')
    .selectOption({ label: `${OWNER.name} (off duty, 0 tables)` });
  await card.getByRole('button', { name: 'Hand over', exact: true }).click();
  await expect(waiter.getByText(`Table T1 handed over to ${OWNER.name}.`)).toBeVisible();
  await expect(calls).toContainText('No one is waiting for you.');
  const ownerBill = ownerCalls.getByRole('listitem', { name: 'Table T1 asks for the bill' });
  await expect(ownerBill).toBeVisible();
  await ownerBill.getByRole('button', { name: 'Done' }).click();
  await expect(ownerBill).toHaveCount(0);
  await expect(help.getByRole('button', { name: 'Ask for the bill' })).toBeVisible();

  // A call taken back by the guest leaves the waiter's list.
  await help.getByRole('button', { name: 'Call a waiter' }).click();
  const again = ownerCalls.getByRole('listitem', { name: 'Table T1 calls a waiter' });
  await expect(again).toBeVisible();
  await help.getByRole('button', { name: 'Cancel the call' }).click();
  await expect(again).toHaveCount(0);
  await context.close();
});

test('the floor shows every table’s status live, worked out by the server', async ({ browser }) => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  // The floor in its own tab, next to the owner's other screens.
  const floor = await owner.context().newPage();
  await floor.goto('/tables');
  await floor.getByRole('button', { name: 'QR code of table T2' }).click();
  const href = await floor.getByRole('link', { name: /\/t\// }).getAttribute('href');
  const t2Path = new URL(href ?? '').pathname;
  await floor
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Floor' })
    .click();
  await expect(floor).toHaveURL(/\/floor\?outlet=/);
  await expect(floor.getByText('Live', { exact: true })).toBeVisible();
  await expect(floor.getByRole('heading', { name: 'Ground floor' })).toBeVisible();
  const t2 = floor.getByRole('listitem', { name: /^Table T2:/ });
  await expect(t2).toHaveAccessibleName('Table T2: Free');
  await expect(t2).toContainText('No waiter');
  // T1 still has guests and orders from earlier in the day.
  await expect(floor.getByRole('listitem', { name: /^Table T1:/ })).not.toHaveAccessibleName(
    'Table T1: Free',
  );

  // A guest sits down at T2: seated.
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const phone = await context.newPage();
  // Lets the test make the phone read everything again, as a live update would.
  let refreshPhone = () => {};
  await phone.routeWebSocket(/\/guest/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((message) => {
      ws.send(message);
      refreshPhone = () => ws.send(JSON.stringify({ type: 'hello', at: Date.now() }));
    });
  });
  await phone.goto(t2Path);
  await phone.getByRole('button', { name: 'Join table' }).click();
  await expectSeated(phone, 'T2');
  await expect(t2).toHaveAccessibleName('Table T2: Seated');
  await expect(t2).toContainText('1 guest');

  // They order: ordered, waiting for the staff, then in the kitchen once confirmed.
  const starters = phone.getByRole('region', { name: 'Starters' });
  await starters.getByRole('button', { name: /Paneer Tikka/ }).click();
  const tikka = phone.getByRole('dialog', { name: /Paneer Tikka/ });
  await tikka.getByRole('radio', { name: /Half/ }).check();
  await tikka.getByRole('button', { name: /Add to order/ }).click();
  await phone.getByRole('button', { name: /View order · 1 item/ }).click();
  await phone
    .getByRole('dialog', { name: 'Your order' })
    .getByRole('button', { name: /Place order/ })
    .click();
  await expect(phone.locator('section.tracker')).toContainText('Waiting for the restaurant');
  await expect(t2).toHaveAccessibleName('Table T2: Ordered');
  await expect(t2).toContainText('1 waiting');
  await nav.getByRole('link', { name: 'Counter' }).click();
  await owner.getByRole('button', { name: /^Confirm order #/ }).click();
  await expect(owner.getByText(/for table T2 is confirmed\./)).toBeVisible();
  await expect(t2).toContainText('1 in the kitchen');

  // The kitchen prepares it and it is served: served.
  await nav.getByRole('link', { name: 'Kitchen', exact: true }).click();
  const ticket = owner
    .getByRole('listitem', { name: /^Order #\d+$/ })
    .filter({ hasText: 'Table T2' });
  const dish = '1 × Paneer Tikka (Half)';
  await ticket.getByRole('button', { name: `Start: ${dish}` }).click();
  await ticket.getByRole('button', { name: `Ready: ${dish}` }).click();
  await expect(t2).toContainText('1 ready');
  await ticket.getByRole('button', { name: `Served: ${dish}` }).click();
  await expect(t2).toHaveAccessibleName('Table T2: Served');

  // The guest asks for the bill: it shows on every floor screen.
  await (await openHelp(phone)).getByRole('button', { name: 'Ask for the bill' }).click();
  await expect(t2).toHaveAccessibleName('Table T2: Bill requested');

  // Staff close the table: first the bill (D-226), then closed while it is cleared, then free.
  await nav.getByRole('link', { name: 'Open tables' }).click();
  const row = owner.getByRole('row').filter({ hasText: 'T2' });
  await row.getByRole('button', { name: 'Close table T2' }).click();
  await row.getByRole('button', { name: 'Close T2' }).click();
  await expect(
    row.getByRole('alertdialog', { name: 'This table has orders without a bill' }),
  ).toContainText(/Order #\d+ is not on a bill yet\./);
  await row.getByRole('link', { name: 'Prepare bill' }).click();
  const t2Bill = owner.getByRole('region', { name: 'Bill', exact: true });
  await t2Bill.getByRole('button', { name: /^Issue bill for ₹/ }).click();
  await expect(t2Bill.getByText(/^Bill BLR01\/2 · \d{4}-\d{2} is issued for ₹/)).toBeVisible();
  // With the bill issued, the guest sees the review links and leaves feedback once (D-228).
  const sheet = phone.getByRole('dialog');
  if (await sheet.isVisible()) await sheet.getByRole('button', { name: 'Close' }).click();
  await guestTab(phone, 'Table');
  const after = phone.getByRole('region', { name: 'Thank you for dining with us' });
  await expect(after.getByRole('link', { name: 'Review us on Google' })).toHaveAttribute(
    'href',
    'https://g.page/r/masala-house/review',
  );
  await expect(after.getByRole('link', { name: 'Zomato' })).toHaveAttribute('target', '_blank');
  const stars = (name: string) => after.getByRole('group', { name });
  await stars('How was everything?').getByRole('button', { name: '4 out of 5' }).click();
  await stars('Service (optional)').getByRole('button', { name: '5 out of 5' }).click();
  await after.getByRole('button', { name: 'Compliment' }).click();
  await after.getByLabel('Anything to tell us? (optional)').fill('Lovely paneer, quick service');
  // A live update reads the section again just before the feedback is sent, and its answer
  // (still without the feedback) arrives last: it must not bring the form back (D-244).
  let started = () => {};
  const readStarted = new Promise<void>((resolve) => (started = resolve));
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await phone.route(
    '**/api/v1/guest/after-service',
    async (route) => {
      const response = await route.fetch();
      started();
      await released;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  refreshPhone();
  await readStarted;
  await after.getByRole('button', { name: 'Send feedback' }).click();
  await expect(after.getByText('Thanks for your feedback!')).toBeVisible();
  let answers = 0;
  phone.on('response', (r) => {
    if (r.url().endsWith('/guest/after-service')) answers += 1;
  });
  release();
  await expect.poll(() => answers).toBeGreaterThanOrEqual(2); // the old answer, then a new read
  await expect(after.getByText('Thanks for your feedback!')).toBeVisible();
  await nav.getByRole('link', { name: 'Open tables' }).click();
  await row.getByRole('button', { name: 'Close table T2' }).click();
  await row.getByRole('button', { name: 'Close T2' }).click();
  await expect(owner.getByText('Table T2 is closed and free for the next guests.')).toBeVisible();
  await expect(t2).toHaveAccessibleName('Table T2: Closed');
  await expect(t2).toContainText('Free again in 5 min');
  await expect(floor.getByRole('list', { name: 'Tables by status' })).toContainText('1 Closed');
  await context.close();
  await floor.close();

  // The owner reads the feedback.
  await nav.getByRole('link', { name: 'Reviews & feedback' }).click();
  const feedback = owner.locator('.feedback-list');
  await expect(feedback.getByText('Lovely paneer, quick service')).toBeVisible();
  await expect(feedback.getByLabel('4 out of 5')).toBeVisible();
  await expect(feedback).toContainText('Service 5/5');
  // The ratings add up above the list, and the owner follows the feedback up (Task 6.4).
  const ratings = owner.getByRole('region', { name: 'Ratings, last 30 days' });
  await expect(ratings).toContainText('4.0');
  await feedback.getByRole('button', { name: 'Follow up' }).click();
  await feedback.getByLabel('Status').selectOption('resolved');
  await feedback.getByLabel('Internal note').fill('Thanked them');
  await feedback.getByRole('button', { name: 'Save follow-up' }).click();
  await expect(feedback).toContainText('Resolved');
  await expect(feedback).toContainText('Note: Thanked them');
  await owner.getByLabel('Kind').selectOption('complaint');
  await expect(owner.getByText('No feedback matches these filters.')).toBeVisible();
});

test('the half tikka served at T2 left the stock by itself and is in the food cost report', async () => {
  // Task 5.3: 150 g of paneer by its recipe, when the counter confirmed the order.
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Inventory' }).click();
  const paneer = owner.getByRole('row', { name: /^Paneer/ });
  await expect(paneer).toContainText('3.75 kg');
  await paneer.getByRole('button', { name: 'History' }).click();
  const used = owner.getByLabel('History of Paneer').getByRole('row', { name: /Used by orders/ });
  await expect(used).toContainText(/Order #\d+/);
  await expect(used).toContainText('−150 g');

  // Task 5.6: this month so far, at the cost on the day (₹438.46 a kg).
  await owner.getByRole('button', { name: 'Food cost' }).click();
  const dish = owner.getByRole('row', { name: /Paneer Tikka · Half/ });
  await expect(dish).toContainText('₹65.77');
  await expect(dish).toContainText('for 1 of 6, sold with a recipe');
  await expect(dish).toContainText('34.6%');
  await expect(owner.getByRole('row', { name: /^Paneer 0 g/ })).toContainText('+1.6 kg');
});

test('a waiter on duty is given a table as guests sit down, and the bell says so', async ({
  browser,
}) => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Waiter assignments' }).click();
  const duty = owner.getByRole('region', { name: 'On duty now' });
  await expect(duty).toContainText('Nobody is on duty');
  await duty.getByRole('switch', { name: `${WAITER.name} on duty` }).click();
  await expect(owner.getByText(`${WAITER.name} is on duty.`)).toBeVisible();
  await expect(duty.getByRole('switch', { name: `${WAITER.name} on duty` })).toBeChecked();

  // A guest sits down at T2, closed earlier and without a waiter: it goes to the one on duty.
  await nav.getByRole('link', { name: 'Tables & QR' }).click();
  await owner.getByRole('button', { name: 'QR code of table T2' }).click();
  const href = await owner.getByRole('link', { name: /\/t\// }).getAttribute('href');
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const phone = await context.newPage();
  await phone.goto(new URL(href ?? '').pathname);
  await phone.getByRole('button', { name: 'Join table' }).click();
  await expectSeated(phone, 'T2');

  await waiter.goto('/my-tables');
  await expect(waiter.getByText('You are on duty')).toBeVisible();
  await expect(waiter.getByRole('heading', { name: 'Table T2' })).toBeVisible();
  const bell = waiter.getByRole('button', { name: /^Notifications, \d+ unread$/ }).last();
  await bell.click();
  const panel = waiter.getByRole('dialog', { name: 'Notifications' });
  await expect(panel.getByText('Table T2 is yours')).toBeVisible();
  await panel.getByRole('button', { name: 'Mark all read' }).click();
  await expect(waiter.getByRole('button', { name: 'Notifications' }).last()).toBeVisible();
  await waiter.keyboard.press('Escape');

  // The floor shows who serves T2, and the owner can change it there.
  await nav.getByRole('link', { name: 'Floor' }).click();
  const t2 = owner.getByRole('listitem', { name: /^Table T2:/ });
  await expect(t2).toContainText(WAITER.name);
  await expect(t2.getByRole('combobox', { name: 'Hand over table T2' })).toBeVisible();

  // Going off duty releases the table: nobody else is on duty.
  await waiter.getByRole('switch', { name: 'I am on duty' }).click();
  await expect(
    waiter.getByText(/You are off duty\. 1 table\(s\) have no waiter now\./),
  ).toBeVisible();
  await context.close();
});

test('the waiter takes an order at a table for guests without phones', async () => {
  await waiter
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Take order' })
    .click();
  await expect(waiter).toHaveURL(/\/take-order\?outlet=/);
  await expect(waiter.getByRole('heading', { name: 'Take order' })).toBeVisible();
  // Nothing can be sent until there is a table and a dish.
  const send = waiter.getByRole('button', { name: 'Send to kitchen' });
  await expect(send).toBeDisabled();

  const t2 =
    (await waiter.getByLabel('Table').locator('option', { hasText: 'T2' }).textContent()) ?? '';
  await waiter.getByLabel('Table').selectOption({ label: t2 });
  await expect(waiter).toHaveURL(/table=/);

  // A dish with sizes and add-ons asks first; the server's rules decide what is missing.
  await waiter.getByRole('button', { name: 'Add Paneer Tikka' }).click();
  const chooser = waiter.getByRole('dialog', { name: /Paneer Tikka/ });
  await chooser.getByRole('radio', { name: /Full/ }).check();
  await chooser.getByRole('checkbox', { name: /Cheese dip/ }).check();
  await chooser.getByRole('button', { name: 'One more' }).click();
  await chooser.getByLabel('Note for this dish (optional)').fill('Less spicy');
  await chooser.getByRole('button', { name: 'Add to order' }).click();
  await expect(chooser).toHaveCount(0);

  const ticket = waiter.getByRole('region', { name: /^Order for T2/ });
  const lines = ticket.getByRole('list', { name: 'Dishes in this order' });
  await expect(lines).toContainText('Paneer Tikka (Full)');
  await expect(lines).toContainText('Cheese dip');
  await expect(lines).toContainText('Note: Less spicy');
  await expect(ticket.getByLabel('2 of Paneer Tikka (Full)')).toBeVisible();
  // ₹320 + ₹30 = ₹350, twice; GST is added on top.
  await expect(ticket).toContainText('₹700.00');
  await ticket.getByRole('button', { name: 'One less Paneer Tikka (Full)' }).click();
  await expect(ticket.getByLabel('1 of Paneer Tikka (Full)')).toBeVisible();
  await ticket.getByRole('button', { name: 'One more Paneer Tikka (Full)' }).click();
  await ticket.getByLabel('Note for the kitchen (optional)').fill('Guests in a hurry');

  await send.click();
  await expect(waiter.getByText(/^Order #\d+ for table T2 is sent to the kitchen\./)).toBeVisible();
  await expect(lines).toHaveCount(0);

  // The order is confirmed already, in the kitchen, and shows who took it.
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Orders' }).click();
  await owner.getByRole('button', { name: 'Confirmed' }).click();
  const card = owner
    .locator('.order')
    .filter({ hasText: 'Table T2' })
    .filter({ hasText: 'Less spicy' });
  await expect(card).toContainText(`Taken by ${WAITER.name}`);
  await expect(card).toContainText('Guests in a hurry');
  await nav.getByRole('link', { name: 'Kitchen', exact: true }).click();
  await expect(
    owner
      .getByRole('listitem', { name: /^Order #\d+$/ })
      .filter({ hasText: 'Table T2' })
      .filter({ hasText: '2 × Paneer Tikka (Full)' }),
  ).toBeVisible();
});

test('the owner adds a service charge and bills table T2 with a discount', async () => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Billing settings' }).click();
  await expect(owner.getByRole('heading', { name: 'Billing settings' })).toBeVisible();
  await expect(owner.getByRole('checkbox', { name: 'Charge GST on bills' })).toBeChecked();
  await expect(owner.getByLabel('GST rate (%)')).toHaveValue('5');
  await owner.getByRole('checkbox', { name: 'Add a service charge to bills' }).check();
  // The shared rules check the rate before anything is sent.
  await owner.getByRole('button', { name: 'Save' }).click();
  await expect(owner.getByText('Enter the service charge rate')).toBeVisible();
  await owner.getByLabel('Service charge (%)').fill('10');
  await owner.getByRole('button', { name: 'Save' }).click();
  await expect(owner.getByText('Billing settings saved.')).toBeVisible();

  // The waiter may bill, but not give a discount.
  await waiter
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Bills' })
    .click();
  await waiter.getByRole('button', { name: /^T2 Open/ }).click();
  const waiterBill = waiter.getByRole('region', { name: 'Bill', exact: true });
  await expect(waiterBill.getByRole('heading', { name: 'Table T2' })).toBeVisible();
  await expect(waiterBill).toContainText('Paneer Tikka (Full) · Cheese dip');
  await expect(waiterBill).toContainText('Service charge 10 %');
  await expect(waiterBill.getByRole('group', { name: 'Discount' })).toHaveCount(0);

  await nav.getByRole('link', { name: 'Bills' }).click();
  await owner.getByRole('button', { name: /^T2 Open/ }).click();
  const bill = owner.getByRole('region', { name: 'Bill', exact: true });
  await expect(bill).toContainText('CGST 2.5 %');
  await bill.getByRole('radio', { name: 'Percent' }).check();
  await bill.getByLabel('Discount (%)').fill('10');
  await bill.getByLabel('Reason').fill('Regular guests');
  await expect(bill).toContainText('Discount 10 %');
  await expect(bill).toContainText('Round off');
  await bill.getByRole('button', { name: /^Issue bill for ₹/ }).click();
  // The outlet has no GSTIN, so this is a bill rather than a tax invoice; T1's bill was 1 and T2's first sitting 2.
  await expect(bill.getByText(/^Bill BLR01\/3 · \d{4}-\d{2} is issued for ₹/)).toBeVisible();
  const issued = bill.getByRole('article', { name: /^Bill BLR01\/3/ });
  await expect(issued).toContainText('Discount: Regular guests');
  await expect(issued).toContainText(/Due ₹/);
  await expect(bill).toContainText('Every order of this table is billed.');
  await expect(
    owner.getByRole('region', { name: 'Issued today' }).getByRole('button', { name: 'BLR01/3' }),
  ).toBeVisible();

  // The waiter's screen follows along.
  await expect(waiterBill.getByRole('article', { name: /^Bill BLR01\/3/ })).toBeVisible();
});

test('the bill of T2 is paid in two parts: half by UPI, the rest in cash with change', async () => {
  const bill = owner.getByRole('region', { name: 'Bill', exact: true });
  const issued = bill.getByRole('article', { name: /^Bill BLR01\/3/ });
  const rupees = (text: string | null) => Number((text ?? '').replace(/[^\d.]/g, ''));
  const due = rupees(await issued.locator('.bill-payments__due strong').textContent());
  expect(due).toBeGreaterThan(0);
  const shares = [Math.ceil(due / 2), Math.floor(due / 2)];
  const inr = (n: number) => `₹${n.toLocaleString('en-IN')}.00`;

  // The waiter may bill but not take payment.
  const waiterBill = waiter.getByRole('region', { name: 'Bill', exact: true });
  await expect(waiterBill.getByText('Payment is taken at the counter.')).toBeVisible();

  const pay = issued.getByRole('form', { name: 'Take payment for BLR01/3' });
  await pay.getByText('Split the bill').click();
  await pay.getByLabel('Equally between').selectOption('2');
  await pay.getByRole('button', { name: `Share 1: ${inr(shares[0] ?? 0)}` }).click();
  await expect(pay.getByLabel('Amount (₹)')).toHaveValue(String(shares[0]));
  await expect(pay.getByLabel('Paid by (optional)')).toHaveValue('Share 1 of 2');
  await pay.getByRole('radio', { name: 'UPI' }).check();
  // A card number is refused before anything is sent.
  await pay.getByLabel('UPI reference').fill('4111 1111 1111 1111');
  await pay.getByRole('button', { name: /^Record ₹.* UPI payment$/ }).click();
  await expect(pay.getByText('Do not enter a card number')).toBeVisible();
  await pay.getByLabel('UPI reference').fill('412345678901');
  await pay.getByRole('button', { name: `Record ${inr(shares[0] ?? 0)} UPI payment` }).click();
  await expect(
    issued.getByText(
      `${inr(shares[0] ?? 0)} UPI payment recorded. ${inr(shares[1] ?? 0)} is still due.`,
    ),
  ).toBeVisible();
  await expect(issued.locator('.bill-payments__due')).toContainText(`Due ${inr(shares[1] ?? 0)}`);

  // The rest in cash: the form now asks for what is left, and works out the change.
  await expect(pay.getByLabel('Amount (₹)')).toHaveValue(String(shares[1]));
  const handed = Math.ceil(((shares[1] ?? 0) + 1) / 500) * 500;
  await pay.getByLabel('Cash received (₹)').fill(String(handed));
  await expect(pay).toContainText(`Change to give: ${inr(handed - (shares[1] ?? 0))}`);
  await pay.getByRole('button', { name: `Record ${inr(shares[1] ?? 0)} cash` }).click();
  await expect(
    issued.getByText(
      `${inr(shares[1] ?? 0)} cash recorded. Give ${inr(handed - (shares[1] ?? 0))} change. The bill is paid in full.`,
    ),
  ).toBeVisible();
  await expect(issued.locator('.bill-payments__due')).toHaveText('Paid');
  await expect(pay).toHaveCount(0);
  const payments = issued.getByRole('table', { name: 'Payments' });
  await expect(payments).toContainText('UPI · 412345678901');
  await expect(payments).toContainText(`Cash · ${inr(handed)} received`);

  const today = owner.getByRole('region', { name: 'Issued today' });
  await expect(today.getByRole('cell', { name: 'Paid', exact: true })).toBeVisible();
  await expect(today).toContainText(`Taken today ${inr(due)}`);
  // The waiter's screen follows along.
  await expect(
    waiterBill.getByRole('article', { name: /^Bill BLR01\/3/ }).locator('.bill-payments__due'),
  ).toHaveText('Paid');
});

test('a guest at T2 sees the paid bill; online payment waits for the restaurant’s own keys', async ({
  browser,
}) => {
  // The table's guests see their bill, how it was paid, and no references or staff names.
  await owner.goto('/tables');
  await owner.getByRole('button', { name: 'QR code of table T2' }).click();
  const href = await owner.getByRole('link', { name: /\/t\// }).getAttribute('href');
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const phone = await context.newPage();
  await phone.goto(new URL(href ?? '').pathname);
  await phone.getByRole('button', { name: 'Join table' }).click();
  await guestTab(phone, 'Table');
  const bills = phone.getByRole('region', { name: 'Your bill' });
  await expect(bills).toContainText('Bill BLR01/3');
  await expect(bills.getByText('Paid', { exact: true })).toBeVisible();
  await expect(bills).toContainText(/UPI ₹[\d,]+ · Cash ₹[\d,]+/);
  await expect(bills).not.toContainText('412345678901');
  await expect(bills.getByRole('button', { name: /online/ })).toHaveCount(0);
  await context.close();

  // No Razorpay keys are entered: the restaurant is not connected and the form is empty.
  // (Without the server's PAYMENT_CREDENTIALS_KEY the page says so: gateway.test.ts.)
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Online payments' })
    .click();
  await expect(owner.getByRole('heading', { name: 'Online payments' })).toBeVisible();
  await expect(
    owner.getByText('Not connected. Guests pay at the table or the counter.'),
  ).toBeVisible();
  await expect(owner.getByRole('alert')).toHaveCount(0);
  await expect(owner.getByLabel('Key Id')).toHaveValue('');
  await expect(owner.getByLabel('Key secret')).toHaveValue('');
  // A waiter has no such page.
  await expect(
    waiter.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Online payments' }),
  ).toHaveCount(0);
});

/** Reads the QR code drawn on a canvas, as a phone camera would. */
async function readCanvasQr(page: Page, selector: string) {
  if (!(await page.evaluate(() => 'jsQR' in window))) await page.addScriptTag({ path: JSQR });
  return page.locator(selector).evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const read = (
      window as unknown as {
        jsQR: (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null;
      }
    ).jsQR(img.data, img.width, img.height);
    return read?.data ?? null;
  });
}

/** Reads a QR code as it looks on the page, whatever it is drawn with. */
async function readShownQr(page: Page, code: Locator) {
  const png = (await code.screenshot()).toString('base64');
  await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.id = 'shown-qr';
    canvas.width = image.width * 3;
    canvas.height = image.height * 3;
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
    document.body.append(canvas);
  }, png);
  const text = await readCanvasQr(page, '#shown-qr');
  await page.evaluate(() => document.getElementById('shown-qr')?.remove());
  return text;
}

test('the owner picks a menu template, customises and publishes it; guests order the same way', async ({
  browser,
}) => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Guest menu design' }).click();
  await expect(owner.getByRole('heading', { name: 'Guest menu templates' })).toBeVisible();
  await expect(owner.getByText(/^Classic, live on \d+ tables?$/)).toBeVisible();

  // Each card is the real guest page of one of the restaurant's tables, in preview mode.
  await owner.getByRole('button', { name: 'Preview Neon Chaat' }).click();
  const dialog = owner.getByRole('dialog', { name: 'Neon Chaat' });
  const frame = dialog.frameLocator('iframe');
  await expect(frame.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await expect(frame.getByRole('region', { name: 'Starters' })).toBeVisible();
  await dialog.getByRole('radio', { name: 'Desktop' }).click();
  await expect(dialog.locator('iframe')).toHaveAttribute('width', '1280');
  await dialog.getByRole('button', { name: 'Close' }).click();

  await owner.getByRole('button', { name: 'Use Ticket Counter' }).click();
  await expect(owner.getByRole('heading', { name: 'Customise Ticket Counter' })).toBeVisible();
  const preview = owner.locator('.studio__preview iframe').contentFrame();
  await expect(preview.getByText('Order slip')).toBeVisible();

  // Colours that fail contrast block publishing until they are fixed.
  await owner.getByLabel('Muted text', { exact: true }).fill('#DDDDDD');
  await expect(owner.getByText('Fix these colours to publish:')).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Publish' })).toBeDisabled();
  await owner.getByRole('button', { name: 'Reset Muted text' }).click();
  await expect(owner.getByText('Contrast check passed.')).toBeVisible();
  // The preview follows each change without reloading.
  await owner.getByRole('switch', { name: 'Dish descriptions' }).uncheck();
  await expect(owner.getByText(/not yet live/)).toBeVisible();
  await owner.getByRole('button', { name: 'Publish' }).click();
  await expect(owner.getByText('Ticket Counter is now live for guests.')).toBeVisible();

  // Guests get the new look with the same menu, prices and ordering.
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const guest = await context.newPage();
  await guest.goto(qrPath);
  await expect(guest.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await expect(guest.getByText('Order slip')).toBeVisible();
  await expect(guest.getByText('Table T1', { exact: true }).first()).toBeVisible();
  const starters = guest.getByRole('region', { name: 'Starters' });
  // The ledger prints one size per line.
  await expect(
    starters.getByRole('button', { name: 'Veg Paneer Tikka Half ₹190 Full ₹320' }),
  ).toBeVisible();
  const join = guest.getByRole('region', { name: 'Join table T1' });
  await join.getByRole('button', { name: 'Join table' }).click();
  await starters.getByRole('button', { name: /Chicken Wings/ }).click();
  await guest
    .getByRole('dialog', { name: /Chicken Wings/ })
    .getByRole('button', { name: /Add to order/ })
    .click();
  const bar = guest.getByRole('button', { name: /^View order · 1 item · ₹/ });
  await expect(bar).toContainText('Review order');
  await bar.click();
  await expect(guest.getByRole('button', { name: /Place order/ })).toBeEnabled();
  await context.close();

  // QR studio: a styled code with the logo still reads as the table's own address.
  await nav.getByRole('link', { name: 'QR code studio' }).click();
  await expect(owner.getByRole('heading', { name: 'QR code studio' })).toBeVisible();
  await owner
    .getByRole('radiogroup', { name: 'Dots' })
    .getByRole('radio', { name: 'Dots' })
    .click();
  await owner.getByRole('radio', { name: 'Circle' }).click();
  await owner.getByLabel('Code colour', { exact: true }).fill('#3D101B');
  await owner.getByRole('switch', { name: /Logo in the middle/ }).check();
  await owner.getByRole('radio', { name: /Acrylic standee/ }).click();
  await expect(owner.getByText('Scans reliably.')).toBeVisible();
  const url = await owner.locator('.qr-stage__code').getAttribute('data-qr-url');
  expect(url).toContain('/t/');
  await expect.poll(() => readCanvasQr(owner, '.qr-stage__code')).toBe(url);
  await expect.poll(() => readCanvasQr(owner, '.qr-stage__stand')).toBe(url);

  // A faint code cannot be saved or downloaded.
  await owner.getByLabel('Code colour', { exact: true }).fill('#C8C8C8');
  await expect(owner.getByText('Phones may not read this code:')).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Save design' })).toBeDisabled();
  await expect(owner.getByRole('button', { name: 'Download QR PNG' })).toBeDisabled();
  await owner.getByLabel('Code colour', { exact: true }).fill('#3D101B');
  await owner.getByRole('button', { name: 'Save design' }).click();
  await expect(owner.getByText('Saved. Every QR download now uses this design.')).toBeVisible();

  const stand = owner.waitForEvent('download');
  await owner.getByRole('button', { name: 'Download stand PNG' }).click();
  expect((await stand).suggestedFilename()).toMatch(/-standee-table-t\d+\.png$/);

  // The Tables page downloads each code as a PNG in the saved style.
  await nav.getByRole('link', { name: 'Tables & QR' }).click();
  await owner.getByRole('button', { name: 'QR code of table T1' }).click();
  const png = owner.waitForEvent('download');
  await owner.getByRole('button', { name: 'Download PNG of table T1' }).click();
  expect((await png).suggestedFilename()).toMatch(/-table-t1\.png$/);
});

test('every template fits phones, tablets and desktops, with the order button in reach', async ({
  browser,
}) => {
  const sizes = [
    { width: 360, height: 640 },
    { width: 844, height: 390 }, // a phone on its side
    { width: 834, height: 1112 },
    { width: 1280, height: 800 },
  ];
  for (const templateId of ['classic', 'neon-chaat', 'thali-royale', 'ticket-counter']) {
    const context = await browser.newContext();
    const page = await context.newPage();
    for (const size of sizes) {
      await page.setViewportSize(size);
      // Preview mode (D-208): the design comes in the address, ordering stays off.
      const design = encodeURIComponent(JSON.stringify({ templateId }));
      await page.goto(`${qrPath}?preview&w=${size.width}#design=${design}`);
      await expect(page.locator(`.tpl-${templateId}`)).toBeVisible();
      const where = `${templateId} at ${size.width}px`;
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
        where,
      ).toBeLessThanOrEqual(0);

      // However long a dish's choices run, its order button stays on screen (D-213).
      await page
        .getByRole('button', { name: /Paneer Tikka/ })
        .first()
        .click();
      const sheet = page.getByRole('dialog', { name: /Paneer Tikka/ });
      const add = sheet.getByRole('button', { name: /Add to order/ });
      await expect(add, where).toBeInViewport({ ratio: 1 });
      await add.click();
      await page.getByRole('button', { name: /^View order · 1 item/ }).click();
      const place = page.getByRole('button', { name: /Place order/ });
      await expect(place, where).toBeInViewport({ ratio: 1 });
      await expect(place).toBeDisabled();
    }
    await context.close();
  }
});

test('the owner sees the floor in 3D, hands a table over and arranges the tables', async () => {
  await owner.goto('/tables');
  await owner.getByRole('button', { name: 'Add table' }).click();
  await owner.getByLabel('Table code').fill('T6');
  await owner.getByLabel('Seats').fill('6');
  await owner.getByRole('button', { name: 'Save table' }).click();
  await expect(owner.getByRole('button', { name: 'QR code of table T6' })).toBeVisible();

  // The list stays the default; 3D is a switch away and remembered on this device.
  await owner.goto('/floor');
  await expect(owner.getByRole('listitem', { name: 'Table T6: Free' })).toBeVisible();
  await owner.getByRole('button', { name: '3D', exact: true }).click();
  await owner.reload();
  const t6 = owner.locator('[data-table="T6"]');
  await expect(t6.locator('.mk-chair')).toHaveCount(6);
  await expect(owner.locator('[data-table="T1"] .mk-chair')).toHaveCount(4);

  // Playwright works out click points as if the floor were flat, so use the sign's real box.
  const sign = owner.getByRole('button', { name: 'Table T6: Free' });
  const middle = async () => {
    const box = await owner
      .locator('[data-table="T6"] .floor3d__sign')
      .evaluate((el) => el.getBoundingClientRect().toJSON() as { [k: string]: number });
    return {
      x: (box.x ?? 0) + (box.width ?? 0) / 2,
      y: (box.y ?? 0) + (box.height ?? 0) / 2,
    };
  };
  await sign.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  let at = await middle();
  await owner.mouse.click(at.x, at.y);
  const panel = owner.getByRole('region', { name: 'Table T6' });
  await expect(panel).toContainText('Free');
  await expect(panel.getByRole('link', { name: 'Take order at T6' })).toBeVisible();
  const assign = panel.getByLabel('Assign table T6');
  const ravi = await assign.locator('option', { hasText: WAITER.name }).getAttribute('value');
  await assign.selectOption(ravi);
  await expect(owner.getByText(`Table T6 is now served by ${WAITER.name}.`)).toBeVisible();
  await expect(panel.getByLabel('Hand over table T6')).toBeVisible();

  // Arrange: drag T6, nudge it with the keyboard, cancel; then once more and save.
  await owner.getByRole('button', { name: 'Arrange tables' }).first().click();
  const move = owner.getByRole('button', { name: 'Move table T6' });
  await move.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  at = await middle();
  await owner.mouse.move(at.x, at.y);
  await owner.mouse.down();
  await owner.mouse.move(at.x + 60, at.y - 30, { steps: 4 });
  await owner.mouse.up();
  const dragged = await middle();
  expect(Math.abs(dragged.x - at.x - 60)).toBeLessThan(4);
  expect(Math.abs(dragged.y - at.y + 30)).toBeLessThan(4);
  await owner.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(async () => Math.abs((await middle()).x - at.x)).toBeLessThan(3);

  await owner.getByRole('button', { name: 'Arrange tables' }).first().click();
  await move.focus();
  for (let i = 0; i < 4; i++) await owner.keyboard.press('ArrowRight');
  const left = await t6.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--x'));
  await owner.getByRole('button', { name: 'Save layout' }).click();
  await expect(owner.getByText(/^The layout of .+ is saved\.$/)).toBeVisible();
  await owner.reload();
  await expect
    .poll(() => t6.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--x')))
    .toBe(left);

  // A waiter sees the same floor but cannot arrange it.
  await waiter.goto('/floor');
  await waiter.getByRole('button', { name: '3D', exact: true }).click();
  await expect(waiter.locator('[data-table="T6"]')).toBeVisible();
  await expect(waiter.getByRole('button', { name: 'Arrange tables' })).toHaveCount(0);
  await owner.getByRole('button', { name: 'List', exact: true }).click();
  await expect(owner.getByRole('listitem', { name: 'Table T6: Free' })).toBeVisible();
});

test('the owner runs a loyalty programme and bills a known customer with a coupon', async () => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Loyalty & coupons' }).click();
  await owner.getByLabel('Run the loyalty programme').check();
  await owner.getByLabel('Points per ₹100 paid').fill('10');
  await owner.getByRole('button', { name: 'Add a tier' }).click();
  await owner.getByLabel('Tier 1 name').fill('Gold');
  await owner.getByRole('button', { name: 'Save programme' }).click();
  // The shared rules ask for the tier's spending before anything is sent.
  await expect(owner.getByText('Enter the spending')).toBeVisible();
  await owner.getByLabel('From spending (₹)').fill('5000');
  await owner.getByRole('button', { name: 'Save programme' }).click();
  await expect(owner.getByText(/^Saved \d/)).toBeVisible();

  await owner.getByRole('button', { name: 'Add a coupon' }).click();
  await owner.getByLabel('Code').fill('welcome10');
  await owner.getByLabel('What it gives, for guests').fill('Ten percent off for you');
  await owner.getByLabel('Percent off (%)').fill('10');
  await owner.getByLabel('Uses per customer (optional)').fill('1');
  await owner.getByRole('button', { name: 'Save coupon' }).click();
  const coupon = owner.getByRole('row').filter({ hasText: 'WELCOME10' });
  await expect(coupon).toContainText('10 % off · once per customer');

  // An order at T6 for one half tikka, ₹190.
  await nav.getByRole('link', { name: 'Take order' }).click();
  const t6 =
    (await owner.getByLabel('Table').locator('option', { hasText: 'T6' }).textContent()) ?? '';
  await owner.getByLabel('Table').selectOption({ label: t6 });
  await owner.getByRole('button', { name: 'Add Paneer Tikka' }).click();
  const chooser = owner.getByRole('dialog', { name: /Paneer Tikka/ });
  await chooser.getByRole('radio', { name: /Half/ }).check();
  await chooser.getByRole('button', { name: 'Add to order' }).click();
  await owner.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(owner.getByText(/^Order #\d+ for table T6 is sent/)).toBeVisible();

  // Meera verified this number at T1: she is found by it, shown masked.
  await nav.getByRole('link', { name: 'Bills' }).click();
  await owner.getByRole('button', { name: /^T6 Open/ }).click();
  const bill = owner.getByRole('region', { name: 'Bill', exact: true });
  await bill.getByLabel('Coupon code').fill('WELCOME10');
  await expect(bill.getByRole('button', { name: /^Issue bill for ₹/ })).toBeDisabled();
  await bill.getByRole('button', { name: 'Apply' }).click();
  await expect(bill.getByText(/limited per customer: choose the customer first/)).toBeVisible();
  await bill.getByLabel('Customer’s mobile number').fill('98765 43210');
  await bill.getByRole('button', { name: 'Find' }).click();
  await expect(bill.getByText('+91 ••••••3210')).toBeVisible();
  await bill.getByRole('button', { name: 'Apply' }).click();
  await expect(bill.getByText('₹19.00 comes off this bill.')).toBeVisible();
  await bill.getByRole('button', { name: /^Issue bill for ₹/ }).click();
  await expect(bill.getByText(/is issued for ₹/)).toBeVisible();
  const issued = bill.getByRole('article');
  await expect(issued).toContainText('Discount: Coupon WELCOME10');
  await expect(issued).toContainText('Customer: Meera');
  await issued.getByRole('button', { name: /^Record ₹.* cash$/ }).click();
  await expect(issued).toContainText(/earned \d+ points/);

  // Her profile: the visits, the bill, the points and a correction with its reason.
  await nav.getByRole('link', { name: 'Customers' }).click();
  await owner.getByLabel('Search').fill('meera');
  await owner.getByRole('link', { name: 'Meera' }).click();
  await expect(owner.getByRole('heading', { name: 'Meera', level: 1 })).toBeVisible();
  await expect(owner.getByRole('cell', { name: 'WELCOME10' })).toBeVisible();
  await expect(owner.getByText('Paneer Tikka').first()).toBeVisible();
  await owner.getByLabel('Correct points by').fill('25');
  await owner.getByLabel('Reason').fill('Birthday');
  await owner.getByRole('button', { name: 'Correct points' }).click();
  await expect(owner.getByRole('row').filter({ hasText: 'Birthday' })).toContainText('+25');
  await owner.getByLabel('Note for your team').fill('Likes a window table');
  await owner.getByRole('button', { name: 'Save details' }).click();
  await expect(owner.getByText('Saved.', { exact: true })).toBeVisible();

  // The waiter finds customers on a bill but has no customer list.
  await expect(
    waiter.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Customers' }),
  ).toHaveCount(0);

  await nav.getByRole('link', { name: 'Open tables' }).click();
  const row = owner.getByRole('row').filter({ hasText: 'T6' });
  await row.getByRole('button', { name: 'Close table T6' }).click();
  await row.getByRole('button', { name: 'Close T6' }).click();
  await expect(owner.getByText(/^Table T6 is closed/)).toBeVisible();
});

test('the customer of an order is on the bill, with a UPI code, and found again later', async () => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Billing settings' }).click();
  await owner.getByLabel('UPI ID').fill('masala');
  await owner.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(owner.getByText('Enter a UPI ID like name@bank')).toBeVisible();
  await owner.getByLabel('UPI ID').fill('masala@okaxis');
  await owner.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(owner.getByText('Billing settings saved.')).toBeVisible();

  // The waiter types the number Meera verified: her name comes back, and can be changed.
  const waiterNav = waiter.getByRole('navigation', { name: 'Main' });
  await waiterNav.getByRole('link', { name: 'Take order' }).click();
  const t6 =
    (await waiter.getByLabel('Table').locator('option', { hasText: 'T6' }).textContent()) ?? '';
  await waiter.getByLabel('Table').selectOption({ label: t6 });
  await waiter.getByRole('button', { name: 'Add Paneer Tikka' }).click();
  const chooser = waiter.getByRole('dialog', { name: /Paneer Tikka/ });
  await chooser.getByRole('radio', { name: /Half/ }).check();
  await chooser.getByRole('button', { name: 'Add to order' }).click();
  await waiter.getByLabel('Mobile number').fill('12345');
  await waiter.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(waiter.getByText('Enter a 10-digit Indian mobile number')).toBeVisible();
  await waiter.getByLabel('Mobile number').fill('98765 43210');
  await expect(waiter.getByLabel('Customer name')).toHaveValue('Meera');
  await waiter.getByLabel('Customer name').fill('Meera Nair');
  await waiter.getByRole('button', { name: 'Send to kitchen' }).click();
  await expect(waiter.getByText(/^Order #\d+ for table T6 is sent/)).toBeVisible();
  await expect(waiter.getByText('This table is for Meera Nair, +91 ••••••3210.')).toBeVisible();

  await nav.getByRole('link', { name: 'Bills' }).click();
  await owner.getByRole('button', { name: /^T6 Open/ }).click();
  const bill = owner.getByRole('region', { name: 'Bill', exact: true });
  await expect(bill.getByText('Customer: Meera Nair, +91 ••••••3210')).toBeVisible();
  await bill.getByRole('button', { name: /^Issue bill for ₹/ }).click();
  const issued = bill.getByRole('article');
  await expect(issued).toContainText('Bill for Meera Nair, +91 ••••••3210');
  await expect(issued.getByRole('img', { name: /^UPI code to pay ₹/ })).toBeVisible();

  // The printed bill carries the name and the code; switched off, it carries no code.
  await issued.getByRole('link', { name: 'Print receipt' }).click();
  const paper = owner.getByRole('article', { name: 'Printable bill' });
  await expect(paper).toContainText('Meera Nair');
  await expect(paper).toContainText('masala@okaxis');
  await expect(paper.getByRole('img', { name: /^UPI code to pay ₹/ })).toBeVisible();
  // Scanned from the paper, it asks for this bill's exact amount.
  const total = /Total₹([\d,.]+)/.exec((await paper.textContent()) ?? '')?.[1]?.replace(',', '');
  const uri = await readShownQr(owner, paper.getByRole('img', { name: /^UPI code to pay ₹/ }));
  expect(uri).toMatch(/^upi:\/\/pay\?pa=masala@okaxis&pn=Masala%20House/);
  expect(uri).toContain(`&am=${total}&cu=INR`);
  const printed = owner.url();
  await nav.getByRole('link', { name: 'Outlet settings' }).click();
  const code = owner.getByRole('checkbox', { name: 'UPI QR code on bills' });
  await expect(code).toBeChecked();
  const saved = owner.waitForResponse(
    (r) => r.url().endsWith('/settings') && r.request().method() === 'PUT',
  );
  await code.click();
  expect((await saved).ok()).toBe(true);
  await expect(code).not.toBeChecked();
  await owner.goto(printed);
  await expect(paper).toContainText('Meera Nair');
  await expect(paper.getByRole('img', { name: /^UPI code/ })).toHaveCount(0);

  // Found again by name among the earlier bills, then paid there.
  await nav.getByRole('link', { name: 'Bills' }).click();
  const history = owner.getByRole('region', { name: 'Previous bills' });
  await history.getByLabel('Find a bill').fill('meera nair');
  await history.getByRole('button', { name: 'Search' }).click();
  const found = history.getByRole('row').filter({ hasText: 'Meera Nair' });
  await expect(found).toHaveCount(1);
  await expect(history.getByRole('row')).toHaveCount(2);
  await found.getByRole('button').click();
  await issued.getByRole('button', { name: /^Record ₹.* cash$/ }).click();
  await expect(found).toContainText('Paid');

  await nav.getByRole('link', { name: 'Open tables' }).click();
  const row = owner.getByRole('row').filter({ hasText: 'T6' });
  await row.getByRole('button', { name: 'Close table T6' }).click();
  await row.getByRole('button', { name: 'Close T6' }).click();
  await expect(owner.getByText(/^Table T6 is closed/)).toBeVisible();
});

test('a guest sees the offers, and the points saved under their number', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await context.newPage();
  await phone.goto(qrPath);
  await phone.getByRole('button', { name: 'Join table' }).click();
  await guestTab(phone, 'Table');
  const offers = phone.getByRole('region', { name: 'Offers' });
  await expect(offers).toContainText('WELCOME10');
  await expect(offers).toContainText('Earn 10 points for every ₹100 paid');
  await phone.getByRole('button', { name: 'Account and sign in' }).click();
  const verify = phone.getByRole('group', { name: /Sign in with your phone/ });
  await verify.getByLabel('Mobile number').fill('98765 43210');
  await verify.getByRole('button', { name: 'Send code' }).click();
  const code = await verify.getByRole('note').locator('strong').textContent();
  await verify.getByLabel('Code').fill(code ?? '');
  await verify.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(phone.getByRole('region', { name: 'Your points' })).toContainText('worth ₹');
  const consent = phone.getByRole('switch', { name: /Tell me about offers/ });
  await expect(consent).not.toBeChecked();
  await consent.click();
  await expect(consent).toBeChecked();
  await expect(phone.getByText('Saved.')).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await context.close();
  await owner.goto('/customers');
  await owner.getByLabel('Agreed to offers').check();
  await expect(owner.getByRole('link', { name: 'Meera' })).toBeVisible();
});

test('an outlet takes phone orders only nearby, once a manager says where it is', async ({
  browser,
}) => {
  const outlet = { latitude: 12.971599, longitude: 77.594566 };
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Outlet settings' }).click();
  const area = owner.getByRole('region', { name: 'Ordering area' });
  const save = area.getByRole('button', { name: 'Save ordering area' });
  await area.getByRole('checkbox', { name: 'Location-based ordering' }).check();
  await save.click();
  await expect(area.getByText('Set where the outlet is before turning this on')).toBeVisible();

  // Found by the browser, or pasted from a map; then a distance of its own.
  await owner.context().grantPermissions(['geolocation']);
  await owner.context().setGeolocation({ ...outlet, accuracy: 8 });
  await area.getByRole('button', { name: 'Use my current location' }).click();
  await expect(area.getByLabel('Latitude')).toHaveValue('12.971599');
  await area.getByLabel('Latitude').fill('12.971599, 77.594566');
  await expect(area.getByLabel('Longitude')).toHaveValue('77.594566');
  await area.getByLabel('Allowed distance').selectOption('custom');
  await area.getByLabel('Distance in metres').fill('5');
  await save.click();
  await expect(area.getByText('The distance is at least 10 metres')).toBeVisible();
  await area.getByLabel('Distance in metres').fill('150');
  await save.click();
  await expect(area.getByText('only within 150 metres of this outlet')).toBeVisible();
  await owner.reload();
  await expect(area.getByLabel('Distance in metres')).toHaveValue('150');
  await expect(area.getByRole('checkbox', { name: 'Location-based ordering' })).toBeChecked();

  // A guest who does not share, one far away, then one at the table.
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const phone = await context.newPage();
  await phone.goto(qrPath);
  await expect(phone.getByText('This outlet takes orders only from guests who are')).toBeVisible();
  const join = phone.getByRole('button', { name: 'Join table' });
  await join.click();
  await expect(phone.getByText(/Allow location for this page in your browser/)).toBeVisible();
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 12.98, longitude: 77.594566, accuracy: 10 });
  await join.click();
  const far = phone.getByText(
    'You are too far away from this outlet. Please visit the restaurant or place your order at the counter.',
  );
  await expect(far).toBeVisible();
  await context.setGeolocation({ latitude: 12.9718, longitude: 77.5946, accuracy: 10 });
  await join.click();
  await expectSeated(phone, 'T1');

  // Away from the restaurant again, the order is refused and the basket kept.
  await guestTab(phone, 'Menu');
  await phone
    .getByRole('region', { name: 'Starters' })
    .getByRole('button', { name: /Paneer Tikka/ })
    .click();
  const dish = phone.getByRole('dialog', { name: /Paneer Tikka/ });
  await dish.getByRole('radio', { name: /Half/ }).check();
  await dish.getByRole('button', { name: /Add to order/ }).click();
  await phone.getByRole('button', { name: /View order/ }).click();
  await context.setGeolocation({ latitude: 13.05, longitude: 77.6, accuracy: 10 });
  const place = phone.getByRole('button', { name: /^Place order/ });
  await place.click();
  await expect(far).toBeVisible();
  await context.setGeolocation({ ...outlet, accuracy: 10 });
  await place.click();
  await expect(far).toHaveCount(0);
  await expect(place).toHaveCount(0);
  await context.close();

  // Off again: a phone without a position joins as before.
  await area.getByRole('checkbox', { name: 'Location-based ordering' }).uncheck();
  await save.click();
  await expect(area.getByText('Phones can order from anywhere')).toBeVisible();
  const plain = await browser.newContext({ ...devices['Pixel 7'] });
  const other = await plain.newPage();
  await other.goto(qrPath);
  await other.getByRole('button', { name: 'Join table' }).click();
  await expectSeated(other, 'T1');
  await plain.close();
});

test('the owner reads the reports, enters running costs and adds a missed shift', async () => {
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Reports' })
    .click();
  await expect(owner.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
  const stat = (label: string) => owner.locator('.stat').filter({ hasText: label });
  await expect(stat('Sales with tax')).toContainText(/₹[1-9]/);
  await expect(owner.getByRole('heading', { name: 'Payments by method' })).toBeVisible();

  // The file holds the same report, as plain numbers.
  const waiting = owner.waitForEvent('download');
  await owner.getByRole('button', { name: 'Download for Excel (CSV)' }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toMatch(/^sales-\d{4}-\d\d-\d\d-to-.*\.csv$/);
  const csv = await readFile(await file.path(), 'utf8');
  expect(csv).toContain('Sales report');
  expect(csv).toMatch(/Sales with tax,\d/);

  // Without running costs there is no operating profit; with them there is an estimate.
  const report = owner.getByRole('group', { name: 'Report' });
  await report.getByRole('button', { name: 'Profit' }).click();
  await expect(stat('Operating profit')).toContainText('Needs your running costs');
  await owner.getByRole('button', { name: 'Enter running costs' }).click();
  await owner.getByRole('button', { name: 'Add a cost' }).click();
  const outlet = owner.getByLabel('Outlet');
  await outlet.selectOption({ index: 1 });
  await owner.getByLabel('Name').fill('Shop rent');
  await owner.getByLabel('Amount per month (₹)').fill('30000');
  await owner.getByLabel('First month').fill('2026-01');
  await owner.getByRole('button', { name: 'Add cost' }).click();
  await expect(owner.getByText('The cost was added.')).toBeVisible();
  await expect(owner.getByRole('row').filter({ hasText: 'Shop rent' })).toContainText('₹30,000');
  await report.getByRole('button', { name: 'Profit' }).click();
  await expect(stat('Operating profit')).toContainText('after running costs');
  await expect(owner.getByRole('row').filter({ hasText: 'Shop rent' })).toContainText('Estimated');

  await report.getByRole('button', { name: 'Operations' }).click();
  await expect(stat('Busiest hour')).toContainText(/order/);
  await report.getByRole('button', { name: 'Staff' }).click();
  await expect(owner.getByRole('heading', { name: 'Tables and orders' })).toBeVisible();

  // A shift nobody recorded, entered for the waiter afterwards.
  await report.getByRole('button', { name: 'Attendance' }).click();
  await owner.getByRole('button', { name: 'Add a shift' }).click();
  const day = new Date(Date.now() + 19_800_000 - 3 * 86_400_000).toISOString().slice(0, 10);
  const person = owner.getByLabel('Person');
  const name = await person.locator('option').filter({ hasNotText: 'Choose' }).last().innerText();
  await person.selectOption({ label: name });
  const place = owner.locator('.report-form').getByLabel('Outlet');
  if ((await place.inputValue()) === '') await place.selectOption({ index: 1 });
  await owner.getByLabel('Started').fill(`${day}T10:00`);
  await owner.getByLabel('Ended').fill(`${day}T09:00`);
  await owner.getByRole('button', { name: 'Add shift' }).click();
  await expect(owner.locator('.field__error').first()).toBeVisible();
  await owner.getByLabel('Ended').fill(`${day}T18:30`);
  await owner.getByRole('button', { name: 'Add shift' }).click();
  await expect(owner.getByText('The shift was added.')).toBeVisible();
  await expect(owner.getByRole('row').filter({ hasText: '8 h 30 min' })).toContainText(name);

  // Whoever has no duty switch on starts and ends their own shift on the Dashboard.
  await waiter.goto('/dashboard');
  await waiter.getByRole('button', { name: 'Start shift' }).click();
  await expect(waiter.getByRole('heading', { name: 'You are at work' })).toBeVisible();
  await waiter.reload();
  await waiter.getByRole('button', { name: 'End shift' }).click();
  await expect(waiter.getByRole('heading', { name: 'Your shift' })).toBeVisible();
});

test('the activity log records what happened', async () => {
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Activity log' })
    .click();
  // The log comes 50 entries at a time: load it all.
  const titles = owner.locator('.activity__title');
  const older = owner.getByRole('button', { name: 'Load older activity' });
  await expect(titles.first()).toBeVisible();
  while (await older.isVisible()) {
    const before = await titles.count();
    await older.click();
    await expect.poll(() => titles.count()).toBeGreaterThan(before);
  }
  // Each entry reads as a sentence, with names and rupees instead of ids and paise.
  for (const sentence of [
    /^Added the outlet /,
    /^Added the running cost Shop rent$/,
    /^Added a shift for /,
    /^Invited .+ as /,
    /^Joined the team as /,
    /^Uploaded a new /,
    /^Updated the restaurant profile$/,
    /^Added the floor /,
    /^Made a new QR code for Table /,
    /^Assigned .+ to Table /,
    /^Handed Table .+ over to /,
    /^Added the menu category /,
    /^Added the add-on group /,
    /^Added the dish /,
    /^Added a photo of /,
    /^Changed GST, service charge or UPI settings$/,
    /^Changed the reviews and feedback section$/,
    /^Issued bill .+ for ₹/,
    /^Recorded a .*payment of ₹/,
    /^Edited the dish /,
    /^Marked .+ as /,
    /^Confirmed an order/,
    /^Changed the settings of /,
    /^Added the kitchen station /,
    /^Changed which station makes each dish$/,
    /^Closed Table /,
    /^Put .+ on duty$/,
    /^Published the guest menu design \(Ticket Counter\)$/,
    /^Saved the QR code and table stand design$/,
    /^Changed the loyalty programme$/,
    /^Added the coupon WELCOME10$/,
    /^Gave a customer 25 points$/,
    /^Followed up guest feedback$/,
    /^Counted the stock of 1 ingredient$/,
    /^Recorded wasted stock$/,
    /^Added the supplier Fresh Dairy$/,
    /^Received a delivery of ₹.+ for purchase order #1$/,
  ]) {
    await expect(owner.locator('.activity__title', { hasText: sentence }).first()).toBeVisible();
  }
});

test('the owner signs out and back in', async () => {
  await owner.getByRole('button', { name: 'Sign out' }).click();
  await expect(owner).toHaveURL(/\/login$/);
  await owner.goto('/dashboard');
  await expect(owner).toHaveURL(/\/login/);
  await signIn(owner, OWNER.email, OWNER.password);
  await expect(owner.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await expect(owner).toHaveURL(/\/dashboard$/);
  // Signed in, the home page offers the console instead of sign-in.
  await owner.goto('/');
  const header = owner.getByRole('banner');
  await expect(header.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
  await header.getByRole('link', { name: 'Open console' }).click();
  await expect(owner).toHaveURL(/\/dashboard$/);
  await expect(owner.getByRole('heading', { name: RESTAURANT })).toBeVisible();
});

test('on a phone, lists read as labelled cards and no page scrolls sideways', async () => {
  const desktop = owner.viewportSize();
  await owner.setViewportSize({ width: 390, height: 844 });
  for (const path of [
    '/staff',
    '/menu',
    '/assignments',
    '/take-order',
    '/bills',
    '/outlet-settings',
    '/customers',
    '/loyalty',
    '/reviews',
    '/reports',
    '/reports?report=profit',
    '/reports?report=operations',
    '/reports?report=staff',
    '/reports?report=attendance',
    '/reports?report=costs',
  ]) {
    await owner.goto(path);
    await expect(owner.getByRole('heading', { level: 1 })).toBeVisible();
    // Measured with its lists and tables on it, not while they load.
    await owner.waitForLoadState('networkidle');
    if (path === '/reviews') await expect(owner.getByRole('table').first()).toBeVisible();
    expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  }
  await owner.goto('/staff');
  // Each member is a card: the name first, then each detail under its column heading.
  await expect(owner.locator('td[data-label="Role"]', { hasText: 'Waiter' })).toBeVisible();
  await expect(owner.locator('td[data-label="Role"]').first()).toHaveCSS('display', 'grid');
  if (desktop) await owner.setViewportSize(desktop);
  await owner.goto('/staff');
  await expect(owner.locator('td[data-label="Role"]').first()).toHaveCSS('display', 'table-cell');

  // /admin on its own opens the first platform page instead of an empty screen.
  const back = admin.url();
  await admin.goto('/admin');
  await expect(admin).toHaveURL(/\/admin\/growth$/);
  await expect(admin.getByRole('heading', { name: 'Growth' })).toBeVisible();
  await admin.goto(back);
});

test('a suspended restaurant is locked until reactivated', async () => {
  await admin.reload();
  await admin.getByRole('button', { name: 'Suspend', exact: true }).click();
  await admin.getByLabel('Reason for suspension').fill('Unpaid invoice');
  await admin.getByRole('button', { name: 'Suspend restaurant' }).click();
  await expect(admin.getByText(`${RESTAURANT} is suspended.`)).toBeVisible();

  await owner.reload();
  await expect(owner.getByText(/restaurant is suspended/)).toBeVisible();
  await owner.goto('/branches');
  await expect(owner.getByRole('alert')).toContainText(/suspended/);

  await admin.getByRole('button', { name: 'Reactivate' }).click();
  await expect(admin.getByText(`${RESTAURANT} is active again.`)).toBeVisible();
  await owner.goto('/branches');
  await expect(owner.getByRole('cell', { name: 'BLR-01' })).toBeVisible();
});

test('support makes a password reset link for the waiter, who sets a new password', async ({
  browser,
}) => {
  await tab(admin, 'Team').click();
  await expect(admin.getByRole('heading', { name: 'Team and sign-in help' })).toBeVisible();
  const row = admin.getByRole('listitem').filter({ hasText: WAITER.email });
  await row.getByRole('button', { name: 'Password reset link' }).click();
  const box = admin.getByRole('status').filter({ hasText: 'Reset link for' });
  await expect(box).toBeVisible();
  const url = (await box.locator('code').innerText()).trim();
  expect(url).toMatch(/\/reset-password#token=/);

  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url);
  await page.getByLabel('New password').fill('waiter-password-2');
  await page.getByLabel('Type it again').fill('waiter-password-2');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText('Your password is changed.')).toBeVisible();
  await expect(page).toHaveURL(/\/reset-password$/);
  // The link works once.
  await page.goto('about:blank');
  await page.goto(url);
  await page.getByLabel('New password').fill('waiter-password-3');
  await page.getByLabel('Type it again').fill('waiter-password-3');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText('This link has expired or was already used.')).toBeVisible();
  await signIn(page, WAITER.email, 'waiter-password-2');
  await expect(page.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await context.close();
});

test('staff type in a Swiggy order; a Zomato connection is approved and its partner sends one', async () => {
  // Manual capture: the platform's amounts are kept and it goes to the kitchen at once.
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Platform order' }).click();
  await expect(owner.getByRole('heading', { name: 'Record platform order' })).toBeVisible();
  await owner.getByLabel('Platform', { exact: true }).selectOption('swiggy');
  const typeIn = async () => {
    await owner.getByLabel('Platform order id').fill('SW-E2E-1');
    await owner.getByLabel('Name on the platform').fill('Masala Dosa');
    await owner.getByLabel('Food type').selectOption('veg');
    await owner.getByLabel('Quantity').fill('2');
    await owner.getByLabel('Price of one (₹)').fill('120');
    await owner.getByLabel('Total (₹)').fill('240');
    await owner.getByRole('button', { name: 'Send to kitchen' }).click();
  };
  await typeIn();
  await expect(owner.getByText(/^Order #\d+ \(Swiggy SW-E2E-1\) is sent/)).toBeVisible();
  // The same platform order again is refused.
  await typeIn();
  await expect(owner.getByText(/Swiggy order SW-E2E-1 is already recorded as #\d+/)).toBeVisible();

  // The Super Admin turns Zomato on.
  await admin.goto('/admin/integrations');
  await expect(admin.getByRole('heading', { name: 'Order aggregators' })).toBeVisible();
  const zomato = admin.locator('.admin-providers li').filter({ hasText: 'Zomato' });
  await expect(zomato.getByRole('button')).toBeVisible();
  if (await zomato.getByRole('button', { name: 'Turn on' }).isVisible()) {
    await zomato.getByRole('button', { name: 'Turn on' }).click();
  }
  await expect(zomato.getByRole('button', { name: 'Turn off' })).toBeVisible();
  // Turning it off asks first; saying no changes nothing.
  await zomato.getByRole('button', { name: 'Turn off' }).click();
  await admin.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(zomato.getByRole('button', { name: 'Turn off' })).toBeVisible();

  // The owner asks for a connection for the outlet.
  await nav.getByRole('link', { name: 'Integrations' }).click();
  // The refused order is still typed in, so the page asks before it is lost.
  await owner.getByRole('alertdialog').getByRole('button', { name: 'Leave' }).click();
  const card = owner.getByRole('region', { name: 'Zomato' });
  await card.getByLabel('Store id').fill('ZM-E2E-STORE');
  await card.getByLabel('Integration partner').fill('Test Partner');
  await card.getByRole('button', { name: 'Ask for this connection' }).click();
  await expect(card.getByText('Waiting for DineGrid support to approve it.')).toBeVisible();

  // The Super Admin approves it.
  await admin.reload();
  const row = admin.locator('.admin-integration').filter({ hasText: RESTAURANT });
  await row.getByRole('button', { expanded: false }).click();
  await row.getByRole('button', { name: 'Approve' }).click();
  // It leaves the waiting list and shows under Approved.
  await expect(row).toHaveCount(0);
  await admin.getByLabel('Show').selectOption('approved');
  await expect(row.getByRole('button', { name: 'Suspend' })).toBeVisible();

  // The owner connects it and gets the secret once.
  await owner.reload();
  await card.getByRole('button', { name: 'Connect' }).click();
  const secret = (await card.locator('.integration__secret').innerText()).trim();
  expect(secret).toMatch(/^dgs_/);
  const url = (await card.locator('.integration__url').innerText()).trim();

  // The partner sends a signed order; it waits on the Orders screen like any order.
  const body = JSON.stringify({
    event: 'order.created',
    order: {
      externalOrderId: 'ZM-E2E-1',
      fulfilment: 'delivery',
      customerName: 'Test Customer',
      lines: [{ name: 'Veg Biryani', foodType: 'veg', quantity: 1, unitPriceMinor: 25_000 }],
      taxMinor: 1_250,
      totalMinor: 26_250,
      paymentStatus: 'paid_online',
    },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
  const sent = await owner.request.post(url, {
    data: body,
    headers: {
      'content-type': 'application/json',
      'x-dinegrid-timestamp': ts,
      'x-dinegrid-delivery': 'e2e-delivery-1',
      'x-dinegrid-signature': `v1=${signature}`,
    },
  });
  expect(sent.status()).toBe(201);
  const forged = await owner.request.post(url, {
    data: body,
    headers: {
      'content-type': 'application/json',
      'x-dinegrid-timestamp': ts,
      'x-dinegrid-delivery': 'e2e-delivery-2',
      'x-dinegrid-signature': `v1=${'0'.repeat(64)}`,
    },
  });
  expect(forged.status()).toBe(401);

  await nav.getByRole('link', { name: 'Orders' }).click();
  const order = owner.locator('.order').filter({ hasText: 'ZM-E2E-1' });
  await expect(order).toContainText('Received from Zomato');
  await order.getByRole('button', { name: 'Confirm' }).click();
  await expect(owner.getByText(/^Order #\d+ from Zomato ZM-E2E-1 is confirmed\./)).toBeVisible();
  await nav.getByRole('link', { name: 'Integrations' }).click();
  await expect(card).toContainText('1 (0 repeats ignored, 0 refused)');
});

test('the Super Admin gives the restaurant its own price and limit; the owner asks for Enterprise', async () => {
  // The Super Admin opens the restaurant: 20% off Professional monthly, and seven outlets.
  await admin.goto('/admin/tenants');
  await admin.getByLabel('Search').fill(SLUG);
  await admin.getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('link', { name: RESTAURANT }).click();
  const panel = admin.getByRole('region', { name: 'Price and limits for this restaurant' });
  await tab(admin, 'Plan and price').click();
  await panel.getByRole('button', { name: 'Set an own price' }).click();
  const price = admin.getByRole('dialog', { name: 'Set an own price' });
  await price.getByLabel('Plan').selectOption('professional');
  await price.getByLabel('Billed').selectOption('monthly');
  await price.getByLabel('Change').selectOption('discount_percent');
  await price.getByLabel('Percent').fill('20');
  await price.getByLabel('Reason').fill('Launch partner');
  await price.getByRole('button', { name: 'Save price' }).click();
  await expect(admin.getByText('Price saved.')).toBeVisible();
  await expect(panel.getByRole('row', { name: /Monthly/ })).toContainText('20% off');

  const outlets = panel.getByRole('row', { name: /Outlets/ });
  await outlets.getByRole('button', { name: 'Change Outlets' }).click();
  const limitForm = admin.getByRole('dialog', { name: 'Change the limit: Outlets' });
  await limitForm.getByLabel('Set to').selectOption('custom');
  await limitForm.getByLabel('Number').fill('7');
  await limitForm.getByLabel('Reason').fill('Chain of seven');
  await limitForm.getByRole('button', { name: 'Save limit' }).click();
  await expect(admin.getByText('Outlets saved.')).toBeVisible();
  await expect(outlets).toContainText('own (Chain of seven)');

  // The owner sees the standard price beside their own, and their own outlet limit.
  await owner.goto('/subscription');
  const prices = owner.getByRole('region', { name: 'Price' });
  await expect(prices).toContainText('20% off');
  await expect(prices).toContainText('Standard');
  await expect(owner.getByText(/left · your own limit/)).toBeVisible();

  // A paying restaurant asks; the Super Admin completes it once payment is arranged.
  await owner.getByRole('button', { name: 'Ask for Enterprise' }).click();
  await expect(owner.getByText(/Your request for Enterprise is sent/)).toBeVisible();
  await expect(owner.getByText(/Waiting for DineGrid: Enterprise/)).toBeVisible();
  await admin.reload();
  await panel.getByLabel('Note').fill('Paid by bank transfer');
  await panel.getByRole('button', { name: 'Complete' }).click();
  await expect(admin.getByText('Moved to Enterprise.')).toBeVisible();
  await owner.reload();
  await expect(owner.getByRole('region', { name: 'Your plan', exact: true })).toContainText(
    'Enterprise',
  );
});

test('the Super Admin fills in the company details and edits a policy; visitors read it', async ({
  browser,
}) => {
  await admin.goto('/admin/legal');
  await expect(admin.getByRole('heading', { name: 'Legal pages' })).toBeVisible();
  await admin.getByLabel('Company legal name').fill('Example Restaurant Software Pvt Ltd');
  await admin.getByLabel('Support email').fill('support@example.test');
  await admin.getByRole('button', { name: 'Save details' }).click();
  await expect(admin.getByText('Details saved.')).toBeVisible();

  await admin.getByRole('button', { name: 'Edit About DineGrid' }).click();
  const text = admin.getByLabel('Text');
  await text.fill(
    '# Who we are\n\nDineGrid is run by **{{company_name}}**. Write to {{support_email}}.',
  );
  await admin.getByRole('button', { name: 'Preview' }).click();
  await expect(admin.getByRole('article', { name: 'Preview' })).toContainText(
    'DineGrid is run by Example Restaurant Software Pvt Ltd. Write to support@example.test.',
  );
  await admin.getByRole('button', { name: 'Save page' }).click();
  await expect(admin.getByRole('row', { name: /About DineGrid/ })).toContainText('Edited');

  // A visitor finds the policies from the home page footer.
  const context = await browser.newContext();
  const visitor = await context.newPage();
  await visitor.goto('/');
  await visitor
    .getByRole('navigation', { name: 'Footer' })
    .getByRole('link', { name: 'About' })
    .click();
  await expect(visitor.getByRole('heading', { level: 1, name: 'About DineGrid' })).toBeVisible();
  await expect(visitor.getByRole('article')).toContainText(
    'run by Example Restaurant Software Pvt Ltd',
  );
  await expect(visitor.getByText(/This page is not final/)).toHaveCount(0);

  // A page still waiting for details says so.
  await visitor
    .getByRole('navigation', { name: 'Legal and information pages' })
    .getByRole('link', { name: 'Privacy Policy' })
    .click();
  await expect(visitor.getByText(/This page is not final/)).toBeVisible();
  await expect(visitor.locator('mark.legal-missing').first()).toBeVisible();
  await visitor.goto('/legal/no-such-page');
  await expect(visitor.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await context.close();

  // Back to the starting text.
  await admin.getByRole('button', { name: 'Edit About DineGrid' }).click();
  await admin.getByRole('button', { name: 'Back to starting text' }).click();
  await admin.getByRole('alertdialog').getByRole('button', { name: 'Use starting text' }).click();
  await expect(admin.getByRole('row', { name: /About DineGrid/ })).toContainText('Starting text');
});

test('the Super Admin puts a plan on offer; the price list, sign-up and owner show it', async ({
  browser,
}) => {
  await admin.goto('/admin/plans');
  await expect(admin.getByRole('heading', { name: 'Plans and pricing' })).toBeVisible();
  const list = ((await (await admin.request.get('/api/v1/plans')).json()).data.plans ?? []) as {
    code: string;
    priceMonthlyMinor: number;
  }[];
  const monthly = list.find((p) => p.code === 'enterprise')?.priceMonthlyMinor ?? 0;
  const show = (minor: number) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
    }).format(minor / 100);
  const edit = admin.getByRole('button', { name: 'Edit Enterprise plan and discounts' });
  const card = admin.getByRole('listitem', { name: 'Enterprise', exact: true });

  await edit.click();
  const group = (name: string) => admin.getByRole('group', { name, exact: true });
  // An amount above the price is refused, naming the period.
  await group('Yearly').getByLabel('Discount').selectOption('amount');
  await group('Yearly').getByLabel('Amount off (₹)').fill('9999999');
  await admin.getByRole('button', { name: 'Save plan' }).click();
  await expect(group('Yearly').getByText('More than the price it comes off')).toBeVisible();
  await group('Yearly').getByLabel('Discount').selectOption('none');

  await group('Monthly').getByLabel('Discount').selectOption('percent');
  await group('Monthly').getByLabel('Percent off').fill('25');
  await expect(group('Monthly').getByText(/Restaurants pay/)).toContainText(show(monthly * 0.75));
  await admin.getByRole('button', { name: 'Save plan' }).click();
  await expect(admin.getByText('Enterprise saved.')).toBeVisible();
  await expect(card).toContainText('25% off');
  await expect(card).toContainText(show(monthly * 0.75));

  // A visitor sees the old and the new price, on the price list and when signing up.
  const context = await browser.newContext();
  const visitor = await context.newPage();
  await visitor.goto('/#pricing');
  const offer = visitor
    .getByRole('region', { name: /Pick a plan/ })
    .getByRole('listitem', { name: 'Enterprise', exact: true });
  await expect(offer).toContainText('25% off');
  await expect(offer).toContainText(`Usual price ${show(monthly)}`);
  await expect(offer).toContainText(show(monthly * 0.75));
  await visitor.goto('/register?plan=enterprise');
  await expect(visitor.locator('.plan-option', { hasText: 'Enterprise' })).toContainText('25% off');
  await context.close();

  // The owner, now on Enterprise without a price of its own there, pays the discounted price.
  await owner.goto('/subscription');
  await expect(owner.getByRole('region', { name: 'Price' })).toContainText(
    '25% off (plan discount)',
  );

  // Taken off, everything is back at the plan's price.
  await edit.click();
  await group('Monthly').getByLabel('Discount').selectOption('none');
  await admin.getByRole('button', { name: 'Save plan' }).click();
  await expect(card).not.toContainText('% off');
  await owner.reload();
  await expect(owner.getByRole('region', { name: 'Price' })).not.toContainText('plan discount');
});

test('the Super Admin adds, checks and removes the social media links', async () => {
  await admin
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Social links' })
    .click();
  await expect(admin.getByRole('heading', { name: 'Social links' })).toBeVisible();
  const save = admin.getByRole('button', { name: 'Save links' });
  await admin.getByLabel('Facebook', { exact: true }).fill('https://example.test/dinegrid');
  await save.click();
  await expect(admin.getByText(/Enter a link to Facebook/)).toBeVisible();
  await admin.getByLabel('Facebook', { exact: true }).fill('facebook.com/dinegrid');
  await admin.getByLabel('Instagram', { exact: true }).fill('https://www.instagram.com/dinegrid/');
  await save.click();
  await expect(admin.getByText('Social links saved.')).toBeVisible();
  await expect(admin.getByLabel('Facebook', { exact: true })).toHaveValue(
    'https://facebook.com/dinegrid',
  );
  await admin.getByRole('button', { name: 'Remove Facebook link' }).click();
  await save.click();
  await expect(admin.getByText('Not shown on the website')).toHaveCount(2);
});

test('a visitor reads the features, and every public page ends with links and registration', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const visitor = await context.newPage();
  await visitor.goto('/');
  await visitor
    .getByRole('navigation', { name: 'Website' })
    .getByRole('link', { name: 'Features' })
    .click();
  await expect(visitor.getByRole('heading', { level: 1 })).toContainText('One system');
  const main = visitor.getByRole('main');
  await main.getByRole('link', { name: 'Location-based ordering' }).click();
  await expect(visitor).toHaveURL(/\/features\/location-based-ordering$/);
  await expect(visitor).toHaveTitle('Location-based ordering · DineGrid');
  await expect(visitor.getByRole('heading', { level: 1 })).toContainText('inside your area');
  // A new page opens at its top.
  await expect(visitor.getByRole('heading', { level: 1 })).toBeInViewport();
  await expect(main.getByText('In every plan · 14-day free trial')).toBeVisible();
  // From another page, a part of the home page is one click away.
  await visitor
    .getByRole('navigation', { name: 'Website' })
    .getByRole('link', { name: 'Pricing' })
    .click();
  await expect(visitor.getByRole('heading', { name: /Pick a plan/ })).toBeInViewport();
  await visitor.goto('/features/no-such-feature');
  await expect(visitor.getByRole('heading', { name: 'Page not found' })).toBeVisible();

  for (const path of ['/', '/features', '/legal', '/legal/terms', '/no-page', '/login']) {
    await visitor.goto(path);
    const footer = visitor.getByRole('contentinfo');
    const social = footer.getByRole('list', { name: 'DineGrid on social media' });
    await expect(social.getByRole('link')).toHaveCount(1);
    await expect(social.getByRole('link', { name: /DineGrid on Instagram/ })).toHaveAttribute(
      'href',
      'https://www.instagram.com/dinegrid/',
    );
    await expect(
      footer.getByRole('form', { name: 'Register your restaurant' }).getByLabel('Email'),
    ).toBeVisible();
  }
  // On a phone the header's links are behind a menu.
  await visitor.setViewportSize({ width: 390, height: 844 });
  await visitor.goto('/legal');
  const links = visitor.getByRole('navigation', { name: 'Website' });
  await expect(links).toBeHidden();
  await visitor.getByRole('button', { name: 'Menu' }).click();
  await links.getByRole('link', { name: 'Features' }).click();
  await expect(visitor.getByRole('heading', { level: 1 })).toContainText('One system');
  await expect(links).toBeHidden();
  await context.close();
});

test('an owner registers from the footer of a features page, by the same rules', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const visitor = await context.newPage();
  await visitor.goto('/features/kitchen-display');
  const form = visitor.getByRole('form', { name: 'Register your restaurant' });
  const create = form.getByRole('button', { name: 'Create restaurant' });
  await form.getByLabel('Plan').selectOption('professional');
  await expect(form.getByText(/free trial of Professional/)).toBeVisible();
  await create.click();
  await expect(form.getByText('Mobile number is required')).toBeVisible();
  await expect(form.getByLabel('Restaurant name')).toHaveAttribute('aria-invalid', 'true');
  // The button is at the end of the form, so the first wrong field takes the focus.
  await expect(form.getByLabel('Restaurant name')).toBeFocused();

  // What was typed is still there on the next page.
  await form.getByLabel('Restaurant name').fill('Footer Café');
  await visitor
    .getByRole('navigation', { name: 'Website' })
    .getByRole('link', { name: 'Contact' })
    .click();
  await expect(visitor).toHaveURL(/\/legal\/contact$/);
  await expect(form.getByLabel('Restaurant name')).toHaveValue('Footer Café');
  await expect(form.getByLabel(/Restaurant address/)).toHaveValue('footer-cafe');
  await expect(form.getByText('footer-cafe is available')).toBeVisible();

  await form.getByLabel('Your name').fill('Farah Footer');
  await form.getByLabel('Password').fill('a-long-enough-password');
  await form.getByLabel('Mobile number').fill('98765 43299');
  // An address that is taken is refused by the server and shown on its field.
  await form.getByLabel('Email').fill(OWNER.email);
  await create.click();
  await expect(form.getByText('An account with this email already exists')).toBeVisible();
  await expect(form.getByLabel('Email')).toBeFocused();
  await form.getByLabel('Email').fill('farah@e2e.dinegrid.test');
  await create.click();
  // As on the registration page: the email is checked first, then DineGrid approves.
  await verifyEmail(visitor);
  await expect(visitor.getByRole('heading', { name: 'Footer Café' })).toBeVisible();
  await expect(visitor.getByText(/waiting for approval/)).toBeVisible();
  // Signed in, the footer leads to the console and asks for nothing.
  await visitor.goto('/features');
  await expect(form).toHaveCount(0);
  await expect(
    visitor.getByRole('contentinfo').getByRole('link', { name: 'Open console' }),
  ).toBeVisible();
  await context.close();
  await admin.goto('/admin/tenants?q=Footer');
  await expect(admin.getByText('Footer Café').first()).toBeVisible();
});

test('the Super Admin deletes one outlet for good; the restaurant and its other outlet stay', async () => {
  await owner.goto('/branches');
  await owner.getByRole('button', { name: 'Add outlet' }).click();
  await owner.getByLabel('Outlet name').fill('Airport kiosk');
  await owner.getByLabel('Outlet code').fill('AIR-09');
  await owner.getByLabel('Address', { exact: true }).fill('Terminal 1');
  await owner.getByLabel('City').fill('Bengaluru');
  await owner.getByLabel('State').selectOption({ label: 'Karnataka' });
  await owner.getByLabel('PIN code').fill('560300');
  await owner.getByRole('button', { name: 'Create outlet' }).click();
  await expect(owner.getByRole('cell', { name: 'AIR-09' })).toBeVisible();

  await admin.goto('/admin/tenants');
  await admin.getByRole('link', { name: RESTAURANT }).click();
  await tab(admin, 'Outlets').click();
  const outlets = admin.getByRole('region', { name: 'Outlets' });
  await expect(outlets.getByRole('listitem')).toHaveCount(2);
  await outlets.getByRole('button', { name: 'Delete outlet Airport kiosk' }).click();
  const form = admin.getByRole('form', { name: 'Delete the outlet Airport kiosk' });
  await expect(form).toContainText('This cannot be undone.');
  const go = form.getByRole('button', { name: 'Delete outlet for good' });
  // Cancelling deletes nothing.
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);
  await outlets.getByRole('button', { name: 'Delete outlet Airport kiosk' }).click();
  await form.getByLabel('Reason for deleting the outlet').fill('The kiosk closed');
  await form.getByLabel(/^Type the outlet’s code/).fill('BLR-01');
  await expect(go).toBeDisabled();
  await form.getByLabel(/^Type the outlet’s code/).fill('AIR-09');
  await go.click();
  await expect(
    admin.getByText('The outlet Airport kiosk and all its data are deleted.'),
  ).toBeVisible();
  await expect(outlets.getByRole('listitem')).toHaveCount(1);
  await tab(admin, 'Activity').click();
  await expect(admin.getByText('Deleted the outlet Airport kiosk and all its data')).toBeVisible();

  // The owner still has the first outlet, and its floor opens.
  await owner.reload();
  await expect(owner.getByRole('cell', { name: 'BLR-01' })).toBeVisible();
  await expect(owner.getByRole('cell', { name: 'AIR-09' })).toHaveCount(0);
  await owner.goto('/floor');
  await expect(owner.getByText('T1', { exact: true }).first()).toBeVisible();
});

// Last two: nothing of the restaurant is left after them.
test('the Super Admin clears a suspended restaurant’s data for good', async () => {
  await admin.goto('/admin/tenants');
  await admin.getByRole('link', { name: RESTAURANT }).click();
  await expect(admin.getByRole('heading', { level: 1, name: RESTAURANT })).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Clear all data' })).toHaveCount(0);
  await admin.getByRole('button', { name: 'Suspend', exact: true }).click();
  await admin.getByLabel('Reason for suspension').fill('Leaving DineGrid');
  await admin.getByRole('button', { name: 'Suspend restaurant' }).click();

  await admin.getByRole('button', { name: 'Clear all data', exact: true }).click();
  const form = admin.getByRole('form', { name: `Clear all data of ${RESTAURANT}` });
  await expect(form).toContainText('This cannot be undone.');
  const go = form.getByRole('button', { name: 'Clear all data for good' });
  await form.getByLabel('Reason for clearing').fill('The owner asked for it in writing');
  await form.getByLabel(/^Type the restaurant’s address name/).fill('some-other-place');
  await expect(go).toBeDisabled();
  await form.getByLabel(/^Type the restaurant’s address name/).fill(SLUG);
  await go.click();
  await expect(admin.getByText(`All data of ${RESTAURANT} is cleared.`)).toBeVisible();
  await expect(admin.getByText(/All its data was cleared on/)).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Reactivate' })).toHaveCount(0);
  await tab(admin, 'Activity').click();
  await expect(admin.getByText(`Cleared all data of the restaurant`)).toBeVisible();

  // The owner's account went with it.
  await owner.goto('/dashboard');
  await expect(owner).toHaveURL(/\/login/);
  await signIn(owner, OWNER.email, OWNER.password);
  await expect(owner.getByRole('alert')).toBeVisible();
});

test('the Super Admin deletes the restaurant account itself', async () => {
  await admin.goto('/admin/tenants');
  await admin.getByRole('link', { name: RESTAURANT }).click();
  await admin.getByRole('button', { name: 'Delete restaurant', exact: true }).click();
  const form = admin.getByRole('form', { name: `Delete ${RESTAURANT}` });
  await expect(form).toContainText('This cannot be undone.');
  const go = form.getByRole('button', { name: 'Delete restaurant for good' });
  await expect(go).toBeDisabled();
  await form.getByLabel(/^Type the restaurant’s address name/).fill(SLUG);
  // A reason is asked for, and nothing is deleted without one.
  await go.click();
  await expect(form.getByText('Give a reason')).toBeVisible();
  await form.getByLabel('Reason for deleting').fill('Closed for good');
  await go.click();
  await expect(admin).toHaveURL(/\/admin\/tenants$/);
  await expect(admin.getByText(`${RESTAURANT} and all its data are deleted.`)).toBeVisible();
  await expect(admin.getByRole('link', { name: RESTAURANT })).toHaveCount(0);
  await admin.goto('/admin/audit');
  await expect(
    admin.getByText(`Deleted the restaurant ${RESTAURANT} and all its data`),
  ).toBeVisible();
});
