#!/usr/bin/env node
// `pnpm seed:demo`: fills a local DineGrid with a demo restaurant and demo accounts
// (docs/local-demo.md). Run it while `pnpm dev` is running; run it as often as you like.
//
// Everything goes through the API, as a person in the console would: the owner signs up,
// invites the staff (who accept with their passwords), and builds the outlet, tables, menu
// and add-ons. So the data passes the same validation, permissions and audit log as real
// data, and nothing here writes to the database directly. Each step first reads what is
// there and only adds or corrects what is missing: no duplicate accounts, restaurants,
// tables, categories, items or add-on groups, however often it runs.
//
// Demo data only: the server must say it is a local (or test) environment. A staging server
// is accepted only with --allow-staging; production never.
//
//   node scripts/seed-demo.mjs [--url https://localhost:8787] [--menu scripts/demo/menu.json]
//                              [--allow-staging] [--replace-images]
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = option('--url', 'https://localhost:8787').replace(/\/+$/, '');
const DEMO_FILE = resolve(ROOT, option('--demo', 'scripts/demo/demo.json'));
const MENU_FILE = resolve(ROOT, option('--menu', 'scripts/demo/menu.json'));
const REPLACE_IMAGES = args.includes('--replace-images');

const demo = JSON.parse(readFileSync(DEMO_FILE, 'utf8'));
const menu = existsSync(MENU_FILE) ? JSON.parse(readFileSync(MENU_FILE, 'utf8')) : null;

// The local server's certificate is self-signed. Accept it only for this computer and
// private network addresses, never for a public host.
const host = new URL(BASE).hostname;
const isLocalHost =
  host === 'localhost' ||
  host === '127.0.0.1' ||
  /^(10|192\.168)\./.test(host) ||
  /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
  /^192\.0\.2\./.test(host);
if (isLocalHost) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const rupees = (value) => Math.round(Number(value) * 100);
const log = (text) => console.log(`  ${text}`);

class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

/** One signed-in person: keeps their cookies between requests. */
class Client {
  constructor(label) {
    this.label = label;
    this.cookies = new Map();
  }

