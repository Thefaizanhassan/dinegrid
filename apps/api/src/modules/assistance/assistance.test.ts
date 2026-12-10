import { env } from 'cloudflare:workers';
import type {
  AssistanceRequestDto,
  GuestAssistanceDto,
  OrderDto,
  WaiterViewDto,
} from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import { assistanceRequests, diningTables, outboxEvents } from '../../db/schema';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { events, open, received, settle, types, until } from '../../../test/helpers/live';
import {
  G,
  guest,
  key,
  outlet,
  place,
  sampleOrder,
  setup,
  staff,
  T,
} from '../../../test/helpers/orders';
import { tenantWithMember } from '../../../test/helpers/tenants';

/** Task 3.4: guests call a waiter or ask for the bill; the waiter's screen. */

const db = createDb(env.DB);
const R = '/api/v1/realtime';
const ASK = `${G}/assistance`;
const listPath = (branchId: string) => `${T}/branches/${branchId}/assistance`;
const waiterPath = (branchId: string) => `${T}/branches/${branchId}/waiter`;

async function tableIds(branchId: string) {
  const rows = await db
    .select({ id: diningTables.id, code: diningTables.code })
    .from(diningTables)
    .where(eq(diningTables.branchId, branchId))
    .all();
  const byCode = new Map(rows.map((r) => [r.code, r.id]));
  return { t1: byCode.get('T1') as string, t2: byCode.get('T2') as string };
}

async function ask(phone: TestClient, kind: 'call_waiter' | 'bill') {
  const res = await phone.post(ASK, { kind });
  return { status: res.status, request: res.body?.data.request as GuestAssistanceDto };
}

async function list(client: TestClient, branchId: string) {
  const res = await client.get(listPath(branchId));
  expect(res.status).toBe(200);
  return res.body?.data.requests as AssistanceRequestDto[];
}

/** An outlet with two waiters; T1 is the first waiter's, T2 has no waiter. */
async function floorSetup() {
  const ctx = await setup();
  const tables = await tableIds(ctx.branchId);
  const anil = await staff(ctx.tenant.id, 'waiter', [ctx.branchId]);
  const bela = await staff(ctx.tenant.id, 'waiter', [ctx.branchId]);
  const assign = await ctx.owner.put(`${T}/tables/${tables.t1}/assignment`, {
    waiterMembershipId: anil.membershipId,
  });
  expect(assign.status).toBe(200);
  return { ...ctx, tables, anil, bela };
}

describe('guests ask for help', () => {
  it('one open request of each kind per table, whoever asks and however often', async () => {
    const { tokens, branchId, tables } = await setup().then(async (c) => ({
      ...c,
      tables: await tableIds(c.branchId),
    }));
    const meera = await guest(tokens[0], 'Meera');
    const friend = await guest(tokens[0]);

    const first = await ask(meera, 'call_waiter');
    expect(first.status).toBe(201);
    expect(first.request).toMatchObject({ kind: 'call_waiter', status: 'open', isYours: true });
    // Tapping again, or another phone at the table asking, returns the same request.
    const again = await ask(meera, 'call_waiter');
    expect(again).toMatchObject({ status: 200, request: { id: first.request.id } });
    const fromFriend = await ask(friend, 'call_waiter');
    expect(fromFriend).toMatchObject({ status: 200, request: { id: first.request.id } });
    expect(fromFriend.request.isYours).toBe(false);
    // Phones asking at the same moment make one request.
    const together = await Promise.all([ask(meera, 'bill'), ask(friend, 'bill')]);
    expect(new Set(together.map((r) => r.request.id)).size).toBe(1);
    expect(together.map((r) => r.status).sort()).toEqual([200, 201]);

    const res = await friend.get(ASK);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const seen = res.body?.data.requests as GuestAssistanceDto[];
    expect(seen.map((r) => r.kind)).toEqual(['call_waiter', 'bill']);
    const rows = await db
      .select()
      .from(assistanceRequests)
      .where(eq(assistanceRequests.tableId, tables.t1))
      .all();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.branchId === branchId)).toBe(true);

    // Events: the request for the waiter (none here: the outlet), and each new request for the
    // floor view of every staff screen.
    const events = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.branchId, branchId))
      .all();
    const call = events.find((e) => e.entityId === first.request.id);
    expect(call).toMatchObject({ type: 'assistance.requested', entityType: 'assistance_request' });
    expect(call?.data).toMatchObject({ tableCode: 'T1', kind: 'call_waiter', audience: null });
    expect(call?.diningSessionId).not.toBeNull();
    expect(events.filter((e) => e.type === 'table.updated')).toHaveLength(2);
  });

  it('needs a guest at an open table and a known kind', async () => {
    const { tokens } = await setup();
    const stranger = testClient();
    expect((await stranger.post(ASK, { kind: 'call_waiter' })).status).toBe(401);
    expect((await stranger.get(ASK)).status).toBe(401);
    const phone = await guest(tokens[0]);
    expect((await phone.post(ASK, { kind: 'dance' })).status).toBe(422);
    expect((await phone.post(ASK, { kind: 'bill', extra: 1 })).status).toBe(422);
    expect((await phone.post(`${ASK}/not-an-id/cancel`)).status).toBe(404);
  });
});

