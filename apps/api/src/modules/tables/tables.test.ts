import { env } from 'cloudflare:workers';
import { QR_TOKEN_PATTERN, type MembershipRole } from '@dinegrid/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import {
  auditLogs,
  diningTables,
  floors,
  membershipBranches,
  qrCodes,
  tenants,
} from '../../db/schema';
import { newId } from '../../lib/id';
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

let seq = 0;

async function createOutlet(client: TestClient) {
  seq++;
  const res = await client.post(`${T}/branches`, {
    name: `Outlet ${seq}`,
    code: `OUT-${seq}`,
    addressLine1: '80 Feet Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560034',
  });
  expect(res.status).toBe(201);
  return res.body?.data.branch.id as string;
}

async function createFloor(client: TestClient, branchId: string, name = `Floor ${++seq}`) {
  const res = await client.post(`${T}/branches/${branchId}/floors`, { name });
  expect(res.status).toBe(201);
  return res.body?.data.floor.id as string;
}

async function createTable(
  client: TestClient,
  branchId: string,
  floorId: string,
  code = `T${++seq}`,
) {
  const res = await client.post(`${T}/branches/${branchId}/tables`, { floorId, code, seats: 4 });
  expect(res.status).toBe(201);
  return res.body?.data.table as {
    id: string;
    code: string;
    qr: { id: string; token: string; url: string };
  };
}

/** A restaurant with one outlet and one floor, its owner signed in. */
async function setup(subscription?: Parameters<typeof tenantWithMember>[0]['subscription']) {
  const ctx = await tenantWithMember(subscription === undefined ? {} : { subscription });
  const branchId = await createOutlet(ctx.client);
  const floorId = await createFloor(ctx.client, branchId, 'Ground');
  return { ...ctx, branchId, floorId };
}

