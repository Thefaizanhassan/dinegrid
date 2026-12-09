import { env } from 'cloudflare:workers';
import type { MembershipRole } from '@dinegrid/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import { auditLogs, membershipBranches, tableAssignments } from '../../db/schema';
import { newId } from '../../lib/id';
import type { TestClient } from '../../../test/helpers/http';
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
    addressLine1: 'MG Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  });
  expect(res.status).toBe(201);
  const branchId = res.body?.data.branch.id as string;
  const floor = await client.post(`${T}/branches/${branchId}/floors`, { name: 'Main' });
  return { branchId, floorId: floor.body?.data.floor.id as string };
}

async function createTables(client: TestClient, branchId: string, floorId: string, n: number) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const res = await client.post(`${T}/branches/${branchId}/tables`, {
      floorId,
      code: `T${++seq}`,
      seats: 4,
    });
    expect(res.status).toBe(201);
    ids.push(res.body?.data.table.id as string);
  }
  return ids;
}

type Staff = { membershipId: string; userId: string; client: TestClient };

async function staff(
  tenantId: string,
  role: MembershipRole,
  branchIds: string[] | 'all' = 'all',
): Promise<Staff> {
  const user = await createUser();
  const m = await addMember(tenantId, user.id, { role, allBranches: branchIds === 'all' });
  if (branchIds !== 'all') {
    for (const branchId of branchIds) {
      await db
        .insert(membershipBranches)
        .values({ membershipId: m.id, branchId, tenantId, createdAt: Date.now() });
    }
  }
  return { membershipId: m.id, userId: user.id, client: await signIn(user.email, user.password) };
}

/** An owner, one outlet with `tables` tables, and two waiters. */
async function setup(tables = 3) {
  const owner = await tenantWithMember();
  const { branchId, floorId } = await createOutlet(owner.client);
  const tableIds = await createTables(owner.client, branchId, floorId, tables);
  const asha = await staff(owner.tenant.id, 'waiter');
  const ravi = await staff(owner.tenant.id, 'waiter');
  return { ...owner, owner: owner.client, branchId, floorId, tableIds, asha, ravi };
}

const assign = (client: TestClient, tableId: string, body: Record<string, unknown>) =>
  client.put(`${T}/tables/${tableId}/assignment`, body);

async function activeRows(tenantId: string) {
  return db
    .select()
    .from(tableAssignments)
    .where(and(eq(tableAssignments.tenantId, tenantId), isNull(tableAssignments.releasedAt)))
    .all();
}

async function auditFor(tenantId: string, tableId: string) {
  const rows = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.entityId, tableId)))
    .all();
  return rows.filter((r) => r.action !== 'table.created').map((r) => r.action);
}

