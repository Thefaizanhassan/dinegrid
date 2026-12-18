import { env } from 'cloudflare:workers';
import type {
  AssignableWaiterDto,
  DutyChangeDto,
  OrderDto,
  StaffNotificationDto,
} from '@dinegrid/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import {
  diningSessions,
  diningTables,
  staffNotifications,
  tableAssignments,
} from '../../db/schema';
import type { TestClient } from '../../../test/helpers/http';
import { G, guest, key, place, sampleOrder, setup, staff, T } from '../../../test/helpers/orders';
import { tenantWithMember } from '../../../test/helpers/tenants';

/** D-210: duty, automatic fair assignment and staff notifications. */

const db = createDb(env.DB);
const dutyPath = (branchId: string) => `${T}/branches/${branchId}/duty`;
const N = `${T}/notifications`;

async function tables(branchId: string) {
  const rows = await db
    .select({ id: diningTables.id, code: diningTables.code })
    .from(diningTables)
    .where(eq(diningTables.branchId, branchId))
    .all();
  const byCode = new Map(rows.map((r) => [r.code, r.id]));
  return { t1: byCode.get('T1') as string, t2: byCode.get('T2') as string };
}

async function duty(client: TestClient, branchId: string, body: Record<string, unknown>) {
  const res = await client.put(dutyPath(branchId), body);
  return { status: res.status, duty: res.body?.data?.duty as DutyChangeDto };
}

async function waiterOf(tableId: string) {
  const row = await db
    .select()
    .from(tableAssignments)
    .where(and(eq(tableAssignments.tableId, tableId), isNull(tableAssignments.releasedAt)))
    .get();
  return row ?? null;
}

async function inbox(client: TestClient, query = '') {
  const res = await client.get(`${N}${query}`);
  expect(res.status).toBe(200);
  return {
    notifications: res.body?.data.notifications as StaffNotificationDto[],
    unread: res.body?.data.unread as number,
  };
}

async function waiters(client: TestClient, branchId: string) {
  const res = await client.get(`${T}/branches/${branchId}/waiters`);
  expect(res.status).toBe(200);
  return res.body?.data.waiters as AssignableWaiterDto[];
}

/** An outlet (T1, T2), two waiters, a counter and a cook, all working there. */
async function crew() {
  const ctx = await setup();
  const t = await tables(ctx.branchId);
  const asha = await staff(ctx.tenant.id, 'waiter', [ctx.branchId]);
  const ravi = await staff(ctx.tenant.id, 'waiter', [ctx.branchId]);
  const counter = await staff(ctx.tenant.id, 'counter', [ctx.branchId]);
  const cook = await staff(ctx.tenant.id, 'kitchen_staff', [ctx.branchId]);
  return { ...ctx, t, asha, ravi, counter, cook };
}

describe('duty', () => {
  it('waiters set their own; table.assign sets anyone’s; others may not', async () => {
    const { branchId, asha, ravi, counter, cook, owner } = await crew();
    expect(await duty(asha.client, branchId, { onDuty: true })).toMatchObject({
      status: 200,
      duty: { membershipId: asha.membershipId, onDuty: true, tablesMoved: 0 },
    });
    // Idempotent.
    expect((await duty(asha.client, branchId, { onDuty: true })).status).toBe(200);
    // A waiter cannot change someone else's duty; the counter can.
    expect(
      (await duty(asha.client, branchId, { onDuty: true, membershipId: ravi.membershipId })).status,
    ).toBe(403);
    expect(
      (await duty(counter.client, branchId, { onDuty: true, membershipId: ravi.membershipId }))
        .status,
    ).toBe(200);
    // Members who do not serve tables cannot go on duty; the kitchen cannot set duty at all.
    expect((await duty(counter.client, branchId, { onDuty: true })).status).toBe(422);
    expect((await duty(cook.client, branchId, { onDuty: true })).status).toBe(403);

    const list = await waiters(owner, branchId);
    const byId = new Map(list.map((w) => [w.membershipId, w]));
    expect(byId.get(asha.membershipId)?.onDuty).toBe(true);
    expect(byId.get(ravi.membershipId)?.onDuty).toBe(true);
    // The owner serves too (all permissions) but is not on duty.
    expect(list.filter((w) => w.onDuty)).toHaveLength(2);
  });

  it('an outlet the member does not work in answers 404; another restaurant’s too', async () => {
    const { branchId, asha } = await crew();
    const other = await tenantWithMember();
    const res = await other.client.put(dutyPath(branchId), { onDuty: true });
    expect(res.status).toBe(404);
    const elsewhere = await setup();
    expect((await duty(asha.client, elsewhere.branchId, { onDuty: true })).status).toBe(404);
  });
});

