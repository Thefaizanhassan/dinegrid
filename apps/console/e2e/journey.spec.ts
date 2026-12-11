import { devices, expect, test, type Browser, type Page } from '@playwright/test';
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

test.describe.configure({ mode: 'serial' });

let owner: Page;
let admin: Page;
let waiter: Page;
let acceptUrl: string;
let qrPath: string;

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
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

test('a visitor reads the public home page and finds sign-in and registration', async () => {
  await owner.goto('/');
  await expect(owner).toHaveURL(/\/$/);
  await expect(owner.getByRole('heading', { level: 1 })).toContainText('Run every table');
  await expect(owner).toHaveTitle(/DineGrid/);
  // The page's anchors lead to its own sections.
  await owner
    .getByRole('navigation', { name: 'On this page' })
    .getByRole('link', { name: 'Floor' })
    .click();
  await expect(owner).toHaveURL(/#floor$/);
  await expect(owner.getByRole('heading', { name: /Know every table/ })).toBeInViewport();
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
    .getByRole('navigation', { name: 'On this page' })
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

  await owner.getByLabel('Password').fill(OWNER.password);
  await owner.getByRole('button', { name: 'Create restaurant' }).click();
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
  await expect(admin.getByRole('heading', { name: 'Restaurants' })).toBeVisible();
  await admin.getByLabel('Search').fill(SLUG);
  await admin.getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('link', { name: RESTAURANT }).click();
  await expect(admin.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await admin.getByRole('button', { name: 'Approve' }).click();
  await expect(admin.getByText(`${RESTAURANT}: approve done.`)).toBeVisible();

  const form = admin.locator('form', {
    has: admin.getByRole('heading', { name: 'Set subscription' }),
  });
  await form.getByLabel('Status').selectOption('active');
  await form.getByLabel('Plan').selectOption('professional');
  await form.getByLabel('Billing period').selectOption('yearly');
  const nextYear = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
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
  await owner.getByLabel('Email').fill(WAITER.email);
  await owner.getByLabel('Role').selectOption('waiter');
  await owner.getByRole('button', { name: 'Create invitation' }).click();
  await expect(owner.getByText('Choose at least one branch')).toBeVisible();
  await owner.getByLabel('Indiranagar (BLR-01)').check();
  await owner.getByRole('button', { name: 'Create invitation' }).click();
  await expect(owner.getByText(`Invitation created for ${WAITER.email}.`)).toBeVisible();
  acceptUrl = await owner.getByLabel('Invitation link').inputValue();
  expect(acceptUrl).toMatch(/\/accept-invite#token=[\w-]{20,}$/);
  await expect(owner.getByRole('cell', { name: WAITER.email })).toBeVisible();
});

test('the waiter accepts and sees only what a waiter may see', async ({ browser }) => {
  waiter = await newPage(browser);
  await waiter.goto(acceptUrl);
  await expect(waiter.getByText(RESTAURANT)).toBeVisible();
  await waiter.getByLabel('Your name').fill(WAITER.name);
  await waiter.getByLabel('Choose a password').fill(WAITER.password);
  await waiter.getByRole('button', { name: 'Create account and join' }).click();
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
  await owner.getByLabel('New floor name').fill('Ground floor');
  await owner.getByRole('button', { name: 'Add floor' }).click();
  await expect(owner.getByText('Floor Ground floor added.')).toBeVisible();

  for (const code of ['t1', 't2']) {
    await owner.getByLabel('Table code').fill(code);
    await owner.getByRole('button', { name: 'Add table' }).click();
    await expect(
      owner.getByText(`Table ${code.toUpperCase()} added with its QR code.`),
    ).toBeVisible();
  }
  await owner.getByLabel('Table code').fill('T1');
  await owner.getByRole('button', { name: 'Add table' }).click();
  await expect(owner.getByText('Another table of this outlet has this code')).toBeVisible();
  await owner.getByLabel('Seats').fill('99');
  await owner.getByLabel('Table code').fill('T3');
  await owner.getByRole('button', { name: 'Add table' }).click();
  await expect(owner.getByText('At most 50 seats')).toBeVisible();

  await owner.getByRole('button', { name: 'QR code of table T1' }).click();
  await expect(owner.getByRole('img', { name: 'QR code for table T1' })).toBeVisible();
  const href = await owner.getByRole('link', { name: /\/t\// }).getAttribute('href');
  expect(href).toMatch(/\/t\/[\w-]{32}$/);
  qrPath = new URL(href ?? '').pathname;

  owner.once('dialog', (dialog) => void dialog.accept());
  await owner.getByRole('button', { name: 'New QR code for table T2' }).click();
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
  await expect(guest.getByText('Table T1', { exact: true })).toBeVisible();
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
    .selectOption({ label: `${WAITER.name} (0 tables)` });
  await owner.getByRole('button', { name: 'Assign table T1' }).click();
  await expect(owner.getByText(`Table T1 is now served by ${WAITER.name}.`)).toBeVisible();

  const nav = waiter.getByRole('navigation', { name: 'Main' });
  await waiter.goto('/dashboard');
  await expect(nav.getByRole('link', { name: 'Waiter assignments' })).toHaveCount(0);
  await nav.getByRole('link', { name: 'My tables' }).click();
  await expect(waiter.getByRole('heading', { name: 'Table T1' })).toBeVisible();
  await waiter.getByLabel('Hand table T1 to').selectOption({ label: `${OWNER.name} (0 tables)` });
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
});

test('the owner builds the menu with add-ons, a photo and outlet availability', async () => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Menu', exact: true }).click();
  await expect(owner.getByText('No categories yet.')).toBeVisible();
  await owner.getByLabel('New category name').fill('Starters');
  await owner.getByRole('button', { name: 'Add category' }).click();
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

test('a guest browses the outlet menu on a phone', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const guest = await context.newPage();
  await guest.goto(qrPath);
  await expect(guest.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await expect(guest.getByText('Table T1', { exact: true })).toBeVisible();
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
  await expect(meera.getByRole('heading', { name: 'You are at table T1' })).toBeVisible();
  await expect(meera.getByText('1 person at this table: You (Meera)')).toBeVisible();

  // Optional phone verification. Local runs use the development provider: no SMS is sent
  // and the page shows the code.
  await meera.getByRole('button', { name: 'Verify your phone number' }).click();
  const verifyPhone = meera.getByRole('group', { name: /Verify your phone number/ });
  await verifyPhone.getByLabel('Mobile number').fill('98765 43210');
  await verifyPhone.getByRole('button', { name: 'Send code' }).click();
  await expect(verifyPhone.getByText('We sent a 6-digit code to +91 ••••••3210.')).toBeVisible();
  const devCode = await verifyPhone.getByRole('note').locator('strong').textContent();
  await verifyPhone.getByLabel('Code').fill(devCode ?? '');
  await verifyPhone.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(meera.getByText('Phone verified: +91 ••••••3210')).toBeVisible();

  // Live updates (Task 3.1): Meera's phone shows the second guest without reloading.
  await second.goto(qrPath);
  await second.getByRole('button', { name: 'Join table' }).click();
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
  await expect(
    meera.getByText('Order #1 is sent. The staff will confirm it shortly.'),
  ).toBeVisible();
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
  await second.getByRole('button', { name: 'Leave the table' }).click();
  await second.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(second.getByText('You left the table.')).toBeVisible();
  await expect(row).toContainText('1 guest');
  await expect(meera.getByText('1 person at this table: You (Meera)')).toBeVisible();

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
  await expect(phone.getByRole('heading', { name: 'You are at table T1' })).toBeVisible();
  async function orderTikka() {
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
  await expect(
    phone.getByText('Order #2 is sent. The staff will confirm it shortly.'),
  ).toBeVisible();
  await expect(owner.getByText('New order #2 from table T1 needs confirming.')).toBeVisible();
  const card = owner.getByRole('listitem', { name: 'Order #2' });
  await expect(card).toHaveClass(/order--fresh/);
  await expect(owner).toHaveTitle('(1) New order · Counter · DineGrid');
  await expect.poll(tones).toBe(4);
  const summary = owner.getByRole('list', { name: 'Summary' });
  await expect(summary.getByRole('listitem').filter({ hasText: /^1Waiting/ })).toBeVisible();
  await card.getByRole('button', { name: 'Confirm order #2' }).click();
  await expect(owner.getByText('Order #2 for table T1 is confirmed.')).toBeVisible();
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
  await expect(phone.getByText('Order #3 is sent and confirmed.')).toBeVisible();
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
  await owner.getByLabel('First station').fill('Tandoor');
  await owner.getByRole('button', { name: 'Add station' }).click();
  await expect(
    owner.getByText('Tandoor is added and takes every dish without a route.'),
  ).toBeVisible();
  await owner.getByLabel('New station').fill('Tandoor');
  await owner.getByRole('button', { name: 'Add station' }).click();
  await expect(owner.getByText('Another station of this outlet has this name')).toBeVisible();
  await owner.getByLabel('New station').fill('Fryer');
  await owner.getByRole('button', { name: 'Add station' }).click();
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
  await expect(phone.getByRole('heading', { name: 'You are at table T1' })).toBeVisible();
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
  await expect(
    phone.getByText('Order #4 is sent. The staff will confirm it shortly.'),
  ).toBeVisible();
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

test('a guest calls a waiter and asks for the bill; only the table’s waiter answers', async ({
  browser,
}) => {
  const nav = owner.getByRole('navigation', { name: 'Main' });
  const waiterNav = waiter.getByRole('navigation', { name: 'Main' });
  // The owner hands table T1 back to the waiter.
  await nav.getByRole('link', { name: 'Waiter assignments' }).click();
  await owner
    .getByLabel('Waiter for table T1')
    .selectOption({ label: `${WAITER.name} (0 tables)` });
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
  await expect(phone.getByRole('heading', { name: 'You are at table T1' })).toBeVisible();
  const help = phone.getByRole('region', { name: 'Need anything?' });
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
  await card.getByLabel('Hand table T1 to').selectOption({ label: `${OWNER.name} (0 tables)` });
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
  await phone.goto(t2Path);
  await phone.getByRole('button', { name: 'Join table' }).click();
  await expect(phone.getByRole('heading', { name: 'You are at table T2' })).toBeVisible();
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
  await expect(phone.getByText(/is sent\. The staff will confirm it shortly\./)).toBeVisible();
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
  await phone
    .getByRole('region', { name: 'Need anything?' })
    .getByRole('button', { name: 'Ask for the bill' })
    .click();
  await expect(t2).toHaveAccessibleName('Table T2: Bill requested');

  // Staff close the table: closed while it is cleared, then free again.
  await nav.getByRole('link', { name: 'Open tables' }).click();
  const row = owner.getByRole('row').filter({ hasText: 'T2' });
  await row.getByRole('button', { name: 'Close table T2' }).click();
  await row.getByRole('button', { name: 'Close T2' }).click();
  await expect(owner.getByText('Table T2 is closed and free for the next guests.')).toBeVisible();
  await expect(t2).toHaveAccessibleName('Table T2: Closed');
  await expect(t2).toContainText('Free again in 5 min');
  await expect(floor.getByRole('list', { name: 'Tables by status' })).toContainText('1 Closed');
  await context.close();
  await floor.close();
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
  await waiter.getByRole('button', { name: /^T2/ }).click();
  const waiterBill = waiter.getByRole('region', { name: 'Bill', exact: true });
  await expect(waiterBill.getByRole('heading', { name: 'Table T2' })).toBeVisible();
  await expect(waiterBill).toContainText('Paneer Tikka (Full) · Cheese dip');
  await expect(waiterBill).toContainText('Service charge 10 %');
  await expect(waiterBill.getByRole('group', { name: 'Discount' })).toHaveCount(0);

  await nav.getByRole('link', { name: 'Bills' }).click();
  await owner.getByRole('button', { name: /^T2/ }).click();
  const bill = owner.getByRole('region', { name: 'Bill', exact: true });
  await expect(bill).toContainText('CGST 2.5 %');
  await bill.getByRole('radio', { name: 'Percent' }).check();
  await bill.getByLabel('Discount (%)').fill('10');
  await bill.getByLabel('Reason').fill('Regular guests');
  await expect(bill).toContainText('Discount 10 %');
  await expect(bill).toContainText('Round off');
  await bill.getByRole('button', { name: /^Issue bill for ₹/ }).click();
  // The outlet has no GSTIN, so this is a bill rather than a tax invoice; numbers start at 1.
  await expect(bill.getByText(/^Bill BLR01\/1 · \d{4}-\d{2} is issued for ₹/)).toBeVisible();
  const issued = bill.getByRole('article', { name: /^Bill BLR01\/1/ });
  await expect(issued).toContainText('Discount: Regular guests');
  await expect(issued).toContainText(/Due ₹/);
  await expect(bill).toContainText('Every order of this table is billed.');
  await expect(
    owner.getByRole('region', { name: 'Issued today' }).getByRole('button', { name: 'BLR01/1' }),
  ).toBeVisible();

  // The waiter's screen follows along.
  await expect(waiterBill.getByRole('article', { name: /^Bill BLR01\/1/ })).toBeVisible();
});

test('the bill of T2 is paid in two parts: half by UPI, the rest in cash with change', async () => {
  const bill = owner.getByRole('region', { name: 'Bill', exact: true });
  const issued = bill.getByRole('article', { name: /^Bill BLR01\/1/ });
  const rupees = (text: string | null) => Number((text ?? '').replace(/[^\d.]/g, ''));
  const due = rupees(await issued.locator('.bill-payments__due strong').textContent());
  expect(due).toBeGreaterThan(0);
  const shares = [Math.ceil(due / 2), Math.floor(due / 2)];
  const inr = (n: number) => `₹${n.toLocaleString('en-IN')}.00`;

  // The waiter may bill but not take payment.
  const waiterBill = waiter.getByRole('region', { name: 'Bill', exact: true });
  await expect(waiterBill.getByText('Payment is taken at the counter.')).toBeVisible();

  const pay = issued.getByRole('form', { name: 'Take payment for BLR01/1' });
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
    waiterBill.getByRole('article', { name: /^Bill BLR01\/1/ }).locator('.bill-payments__due'),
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
  const bills = phone.getByRole('region', { name: 'Your bill' });
  await expect(bills).toContainText('Bill BLR01/1');
  await expect(bills.getByText('Paid', { exact: true })).toBeVisible();
  await expect(bills).toContainText(/UPI ₹[\d,]+ · Cash ₹[\d,]+/);
  await expect(bills).not.toContainText('412345678901');
  await expect(bills.getByRole('button', { name: /online/ })).toHaveCount(0);
  await context.close();

  // No keys are configured anywhere: the owner's page says what is missing, nothing to press.
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Online payments' })
    .click();
  await expect(owner.getByRole('heading', { name: 'Online payments' })).toBeVisible();
  await expect(
    owner.getByText('Not connected. Guests pay at the table or the counter.'),
  ).toBeVisible();
  await expect(owner.getByRole('alert')).toContainText(
    'its PAYMENT_CREDENTIALS_KEY secret is not set',
  );
  await expect(owner.getByLabel('Key Id')).toHaveValue('');
  await expect(owner.getByLabel('Key Id')).toBeDisabled();
  await expect(owner.getByLabel('Key secret')).toHaveValue('');
  await expect(owner.getByRole('button', { name: 'Save keys' })).toBeDisabled();
  // A waiter has no such page.
  await expect(
    waiter.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Online payments' }),
  ).toHaveCount(0);
});

test('the activity log records what happened', async () => {
  await owner
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Activity log' })
    .click();
  for (const action of [
    'branch.created',
    'member.invited',
    'member.joined',
    'tenant.branding_image_set',
    'tenant.profile_updated',
    'floor.created',
    'table.qr_regenerated',
    'table.assigned',
    'table.handed_over',
    'menu.category_created',
    'menu.addon_group_created',
    'menu.item_created',
    'menu.item_image_set',
    'billing.settings_updated',
    'bill.issued',
    'payment.recorded',
    'menu.item_updated',
    'menu.item_availability_set',
    'order.confirmed',
    'branch.settings_updated',
    'station.created',
    'station.routes_updated',
    'dining_session.closed',
  ]) {
    await expect(owner.getByRole('cell', { name: action, exact: true }).first()).toBeVisible();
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

test('a suspended restaurant is locked until reactivated', async () => {
  await admin.reload();
  await admin.getByLabel('Reason for suspension').fill('Unpaid invoice');
  await admin.getByRole('button', { name: 'Suspend' }).click();
  await expect(admin.getByText(`${RESTAURANT}: suspend done.`)).toBeVisible();

  await owner.reload();
  await expect(owner.getByText(/restaurant is suspended/)).toBeVisible();
  await owner.goto('/branches');
  await expect(owner.getByRole('alert')).toContainText(/suspended/);

  await admin.getByRole('button', { name: 'Reactivate' }).click();
  await expect(admin.getByText(`${RESTAURANT}: reactivate done.`)).toBeVisible();
  await owner.goto('/branches');
  await expect(owner.getByRole('cell', { name: 'BLR-01' })).toBeVisible();
});