  async request(method, path, body, { raw, contentType } = {}) {
    const headers = { Origin: BASE };
    if (this.cookies.size > 0) {
      headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    if (raw) headers['Content-Type'] = contentType;
    else if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${BASE}/api/v1${path}`, {
      method,
      headers,
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const at = pair.indexOf('=');
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1).trim();
      if (value === '' || /max-age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    if (!response.ok) throw new ApiError(response.status, json);
    return json?.data;
  }

  get = (path) => this.request('GET', path);
  post = (path, body) => this.request('POST', path, body ?? {});
  put = (path, body) => this.request('PUT', path, body);
  patch = (path, body) => this.request('PATCH', path, body);
}

/** `relative` is resolved against the folder of the file that names it. */
function imageFile(relative, from = MENU_FILE) {
  const path = resolve(dirname(from), relative);
  const type = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
  }[extname(path).toLowerCase()];
  if (!type) throw new Error(`${relative}: use a PNG, JPEG or WebP image`);
  return { bytes: readFileSync(path), type };
}

// ---------------------------------------------------------------- steps

let environment = 'local';

async function checkServer() {
  let health;
  try {
    health = await new Client('health').get('/health');
  } catch (error) {
    throw new Error(
      `No DineGrid server answered at ${BASE} (${error.cause?.code ?? error.message}). ` +
        'Start it with `pnpm dev` and run this again.',
      { cause: error },
    );
  }
  const env = health.environment;
  const allowed =
    env === 'local' || env === 'test' || (env === 'staging' && args.includes('--allow-staging'));
  if (!allowed) {
    throw new Error(
      `The server at ${BASE} is a "${env}" environment. Demo data and demo passwords are ` +
        'only for local development (or a staging demo, with --allow-staging).',
    );
  }
  environment = env;
  console.log(`Seeding the ${env} server at ${BASE}`);
}

async function signInOwner() {
  const { owner, restaurant } = demo;
  const client = new Client('owner');
  try {
    await client.post('/auth/login', { email: owner.email, password: owner.password });
    log(`Owner ${owner.email}: signed in`);
  } catch (error) {
    if (error.status !== 401) throw error;
    await client.post('/registration', {
      restaurantName: restaurant.name,
      slug: restaurant.slug,
      ownerName: owner.name,
      email: owner.email,
      password: owner.password,
      phone: '+919876543210',
      // Professional, so the demo shows online payments and inventory (plan features).
      planCode: 'professional',
    });
    log(`Owner ${owner.email}: restaurant "${restaurant.name}" registered (Professional trial)`);
  }
  await verifyEmail(client, `Owner ${owner.email}`);
  const me = await client.get('/auth/me');
  const membership = me.memberships.find((m) => m.tenantSlug === restaurant.slug);
  if (!membership) {
    throw new Error(
      `${owner.email} exists but does not own "${restaurant.slug}". Use a fresh local database ` +
        '(see docs/local-demo.md) or change the demo emails in scripts/demo/demo.json.',
    );
  }
  if (me.activeTenantId !== membership.tenantId) {
    await client.post('/auth/switch-tenant', { tenantId: membership.tenantId });
  }
  return client;
}

/**
 * New accounts verify their email before they can work (D-227). Local and test servers
 * without an email service hand the link back, which the seed opens itself.
 */
async function verifyEmail(client, label) {
  const me = await client.get('/auth/me');
  if (me.user.emailVerified) return;
  const sent = await client.post('/auth/resend-verification', {});
  if (!sent.devUrl) {
    throw new Error(`${label}: open the verification email, then run the seed again.`);
  }
  await client.post('/auth/verify-email', {
    token: new URL(sent.devUrl).searchParams.get('token'),
  });
  log(`${label}: email verified`);
}

async function seedProfile(owner) {
  const { profile } = await owner.get('/tenant/profile');
  const wanted = demo.restaurant.profile;
  const changes = Object.fromEntries(
    Object.entries(wanted).filter(([key, value]) => profile[key] !== value),
  );
  if (Object.keys(changes).length > 0) {
    await owner.patch('/tenant/profile', { version: profile.version, ...changes });
    log(`Profile: updated ${Object.keys(changes).join(', ')}`);
  } else log('Profile: up to date');
  for (const purpose of ['logo', 'banner']) {
    const file = demo.restaurant[purpose];
    if (!file || (profile[purpose] && !REPLACE_IMAGES)) continue;
    const { bytes, type } = imageFile(file, DEMO_FILE);
    await owner.request('PUT', `/tenant/profile/${purpose}`, undefined, {
      raw: bytes,
      contentType: type,
    });
    log(`${purpose === 'logo' ? 'Logo' : 'Banner'}: uploaded`);
  }
}

async function seedBilling(owner) {
  const { settings } = await owner.get('/tenant/billing-settings');
  const wanted = demo.billing;
  if (Object.entries(wanted).every(([key, value]) => settings[key] === value)) {
    log('Billing settings: up to date');
    return;
  }
  await owner.put('/tenant/billing-settings', { version: settings.version, ...wanted });
  log('Billing settings: saved');
}

async function seedOutlet(owner) {
  const { branches } = await owner.get('/tenant/branches?status=all');
  let branch = branches.find((b) => b.code === demo.outlet.code);
  if (!branch) {
    ({ branch } = await owner.post('/tenant/branches', demo.outlet));
    log(`Outlet ${branch.code}: created`);
  } else log(`Outlet ${branch.code}: exists`);
  if (branch.status !== 'active') {
    ({ branch } = await owner.post(`/tenant/branches/${branch.id}/restore`));
    log(`Outlet ${branch.code}: restored`);
  }
  return branch;
}

async function seedTables(owner, branch) {
  const { floors } = await owner.get(`/tenant/branches/${branch.id}/floors?status=all`);
  const { tables } = await owner.get(`/tenant/branches/${branch.id}/tables?status=all`);
  let added = 0;
  for (const [index, wanted] of demo.floors.entries()) {
    let floor = floors.find((f) => f.name === wanted.name);
    if (!floor) {
      ({ floor } = await owner.post(`/tenant/branches/${branch.id}/floors`, {
        name: wanted.name,
        sortOrder: index,
      }));
      added++;
    } else if (floor.status !== 'active') {
      ({ floor } = await owner.post(`/tenant/floors/${floor.id}/restore`));
    }
    for (const t of wanted.tables) {
      const found = tables.find((x) => x.code === t.code);
      if (!found) {
        await owner.post(`/tenant/branches/${branch.id}/tables`, {
          floorId: floor.id,
          code: t.code,
          seats: t.seats,
        });
        added++;
      } else if (found.status !== 'active') {
        await owner.post(`/tenant/tables/${found.id}/restore`);
      }
    }
  }
  log(added ? `Floors and tables: ${added} added` : 'Floors and tables: up to date');
}

async function seedStations(owner, branch) {
  const { stations } = await owner.get(`/tenant/branches/${branch.id}/stations`);
  for (const wanted of demo.stations) {
    if (stations.some((s) => s.name === wanted.name)) continue;
    await owner.post(`/tenant/branches/${branch.id}/stations`, wanted);
    log(`Kitchen station ${wanted.name}: created`);
  }
}

async function seedStaff(owner, branch) {
  const { members } = await owner.get('/tenant/members');
  const { invitations } = await owner.get('/tenant/members/invitations');
  for (const [index, person] of demo.staff.entries()) {
    const member = members.find((m) => m.email === person.email);
    if (member) {
      log(`${person.label} ${person.email}: exists (${member.role})`);
      continue;
    }
    // The link of an earlier invitation is not stored (only its hash): replace it.
    for (const pending of invitations.filter(
      (i) => i.email === person.email && i.status === 'pending',
    )) {
      await owner.post(`/tenant/members/invitations/${pending.id}/revoke`);
    }
    const { acceptUrl } = await owner.post('/tenant/members/invitations', {
      name: person.name,
      // Demo numbers (the +91 90000 0000x range); invitations need one for WhatsApp (D-227).
      phone: `+91900000000${index}`,
      email: person.email,
      role: person.role,
      allBranches: false,
      branchIds: [branch.id],
    });
    const token = new URL(acceptUrl).hash.replace(/^#token=/, '');
    const staff = new Client(person.label);
    await staff.post('/invitations/accept', {
      token,
      displayName: person.name,
      password: person.password,
    });
    log(`${person.label} ${person.email}: invited and joined`);
    await verifyEmail(staff, `${person.label} ${person.email}`);
  }
}

/** The demo waiters start on duty, so tables go to them as guests sit down (D-210). */
async function seedDuty(owner, branch) {
  const { waiters } = await owner.get(`/tenant/branches/${branch.id}/waiters`);
  for (const w of waiters.filter((x) => x.role === 'waiter')) {
    if (!w.onDuty) {
      await owner.put(`/tenant/branches/${branch.id}/duty`, {
        onDuty: true,
        membershipId: w.membershipId,
      });
    }
    log(`${w.displayName}: on duty`);
  }
}

async function seedMenu(owner, branch) {
  if (!menu || (menu.categories ?? []).length === 0) {
    log(
      `Menu: none yet in ${MENU_FILE.replace(`${ROOT}/`, '')} (docs/local-demo.md, "The demo menu")`,
    );
    return;
  }
  const catalogue = await owner.get('/tenant/menu?status=all');

  // Add-on groups first: items link to them by name.
  const groupIds = new Map();
  for (const group of menu.addonGroups ?? []) {
    const body = {
      name: group.name,
      minSelect: group.minSelect ?? 0,
      maxSelect: group.maxSelect ?? 1,
      options: group.options.map((o) => ({
        name: o.name,
        priceMinor: rupees(o.price ?? 0),
        foodType: o.foodType ?? 'veg',
      })),
    };
    const found = catalogue.addonGroups.find((g) => g.name === group.name);
    if (!found) {
      const { addonGroup } = await owner.post('/tenant/menu/addon-groups', body);
      groupIds.set(group.name, addonGroup.id);
      log(`Add-on group ${group.name}: created`);
      continue;
    }
    groupIds.set(group.name, found.id);
    if (found.status !== 'active')
      await owner.post(`/tenant/menu/addon-groups/${found.id}/restore`);
    const same =
      found.minSelect === body.minSelect &&
      found.maxSelect === body.maxSelect &&
      JSON.stringify(
        found.options
          .filter((o) => o.status !== 'archived')
          .map((o) => [o.name, o.priceMinor, o.foodType]),
      ) === JSON.stringify(body.options.map((o) => [o.name, o.priceMinor, o.foodType]));
    if (!same) {
      const options = body.options.map((o) => {
        const existing = found.options.find((x) => x.name === o.name);
        return existing ? { id: existing.id, ...o } : o;
      });
      await owner.put(`/tenant/menu/addon-groups/${found.id}`, {
        version: found.version,
        ...body,
        options,
      });
      log(`Add-on group ${group.name}: updated`);
    }
  }

  let created = 0;
  let updated = 0;
  let images = 0;
  const stationOf = new Map(); // item id -> station name from the menu file
  for (const [ci, category] of menu.categories.entries()) {
    let cat = catalogue.categories.find((c) => c.name === category.name);
    if (!cat) {
      ({ category: cat } = await owner.post('/tenant/menu/categories', {
        name: category.name,
        ...(category.description ? { description: category.description } : {}),
        sortOrder: ci,
      }));
      log(`Category ${category.name}: created`);
    } else if (cat.status !== 'active') {
      ({ category: cat } = await owner.post(`/tenant/menu/categories/${cat.id}/restore`));
    }

    for (const [ii, wanted] of category.items.entries()) {
      const fields = {
        categoryId: cat.id,
        name: wanted.name,
        description: wanted.description ?? null,
        foodType: wanted.foodType,
        variants: (wanted.variants ?? [{ name: 'Regular', price: wanted.price }]).map((v) => ({
          name: v.name,
          priceMinor: rupees(v.price),
        })),
        addonGroupIds: (wanted.addonGroups ?? []).map((name) => {
          const id = groupIds.get(name);
          if (!id)
            throw new Error(`${wanted.name}: no add-on group named "${name}" in the menu file`);
          return id;
        }),
        sortOrder: ii,
      };
      let item = catalogue.items.find((i) => i.name === wanted.name && i.categoryId === cat.id);
      if (!item) {
        const { description, ...rest } = fields;
        ({ item } = await owner.post('/tenant/menu/items', description ? fields : rest));
        created++;
      } else {
        if (item.status !== 'active')
          ({ item } = await owner.post(`/tenant/menu/items/${item.id}/restore`));
        const now = {
          categoryId: item.categoryId,
          name: item.name,
          description: item.description,
          foodType: item.foodType,
          variants: item.variants.map((v) => ({ name: v.name, priceMinor: v.priceMinor })),
          addonGroupIds: item.addonGroupIds,
          sortOrder: item.sortOrder,
        };
        if (JSON.stringify(now) !== JSON.stringify(fields)) {
          const variants = fields.variants.map((v) => {
            const existing = item.variants.find((x) => x.name === v.name);
            return existing ? { id: existing.id, ...v } : v;
          });
          ({ item } = await owner.put(`/tenant/menu/items/${item.id}`, {
            version: item.version,
            taxRateBps: item.taxRateBps,
            ...fields,
            variants,
          }));
          updated++;
        }
      }
      if (wanted.station) stationOf.set(item.id, wanted.station);
      if (wanted.image && (!item.image || REPLACE_IMAGES)) {
        const { bytes, type } = imageFile(wanted.image);
        await owner.request('PUT', `/tenant/menu/items/${item.id}/image`, undefined, {
          raw: bytes,
          contentType: type,
        });
        images++;
      }
    }
  }
  log(`Menu items: ${created} created, ${updated} updated, ${images} images uploaded`);
  await seedStationRoutes(owner, branch, stationOf);
}

/** Sends each dish to its kitchen station at the outlet, as the menu file lists them. */
async function seedStationRoutes(owner, branch, stationOf) {
  const { stations, routes } = await owner.get(`/tenant/branches/${branch.id}/stations`);
  const changes = [];
  for (const [itemId, name] of stationOf) {
    const station = stations.find((s) => s.name === name);
    if (!station)
      throw new Error(`No kitchen station named "${name}" in ${DEMO_FILE.replace(`${ROOT}/`, '')}`);
    if (routes.find((r) => r.itemId === itemId)?.stationId !== station.id)
      changes.push({ itemId, stationId: station.id });
  }
  for (let i = 0; i < changes.length; i += 100) {
    await owner.put(`/tenant/branches/${branch.id}/stations/routes`, {
      routes: changes.slice(i, i + 100),
    });
  }
  log(changes.length ? `Kitchen routes: ${changes.length} set` : 'Kitchen routes: up to date');
}

/**
 * The platform's Super Admin has no sign-up: the existing script writes it to the local
 * database that `pnpm dev` uses. Skipped for any server but this computer's.
 */
async function seedSuperAdmin() {
  const admin = demo.superAdmin;
  try {
    await new Client('admin').post('/auth/login', { email: admin.email, password: admin.password });
    log(`Super Admin ${admin.email}: exists`);
    return;
  } catch (error) {
    if (error.status !== 401) throw error;
  }
  if (environment !== 'local' || !isLocalHost) {
    log('Super Admin: skipped (only for the local database)');
    return;
  }
  execFileSync(
    'node',
    ['scripts/create-super-admin.mjs', '--email', admin.email, '--name', admin.name],
    {
      cwd: join(ROOT, 'apps/api'),
      env: { ...process.env, SUPER_ADMIN_PASSWORD: admin.password },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  log(`Super Admin ${admin.email}: created`);
}

async function main() {
  await checkServer();
  const owner = await signInOwner();
  await seedProfile(owner);
  await seedBilling(owner);
  const branch = await seedOutlet(owner);
  await seedTables(owner, branch);
  await seedStations(owner, branch);
  await seedStaff(owner, branch);
  await seedDuty(owner, branch);
  await seedMenu(owner, branch);
  await seedSuperAdmin();
  console.log('\nDone. Demo sign-ins are listed in docs/local-demo.md.');
}

main().catch((error) => {
  console.error(`\nSeeding stopped: ${error.message}`);
  if (error.body?.error?.details) console.error(JSON.stringify(error.body.error.details, null, 2));
  process.exit(1);
});