describe('who a request reaches', () => {
  it('the table’s waiter only, or the whole outlet when the table has none', async () => {
    const { owner, tenant, tokens, branchId, anil, bela } = await floorSetup();
    const manager = await staff(tenant.id, 'branch_manager', [branchId]);
    const cook = await staff(tenant.id, 'kitchen_staff', [branchId]);
    const atT1 = await guest(tokens[0], 'Meera');
    const atT2 = await guest(tokens[1], 'Ravi');
    const t1 = (await ask(atT1, 'call_waiter')).request;
    const t2 = (await ask(atT2, 'bill')).request;

    expect((await list(anil.client, branchId)).map((r) => r.id)).toEqual([t1.id, t2.id]);
    const anilsT1 = (await list(anil.client, branchId))[0];
    expect(anilsT1).toMatchObject({
      table: { code: 'T1' },
      guest: { guestNumber: 1, displayName: 'Meera' },
      waiter: { membershipId: anil.membershipId },
    });
    expect((await list(bela.client, branchId)).map((r) => r.id)).toEqual([t2.id]);
    expect((await list(manager.client, branchId)).map((r) => r.id)).toEqual([t2.id]);
    expect((await list(owner, branchId)).map((r) => r.id)).toEqual([t2.id]);
    // Not your table: as if it did not exist.
    expect((await bela.client.post(`${T}/assistance/${t1.id}/acknowledge`)).status).toBe(404);
    expect((await manager.client.post(`${T}/assistance/${t1.id}/resolve`)).status).toBe(404);
    // Kitchen staff do not answer guests; other outlets and strangers see nothing.
    expect((await cook.client.get(listPath(branchId))).status).toBe(403);
    expect((await cook.client.post(`${T}/assistance/${t2.id}/acknowledge`)).status).toBe(403);
    const elsewhere = await outlet(owner);
    const otherWaiter = await staff(tenant.id, 'waiter', [elsewhere.branchId]);
    expect((await otherWaiter.client.get(listPath(branchId))).status).toBe(404);
    expect((await otherWaiter.client.post(`${T}/assistance/${t2.id}/resolve`)).status).toBe(404);
    const stranger = await tenantWithMember();
    expect((await stranger.client.post(`${T}/assistance/${t2.id}/resolve`)).status).toBe(404);
    expect((await stranger.client.get(listPath(branchId))).status).toBe(404);
  });

  it('live: the waiter hears their table’s call, everyone hears a table without a waiter', async () => {
    const { owner, tokens, branchId, anil, bela } = await floorSetup();
    const anilLive = await open(anil.client, `${R}/branches/${branchId}`);
    const belaLive = await open(bela.client, `${R}/branches/${branchId}`);
    const ownerLive = await open(owner, `${R}/branches/${branchId}`);
    const atT1 = await guest(tokens[0]);
    const phoneLive = await open(atT1, `${R}/guest`);

    await ask(atT1, 'call_waiter');
    const heard = await received(anilLive, 'assistance.requested');
    expect(heard?.data).toEqual({ tableCode: 'T1', kind: 'call_waiter', status: 'open' });
    expect((await received(phoneLive, 'assistance.requested'))?.data).toBeUndefined();
    await settle();
    expect(types(belaLive)).not.toContain('assistance.requested');
    expect(types(ownerLive)).not.toContain('assistance.requested');

    const atT2 = await guest(tokens[1]);
    await ask(atT2, 'bill');
    for (const live of [anilLive, belaLive, ownerLive]) {
      const atTable = (type: string) =>
        events(live).find((e) => e.type === type && e.data?.tableCode === 'T2');
      await until(() => atTable('assistance.requested') !== undefined, 'the T2 request');
      expect(atTable('assistance.requested')?.data).toMatchObject({ kind: 'bill' });
      // Every floor screen learns the bill was asked for.
      await until(() => atTable('table.updated') !== undefined, 'the T2 table');
    }
  });

  it('follows the table when it is handed over', async () => {
    const { tokens, branchId, tables, anil, bela } = await floorSetup();
    const request = (await ask(await guest(tokens[0]), 'call_waiter')).request;
    const handover = await anil.client.post(`${T}/branches/${branchId}/handover`, {
      toMembershipId: bela.membershipId,
      tableIds: [tables.t1],
    });
    expect(handover.status).toBe(200);
    expect(await list(anil.client, branchId)).toEqual([]);
    expect((await list(bela.client, branchId)).map((r) => r.id)).toEqual([request.id]);
    expect((await anil.client.post(`${T}/assistance/${request.id}/acknowledge`)).status).toBe(404);
    expect((await bela.client.post(`${T}/assistance/${request.id}/acknowledge`)).status).toBe(200);
  });
});

