import { env } from 'cloudflare:workers';
import { MENU_CATEGORIES_MAX, type MembershipRole } from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import {
  auditLogs,
  mediaAssets,
  membershipBranches,
  menuCategories,
  menuItemVariants,
  menuItems,
  subscriptionPlans,
} from '../../db/schema';
import { newId } from '../../lib/id';
import * as fx from '../../../test/helpers/images';
import { testClient, type TestClient } from '../../../test/helpers/http';
import {
  addMember,
  setSubscription,
  signIn,
  tenantWithMember,
} from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

const db = createDb(env.DB);
const T = '/api/v1/tenant';
const M = `${T}/menu`;

let seq = 0;

type Item = {
  id: string;
  name: string;
  version: number;
  categoryId: string;
  variants: { id: string; name: string; priceMinor: number }[];
  addonGroupIds: string[];
  outlets: { branchId: string; availability: string }[];
  image: { id: string; url: string } | null;
  status: string;
};

async function createOutlet(client: TestClient) {
  seq++;
  const res = await client.post(`${T}/branches`, {
    name: `Outlet ${seq}`,
    code: `MENU-${seq}`,
    addressLine1: '12 MG Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  });
  expect(res.status).toBe(201);
  return res.body?.data.branch.id as string;
}

async function createCategory(client: TestClient, name = `Category ${++seq}`) {
  const res = await client.post(`${M}/categories`, { name });
  expect(res.status).toBe(201);
  return res.body?.data.category.id as string;
}

async function createGroup(client: TestClient, name = `Group ${++seq}`) {
  const res = await client.post(`${M}/addon-groups`, {
    name,
    minSelect: 0,
    maxSelect: 2,
    options: [
      { name: 'Cheese', priceMinor: 3000, foodType: 'veg' },
      { name: 'Chicken', priceMinor: 6000, foodType: 'non_veg' },
    ],
  });
  expect(res.status).toBe(201);
  return res.body?.data.addonGroup as {
    id: string;
    version: number;
    options: { id: string; name: string }[];
  };
}

async function createItem(
  client: TestClient,
  categoryId: string,
  extra: Record<string, unknown> = {},
): Promise<Item> {
  const res = await client.post(`${M}/items`, {
    categoryId,
    name: `Item ${++seq}`,
    foodType: 'veg',
    variants: [
      { name: 'Half', priceMinor: 18000 },
      { name: 'Full', priceMinor: 32000 },
    ],
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body?.data.item as Item;
}

/** The body for saving `item` again, with changes. */
function saveBody(item: Item, patch: Record<string, unknown> = {}) {
  return {
    version: item.version,
    categoryId: item.categoryId,
    name: item.name,
    description: null,
    foodType: 'veg',
    taxRateBps: 500,
    variants: item.variants.map((v) => ({ id: v.id, name: v.name, priceMinor: v.priceMinor })),
    addonGroupIds: item.addonGroupIds,
    ...patch,
  };
}

/** A restaurant with an outlet and a category, its owner signed in. */
async function setup(subscription?: Parameters<typeof tenantWithMember>[0]['subscription']) {
  const ctx = await tenantWithMember(subscription === undefined ? {} : { subscription });
  const branchId = await createOutlet(ctx.client);
  const categoryId = await createCategory(ctx.client, 'Starters');
  return { ...ctx, branchId, categoryId };
}

async function memberClient(
  tenantId: string,
  role: MembershipRole,
  branchIds: string[] | 'all' = 'all',
) {
  const user = await createUser();
  const m = await addMember(tenantId, user.id, { role, allBranches: branchIds === 'all' });
  for (const branchId of branchIds === 'all' ? [] : branchIds) {
    await db
      .insert(membershipBranches)
      .values({ membershipId: m.id, branchId, tenantId, createdAt: Date.now() });
  }
  return signIn(user.email, user.password);
}

async function auditActions(tenantId: string, entityId: string) {
  const rows = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.entityId, entityId)))
    .all();
  return rows.map((r) => r.action).sort();
}

async function objectKeys(tenantId: string) {
  const list = await env.MEDIA.list({ prefix: `tenants/${tenantId}/` });
  return list.objects.map((o) => o.key);
}

describe('categories', () => {
  it('creates, orders, renames, archives when empty and restores', async () => {
    const { tenant, client, categoryId } = await setup();
    const mains = await createCategory(client, 'Mains');
    const soups = await client.post(`${M}/categories`, {
      name: 'Soups',
      description: ' Hot ',
      sortOrder: 1,
    });
    expect(soups.body?.data.category).toMatchObject({ name: 'Soups', description: 'Hot' });

    const menu = await client.get(M);
    expect(menu.body?.data.categories.map((c: { name: string }) => c.name)).toEqual([
      'Starters',
      // Mains and Soups share position 1: then by name.
      'Mains',
      'Soups',
    ]);

    const renamed = await client.patch(`${M}/categories/${categoryId}`, { name: 'Small plates' });
    expect(renamed.body?.data.category.name).toBe('Small plates');
    const taken = await client.patch(`${M}/categories/${mains}`, { name: 'Small plates' });
    expect(taken.status).toBe(409);
    expect(taken.body?.error.details.fields[0].path).toBe('name');

    expect((await client.post(`${M}/categories/${mains}/archive`)).body?.data.category.status).toBe(
      'archived',
    );
    // Idempotent; archived categories cannot be edited, and keep their name.
    expect((await client.post(`${M}/categories/${mains}/archive`)).status).toBe(200);
    expect((await client.patch(`${M}/categories/${mains}`, { name: 'X' })).status).toBe(409);
    expect((await client.post(`${M}/categories`, { name: 'Mains' })).status).toBe(409);
    expect((await client.get(`${M}?status=archived`)).body?.data.categories).toHaveLength(1);
    expect((await client.post(`${M}/categories/${mains}/restore`)).body?.data.category.status).toBe(
      'active',
    );
    expect(await auditActions(tenant.id, mains)).toEqual([
      'menu.category_archived',
      'menu.category_created',
      'menu.category_restored',
    ]);
  });

  it('cannot be archived while it has active items', async () => {
    const { client, categoryId } = await setup();
    const item = await createItem(client, categoryId);
    const res = await client.post(`${M}/categories/${categoryId}/archive`);
    expect(res.status).toBe(409);
    expect(res.body?.error.message).toMatch(/items in this category/);
    await client.post(`${M}/items/${item.id}/archive`);
    expect((await client.post(`${M}/categories/${categoryId}/archive`)).status).toBe(200);
    // An item in an archived category cannot be restored until the category is.
    expect((await client.post(`${M}/items/${item.id}/restore`)).status).toBe(409);
    await client.post(`${M}/categories/${categoryId}/restore`);
    expect((await client.post(`${M}/items/${item.id}/restore`)).status).toBe(200);
  });

  it('are put in a new order at once, everywhere (D-246)', async () => {
    const { tenant, client, branchId, categoryId } = await setup();
    const mains = await createCategory(client, 'Mains');
    const drinks = await createCategory(client, 'Drinks');
    const old = await createCategory(client, 'Old');
    await client.post(`${M}/categories/${old}/archive`);
    const names = async (path: string) =>
      (await client.get(path)).body?.data.categories.map((c: { name: string }) => c.name);
    const put = (categoryIds: unknown, by = client) =>
      by.put(`${M}/categories/order`, { categoryIds });

    const res = await put([drinks, categoryId, mains]);
    expect(res.status).toBe(200);
    expect(res.body?.data.categories.map((c: { id: string }) => c.id)).toEqual([
      drinks,
      categoryId,
      mains,
    ]);
    expect(await names(M)).toEqual(['Drinks', 'Starters', 'Mains']);
    // The outlet's menu, which guests and staff order from, follows (categories with items).
    await createItem(client, categoryId);
    await createItem(client, drinks);
    const outlet = await client.get(`${T}/branches/${branchId}/menu`);
    expect(outlet.body?.data.menu.categories.map((c: { name: string }) => c.name)).toEqual([
      'Drinks',
      'Starters',
    ]);
    // A new category, and a restored one, go to the end.
    await createCategory(client, 'Specials');
    await client.post(`${M}/categories/${old}/restore`);
    expect(await names(M)).toEqual(['Drinks', 'Starters', 'Mains', 'Old', 'Specials']);
    // Saved once; saving the same order again changes and records nothing.
    const list = (await client.get(M)).body?.data.categories.map((c: { id: string }) => c.id);
    expect((await put(list)).status).toBe(200);
    expect(await auditActions(tenant.id, tenant.id)).toEqual(['menu.categories_reordered']);

    // Every active category exactly once, and only this restaurant's.
    const elsewhere = await setup();
    expect((await put([drinks, categoryId])).status).toBe(409);
    expect((await put([...list.slice(1), elsewhere.categoryId])).status).toBe(409);
    expect((await put([...list.slice(1), list[1]])).status).toBe(422);
    expect((await put([])).status).toBe(422);
    expect(await names(M)).toEqual(['Drinks', 'Starters', 'Mains', 'Old', 'Specials']);
    expect((await elsewhere.client.get(M)).body?.data.categories[0].sortOrder).toBe(0);

    const waiter = await memberClient(tenant.id, 'waiter');
    expect((await put(list, waiter)).status).toBe(403);
    const oneOutlet = await memberClient(tenant.id, 'restaurant_manager', [branchId]);
    expect((await put(list, oneOutlet)).status).toBe(403);
  });

  it('are capped per restaurant', async () => {
    const { tenant, client } = await tenantWithMember();
    for (let i = 0; i < MENU_CATEGORIES_MAX; i++) {
      await db.insert(menuCategories).values({
        id: newId(),
        tenantId: tenant.id,
        name: `C${i}`,
        sortOrder: i,
        status: 'active',
        createdAt: 1,
        updatedAt: 1,
      });
    }
    const res = await client.post(`${M}/categories`, { name: 'One more' });
    expect(res.status).toBe(409);
    expect(res.body?.error.message).toMatch(/at most 200 categories/);
  });
});

describe('items', () => {
  it('creates an item with variants and add-on groups', async () => {
    const { tenant, client, categoryId } = await setup();
    const group = await createGroup(client);
    const item = await createItem(client, categoryId, {
      name: ' Paneer Tikka ',
      description: 'Char-grilled',
      foodType: 'veg',
      taxRateBps: 500,
      addonGroupIds: [group.id],
    });
    expect(item).toMatchObject({
      name: 'Paneer Tikka',
      description: 'Char-grilled',
      foodType: 'veg',
      taxRateBps: 500,
      image: null,
      addonGroupIds: [group.id],
      outlets: [],
      status: 'active',
      version: 1,
    });
    expect(item.variants.map((v) => [v.name, v.priceMinor])).toEqual([
      ['Half', 18000],
      ['Full', 32000],
    ]);
    expect((await client.get(`${M}/items/${item.id}`)).body?.data.item).toEqual(item);
    const catalogue = await client.get(M);
    expect(catalogue.res.headers.get('cache-control')).toBe('no-store');
    expect(catalogue.body?.data.items).toEqual([item]);
    expect(catalogue.body?.data.addonGroups).toHaveLength(1);
    expect(await auditActions(tenant.id, item.id)).toEqual(['menu.item_created']);
  });

  it('validates the category, groups, names and prices', async () => {
    const { client, categoryId } = await setup();
    const archived = await createCategory(client);
    await client.post(`${M}/categories/${archived}/archive`);
    const group = await createGroup(client);
    await client.post(`${M}/addon-groups/${group.id}/archive`);
    const base = {
      categoryId,
      name: 'Dal',
      foodType: 'veg',
      variants: [{ name: 'Regular', priceMinor: 15000 }],
    };
    const cases: [Record<string, unknown>, number, string][] = [
      [{ categoryId: archived }, 422, 'categoryId'],
      [{ categoryId: newId() }, 422, 'categoryId'],
      [{ addonGroupIds: [group.id] }, 422, 'addonGroupIds.0'],
      [{ addonGroupIds: [newId()] }, 422, 'addonGroupIds.0'],
      [{ variants: [{ id: newId(), name: 'Regular', priceMinor: 1 }] }, 422, 'variants'],
      [{ variants: [{ name: 'Regular', priceMinor: 12.5 }] }, 422, 'variants.0.priceMinor'],
      [{ taxRateBps: 1234 }, 422, 'taxRateBps'],
    ];
    for (const [patch, status, path] of cases) {
      const res = await client.post(`${M}/items`, { ...base, ...patch });
      expect(res.status, JSON.stringify(patch)).toBe(status);
      expect(res.body?.error.details.fields.map((f: { path: string }) => f.path)).toContain(path);
    }
    expect((await client.post(`${M}/items`, base)).status).toBe(201);
    const dup = await client.post(`${M}/items`, base);
    expect(dup.status).toBe(409);
    expect(dup.body?.error.details.fields[0].path).toBe('name');
    // The same name in another category is fine.
    const other = await createCategory(client);
    expect((await client.post(`${M}/items`, { ...base, categoryId: other })).status).toBe(201);
  });

  it('saves a whole item: keeps, adds and archives variants, replaces groups', async () => {
    const { tenant, client, categoryId } = await setup();
    const [g1, g2] = [await createGroup(client), await createGroup(client)];
    const item = await createItem(client, categoryId, { addonGroupIds: [g1.id] });
    const [half, full] = item.variants as [Item['variants'][0], Item['variants'][0]];

    const res = await client.put(
      `${M}/items/${item.id}`,
      saveBody(item, {
        name: 'Paneer Tikka',
        taxRateBps: 1800,
        variants: [
          { id: full.id, name: 'Full plate', priceMinor: 34000 },
          { name: 'Family', priceMinor: 60000 },
        ],
        addonGroupIds: [g2.id, g1.id],
      }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const saved = res.body?.data.item as Item;
    expect(saved.version).toBe(2);
    expect(saved.variants.map((v) => [v.id === full.id, v.name, v.priceMinor])).toEqual([
      [true, 'Full plate', 34000],
      [false, 'Family', 60000],
    ]);
    expect(saved.addonGroupIds).toEqual([g2.id, g1.id]);
    // The dropped variant is archived, not deleted (orders will refer to it).
    const old = await db
      .select()
      .from(menuItemVariants)
      .where(eq(menuItemVariants.id, half.id))
      .get();
    expect(old).toMatchObject({ status: 'archived' });

    // Saving the same values again changes nothing.
    const again = await client.put(`${M}/items/${item.id}`, saveBody(saved, { taxRateBps: 1800 }));
    expect(again.body?.data.item.version).toBe(2);

    // A stale version or a variant of another item is refused.
    expect((await client.put(`${M}/items/${item.id}`, saveBody(item))).status).toBe(409);
    const unknown = await client.put(
      `${M}/items/${item.id}`,
      saveBody(saved, { variants: [{ id: half.id, name: 'Half', priceMinor: 1 }] }),
    );
    expect(unknown.status).toBe(422); // the dropped variant is archived: no longer the item's
    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, item.id), eq(auditLogs.action, 'menu.item_updated')))
      .all();
    expect(audit.length).toBeGreaterThanOrEqual(1);
    expect(audit[0]?.data).toMatchObject({
      changes: { name: { to: 'Paneer Tikka' }, taxRateBps: { from: 500, to: 1800 } },
    });
    expect(await auditActions(tenant.id, item.id)).toContain('menu.item_updated');
  });

  it('refuses a variant id that is not an active variant of the item', async () => {
    const { client, categoryId } = await setup();
    const a = await createItem(client, categoryId);
    const b = await createItem(client, categoryId);
    const res = await client.put(
      `${M}/items/${a.id}`,
      saveBody(a, { variants: [{ id: b.variants[0]?.id, name: 'Stolen', priceMinor: 1 }] }),
    );
    expect(res.status).toBe(422);
    expect(res.body?.error.details.fields[0].path).toBe('variants.0.id');
  });

  it('lets only one of two concurrent saves from the same version win', async () => {
    const { client, categoryId } = await setup();
    const item = await createItem(client, categoryId);
    const results = await Promise.all(
      [30000, 40000].map((price) =>
        client.put(
          `${M}/items/${item.id}`,
          saveBody(item, { variants: [{ name: 'Regular', priceMinor: price }] }),
        ),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const now = (await client.get(`${M}/items/${item.id}`)).body?.data.item as Item;
    expect(now.version).toBe(2);
    expect(now.variants).toHaveLength(1);
  });

  it('archives and restores, and refuses edits while archived', async () => {
    const { tenant, client, categoryId } = await setup();
    const item = await createItem(client, categoryId);
    const archived = await client.post(`${M}/items/${item.id}/archive`);
    expect(archived.body?.data.item).toMatchObject({ status: 'archived', version: 2 });
    expect(
      (await client.put(`${M}/items/${item.id}`, saveBody(archived.body?.data.item))).status,
    ).toBe(409);
    expect((await client.get(M)).body?.data.items).toEqual([]);
    expect((await client.get(`${M}?status=all`)).body?.data.items).toHaveLength(1);
    expect((await client.post(`${M}/items/${item.id}/restore`)).body?.data.item.status).toBe(
      'active',
    );
    expect(await auditActions(tenant.id, item.id)).toEqual([
      'menu.item_archived',
      'menu.item_created',
      'menu.item_restored',
    ]);
  });
});

describe('races', () => {
  it('never leaves an active item in an archived category', async () => {
    for (let round = 0; round < 3; round++) {
      const { client } = await setup();
      const categoryId = await createCategory(client);
      const [archive, create] = await Promise.all([
        client.post(`${M}/categories/${categoryId}/archive`),
        client.post(`${M}/items`, {
          categoryId,
          name: 'Racer',
          foodType: 'egg',
          variants: [{ name: 'Regular', priceMinor: 9000 }],
        }),
      ]);
      // Either the item was added first (and the archive refused), or the archive won and
      // the item was refused by the early check (422) or by the in-batch guard (409).
      if (archive.status === 200) expect([409, 422]).toContain(create.status);
      else expect([archive.status, create.status]).toEqual([409, 201]);
      const rows = await db
        .select()
        .from(menuItems)
        .where(eq(menuItems.categoryId, categoryId))
        .all();
      const category = await db
        .select()
        .from(menuCategories)
        .where(eq(menuCategories.id, categoryId))
        .get();
      expect(category?.status === 'archived' && rows.some((r) => r.status === 'active')).toBe(
        false,
      );
    }
  });
});

describe('add-on groups', () => {
  it('archive and restore; items keep the link', async () => {
    const { tenant, client, categoryId } = await setup();
    const group = await createGroup(client);
    const item = await createItem(client, categoryId, { addonGroupIds: [group.id] });
    expect(
      (await client.post(`${M}/addon-groups/${group.id}/archive`)).body?.data.addonGroup.status,
    ).toBe('archived');
    expect((await client.get(`${M}/items/${item.id}`)).body?.data.item.addonGroupIds).toEqual([
      group.id,
    ]);
    // An archived group cannot be edited or newly linked.
    expect(
      (
        await client.put(`${M}/addon-groups/${group.id}`, {
          version: 2,
          name: 'X',
          minSelect: 0,
          maxSelect: 1,
          options: [{ name: 'A', priceMinor: 0, foodType: 'veg' }],
        })
      ).status,
    ).toBe(409);
    expect(
      (await client.post(`${M}/addon-groups/${group.id}/restore`)).body?.data.addonGroup.status,
    ).toBe('active');
    expect(await auditActions(tenant.id, group.id)).toEqual([
      'menu.addon_group_archived',
      'menu.addon_group_created',
      'menu.addon_group_restored',
    ]);
  });

  it('saves options like variants and checks the selection rules', async () => {
    const { tenant, client } = await setup();
    const group = await createGroup(client, 'Toppings');
    const [cheese] = group.options as [{ id: string }];
    const res = await client.put(`${M}/addon-groups/${group.id}`, {
      version: 1,
      name: 'Extra toppings',
      minSelect: 1,
      maxSelect: 2,
      options: [
        { id: cheese.id, name: 'Cheese', priceMinor: 3500, foodType: 'veg' },
        { name: 'Olives', priceMinor: 2000, foodType: 'veg' },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const saved = res.body?.data.addonGroup;
    expect(saved).toMatchObject({ name: 'Extra toppings', minSelect: 1, maxSelect: 2, version: 2 });
    expect(saved.options.map((o: { name: string }) => o.name)).toEqual(['Cheese', 'Olives']);
    expect(saved.options[0].id).toBe(cheese.id);

    const tooMany = await client.put(`${M}/addon-groups/${group.id}`, {
      version: 2,
      name: 'Extra toppings',
      minSelect: 0,
      maxSelect: 3,
      options: saved.options.map((o: Record<string, unknown>) => ({
        id: o.id,
        name: o.name,
        priceMinor: o.priceMinor,
        foodType: o.foodType,
      })),
    });
    expect(tooMany.status).toBe(422);
    expect(
      (await client.put(`${M}/addon-groups/${group.id}`, { ...saved, version: 1 })).status,
    ).toBe(422); // the DTO has fields the schema does not accept
    expect(
      (
        await client.post(`${M}/addon-groups`, {
          name: 'Extra toppings',
          options: [{ name: 'A', priceMinor: 0, foodType: 'veg' }],
        })
      ).status,
    ).toBe(409);
    expect(await auditActions(tenant.id, group.id)).toEqual([
      'menu.addon_group_created',
      'menu.addon_group_updated',
    ]);
  });
});

describe('outlet menu and availability', () => {
  it('offers active items in menu order with sold-out marks; hides what the outlet hides', async () => {
    const { tenant, client, branchId, categoryId } = await setup();
    const other = await createOutlet(client);
    const group = await createGroup(client);
    const archivedGroup = await createGroup(client);
    const a = await createItem(client, categoryId, {
      name: 'A',
      addonGroupIds: [group.id, archivedGroup.id],
    });
    const b = await createItem(client, categoryId, { name: 'B' });
    const c = await createItem(client, categoryId, { name: 'C' });
    const d = await createItem(client, categoryId, { name: 'D' });
    await client.post(`${M}/addon-groups/${archivedGroup.id}/archive`);
    await client.post(`${M}/items/${d.id}/archive`);
    const empty = await createCategory(client, 'Empty');

    const set = (item: string, availability: string, outlet = branchId) =>
      client.put(`${T}/branches/${outlet}/menu/items/${item}/availability`, { availability });
    expect((await set(b.id, 'sold_out')).body?.data.item.outlets).toEqual([
      { branchId, availability: 'sold_out' },
    ]);
    expect((await set(c.id, 'hidden')).status).toBe(200);
    expect((await set(c.id, 'hidden')).status).toBe(200); // idempotent, no second entry

    const res = await client.get(`${T}/branches/${branchId}/menu`);
    expect(res.status).toBe(200);
    const menu = res.body?.data.menu;
    expect(menu.categories.map((x: { id: string }) => x.id)).toEqual([categoryId]);
    expect(empty).not.toBe(categoryId);
    const items = menu.categories[0].items;
    expect(
      items.map((i: { name: string; availability: string }) => [i.name, i.availability]),
    ).toEqual([
      ['A', 'available'],
      ['B', 'sold_out'],
    ]);
    expect(items[0].addonGroups.map((g: { id: string }) => g.id)).toEqual([group.id]);
    expect(items[0].addonGroups[0].options).toHaveLength(2);
    expect(items[0].variants).toEqual(
      a.variants.map((v) => ({ id: v.id, name: v.name, priceMinor: v.priceMinor })),
    );

    // The other outlet still offers everything active.
    const otherMenu = (await client.get(`${T}/branches/${other}/menu`)).body?.data.menu;
    expect(otherMenu.categories[0].items.map((i: { name: string }) => i.name)).toEqual([
      'A',
      'B',
      'C',
    ]);

    // Back to available removes the row.
    expect((await set(b.id, 'available')).body?.data.item.outlets).toEqual([]);
    expect(await auditActions(tenant.id, c.id)).toEqual([
      'menu.item_availability_set',
      'menu.item_created',
    ]);
    expect((await set(d.id, 'sold_out')).status).toBe(409); // archived item
    expect((await set(newId(), 'sold_out')).status).toBe(404);
    await client.post(`${T}/branches/${other}/archive`);
    expect((await set(a.id, 'sold_out', other)).status).toBe(409); // archived outlet
  });
});

describe('who may do what', () => {
  it('every member reads; only all-outlet menu managers edit; branch managers set availability in their outlets', async () => {
    const { tenant, client, branchId, categoryId } = await setup();
    const other = await createOutlet(client);
    const item = await createItem(client, categoryId);
    const waiter = await memberClient(tenant.id, 'waiter', [branchId]);
    const kitchen = await memberClient(tenant.id, 'kitchen_staff');
    const local = await memberClient(tenant.id, 'branch_manager', [branchId]);
    const manager = await memberClient(tenant.id, 'restaurant_manager');

    for (const reader of [waiter, kitchen, local]) {
      expect((await reader.get(M)).status).toBe(200);
      expect((await reader.get(`${M}/items/${item.id}`)).status).toBe(200);
    }
    expect((await waiter.get(`${T}/branches/${branchId}/menu`)).status).toBe(200);
    expect((await waiter.get(`${T}/branches/${other}/menu`)).status).toBe(404);

    for (const editor of [waiter, kitchen, local]) {
      expect((await editor.post(`${M}/categories`, { name: 'Nope' })).status).toBe(403);
      expect((await editor.put(`${M}/items/${item.id}`, saveBody(item))).status).toBe(403);
      expect((await editor.post(`${M}/items/${item.id}/archive`)).status).toBe(403);
      expect(
        (await editor.upload(`${M}/items/${item.id}/image`, fx.bytes(fx.PNG_800x200), 'image/png'))
          .status,
      ).toBe(403);
    }
    expect((await manager.post(`${M}/categories`, { name: 'Desserts' })).status).toBe(201);

    const availability = (c: TestClient, outlet: string) =>
      c.put(`${T}/branches/${outlet}/menu/items/${item.id}/availability`, {
        availability: 'sold_out',
      });
    expect((await availability(local, branchId)).status).toBe(200);
    expect((await availability(local, other)).status).toBe(404);
    expect((await availability(waiter, branchId)).status).toBe(403);
    expect((await availability(kitchen, branchId)).status).toBe(403);
  });

  it('keeps restaurants apart', async () => {
    const a = await setup();
    const b = await setup();
    const item = await createItem(a.client, a.categoryId);
    const group = await createGroup(a.client);
    expect((await b.client.get(`${M}/items/${item.id}`)).status).toBe(404);
    expect((await b.client.get(`${M}/addon-groups/${group.id}`)).status).toBe(404);
    expect((await b.client.put(`${M}/items/${item.id}`, saveBody(item))).status).toBe(404);
    expect((await b.client.post(`${M}/categories/${a.categoryId}/archive`)).status).toBe(404);
    expect((await b.client.get(`${T}/branches/${a.branchId}/menu`)).status).toBe(404);
    expect(
      (
        await b.client.put(`${T}/branches/${a.branchId}/menu/items/${item.id}/availability`, {
          availability: 'hidden',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await b.client.put(`${T}/branches/${b.branchId}/menu/items/${item.id}/availability`, {
          availability: 'hidden',
        })
      ).status,
    ).toBe(404);
    // Another restaurant's category or group cannot be used.
    const res = await b.client.post(`${M}/items`, {
      categoryId: a.categoryId,
      name: 'X',
      foodType: 'veg',
      variants: [{ name: 'Regular', priceMinor: 100 }],
    });
    expect(res.status).toBe(422);
    const linked = await b.client.post(`${M}/items`, {
      categoryId: b.categoryId,
      name: 'X',
      foodType: 'veg',
      variants: [{ name: 'Regular', priceMinor: 100 }],
      addonGroupIds: [group.id],
    });
    expect(linked.status).toBe(422);
    expect((await b.client.get(M)).body?.data.items).toEqual([]);
  });

  it('blocks changes when the subscription has expired, but still allows removing photos', async () => {
    const { tenant, client, categoryId } = await setup();
    const item = await createItem(client, categoryId);
    expect(
      (await client.upload(`${M}/items/${item.id}/image`, fx.bytes(fx.PNG_800x200), 'image/png'))
        .status,
    ).toBe(200);
    const current = (await client.get(`${M}/items/${item.id}`)).body?.data.item as Item;
    await setSubscription(tenant.id, { currentPeriodEnd: Date.UTC(2020, 0, 1) });
    expect((await client.post(`${M}/categories`, { name: 'Late' })).status).toBe(402);
    expect(
      (await client.put(`${M}/items/${item.id}`, saveBody(current, { name: 'Y' }))).status,
    ).toBe(402);
    expect((await client.get(M)).status).toBe(200);
    expect((await client.delete(`${M}/items/${item.id}/image`)).status).toBe(200);
  });
});

describe('item photos', () => {
  it('stores, serves, replaces and removes a photo', async () => {
    const { tenant, client, categoryId } = await setup();
    const item = await createItem(client, categoryId);
    const res = await client.upload(
      `${M}/items/${item.id}/image`,
      fx.bytes(fx.PNG_800x200),
      'image/png',
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const first = res.body?.data.item.image;
    expect(first).toMatchObject({ contentType: 'image/png', width: 800, height: 200 });
    expect(res.body?.data.item.version).toBe(2);
    expect(await objectKeys(tenant.id)).toEqual([`tenants/${tenant.id}/menu/${first.id}.png`]);
    const served = await testClient().get(first.url);
    expect(served.status).toBe(200);
    expect(served.bytes).toEqual(fx.bytes(fx.PNG_800x200));

    // The menu shows it.
    const menu = await client.get(M);
    expect(menu.body?.data.items[0].image.id).toBe(first.id);

    // Too small, wrong type: refused, nothing stored.
    expect(
      (await client.upload(`${M}/items/${item.id}/image`, fx.bytes(fx.PNG_120x80), 'image/png'))
        .status,
    ).toBe(422);
    expect(
      (await client.upload(`${M}/items/${item.id}/image`, fx.bytes(fx.PNG_800x200), 'image/jpeg'))
        .status,
    ).toBe(422);

    const second = await client.upload(
      `${M}/items/${item.id}/image`,
      fx.bytes(fx.PNG_800x200),
      'image/png',
    );
    const secondId = second.body?.data.item.image.id as string;
    expect(secondId).not.toBe(first.id);
    expect((await testClient().get(first.url)).status).toBe(404);
    expect(await objectKeys(tenant.id)).toEqual([`tenants/${tenant.id}/menu/${secondId}.png`]);

    const removed = await client.delete(`${M}/items/${item.id}/image`);
    expect(removed.body?.data.item.image).toBeNull();
    expect(await objectKeys(tenant.id)).toEqual([]);
    expect(await auditActions(tenant.id, item.id)).toEqual([
      'menu.item_created',
      'menu.item_image_removed',
      'menu.item_image_set',
      'menu.item_image_set',
    ]);
  });

  it('counts photos toward the plan storage limit', async () => {
    const plan = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, 'professional'))
      .get();
    await db
      .update(subscriptionPlans)
      .set({ maxStorageMb: 1 })
      .where(eq(subscriptionPlans.id, plan!.id));
    try {
      const { tenant, client, categoryId } = await setup({ plan: 'professional' });
      const item = await createItem(client, categoryId);
      const id = newId();
      await db.insert(mediaAssets).values({
        id,
        tenantId: tenant.id,
        purpose: 'banner',
        r2Key: `tenants/${tenant.id}/branding/${id}.png`,
        contentType: 'image/png',
        byteSize: 1024 * 1024,
        width: 800,
        height: 200,
        sha256: '0'.repeat(64),
        createdAt: 0,
      });
      const res = await client.upload(
        `${M}/items/${item.id}/image`,
        fx.bytes(fx.PNG_800x200),
        'image/png',
      );
      expect(res.status).toBe(403);
      expect(res.body?.error).toMatchObject({
        code: 'PLAN_LIMIT_REACHED',
        details: { limit: 'maxStorageMb', max: 1 },
      });
      expect(await objectKeys(tenant.id)).toEqual([]);
    } finally {
      await db
        .update(subscriptionPlans)
        .set({ maxStorageMb: plan!.maxStorageMb })
        .where(eq(subscriptionPlans.id, plan!.id));
    }
  });
});

describe('database constraints', () => {
  it('pin child rows to the same restaurant and check values', async () => {
    const a = await setup();
    const b = await setup();
    const item = await createItem(a.client, a.categoryId);
    const variant = (tenantId: string, extra: Record<string, unknown> = {}) =>
      db.insert(menuItemVariants).values({
        id: newId(),
        tenantId,
        itemId: item.id,
        name: 'X',
        priceMinor: 100,
        sortOrder: 0,
        status: 'active',
        createdAt: 1,
        updatedAt: 1,
        ...extra,
      });
    await expect(variant(b.tenant.id)).rejects.toSatisfy(
      (e) => constraintViolation(e)?.kind === 'foreign_key',
    );
    await expect(variant(a.tenant.id, { priceMinor: -1 })).rejects.toSatisfy(
      (e) => constraintViolation(e)?.target === 'menu_item_variants_price_check',
    );
    await expect(
      db.update(menuItems).set({ taxRateBps: 510 }).where(eq(menuItems.id, item.id)),
    ).rejects.toSatisfy((e) => constraintViolation(e)?.target === 'menu_items_tax_rate_check');
    await expect(
      db.update(menuItems).set({ name: ' padded ' }).where(eq(menuItems.id, item.id)),
    ).rejects.toSatisfy((e) => constraintViolation(e)?.target === 'menu_items_name_check');
    // A menu photo must live under the restaurant's menu folder.
    const id = newId();
    await expect(
      db.insert(mediaAssets).values({
        id,
        tenantId: a.tenant.id,
        purpose: 'menu_item',
        r2Key: `tenants/${a.tenant.id}/branding/${id}.png`,
        contentType: 'image/png',
        byteSize: 1,
        width: 1,
        height: 1,
        sha256: '0'.repeat(64),
        createdAt: 0,
      }),
    ).rejects.toSatisfy((e) => constraintViolation(e)?.target === 'media_assets_key_check');
  });
});