async function memberClient(
  tenantId: string,
  role: MembershipRole,
  branchIds: string[] | 'all' = 'all',
) {
  const user = await createUser();
  const m = await addMember(tenantId, user.id, { role, allBranches: branchIds === 'all' });
  if (branchIds !== 'all') {
    for (const branchId of branchIds) {
      await db
        .insert(membershipBranches)
        .values({ membershipId: m.id, branchId, tenantId, createdAt: Date.now() });
    }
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

describe('floors', () => {
  it('creates, lists in order, renames, archives and restores', async () => {
    const { tenant, client, branchId, floorId } = await setup();
    const second = await client.post(`${T}/branches/${branchId}/floors`, { name: 'Terrace' });
    expect(second.status).toBe(201);
    expect(second.body?.data.floor).toMatchObject({
      branchId,
      name: 'Terrace',
      status: 'active',
      archivedAt: null,
    });
    // Ground has sort order 0 and Terrace 1; an explicit order puts Mezzanine between them.
    const first = await client.post(`${T}/branches/${branchId}/floors`, {
      name: 'Mezzanine',
      sortOrder: 1,
    });
    expect(first.status).toBe(201);

    const list = await client.get(`${T}/branches/${branchId}/floors`);
    expect(list.status).toBe(200);
    expect(list.body?.data.floors.map((f: { name: string }) => f.name)).toEqual([
      'Ground',
      'Mezzanine',
      'Terrace',
    ]);

    const renamed = await client.patch(`${T}/floors/${floorId}`, { name: 'Ground floor' });
    expect(renamed.status).toBe(200);
    expect(renamed.body?.data.floor.name).toBe('Ground floor');

    const archived = await client.post(`${T}/floors/${floorId}/archive`);
    expect(archived.body?.data.floor).toMatchObject({ status: 'archived' });
    expect(archived.body?.data.floor.archivedAt).toBeTypeOf('number');
    // Idempotent.
    expect((await client.post(`${T}/floors/${floorId}/archive`)).status).toBe(200);

    const active = await client.get(`${T}/branches/${branchId}/floors`);
    expect(active.body?.data.floors).toHaveLength(2);
    const all = await client.get(`${T}/branches/${branchId}/floors?status=all`);
    expect(all.body?.data.floors).toHaveLength(3);
    const onlyArchived = await client.get(`${T}/branches/${branchId}/floors?status=archived`);
    expect(onlyArchived.body?.data.floors.map((f: { id: string }) => f.id)).toEqual([floorId]);

    expect((await client.patch(`${T}/floors/${floorId}`, { name: 'X' })).status).toBe(409);
    const restored = await client.post(`${T}/floors/${floorId}/restore`);
    expect(restored.body?.data.floor).toMatchObject({ status: 'active', archivedAt: null });

    expect(await auditActions(tenant.id, floorId)).toEqual([
      'floor.archived',
      'floor.created',
      'floor.restored',
      'floor.updated',
    ]);
  });

  it('floor names are unique within an outlet, not across outlets', async () => {
    const { client, branchId } = await setup();
    const dup = await client.post(`${T}/branches/${branchId}/floors`, { name: 'Ground' });
    expect(dup.status).toBe(409);
    expect(dup.body?.error.details.fields).toEqual([
      { path: 'name', message: 'Another floor of this outlet has this name' },
    ]);
    const other = await createOutlet(client);
    expect((await client.post(`${T}/branches/${other}/floors`, { name: 'Ground' })).status).toBe(
      201,
    );
  });

  it('validates input', async () => {
    const { client, branchId } = await setup();
    for (const body of [{}, { name: '' }, { name: 'x'.repeat(61) }, { name: 'A', sortOrder: -1 }]) {
      expect((await client.post(`${T}/branches/${branchId}/floors`, body)).status).toBe(422);
    }
    expect(
      (await client.post(`${T}/branches/${branchId}/floors`, { name: 'A', x: 1 })).status,
    ).toBe(422);
  });

  it('cannot archive a floor with active tables', async () => {
    const { client, branchId, floorId } = await setup();
    const table = await createTable(client, branchId, floorId);
    const res = await client.post(`${T}/floors/${floorId}/archive`);
    expect(res.status).toBe(409);
    await client.post(`${T}/tables/${table.id}/archive`);
    expect((await client.post(`${T}/floors/${floorId}/archive`)).status).toBe(200);
  });

  it('cannot add floors to an archived outlet', async () => {
    const { client, branchId } = await setup();
    await client.post(`${T}/branches/${branchId}/archive`);
    expect((await client.post(`${T}/branches/${branchId}/floors`, { name: 'New' })).status).toBe(
      409,
    );
  });
});

describe('tables', () => {
  it('creates a table with a working QR code, in one batch with its audit entry', async () => {
    const { tenant, client, branchId, floorId } = await setup();
    const res = await client.post(`${T}/branches/${branchId}/tables`, {
      floorId,
      code: 't-1',
      seats: 6,
    });
    expect(res.status).toBe(201);
    const table = res.body?.data.table;
    expect(table).toMatchObject({ branchId, floorId, code: 'T-1', seats: 6, status: 'active' });
    expect(table.qr.token).toMatch(QR_TOKEN_PATTERN);
    expect(table.qr.url).toBe(`http://dinegrid.test/t/${table.qr.token}`);

    const row = await db.select().from(diningTables).where(eq(diningTables.id, table.id)).get();
    expect(row).toMatchObject({ tenantId: tenant.id, code: 'T-1' });
    expect(await auditActions(tenant.id, table.id)).toEqual(['table.created']);
  });

  it('prints QR codes with GUEST_BASE_URL when it is set', async () => {
    const { user, branchId, floorId } = await setup();
    const client = await signIn(
      user.email,
      user.password,
      testClient({ env: { GUEST_BASE_URL: 'https://order.example.com/' } }),
    );
    const res = await client.post(`${T}/branches/${branchId}/tables`, {
      floorId,
      code: 'A1',
      seats: 2,
    });
    expect(res.body?.data.table.qr.url).toBe(
      `https://order.example.com/t/${res.body?.data.table.qr.token}`,
    );
  });

  it('lists tables by floor order then table order, and reads one', async () => {
    const { client, branchId, floorId } = await setup();
    const upper = await createFloor(client, branchId, 'Upper');
    // Code A1 sorts first by name, but its floor comes after Ground.
    await createTable(client, branchId, upper, 'A1');
    await createTable(client, branchId, floorId, 'G2');
    const g1 = await client.post(`${T}/branches/${branchId}/tables`, {
      floorId,
      code: 'G1',
      seats: 2,
      sortOrder: 0,
    });

    const list = await client.get(`${T}/branches/${branchId}/tables`);
    expect(list.status).toBe(200);
    expect(list.res.headers.get('cache-control')).toBe('no-store');
    expect(list.body?.data.tables.map((t: { code: string }) => t.code)).toEqual(['G1', 'G2', 'A1']);

    const one = await client.get(`${T}/tables/${g1.body?.data.table.id}`);
    expect(one.body?.data.table).toMatchObject({ code: 'G1', seats: 2 });
    expect((await client.get(`${T}/tables/not-a-uuid`)).status).toBe(404);
    expect((await client.get(`${T}/tables/${newId()}`)).status).toBe(404);
  });

  it('table codes are unique within an outlet', async () => {
    const { client, branchId, floorId } = await setup();
    await createTable(client, branchId, floorId, 'T1');
    const upper = await createFloor(client, branchId, 'Upper');
    const dup = await client.post(`${T}/branches/${branchId}/tables`, {
      floorId: upper,
      code: 't1',
      seats: 2,
    });
    expect(dup.status).toBe(409);
    expect(dup.body?.error.details.fields).toEqual([
      { path: 'code', message: 'Another table of this outlet has this code' },
    ]);
    // An archived table still holds its code, so a restore cannot clash.
    const t2 = await createTable(client, branchId, floorId, 'T2');
    await client.post(`${T}/tables/${t2.id}/archive`);
    expect(
      (await client.post(`${T}/branches/${branchId}/tables`, { floorId, code: 'T2', seats: 2 }))
        .status,
    ).toBe(409);

    const other = await createOutlet(client);
    const otherFloor = await createFloor(client, other);
    await createTable(client, other, otherFloor, 'T1');
  });

  it('validates input', async () => {
    const { client, branchId, floorId } = await setup();
    const bad = [
      { floorId, code: '', seats: 2 },
      { floorId, code: 'A--B', seats: 2 },
      { floorId, code: 'A B', seats: 2 },
      { floorId, code: 'X'.repeat(13), seats: 2 },
      { floorId, code: 'A1', seats: 0 },
      { floorId, code: 'A1', seats: 51 },
      { floorId, code: 'A1', seats: 2.5 },
      { floorId: 'nope', code: 'A1', seats: 2 },
      { code: 'A1', seats: 2 },
    ];
    for (const body of bad) {
      expect((await client.post(`${T}/branches/${branchId}/tables`, body)).status).toBe(422);
    }
  });

  it('a table goes only on an active floor of the same outlet', async () => {
    const { client, branchId, floorId } = await setup();
    const other = await createOutlet(client);
    const otherFloor = await createFloor(client, other);
    const wrong = await client.post(`${T}/branches/${branchId}/tables`, {
      floorId: otherFloor,
      code: 'A1',
      seats: 2,
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body?.error.details.fields[0].path).toBe('floorId');

    const empty = await createFloor(client, branchId, 'Closed');
    await client.post(`${T}/floors/${empty}/archive`);
    expect(
      (
        await client.post(`${T}/branches/${branchId}/tables`, {
          floorId: empty,
          code: 'A1',
          seats: 2,
        })
      ).status,
    ).toBe(422);

    // Moving to another outlet's floor is refused the same way.
    const t = await createTable(client, branchId, floorId);
    expect((await client.patch(`${T}/tables/${t.id}`, { floorId: otherFloor })).status).toBe(422);
  });

  it('the database refuses a floor of another outlet or restaurant', async () => {
    const a = await setup();
    const b = await setup();
    const row = {
      id: newId(),
      tenantId: a.tenant.id,
      branchId: a.branchId,
      code: 'X1',
      seats: 2,
      sortOrder: 0,
      status: 'active' as const,
      archivedAt: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await expect(db.insert(diningTables).values({ ...row, floorId: b.floorId })).rejects.toSatisfy(
      (e) => constraintViolation(e)?.kind === 'foreign_key',
    );
    const otherOutlet = await createOutlet(a.client);
    await expect(
      db.insert(diningTables).values({ ...row, branchId: otherOutlet, floorId: a.floorId }),
    ).rejects.toSatisfy((e) => constraintViolation(e)?.kind === 'foreign_key');
  });

  it('updates a table and moves it between floors of its outlet', async () => {
    const { tenant, client, branchId, floorId } = await setup();
    const t = await createTable(client, branchId, floorId, 'A1');
    const upper = await createFloor(client, branchId, 'Upper');
    const res = await client.patch(`${T}/tables/${t.id}`, {
      code: 'b2',
      seats: 8,
      floorId: upper,
    });
    expect(res.status).toBe(200);
    expect(res.body?.data.table).toMatchObject({ code: 'B2', seats: 8, floorId: upper });
    // The QR code does not change when the table is edited.
    expect(res.body?.data.table.qr.token).toBe(t.qr.token);
    // No change: no audit entry.
    expect((await client.patch(`${T}/tables/${t.id}`, { seats: 8 })).status).toBe(200);
    expect((await client.patch(`${T}/tables/${t.id}`, {})).status).toBe(422);
    expect(await auditActions(tenant.id, t.id)).toEqual(['table.created', 'table.updated']);
  });

  it('archiving hides the QR code; restoring brings the same code back', async () => {
    const { tenant, client, branchId, floorId } = await setup();
    const t = await createTable(client, branchId, floorId);
    const archived = await client.post(`${T}/tables/${t.id}/archive`);
    expect(archived.body?.data.table).toMatchObject({ status: 'archived', qr: null });
    expect((await client.patch(`${T}/tables/${t.id}`, { seats: 2 })).status).toBe(409);
    expect((await client.post(`${T}/tables/${t.id}/qr/regenerate`)).status).toBe(409);
    expect((await client.get(`${T}/branches/${branchId}/tables`)).body?.data.tables).toEqual([]);

    const restored = await client.post(`${T}/tables/${t.id}/restore`);
    expect(restored.body?.data.table).toMatchObject({ status: 'active', archivedAt: null });
    expect(restored.body?.data.table.qr.token).toBe(t.qr.token);
    expect(await auditActions(tenant.id, t.id)).toEqual([
      'table.archived',
      'table.created',
      'table.restored',
    ]);
  });

  it('restoring a table needs an active floor', async () => {
    const { client, branchId, floorId } = await setup();
    const t = await createTable(client, branchId, floorId);
    await client.post(`${T}/tables/${t.id}/archive`);
    await client.post(`${T}/floors/${floorId}/archive`);
    expect((await client.post(`${T}/tables/${t.id}/restore`)).status).toBe(409);
    await client.post(`${T}/floors/${floorId}/restore`);
    expect((await client.post(`${T}/tables/${t.id}/restore`)).status).toBe(200);
  });
});

describe('QR codes', () => {
  it('regenerating revokes the old code and issues a new one', async () => {
    const { tenant, client, branchId, floorId } = await setup();
    const t = await createTable(client, branchId, floorId);
    const res = await client.post(`${T}/tables/${t.id}/qr/regenerate`);
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const qr = res.body?.data.table.qr;
    expect(qr.token).toMatch(QR_TOKEN_PATTERN);
    expect(qr.token).not.toBe(t.qr.token);

    const rows = await db.select().from(qrCodes).where(eq(qrCodes.tableId, t.id)).all();
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.token === t.qr.token)?.revokedAt).toBeTypeOf('number');
    expect(rows.find((r) => r.token === qr.token)?.revokedAt).toBeNull();
    expect(await auditActions(tenant.id, t.id)).toEqual(['table.created', 'table.qr_regenerated']);
  });

  it('concurrent regenerations leave exactly one working code', async () => {
    const { client, branchId, floorId } = await setup();
    const t = await createTable(client, branchId, floorId);
    await Promise.all([1, 2, 3].map(() => client.post(`${T}/tables/${t.id}/qr/regenerate`)));
    const active = await db
      .select()
      .from(qrCodes)
      .where(and(eq(qrCodes.tableId, t.id), isNull(qrCodes.revokedAt)))
      .all();
    expect(active).toHaveLength(1);
  });

  it('the database allows one working code per table and well-formed tokens only', async () => {
    const { tenant, client, branchId, floorId } = await setup();
    const t = await createTable(client, branchId, floorId);
    const row = {
      id: newId(),
      tenantId: tenant.id,
      branchId,
      tableId: t.id,
      token: 'A'.repeat(32),
      revokedAt: null,
      createdAt: Date.now(),
    };
    await expect(db.insert(qrCodes).values(row)).rejects.toSatisfy(
      (e) => constraintViolation(e)?.kind === 'unique',
    );
    await expect(
      db.insert(qrCodes).values({ ...row, token: 'short', revokedAt: Date.now() }),
    ).rejects.toSatisfy((e) => constraintViolation(e)?.kind === 'check');
  });
});

describe('table limit', () => {
  it('Starter allows 20 tables across outlets; archiving frees a slot; restoring needs one', async () => {
    const { client, branchId, floorId } = await setup({ plan: 'starter' });
    const made = [];
    for (let i = 1; i <= 20; i++) made.push(await createTable(client, branchId, floorId, `S${i}`));
    const full = await client.post(`${T}/branches/${branchId}/tables`, {
      floorId,
      code: 'S21',
      seats: 2,
    });
    expect(full.status).toBe(403);
    expect(full.body?.error).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { limit: 'maxTables', max: 20, used: 20 },
    });

    await client.post(`${T}/tables/${made[0]!.id}/archive`);
    await createTable(client, branchId, floorId, 'S21');
    const restore = await client.post(`${T}/tables/${made[0]!.id}/restore`);
    expect(restore.status).toBe(403);
    expect(restore.body?.error.code).toBe('PLAN_LIMIT_REACHED');

    const usage = await client.get(`${T}/subscription`);
    expect(usage.body?.data.usage.tables).toBe(20);
  });

  it('concurrent creates cannot exceed the limit', async () => {
    const { tenant, client, branchId, floorId } = await setup({ plan: 'starter' });
    for (let i = 1; i <= 18; i++) await createTable(client, branchId, floorId, `C${i}`);
    const results = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        client.post(`${T}/branches/${branchId}/tables`, { floorId, code: `P${i}`, seats: 2 }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 403, 403]);
    const rows = await db
      .select()
      .from(diningTables)
      .where(eq(diningTables.tenantId, tenant.id))
      .all();
    expect(rows).toHaveLength(20);
    const qrs = await db.select().from(qrCodes).where(eq(qrCodes.tenantId, tenant.id)).all();
    expect(qrs).toHaveLength(20);
  });

  it('an expired subscription blocks changes but not reading', async () => {
    const { tenant, client, branchId, floorId } = await setup();
    const t = await createTable(client, branchId, floorId);
    await setSubscription(tenant.id, { currentPeriodEnd: 1, trialEndsAt: null });
    expect(
      (await client.post(`${T}/branches/${branchId}/tables`, { floorId, code: 'Z1', seats: 2 }))
        .status,
    ).toBe(402);
    expect((await client.post(`${T}/branches/${branchId}/floors`, { name: 'New' })).status).toBe(
      402,
    );
    expect((await client.patch(`${T}/tables/${t.id}`, { seats: 3 })).status).toBe(402);
    expect((await client.post(`${T}/tables/${t.id}/qr/regenerate`)).status).toBe(402);
    expect((await client.get(`${T}/branches/${branchId}/tables`)).status).toBe(200);
  });
});

