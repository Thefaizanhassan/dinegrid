import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * One restaurant's first day, through the real UI and API:
 * register → Super Admin approves and sets the plan → outlet → invite → staff member joins
 * → branding with a logo → sign out and in → suspension and reactivation.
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

test.describe.configure({ mode: 'serial' });

let owner: Page;
let admin: Page;
let acceptUrl: string;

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
  await owner.context().close();
  await admin.context().close();
});

test('a visitor is sent to sign in, and wrong passwords are refused', async () => {
  await owner.goto('/branches');
  await expect(owner).toHaveURL(/\/login\?next=%2Fbranches/);
  await signIn(owner, 'nobody@e2e.dinegrid.test', 'not-the-password');
  await expect(owner.getByRole('alert')).toContainText(/invalid|incorrect/i);
});

test('an owner registers a restaurant and waits for approval', async () => {
  await owner.goto('/register');
  await owner.getByRole('radio', { name: /Professional/ }).check();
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
  await owner.goto('/');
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
  const waiter = await newPage(browser);
  await waiter.goto(acceptUrl);
  await expect(waiter.getByText(RESTAURANT)).toBeVisible();
  await waiter.getByLabel('Your name').fill(WAITER.name);
  await waiter.getByLabel('Choose a password').fill(WAITER.password);
  await waiter.getByRole('button', { name: 'Create account and join' }).click();
  await expect(waiter.getByRole('heading', { name: RESTAURANT })).toBeVisible();
  await expect(waiter.getByText('Waiter', { exact: true })).toBeVisible();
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
  await waiter.context().close();

  await owner.reload();
  await expect(owner.getByRole('cell', { name: /Ravi Kumar/ })).toBeVisible();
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
  ]) {
    await expect(owner.getByRole('cell', { name: action, exact: true })).toBeVisible();
  }
});

test('the owner signs out and back in', async () => {
  await owner.getByRole('button', { name: 'Sign out' }).click();
  await expect(owner).toHaveURL(/\/login$/);
  await owner.goto('/');
  await expect(owner).toHaveURL(/\/login/);
  await signIn(owner, OWNER.email, OWNER.password);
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