describe('assigning tables', () => {
  it('a manager assigns tables; one waiter can serve many', async () => {
    const { tenant, owner, branchId, tableIds, asha } = await setup();
    const res = await assign(owner, tableIds[0]!, {
      waiterMembershipId: asha.membershipId,
      note: '  Birthday party  ',
    });
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const a = res.body?.data.assignment;
    expect(a).toMatchObject({
      branchId,
      table: { id: tableIds[0], floorName: 'Main' },
      waiter: { membershipId: asha.membershipId, userId: asha.userId },
      note: 'Birthday party',
      handoverFromId: null,
      releasedAt: null,
      releaseReason: null,
    });
    expect(a.assignedBy.displayName).toBeTypeOf('string');
    await assign(owner, tableIds[1]!, { waiterMembershipId: asha.membershipId });

    const mine = await asha.client.get(`${T}/assignments/mine`);
    expect(mine.status).toBe(200);
    expect(mine.body?.data.assignments.map((x: { table: { id: string } }) => x.table.id)).toEqual(
      tableIds.slice(0, 2),
    );
    const branch = await asha.client.get(`${T}/branches/${branchId}/assignments`);
    expect(branch.body?.data.assignments).toHaveLength(2);
    expect(await auditFor(tenant.id, tableIds[0]!)).toEqual(['table.assigned']);
  });

  it('counter staff may assign (table.assign); kitchen staff and accountants may not', async () => {
    const { tenant, tableIds, asha } = await setup();
    const counter = await staff(tenant.id, 'counter');
    expect(
      (await assign(counter.client, tableIds[0]!, { waiterMembershipId: asha.membershipId }))
        .status,
    ).toBe(200);
    for (const role of ['kitchen_staff', 'accountant'] as const) {
      const other = await staff(tenant.id, role);
      expect(
        (await assign(other.client, tableIds[1]!, { waiterMembershipId: asha.membershipId }))
          .status,
      ).toBe(403);
    }
  });

  it('reassigning is a handover: history is kept, never overwritten', async () => {
    const { tenant, owner, tableIds, asha, ravi } = await setup();
    const first = await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    const second = await assign(owner, tableIds[0]!, {
      waiterMembershipId: ravi.membershipId,
      currentAssignmentId: first.body?.data.assignment.id,
    });
    expect(second.status).toBe(200);
    expect(second.body?.data.assignment).toMatchObject({
      waiter: { membershipId: ravi.membershipId },
      handoverFromId: first.body?.data.assignment.id,
    });

    const history = await owner.get(`${T}/tables/${tableIds[0]}/assignments`);
    expect(history.status).toBe(200);
    const [now, before] = history.body!.data.assignments;
    expect(now.id).toBe(second.body?.data.assignment.id);
    expect(before).toMatchObject({
      waiter: { membershipId: asha.membershipId },
      releaseReason: 'handover',
    });
    expect(before.releasedAt).toBeTypeOf('number');
    expect(before.releasedBy.userId).toBeTypeOf('string');
    expect(await activeRows(tenant.id)).toHaveLength(1);
    expect(await auditFor(tenant.id, tableIds[0]!)).toEqual([
      'table.assigned',
      'table.handed_over',
    ]);
  });

  it('assigning the same waiter again changes nothing', async () => {
    const { tenant, owner, tableIds, asha } = await setup();
    const first = await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    const again = await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    expect(again.body?.data.assignment.id).toBe(first.body?.data.assignment.id);
    expect(await auditFor(tenant.id, tableIds[0]!)).toEqual(['table.assigned']);
  });

  it('a stale currentAssignmentId is a conflict', async () => {
    const { owner, tableIds, asha, ravi } = await setup();
    const first = await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    const stale = await assign(owner, tableIds[0]!, {
      waiterMembershipId: ravi.membershipId,
      currentAssignmentId: null,
    });
    expect(stale.status).toBe(409);
    expect(stale.body?.error.details).toEqual({
      currentAssignmentId: first.body?.data.assignment.id,
    });
    const wrong = await assign(owner, tableIds[1]!, {
      waiterMembershipId: ravi.membershipId,
      currentAssignmentId: newId(),
    });
    expect(wrong.status).toBe(409);
  });

  it('only an active member who serves tables in this outlet can be given a table', async () => {
    const { tenant, owner, branchId, tableIds } = await setup();
    const other = await createOutlet(owner);
    const elsewhere = await staff(tenant.id, 'waiter', [other.branchId]);
    const here = await staff(tenant.id, 'waiter', [branchId]);
    const cook = await staff(tenant.id, 'kitchen_staff');
    const counter = await staff(tenant.id, 'counter');
    const disabled = await staff(tenant.id, 'waiter');
    await owner.post(`${T}/members/${disabled.membershipId}/disable`);
    const foreign = await tenantWithMember();

    for (const id of [
      elsewhere.membershipId,
      cook.membershipId,
      counter.membershipId,
      disabled.membershipId,
      foreign.membership.id,
      newId(),
    ]) {
      const res = await assign(owner, tableIds[0]!, { waiterMembershipId: id });
      expect(res.status).toBe(422);
      expect(res.body?.error.details.fields[0].path).toBe('waiterMembershipId');
    }
    expect(
      (await assign(owner, tableIds[0]!, { waiterMembershipId: here.membershipId })).status,
    ).toBe(200);
    // The owner can serve too (small restaurants).
    const ownerMembership = (
      await owner.get(`${T}/branches/${branchId}/waiters`)
    ).body?.data.waiters
      .map((w: { role: string }) => w.role)
      .includes('owner');
    expect(ownerMembership).toBe(true);
  });

  it('validates input', async () => {
    const { owner, tableIds, asha } = await setup();
    for (const body of [
      {},
      { waiterMembershipId: 'x' },
      { waiterMembershipId: asha.membershipId, note: 'x'.repeat(201) },
      { waiterMembershipId: asha.membershipId, tenantId: newId() },
    ]) {
      expect((await assign(owner, tableIds[0]!, body)).status).toBe(422);
    }
    expect((await assign(owner, 'nope', { waiterMembershipId: asha.membershipId })).status).toBe(
      404,
    );
  });

  it('an archived table cannot be assigned', async () => {
    const { owner, tableIds, asha } = await setup();
    await owner.post(`${T}/tables/${tableIds[0]}/archive`);
    expect(
      (await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId })).status,
    ).toBe(409);
  });

  it('concurrent assignments of a free table: exactly one wins', async () => {
    const { tenant, tableIds, asha, ravi } = await setup();
    const m1 = await staff(tenant.id, 'restaurant_manager');
    const m2 = await staff(tenant.id, 'branch_manager');
    const results = await Promise.all([
      assign(m1.client, tableIds[0]!, { waiterMembershipId: asha.membershipId }),
      assign(m2.client, tableIds[0]!, { waiterMembershipId: ravi.membershipId }),
      assign(m1.client, tableIds[0]!, { waiterMembershipId: ravi.membershipId }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 200).length).toBeGreaterThanOrEqual(1);
    expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
    expect(await activeRows(tenant.id)).toHaveLength(1);
  });

  it('concurrent handovers of one table leave exactly one active waiter', async () => {
    const { tenant, owner, tableIds, asha, ravi } = await setup();
    const meena = await staff(tenant.id, 'waiter');
    const first = await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    const current = first.body?.data.assignment.id;
    const results = await Promise.all(
      [ravi, meena].map((w) =>
        assign(owner, tableIds[0]!, {
          waiterMembershipId: w.membershipId,
          currentAssignmentId: current,
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await activeRows(tenant.id)).toHaveLength(1);
    const released = await db
      .select()
      .from(tableAssignments)
      .where(eq(tableAssignments.id, current))
      .get();
    expect(released?.releaseReason).toBe('handover');
  });
});

describe('waiters handing over their own tables', () => {
  it('a waiter hands their table to a colleague', async () => {
    const { tenant, owner, tableIds, asha, ravi } = await setup();
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    const res = await assign(asha.client, tableIds[0]!, {
      waiterMembershipId: ravi.membershipId,
      note: 'Going on break',
    });
    expect(res.status).toBe(200);
    expect(res.body?.data.assignment.waiter.membershipId).toBe(ravi.membershipId);
    expect((await ravi.client.get(`${T}/assignments/mine`)).body?.data.assignments).toHaveLength(1);
    expect((await asha.client.get(`${T}/assignments/mine`)).body?.data.assignments).toEqual([]);
    const entry = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'table.handed_over')))
      .get();
    expect(entry?.actorUserId).toBe(asha.userId);
  });

  it("a waiter cannot take another waiter's table, claim a free one, or unassign", async () => {
    const { owner, tableIds, asha, ravi } = await setup();
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    expect(
      (await assign(ravi.client, tableIds[0]!, { waiterMembershipId: ravi.membershipId })).status,
    ).toBe(403);
    expect(
      (await assign(ravi.client, tableIds[1]!, { waiterMembershipId: ravi.membershipId })).status,
    ).toBe(403);
    expect((await asha.client.delete(`${T}/tables/${tableIds[0]}/assignment`)).status).toBe(403);
    expect((await asha.client.get(`${T}/tables/${tableIds[0]}/assignments`)).status).toBe(403);
  });

  it('hands over all of a waiter’s tables at once (end of shift)', async () => {
    const { tenant, owner, branchId, tableIds, asha, ravi } = await setup(4);
    for (const id of tableIds.slice(0, 3)) {
      await assign(owner, id, { waiterMembershipId: asha.membershipId });
    }
    const res = await asha.client.post(`${T}/branches/${branchId}/handover`, {
      toMembershipId: ravi.membershipId,
      note: 'Shift change',
    });
    expect(res.status).toBe(200);
    expect(res.body?.data.assignments).toHaveLength(3);
    expect(
      res.body?.data.assignments.every(
        (a: { waiter: { membershipId: string }; note: string; handoverFromId: string }) =>
          a.waiter.membershipId === ravi.membershipId &&
          a.note === 'Shift change' &&
          a.handoverFromId,
      ),
    ).toBe(true);
    expect((await asha.client.get(`${T}/assignments/mine`)).body?.data.assignments).toEqual([]);
    expect(await activeRows(tenant.id)).toHaveLength(3);

    // Nothing left: an empty result, not an error.
    const again = await asha.client.post(`${T}/branches/${branchId}/handover`, {
      toMembershipId: ravi.membershipId,
    });
    expect(again.status).toBe(200);
    expect(again.body?.data.assignments).toEqual([]);
  });

  it('a manager moves chosen tables from one waiter to another', async () => {
    const { owner, branchId, tableIds, asha, ravi } = await setup(3);
    for (const id of tableIds) await assign(owner, id, { waiterMembershipId: asha.membershipId });
    const res = await owner.post(`${T}/branches/${branchId}/handover`, {
      fromMembershipId: asha.membershipId,
      toMembershipId: ravi.membershipId,
      tableIds: [tableIds[0], tableIds[2]],
    });
    expect(res.status).toBe(200);
    expect(
      res.body?.data.assignments.map((a: { table: { id: string } }) => a.table.id).sort(),
    ).toEqual([tableIds[0], tableIds[2]].sort());
    const mine = await asha.client.get(`${T}/assignments/mine`);
    expect(mine.body?.data.assignments.map((a: { table: { id: string } }) => a.table.id)).toEqual([
      tableIds[1],
    ]);
  });

  it('bulk handover rules', async () => {
    const { tenant, owner, branchId, tableIds, asha, ravi } = await setup(2);
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    const url = `${T}/branches/${branchId}/handover`;
    // A table the waiter does not serve: all or nothing.
    const mixed = await owner.post(url, {
      fromMembershipId: asha.membershipId,
      toMembershipId: ravi.membershipId,
      tableIds: [tableIds[0], tableIds[1]],
    });
    expect(mixed.status).toBe(409);
    expect(await activeRows(tenant.id)).toMatchObject([{ waiterMembershipId: asha.membershipId }]);
    // To oneself.
    expect((await asha.client.post(url, { toMembershipId: asha.membershipId })).status).toBe(422);
    // A waiter cannot move a colleague's tables.
    expect(
      (
        await ravi.client.post(url, {
          fromMembershipId: asha.membershipId,
          toMembershipId: ravi.membershipId,
        })
      ).status,
    ).toBe(403);
    // To someone who cannot serve here.
    const cook = await staff(tenant.id, 'kitchen_staff');
    const bad = await asha.client.post(url, { toMembershipId: cook.membershipId });
    expect(bad.status).toBe(422);
    expect(bad.body?.error.details.fields[0].path).toBe('toMembershipId');
    // Duplicates and too many.
    expect(
      (
        await owner.post(url, {
          fromMembershipId: asha.membershipId,
          toMembershipId: ravi.membershipId,
          tableIds: [tableIds[0], tableIds[0]],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await owner.post(url, {
          fromMembershipId: asha.membershipId,
          toMembershipId: ravi.membershipId,
          tableIds: Array.from({ length: 51 }, () => newId()),
        })
      ).status,
    ).toBe(422);
  });
});

describe('unassigning and history', () => {
  it('unassign is idempotent and checks the expected assignment', async () => {
    const { tenant, owner, tableIds, asha } = await setup();
    const first = await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    const id = first.body?.data.assignment.id as string;
    expect(
      (await owner.delete(`${T}/tables/${tableIds[0]}/assignment?currentAssignmentId=${newId()}`))
        .status,
    ).toBe(409);
    const res = await owner.delete(
      `${T}/tables/${tableIds[0]}/assignment?currentAssignmentId=${id}`,
    );
    expect(res.status).toBe(200);
    expect(res.body?.data.released).toMatchObject({ id, releaseReason: 'unassigned' });
    const again = await owner.delete(`${T}/tables/${tableIds[0]}/assignment`);
    expect(again.body?.data.released).toBeNull();
    expect(await activeRows(tenant.id)).toEqual([]);
    expect(await auditFor(tenant.id, tableIds[0]!)).toEqual(['table.assigned', 'table.unassigned']);
  });

  it('history pages newest first', async () => {
    const { owner, tableIds, asha, ravi } = await setup(1);
    for (const w of [asha, ravi, asha, ravi, asha]) {
      await assign(owner, tableIds[0]!, { waiterMembershipId: w.membershipId });
    }
    const page1 = await owner.get(`${T}/tables/${tableIds[0]}/assignments?limit=3`);
    expect(page1.body?.data.assignments).toHaveLength(3);
    expect(page1.body?.data.assignments[0].releasedAt).toBeNull();
    const cursor = page1.body?.meta.nextCursor as string;
    expect(cursor).toBeTypeOf('string');
    const page2 = await owner.get(
      `${T}/tables/${tableIds[0]}/assignments?limit=3&cursor=${cursor}`,
    );
    expect(page2.body?.data.assignments).toHaveLength(2);
    expect(page2.body?.meta.nextCursor).toBeNull();
  });
});

describe('the waiter picker', () => {
  it('lists members who can serve in the outlet, with their table counts', async () => {
    const { tenant, owner, branchId, tableIds, asha, ravi } = await setup();
    const other = await createOutlet(owner);
    await staff(tenant.id, 'waiter', [other.branchId]);
    await staff(tenant.id, 'kitchen_staff');
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    await assign(owner, tableIds[1]!, { waiterMembershipId: asha.membershipId });

    const res = await asha.client.get(`${T}/branches/${branchId}/waiters`);
    expect(res.status).toBe(200);
    const byId = new Map(
      res.body?.data.waiters.map((w: { membershipId: string }) => [w.membershipId, w]),
    );
    expect(byId.get(asha.membershipId)).toMatchObject({ role: 'waiter', activeTables: 2 });
    expect(byId.get(ravi.membershipId)).toMatchObject({ role: 'waiter', activeTables: 0 });
    // The owner, and nobody from another outlet or the kitchen.
    expect(res.body?.data.waiters).toHaveLength(3);

    const cook = await staff(tenant.id, 'kitchen_staff');
    expect((await cook.client.get(`${T}/branches/${branchId}/waiters`)).status).toBe(403);
  });
});

describe('releases that follow other changes', () => {
  it('disabling a waiter releases their tables', async () => {
    const { tenant, owner, tableIds, asha } = await setup();
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    await owner.post(`${T}/members/${asha.membershipId}/disable`);
    expect(await activeRows(tenant.id)).toEqual([]);
    const row = await db.select().from(tableAssignments).get();
    expect(row).toBeDefined();
    const mine = await db
      .select()
      .from(tableAssignments)
      .where(eq(tableAssignments.waiterMembershipId, asha.membershipId))
      .get();
    expect(mine?.releaseReason).toBe('staff_changed');
  });

  it('losing access to the outlet, or a role that does not serve, releases tables', async () => {
    const { tenant, owner, branchId, tableIds, asha, ravi } = await setup();
    const other = await createOutlet(owner);
    const [otherTable] = await createTables(owner, other.branchId, other.floorId, 1);
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    await assign(owner, otherTable!, { waiterMembershipId: asha.membershipId });

    // Limit Asha to the other outlet: only the first outlet's table is released.
    const scoped = await owner.patch(`${T}/members/${asha.membershipId}`, {
      allBranches: false,
      branchIds: [other.branchId],
    });
    expect(scoped.status).toBe(200);
    expect((await activeRows(tenant.id)).map((r) => r.tableId)).toEqual([otherTable]);

    // A role change that keeps serving keeps the table; one that does not, releases it.
    await assign(owner, tableIds[1]!, { waiterMembershipId: ravi.membershipId });
    await owner.patch(`${T}/members/${ravi.membershipId}`, { role: 'counter' });
    const left = await activeRows(tenant.id);
    expect(left.map((r) => r.tableId)).toEqual([otherTable]);
    expect(branchId).toBeTruthy();
  });

  it('archiving a table or its outlet releases the waiter; restoring does not bring them back', async () => {
    const { tenant, owner, branchId, tableIds, asha } = await setup();
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    await assign(owner, tableIds[1]!, { waiterMembershipId: asha.membershipId });
    await owner.post(`${T}/tables/${tableIds[0]}/archive`);
    expect((await activeRows(tenant.id)).map((r) => r.tableId)).toEqual([tableIds[1]]);
    await owner.post(`${T}/tables/${tableIds[0]}/restore`);
    expect(await activeRows(tenant.id)).toHaveLength(1);

    await owner.post(`${T}/branches/${branchId}/archive`);
    expect(await activeRows(tenant.id)).toEqual([]);
    const reasons = await db
      .select()
      .from(tableAssignments)
      .where(eq(tableAssignments.tenantId, tenant.id))
      .all();
    expect(reasons.map((r) => r.releaseReason)).toEqual(['table_archived', 'table_archived']);
  });
});

describe('isolation, scope and subscription', () => {
  it('another restaurant cannot see or change assignments', async () => {
    const { owner, branchId, tableIds, asha } = await setup();
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    const b = await tenantWithMember();
    const bWaiter = await staff(b.tenant.id, 'waiter');
    expect((await b.client.get(`${T}/branches/${branchId}/assignments`)).status).toBe(404);
    expect((await b.client.get(`${T}/branches/${branchId}/waiters`)).status).toBe(404);
    expect((await b.client.get(`${T}/tables/${tableIds[0]}/assignments`)).status).toBe(404);
    expect(
      (await assign(b.client, tableIds[0]!, { waiterMembershipId: bWaiter.membershipId })).status,
    ).toBe(404);
    expect((await b.client.delete(`${T}/tables/${tableIds[0]}/assignment`)).status).toBe(404);
    expect(
      (
        await b.client.post(`${T}/branches/${branchId}/handover`, {
          fromMembershipId: asha.membershipId,
          toMembershipId: bWaiter.membershipId,
        })
      ).status,
    ).toBe(404);
    expect((await b.client.get(`${T}/assignments/mine`)).body?.data.assignments).toEqual([]);
  });

  it('a branch manager works only in their outlets', async () => {
    const { tenant, owner, branchId, tableIds, asha } = await setup();
    const other = await createOutlet(owner);
    const [otherTable] = await createTables(owner, other.branchId, other.floorId, 1);
    const bm = await staff(tenant.id, 'branch_manager', [branchId]);
    expect(
      (await assign(bm.client, tableIds[0]!, { waiterMembershipId: asha.membershipId })).status,
    ).toBe(200);
    expect(
      (await assign(bm.client, otherTable!, { waiterMembershipId: asha.membershipId })).status,
    ).toBe(404);
    expect((await bm.client.get(`${T}/assignments/mine?branchId=${other.branchId}`)).status).toBe(
      404,
    );
  });

  it('an expired subscription blocks changes but not reading', async () => {
    const { tenant, owner, branchId, tableIds, asha } = await setup();
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    await setSubscription(tenant.id, { currentPeriodEnd: 1, trialEndsAt: null });
    expect(
      (await assign(owner, tableIds[1]!, { waiterMembershipId: asha.membershipId })).status,
    ).toBe(402);
    expect((await owner.get(`${T}/branches/${branchId}/assignments`)).status).toBe(200);
  });
});

describe('database rules', () => {
  it('one active assignment per table; history rows are allowed', async () => {
    const { tenant, owner, branchId, tableIds, asha, ravi } = await setup();
    await assign(owner, tableIds[0]!, { waiterMembershipId: asha.membershipId });
    const row = {
      id: newId(),
      tenantId: tenant.id,
      branchId,
      tableId: tableIds[0]!,
      waiterMembershipId: ravi.membershipId,
      assignedAt: Date.now(),
    };
    await expect(db.insert(tableAssignments).values(row)).rejects.toSatisfy(
      (e) => constraintViolation(e)?.kind === 'unique',
    );
    await db
      .insert(tableAssignments)
      .values({ ...row, releasedAt: Date.now() + 1, releaseReason: 'unassigned' });
  });

  it('refuses a waiter or table of another restaurant, and inconsistent release fields', async () => {
    const a = await setup();
    const b = await setup();
    const base = {
      tenantId: a.tenant.id,
      branchId: a.branchId,
      tableId: a.tableIds[0]!,
      waiterMembershipId: a.asha.membershipId,
      assignedAt: Date.now(),
    };
    await expect(
      db
        .insert(tableAssignments)
        .values({ ...base, id: newId(), waiterMembershipId: b.asha.membershipId }),
    ).rejects.toSatisfy((e) => constraintViolation(e)?.kind === 'foreign_key');
    await expect(
      db.insert(tableAssignments).values({ ...base, id: newId(), tableId: b.tableIds[0]! }),
    ).rejects.toSatisfy((e) => constraintViolation(e)?.kind === 'foreign_key');
    for (const bad of [
      { releasedAt: Date.now() },
      { releaseReason: 'handover' as const },
      { releasedAt: 1, releaseReason: 'handover' as const },
      { releasedAt: Date.now() + 5, releaseReason: 'lunch' as 'handover' },
    ]) {
      await expect(
        db.insert(tableAssignments).values({ ...base, id: newId(), ...bad }),
      ).rejects.toSatisfy((e) => constraintViolation(e)?.kind === 'check');
    }
  });
});