describe('answering', () => {
  it('on my way, then done; each step once, even when two answer together', async () => {
    const { tokens, branchId, anil, user, owner } = await floorSetup();
    const phone = await guest(tokens[0]);
    const call = (await ask(phone, 'call_waiter')).request;

    const ack = await anil.client.post(`${T}/assistance/${call.id}/acknowledge`);
    expect(ack.status).toBe(200);
    expect(ack.body?.data.request).toMatchObject({
      status: 'acknowledged',
      acknowledgedBy: { userId: anil.userId },
      version: 2,
    });
    expect((await phone.get(ASK)).body?.data.requests[0]).toMatchObject({
      status: 'acknowledged',
    });
    const again = await anil.client.post(`${T}/assistance/${call.id}/acknowledge`);
    expect(again.status).toBe(409);
    const both = await Promise.all([
      anil.client.post(`${T}/assistance/${call.id}/resolve`),
      anil.client.post(`${T}/assistance/${call.id}/resolve`),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await phone.get(ASK)).body?.data.requests).toEqual([]);
    expect(await list(anil.client, branchId)).toEqual([]);

    // Answered: the guest may call again, which is a new request.
    const next = await ask(phone, 'call_waiter');
    expect(next.status).toBe(201);
    expect(next.request.id).not.toBe(call.id);

    // A table without a waiter: anyone who answers requests, e.g. the owner.
    const atT2 = await guest(tokens[1]);
    const bill = (await ask(atT2, 'bill')).request;
    const done = await owner.post(`${T}/assistance/${bill.id}/resolve`);
    expect(done.status).toBe(200);
    expect(done.body?.data.request).toMatchObject({ status: 'resolved', acknowledgedBy: null });
    const row = await db
      .select()
      .from(assistanceRequests)
      .where(eq(assistanceRequests.id, bill.id))
      .get();
    expect(row).toMatchObject({ closedByUserId: user.id, status: 'resolved' });
    expect((await owner.post(`${T}/assistance/not-an-id/resolve`)).status).toBe(404);
  });

  it('guests take a request back; a closed table ends its requests', async () => {
    const { tokens, branchId, owner, tables } = await floorSetup();
    const phone = await guest(tokens[1]);
    const call = (await ask(phone, 'call_waiter')).request;
    const other = await guest(tokens[0]);
    expect((await other.post(`${ASK}/${call.id}/cancel`)).status).toBe(404);
    const cancelled = await phone.post(`${ASK}/${call.id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body?.data.requests).toEqual([]);
    expect((await phone.post(`${ASK}/${call.id}/cancel`)).status).toBe(409);
    expect((await owner.post(`${T}/assistance/${call.id}/resolve`)).status).toBe(409);

    const bill = (await ask(phone, 'bill')).request;
    const sitting = (await owner.get(`${T}/branches/${branchId}/dining-sessions`)).body?.data
      .sessions as { id: string; table: { id: string } }[];
    const t2 = sitting.find((s) => s.table.id === tables.t2);
    const close = await owner.post(`${T}/dining-sessions/${t2?.id}/close`);
    expect(close.status).toBe(200);
    expect(await list(owner, branchId)).toEqual([]);
    const late = await owner.post(`${T}/assistance/${bill.id}/acknowledge`);
    expect(late.status).toBe(409);
    expect(late.body?.error.message).toBe('The table has been closed');
  });
});

describe('the waiter’s screen', () => {
  it('shows their tables with guests, orders and progress, and the calls to answer', async () => {
    const { owner, tenant, tokens, branchId, anil, menu } = await floorSetup();
    const phone = await guest(tokens[0], 'Meera');
    const placed = (await place(phone, sampleOrder(menu), key())).body?.data.order as OrderDto;
    expect((await anil.client.post(`${T}/orders/${placed.id}/confirm`)).status).toBe(200);
    await ask(phone, 'bill');
    await ask(await guest(tokens[1]), 'call_waiter');

    const res = await anil.client.get(waiterPath(branchId));
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const view = res.body?.data.waiter as WaiterViewDto;
    expect(view.tables).toHaveLength(1);
    const [mine] = view.tables;
    expect(mine?.assignment.table.code).toBe('T1');
    expect(mine?.sitting?.guests.map((g) => g.displayName)).toEqual(['Meera']);
    expect(mine?.orders.map((o) => [o.number, o.status, o.progress])).toEqual([
      [placed.number, 'confirmed', 'queued'],
    ]);
    expect(view.requests.map((r) => [r.table.code, r.kind])).toEqual([
      ['T1', 'bill'],
      ['T2', 'call_waiter'],
    ]);

    // A table with no guests yet shows without a sitting.
    const t2Owner = await owner.get(waiterPath(branchId));
    expect((t2Owner.body?.data.waiter as WaiterViewDto).tables).toEqual([]);
    // Kitchen staff have no tables or calls; other outlets see nothing.
    const cook = await staff(tenant.id, 'kitchen_staff', [branchId]);
    const cookView = (await cook.client.get(waiterPath(branchId))).body?.data
      .waiter as WaiterViewDto;
    expect(cookView).toEqual({ tables: [], requests: [] });
    const elsewhere = await outlet(owner);
    const outsider = await staff(tenant.id, 'waiter', [elsewhere.branchId]);
    expect((await outsider.client.get(waiterPath(branchId))).status).toBe(404);
  });
});

describe('database rules', () => {
  it('refuse requests that break the rules', async () => {
    const { tokens } = await setup();
    const phone = await guest(tokens[0]);
    const call = (await ask(phone, 'call_waiter')).request;
    const row = await db
      .select()
      .from(assistanceRequests)
      .where(eq(assistanceRequests.id, call.id))
      .get();
    if (!row) throw new Error('missing');
    const fails = (change: Partial<typeof row>) =>
      db
        .update(assistanceRequests)
        .set(change)
        .where(and(eq(assistanceRequests.id, row.id)))
        .run();
    // Resolved needs when; cancelled names nobody; acknowledged needs when.
    await expect(fails({ status: 'resolved' })).rejects.toThrow();
    await expect(
      fails({ status: 'cancelled', closedAt: row.createdAt, closedByUserId: crypto.randomUUID() }),
    ).rejects.toThrow();
    await expect(fails({ status: 'acknowledged' })).rejects.toThrow();
    await expect(fails({ status: 'open', closedAt: row.createdAt })).rejects.toThrow();
    await expect(fails({ closedAt: row.createdAt - 1 })).rejects.toThrow();
    // A second open request of the same kind at the sitting.
    await expect(
      db
        .insert(assistanceRequests)
        .values({ ...row, id: crypto.randomUUID() })
        .run(),
    ).rejects.toSatisfy((e) => isUniqueViolation(e, 'assistance_requests.dining_session_id'));
  });
});