describe('permissions and isolation', () => {
  it('a waiter can view floors and tables but cannot change them', async () => {
    const { tenant, client, branchId, floorId } = await setup();
    const t = await createTable(client, branchId, floorId);
    const waiter = await memberClient(tenant.id, 'waiter');
    expect((await waiter.get(`${T}/branches/${branchId}/floors`)).status).toBe(200);
    expect((await waiter.get(`${T}/branches/${branchId}/tables`)).status).toBe(200);
    expect((await waiter.get(`${T}/tables/${t.id}`)).status).toBe(200);
    expect((await waiter.post(`${T}/branches/${branchId}/floors`, { name: 'W' })).status).toBe(403);
    expect(
      (await waiter.post(`${T}/branches/${branchId}/tables`, { floorId, code: 'W1', seats: 2 }))
        .status,
    ).toBe(403);
    expect((await waiter.patch(`${T}/tables/${t.id}`, { seats: 2 })).status).toBe(403);
    expect((await waiter.post(`${T}/tables/${t.id}/archive`)).status).toBe(403);
    expect((await waiter.post(`${T}/tables/${t.id}/qr/regenerate`)).status).toBe(403);
    expect((await waiter.patch(`${T}/floors/${floorId}`, { name: 'W' })).status).toBe(403);
  });

  it('managers manage tables; a branch manager only in their outlets', async () => {
    const { tenant, client, branchId, floorId } = await setup();
    const other = await createOutlet(client);
    const otherFloor = await createFloor(client, other);
    const otherTable = await createTable(client, other, otherFloor);

    const rm = await memberClient(tenant.id, 'restaurant_manager');
    expect(
      (
        await rm.post(`${T}/branches/${other}/tables`, {
          floorId: otherFloor,
          code: 'R1',
          seats: 2,
        })
      ).status,
    ).toBe(201);

    const bm = await memberClient(tenant.id, 'branch_manager', [branchId]);
    expect(
      (await bm.post(`${T}/branches/${branchId}/tables`, { floorId, code: 'B1', seats: 2 })).status,
    ).toBe(201);
    // Outside their outlets, nothing exists for them.
    expect((await bm.get(`${T}/branches/${other}/tables`)).status).toBe(404);
    expect((await bm.get(`${T}/tables/${otherTable.id}`)).status).toBe(404);
    expect((await bm.patch(`${T}/floors/${otherFloor}`, { name: 'X' })).status).toBe(404);
    expect((await bm.post(`${T}/tables/${otherTable.id}/qr/regenerate`)).status).toBe(404);
  });

  it('another restaurant sees nothing', async () => {
    const a = await setup();
    const t = await createTable(a.client, a.branchId, a.floorId);
    const b = await tenantWithMember();
    expect((await b.client.get(`${T}/branches/${a.branchId}/tables`)).status).toBe(404);
    expect((await b.client.get(`${T}/branches/${a.branchId}/floors`)).status).toBe(404);
    expect((await b.client.get(`${T}/tables/${t.id}`)).status).toBe(404);
    expect((await b.client.patch(`${T}/tables/${t.id}`, { seats: 2 })).status).toBe(404);
    expect((await b.client.post(`${T}/tables/${t.id}/qr/regenerate`)).status).toBe(404);
    expect((await b.client.patch(`${T}/floors/${a.floorId}`, { name: 'X' })).status).toBe(404);
    expect(
      (
        await b.client.post(`${T}/branches/${a.branchId}/tables`, {
          floorId: a.floorId,
          code: 'X1',
          seats: 2,
        })
      ).status,
    ).toBe(404);
  });

  it('needs a signed-in member of an active restaurant', async () => {
    const { tenant, client, branchId } = await setup();
    expect((await testClient().get(`${T}/branches/${branchId}/tables`)).status).toBe(401);
    await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenant.id));
    expect((await client.post(`${T}/branches/${branchId}/floors`, { name: 'S' })).status).toBe(403);
  });

  it('the floors table keeps tenant and outlet together', async () => {
    const a = await setup();
    const b = await setup();
    await expect(
      db.insert(floors).values({
        id: newId(),
        tenantId: a.tenant.id,
        branchId: b.branchId,
        name: 'Cross',
        sortOrder: 0,
        status: 'active',
        archivedAt: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    ).rejects.toSatisfy((e) => constraintViolation(e)?.kind === 'foreign_key');
  });
});