describe('automatic assignment', () => {
  it('no one on duty: the table waits and managers are told once per sitting', async () => {
    const { tokens, t, owner, counter, asha, branchId } = await crew();
    await guest(tokens[0], 'Meera');
    await guest(tokens[0], 'Kabir');
    expect(await waiterOf(t.t1)).toBeNull();
    const seen = await inbox(counter.client);
    expect(seen.notifications.filter((n) => n.kind === 'table.unstaffed')).toHaveLength(1);
    expect(seen.notifications[0]).toMatchObject({ tableCode: 'T1', readAt: null, branchId });
    expect((await inbox(owner)).notifications.map((n) => n.kind)).toContain('table.unstaffed');
    // Waiters do not assign tables, so they are not told.
    expect((await inbox(asha.client)).notifications).toHaveLength(0);

    // A waiter coming on duty picks up the waiting table, and is told.
    const on = await duty(asha.client, branchId, { onDuty: true });
    expect(on.duty).toMatchObject({ tablesMoved: 1, tablesReleased: 0 });
    expect(await waiterOf(t.t1)).toMatchObject({
      waiterMembershipId: asha.membershipId,
      assignedByUserId: null,
    });
    const mine = await inbox(asha.client);
    expect(mine.notifications).toMatchObject([{ kind: 'table.assigned', tableCode: 'T1' }]);

    // The sitting ends; the next one is shared out afresh. Asha, alone on duty, gets T1 again
    // and is not told twice about a table she already had.
    const first = await waiterOf(t.t1);
    const sitting = await db
      .select({ id: diningSessions.id })
      .from(diningSessions)
      .where(and(eq(diningSessions.tableId, t.t1), eq(diningSessions.status, 'open')))
      .get();
    expect((await owner.post(`${T}/dining-sessions/${sitting?.id}/close`, {})).status).toBe(200);
    await guest(tokens[0]);
    const next = await waiterOf(t.t1);
    expect(next?.id).not.toBe(first?.id);
    expect(next?.waiterMembershipId).toBe(asha.membershipId);
    expect((await inbox(asha.client)).notifications).toHaveLength(1);
  });

  it('shares tables fairly among waiters on duty and skips those off duty', async () => {
    const { tokens, t, asha, ravi, branchId, owner } = await crew();
    await duty(asha.client, branchId, { onDuty: true });
    await duty(ravi.client, branchId, { onDuty: true });
    await guest(tokens[0]);
    await guest(tokens[1]);
    const one = await waiterOf(t.t1);
    const two = await waiterOf(t.t2);
    expect(new Set([one?.waiterMembershipId, two?.waiterMembershipId])).toEqual(
      new Set([asha.membershipId, ravi.membershipId]),
    );
    const list = await waiters(owner, branchId);
    for (const w of list.filter((x) => x.onDuty)) {
      expect(w).toMatchObject({ activeTables: 1, busyTables: 1 });
    }

    // Ravi goes off duty: his seated table moves to Asha.
    const ravisTable = one?.waiterMembershipId === ravi.membershipId ? t.t1 : t.t2;
    const off = await duty(ravi.client, branchId, { onDuty: false });
    expect(off.duty).toMatchObject({ tablesMoved: 1, tablesReleased: 0 });
    expect(await waiterOf(ravisTable)).toMatchObject({ waiterMembershipId: asha.membershipId });
    // Asha goes off duty too: nobody left, so her tables are released.
    const last = await duty(asha.client, branchId, { onDuty: false });
    expect(last.duty).toMatchObject({ tablesMoved: 0, tablesReleased: 2 });
    expect(await waiterOf(t.t1)).toBeNull();
    expect(await waiterOf(t.t2)).toBeNull();
  });

  it('going off duty hands over only tables with guests; empty ones are released', async () => {
    const { tokens, t, asha, ravi, branchId, owner } = await crew();
    await duty(ravi.client, branchId, { onDuty: true });
    await guest(tokens[0]);
    expect(await waiterOf(t.t1)).toMatchObject({ waiterMembershipId: ravi.membershipId });
    // T2 has no guests; a manager gives it to Ravi anyway.
    await owner.put(`${T}/tables/${t.t2}/assignment`, { waiterMembershipId: ravi.membershipId });
    await duty(asha.client, branchId, { onDuty: true });

    const off = await duty(ravi.client, branchId, { onDuty: false });
    expect(off.duty).toMatchObject({ tablesMoved: 1, tablesReleased: 1 });
    expect(await waiterOf(t.t1)).toMatchObject({ waiterMembershipId: asha.membershipId });
    expect(await waiterOf(t.t2)).toBeNull();
  });

  it('keeps tables assigned by hand, and does nothing when the outlet turns it off', async () => {
    const { tokens, t, asha, ravi, branchId, owner } = await crew();
    await duty(ravi.client, branchId, { onDuty: true });
    // A manager gives T1 to Asha (off duty): guests arriving keep her.
    await owner.put(`${T}/tables/${t.t1}/assignment`, { waiterMembershipId: asha.membershipId });
    await guest(tokens[0]);
    expect(await waiterOf(t.t1)).toMatchObject({ waiterMembershipId: asha.membershipId });

    const off = await owner.put(`${T}/branches/${branchId}/settings`, {
      autoAssignWaiters: false,
    });
    expect(off.body?.data.settings).toMatchObject({ autoAssignWaiters: false });
    await guest(tokens[1]);
    expect(await waiterOf(t.t2)).toBeNull();
    const unstaffed = await db
      .select()
      .from(staffNotifications)
      .where(eq(staffNotifications.kind, 'table.unstaffed'))
      .all();
    expect(unstaffed.filter((n) => n.branchId === branchId)).toHaveLength(0);
  });

  it('guests sitting down at once never give a table two waiters', async () => {
    const { tokens, t, asha, ravi, branchId } = await crew();
    await duty(asha.client, branchId, { onDuty: true });
    await duty(ravi.client, branchId, { onDuty: true });
    await Promise.all([guest(tokens[0]), guest(tokens[0]), guest(tokens[1]), guest(tokens[1])]);
    for (const tableId of [t.t1, t.t2]) {
      const active = await db
        .select()
        .from(tableAssignments)
        .where(and(eq(tableAssignments.tableId, tableId), isNull(tableAssignments.releasedAt)))
        .all();
      expect(active).toHaveLength(1);
    }
    expect((await waiterOf(t.t1))?.waiterMembershipId).not.toBe(
      (await waiterOf(t.t2))?.waiterMembershipId,
    );
  });

  it('a waiter who takes an order at an empty table gets it when on duty', async () => {
    const { t, asha, ravi, branchId, menu } = await crew();
    await duty(asha.client, branchId, { onDuty: true });
    await duty(ravi.client, branchId, { onDuty: true });
    const res = await ravi.client.request('POST', `${T}/tables/${t.t2}/orders`, sampleOrder(menu), {
      'idempotency-key': key(),
    });
    expect(res.body?.error ?? null).toBeNull();
    expect(res.status).toBe(201);
    expect(await waiterOf(t.t2)).toMatchObject({ waiterMembershipId: ravi.membershipId });
  });
});

describe('staff notifications (fan-out, read state, preferences)', () => {
  it('targets the waiter, broadcasts when set, dedupes, and tracks read state', async () => {
    const { tokens, asha, ravi, counter, branchId, owner, menu } = await crew();
    await duty(asha.client, branchId, { onDuty: true });
    const phone = await guest(tokens[0], 'Meera');
    // Asha has T1 now (the only one on duty).
    const order = (await place(phone, sampleOrder(menu))).body?.data.order as OrderDto;
    const a = await inbox(asha.client, '?unread=1');
    expect(a.notifications.map((n) => n.kind)).toEqual(['order.new', 'table.assigned']);
    expect(a.notifications[0]).toMatchObject({
      tableCode: 'T1',
      orderNumber: order.number,
      entity: { type: 'order', id: order.id },
    });
    // Targeted: the counter and Ravi hear nothing about T1's order.
    expect((await inbox(counter.client)).notifications).toHaveLength(0);
    expect((await inbox(ravi.client)).notifications).toHaveLength(0);

    // The outlet tells everyone: the counter and Ravi hear the next call; Asha hears it once.
    await owner.put(`${T}/branches/${branchId}/settings`, { staffAlerts: 'everyone' });
    expect((await phone.post(`${G}/assistance`, { kind: 'bill' })).status).toBe(201);
    expect((await phone.post(`${G}/assistance`, { kind: 'bill' })).status).toBe(200);
    for (const who of [asha, ravi, counter]) {
      const got = (await inbox(who.client)).notifications.filter(
        (n) => n.kind === 'assistance.requested',
      );
      expect(got).toMatchObject([{ requestKind: 'bill', tableCode: 'T1' }]);
    }

    // Read state: one by id, then all; someone else's ids change nothing.
    const before = await inbox(asha.client);
    expect(before.unread).toBe(3);
    const first = before.notifications[0] as StaffNotificationDto;
    const byOther = await ravi.client.post(`${N}/read`, { ids: [first.id] });
    expect(byOther.status).toBe(200);
    expect((await inbox(asha.client)).unread).toBe(3);
    const one = await asha.client.post(`${N}/read`, { ids: [first.id] });
    expect(one.body?.data).toEqual({ unread: 2 });
    const after = await inbox(asha.client);
    expect(after.notifications.find((n) => n.id === first.id)?.readAt).not.toBeNull();
    expect((await asha.client.post(`${N}/read`, { all: true })).body?.data).toEqual({ unread: 0 });
    expect((await inbox(asha.client, '?unread=1')).notifications).toHaveLength(0);
    // Validation.
    expect((await asha.client.post(`${N}/read`, { ids: [] })).status).toBe(422);
    expect((await asha.client.post(`${N}/read`, { all: false })).status).toBe(422);
  });

  it('dishes ready reach floor staff, not the kitchen that made them', async () => {
    const { tokens, asha, cook, branchId, owner, menu } = await crew();
    await owner.post(`${T}/branches/${branchId}/stations`, { name: 'Tandoor' });
    await duty(asha.client, branchId, { onDuty: true });
    const phone = await guest(tokens[0]);
    const placed = (await place(phone, sampleOrder(menu))).body?.data.order as OrderDto;
    const confirmed = (await owner.post(`${T}/orders/${placed.id}/confirm`)).body?.data
      .order as OrderDto;
    const ids = confirmed.lines.map((l) => l.id);
    const move = (from: string, to: string) =>
      cook.client.post(`${T}/kitchen/items/move`, { itemIds: ids, from, to });
    expect((await move('queued', 'preparing')).status).toBe(200);
    expect((await move('preparing', 'ready')).status).toBe(200);
    const ready = (await inbox(asha.client)).notifications.filter((n) => n.kind === 'order.ready');
    expect(ready).toMatchObject([{ orderNumber: placed.number, tableCode: 'T1' }]);
    expect((await inbox(cook.client)).notifications).toHaveLength(0);
  });

  it('members mute kinds their role receives, and only those', async () => {
    const { tokens, asha, cook, branchId, menu } = await crew();
    await duty(asha.client, branchId, { onDuty: true });
    const prefs = await asha.client.get(`${N}/preferences`);
    expect(prefs.body?.data.preferences).toEqual({
      available: ['order.new', 'assistance.requested', 'order.ready', 'table.assigned'],
      muted: [],
    });
    const saved = await asha.client.put(`${N}/preferences`, {
      muted: ['order.new', 'order.new'],
    });
    expect(saved.body?.data.preferences.muted).toEqual(['order.new']);
    const phone = await guest(tokens[0]);
    await place(phone, sampleOrder(menu));
    expect((await inbox(asha.client)).notifications.map((n) => n.kind)).toEqual(['table.assigned']);
    // The kitchen receives none of these, so it cannot mute them.
    expect((await cook.client.put(`${N}/preferences`, { muted: ['order.new'] })).status).toBe(422);
    expect((await cook.client.get(`${N}/preferences`)).body?.data.preferences.available).toEqual(
      [],
    );
  });

  it('a member sees only their own, in outlets they work in', async () => {
    const { tokens, counter, branchId } = await crew();
    await guest(tokens[0]);
    expect((await inbox(counter.client)).unread).toBe(1);
    const stranger = await tenantWithMember();
    expect((await inbox(stranger.client)).notifications).toHaveLength(0);
    expect((await stranger.client.get(`${N}?branchId=${branchId}`)).status).toBe(404);
    expect((await inbox(counter.client, `?branchId=${branchId}`)).unread).toBe(1);
  });
});
