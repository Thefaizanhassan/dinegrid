import { env } from 'cloudflare:workers';
import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from 'cloudflare:test';
import {
  REALTIME_CLOSE,
  type MembershipRole,
  type RealtimeEventType,
  type RealtimeServerMessage,
} from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { membershipBranches, outboxEvents } from '../../db/schema';
import { TenantDb } from '../../db/tenant';
import worker from '../../index';
import { manualClock } from '../../../test/helpers/clock';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';
import { deliverDue, OUTBOX_MAX_ATTEMPTS, retryDelay, sweep } from './delivery';
import { outboxEvent } from './repo';
import { GUEST_CONNECTION_MAX_AGE_MS, STAFF_CONNECTION_MAX_AGE_MS } from './routes';

const db = createDb(env.DB);
const T = '/api/v1/tenant';
const G = '/api/v1/guest';
const R = '/api/v1/realtime';
let seq = 0;

// ---------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------

type Live = {
  ws: WebSocket;
  messages: RealtimeServerMessage[];
  closed: { code: number; reason: string } | null;
};

/** Opens a live connection with `client`'s cookie and collects what arrives. */
async function connect(client: TestClient, path: string, headers: Record<string, string> = {}) {
  const res = await client.request('GET', path, undefined, { upgrade: 'websocket', ...headers });
  if (res.status !== 101) return { status: res.status, body: res.body, live: null };
  const ws = res.res.webSocket;
  if (!ws) throw new Error('no socket');
  const live: Live = { ws, messages: [], closed: null };
  ws.addEventListener('message', (e) => {
    if (typeof e.data === 'string' && e.data !== 'pong') {
      live.messages.push(JSON.parse(e.data) as RealtimeServerMessage);
    }
  });
  ws.addEventListener('close', (e) => {
    live.closed = { code: e.code, reason: e.reason };
  });
  ws.accept();
  return { status: res.status, body: res.body, live };
}

async function open(client: TestClient, path: string) {
  const c = await connect(client, path);
  expect(c.status).toBe(101);
  if (!c.live) throw new Error('not connected');
  await until(() => c.live?.messages.some((m) => m.type === 'hello') ?? false);
  return c.live;
}

async function until(check: () => boolean, what = 'condition') {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const events = (live: Live) => live.messages.flatMap((m) => (m.type === 'event' ? [m.event] : []));
const types = (live: Live) => events(live).map((e) => e.type);

async function received(live: Live, type: RealtimeEventType) {
  await until(() => types(live).includes(type), type);
  return events(live).find((e) => e.type === type);
}

/** Lets in-flight messages arrive, so a "nothing arrived" check means something. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

async function outlet(client: TestClient) {
  seq++;
  const res = await client.post(`${T}/branches`, {
    name: `Live ${seq}`,
    code: `LIVE-${seq}`,
    addressLine1: 'MG Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  });
  const branchId = res.body?.data.branch.id as string;
  const floor = await client.post(`${T}/branches/${branchId}/floors`, { name: 'Main' });
  const floorId = floor.body?.data.floor.id as string;
  const tables: { id: string; token: string }[] = [];
  for (const code of ['T1', 'T2']) {
    const t = await client.post(`${T}/branches/${branchId}/tables`, { floorId, code, seats: 4 });
    tables.push({ id: t.body?.data.table.id, token: t.body?.data.table.qr.token });
  }
  return { branchId, tables: tables as [(typeof tables)[0], (typeof tables)[0]] };
}

async function setup() {
  const owner = await tenantWithMember({ tenant: { name: 'Live Kitchen' } });
  const { branchId, tables } = await outlet(owner.client);
  const category = await owner.client.post(`${T}/menu/categories`, { name: 'Mains' });
  const item = await owner.client.post(`${T}/menu/items`, {
    categoryId: category.body?.data.category.id,
    name: 'Dal',
    foodType: 'veg',
    variants: [{ name: 'Regular', priceMinor: 10_000 }],
  });
  const dal = { itemId: item.body?.data.item.id, variantId: item.body?.data.item.variants[0].id };
  return { ...owner, owner: owner.client, branchId, tables, dal };
}

async function guest(token: string, client = testClient()) {
  const res = await client.post(`${G}/session`, { qrToken: token });
  expect(res.status).toBe(200);
  return client;
}

function order(phone: TestClient, dal: { itemId: string; variantId: string }) {
  return phone.request(
    'POST',
    `${G}/orders`,
    {
      lines: [{ ...dal, quantity: 1, addonOptionIds: [] }],
      expectedTotalMinor: 10_500,
    },
    { 'idempotency-key': crypto.randomUUID() },
  );
}

async function staff(tenantId: string, role: MembershipRole, branchIds: string[] | 'all') {
  const user = await createUser();
  const m = await addMember(tenantId, user.id, { role, allBranches: branchIds === 'all' });
  for (const branchId of branchIds === 'all' ? [] : branchIds) {
    await db
      .insert(membershipBranches)
      .values({ membershipId: m.id, branchId, tenantId, createdAt: Date.now() });
  }
  return { membershipId: m.id, client: await signIn(user.email, user.password) };
}

const eventRow = (entityId: string) =>
  db.select().from(outboxEvents).where(eq(outboxEvents.entityId, entityId)).all();

// ---------------------------------------------------------------------------------------

describe('live order updates', () => {
  it('tells the outlet staff and the phones at that table, and nobody else', async () => {
    const { owner, tenant, branchId, tables, dal } = await setup();
    const other = await outlet(owner);
    const staffLive = await open(owner, `${R}/branches/${branchId}`);
    const otherOutlet = await open(owner, `${R}/branches/${other.branchId}`);
    const meera = await guest(tables[0].token);
    const friend = await guest(tables[0].token);
    const elsewhere = await guest(tables[1].token);
    const meeraLive = await open(meera, `${R}/guest`);
    const friendLive = await open(friend, `${R}/guest`);
    const elsewhereLive = await open(elsewhere, `${R}/guest`);

    const placed = await order(meera, dal);
    expect(placed.status).toBe(201);
    const orderId = placed.body?.data.order.id as string;

    const toStaff = await received(staffLive, 'order.placed');
    expect(toStaff).toMatchObject({
      entity: { type: 'order', id: orderId },
      data: { number: 1, tableCode: 'T1' },
    });
    // Guests learn what changed, never staff details.
    const toGuest = await received(friendLive, 'order.placed');
    expect(toGuest).toEqual({
      id: toStaff?.id,
      type: 'order.placed',
      entity: { type: 'order', id: orderId },
      at: toStaff?.at,
    });
    await received(meeraLive, 'order.placed');

    const confirm = await owner.post(`${T}/orders/${orderId}/confirm`);
    expect(confirm.status).toBe(200);
    await received(staffLive, 'order.confirmed');
    await received(meeraLive, 'order.confirmed');

    await settle();
    expect(types(otherOutlet)).not.toContain('order.placed');
    expect(types(elsewhereLive)).not.toContain('order.placed');
    expect(types(elsewhereLive)).not.toContain('order.confirmed');

    // The events are stored with the change and marked delivered.
    const rows = await eventRow(orderId);
    expect(rows.map((r) => r.type).sort()).toEqual(['order.confirmed', 'order.placed']);
    expect(rows.every((r) => r.deliveredAt !== null && r.tenantId === tenant.id)).toBe(true);
  });

  it('writes no event when the change is refused', async () => {
    const { tenant, tables, dal } = await setup();
    const phone = await guest(tables[0].token);
    const ofTenant = () =>
      db.select().from(outboxEvents).where(eq(outboxEvents.tenantId, tenant.id)).all();
    const before = (await ofTenant()).length;
    const wrong = await phone.request(
      'POST',
      `${G}/orders`,
      { lines: [{ ...dal, quantity: 1, addonOptionIds: [] }], expectedTotalMinor: 1 },
      { 'idempotency-key': crypto.randomUUID() },
    );
    expect(wrong.status).toBe(409);
    expect((await ofTenant()).length).toBe(before);
  });
});

describe('live table updates', () => {
  it('announces guests joining, renaming, leaving and the table closing', async () => {
    const { owner, branchId, tables } = await setup();
    const staffLive = await open(owner, `${R}/branches/${branchId}`);
    const meera = await guest(tables[0].token);
    const meeraLive = await open(meera, `${R}/guest`);
    await received(staffLive, 'dining.guest_joined');

    const friend = await guest(tables[0].token);
    await received(meeraLive, 'dining.guest_joined');
    const friendLive = await open(friend, `${R}/guest`);

    expect((await friend.patch(`${G}/session`, { displayName: 'Ravi' })).status).toBe(200);
    await received(meeraLive, 'dining.guest_updated');
    expect((await received(staffLive, 'dining.guest_updated'))?.data).toMatchObject({
      tableCode: 'T1',
    });

    // The friend leaves: their phone's connection is closed, Meera's stays.
    expect((await friend.delete(`${G}/session`)).status).toBe(200);
    await received(meeraLive, 'dining.guest_left');
    await until(() => friendLive.closed !== null, 'friend closed');
    expect(friendLive.closed?.code).toBe(REALTIME_CLOSE.LEFT);
    expect(meeraLive.closed).toBeNull();

    // Staff close the table: every phone there is disconnected.
    const sessions = await owner.get(`${T}/branches/${branchId}/dining-sessions`);
    const sessionId = sessions.body?.data.sessions[0].id as string;
    expect((await owner.post(`${T}/dining-sessions/${sessionId}/close`)).status).toBe(200);
    await received(staffLive, 'dining.closed');
    await until(() => meeraLive.closed !== null, 'meera closed');
    expect(meeraLive.closed?.code).toBe(REALTIME_CLOSE.CLOSED);
    expect(types(meeraLive)).toContain('dining.closed');
  });

  it('closes the phones of a table that is archived', async () => {
    const { owner, branchId, tables } = await setup();
    const staffLive = await open(owner, `${R}/branches/${branchId}`);
    const phoneLive = await open(await guest(tables[1].token), `${R}/guest`);
    expect((await owner.post(`${T}/tables/${tables[1].id}/archive`)).status).toBe(200);
    await until(() => phoneLive.closed !== null, 'phone closed');
    expect(phoneLive.closed?.code).toBe(REALTIME_CLOSE.CLOSED);
    await received(staffLive, 'assignment.changed');
    await received(staffLive, 'dining.closed');
  });

  it('tells the outlet when a table changes waiter', async () => {
    const { owner, tenant, branchId, tables } = await setup();
    const waiter = await staff(tenant.id, 'waiter', [branchId]);
    const waiterLive = await open(waiter.client, `${R}/branches/${branchId}`);
    const assign = await owner.put(`${T}/tables/${tables[0].id}/assignment`, {
      waiterMembershipId: waiter.membershipId,
    });
    expect(assign.status).toBe(200);
    expect((await received(waiterLive, 'assignment.changed'))?.data).toMatchObject({
      tableCode: 'T1',
      waiterMembershipId: waiter.membershipId,
      fromMembershipId: null,
    });
  });
});

describe('who may connect', () => {
  it('needs a WebSocket, a session, the outlet in scope and this site', async () => {
    const { owner, tenant, branchId } = await setup();
    const other = await outlet(owner);
    const path = `${R}/branches/${branchId}`;

    expect((await owner.get(path)).status).toBe(400);
    expect((await connect(testClient(), path)).status).toBe(401);
    expect((await connect(owner, path, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await connect(owner, path, { origin: 'http://dinegrid.test' })).status).toBe(101);

    // A waiter of another outlet cannot tell this one exists; the kitchen may watch its own.
    const waiter = await staff(tenant.id, 'waiter', [other.branchId]);
    expect((await connect(waiter.client, path)).status).toBe(404);
    const kitchen = await staff(tenant.id, 'kitchen_staff', [branchId]);
    expect((await connect(kitchen.client, path)).status).toBe(101);

    // Another restaurant's member gets the same 404.
    const stranger = await tenantWithMember();
    expect((await connect(stranger.client, path)).status).toBe(404);
  });

  it('connects a guest only to the table they joined', async () => {
    const { tables } = await setup();
    const phone = testClient();
    expect((await connect(phone, `${R}/guest`)).status).toBe(401);
    await guest(tables[0].token, phone);
    expect((await connect(phone, `${R}/guest`)).status).toBe(101);
    await phone.delete(`${G}/session`);
    expect((await connect(phone, `${R}/guest`)).status).toBe(401);
  });

  it('closes connections past their age, so reconnecting checks access again', async () => {
    const clock = manualClock(Date.now());
    const { tenant, branchId, tables } = await setup();
    const manager = await staff(tenant.id, 'branch_manager', [branchId]);
    const staffClient = testClient({ clock });
    staffClient.cookie = manager.client.cookie;
    const staffLive = await open(staffClient, `${R}/branches/${branchId}`);
    const phone = await guest(tables[0].token, testClient({ clock }));
    const phoneLive = await open(phone, `${R}/guest`);

    clock.advance(Math.max(STAFF_CONNECTION_MAX_AGE_MS, GUEST_CONNECTION_MAX_AGE_MS));
    await guest(tables[0].token, testClient({ clock }));
    await until(() => staffLive.closed !== null && phoneLive.closed !== null, 'closed');
    expect(staffLive.closed?.code).toBe(REALTIME_CLOSE.REAUTHENTICATE);
    expect(phoneLive.closed?.code).toBe(REALTIME_CLOSE.REAUTHENTICATE);
  });
});

describe('outbox delivery', () => {
  const brokenHubs = {
    ...env,
    BRANCH_HUB: {
      getByName: () => ({
        publish: () => Promise.reject(new Error('hub unavailable')),
      }),
    },
  } as unknown as Env;

  async function pending(tenantId: string, branchId: string, now: number) {
    const entityId = crypto.randomUUID();
    await outboxEvent(
      new TenantDb(db, tenantId),
      { branchId, type: 'assignment.changed', entity: { type: 'table', id: entityId } },
      now,
    ).run();
    return entityId;
  }

  it('retries failed deliveries with growing waits, then gives up', async () => {
    const { owner, tenant, branchId } = await setup();
    const staffLive = await open(owner, `${R}/branches/${branchId}`);
    let now = Date.now();
    const entityId = await pending(tenant.id, branchId, now);

    expect(await deliverDue(brokenHubs, now)).toMatchObject({ retrying: 1, delivered: 0 });
    let [row] = await eventRow(entityId);
    expect(row).toMatchObject({ attempts: 1, deliveredAt: null, lastError: 'hub unavailable' });
    expect(row?.nextAttemptAt).toBe(now + retryDelay(1));
    // Not due again before its time.
    expect((await deliverDue(env, now + retryDelay(1) - 1)).delivered).toBe(0);

    // The next try succeeds.
    now += retryDelay(1);
    expect((await deliverDue(env, now)).delivered).toBe(1);
    [row] = await eventRow(entityId);
    expect(row?.deliveredAt).toBe(now);
    await received(staffLive, 'assignment.changed');

    // An event that keeps failing is given up after OUTBOX_MAX_ATTEMPTS.
    const doomed = await pending(tenant.id, branchId, now);
    for (let attempt = 1; attempt <= OUTBOX_MAX_ATTEMPTS; attempt++) {
      await deliverDue(brokenHubs, now);
      now += retryDelay(attempt);
    }
    [row] = await eventRow(doomed);
    expect(row).toMatchObject({ attempts: OUTBOX_MAX_ATTEMPTS, deliveredAt: null });
    expect(row?.failedAt).not.toBeNull();
    expect((await deliverDue(env, now + 365 * 86_400_000)).delivered).toBe(0);
    expect(retryDelay(1)).toBe(30_000);
    expect(retryDelay(20)).toBe(30 * 60_000);
  });

  it('the minute sweep delivers late events and deletes old ones', async () => {
    const { tenant, branchId } = await setup();
    const now = Date.now();
    const late = await pending(tenant.id, branchId, now);
    const ctx = createExecutionContext();
    await worker.scheduled(
      createScheduledController({ scheduledTime: now, cron: '* * * * *' }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect((await eventRow(late))[0]?.deliveredAt).toBe(now);

    // A day later the delivered event is deleted.
    const result = await sweep(env, now + 24 * 3_600_000 + 1);
    expect(result.delivered).toBe(0);
    expect(await eventRow(late)).toEqual([]);
  });

  it('keeps events valid in the database', async () => {
    const { tenant, branchId } = await setup();
    const bad = (type: string) =>
      env.DB.prepare(
        `INSERT INTO outbox_events (id, tenant_id, branch_id, type, entity_type, entity_id, data, created_at, next_attempt_at)
         VALUES (?1, ?2, ?3, ?4, 'table', 'x', ?5, 1, 1)`,
      )
        .bind(crypto.randomUUID(), tenant.id, branchId, type, '{}')
        .run();
    await expect(bad('order.eaten')).rejects.toThrow(/CHECK/);
    await expect(
      env.DB.prepare(
        `INSERT INTO outbox_events (id, tenant_id, branch_id, type, entity_type, entity_id, data, created_at, next_attempt_at)
         VALUES (?1, ?2, ?3, 'order.placed', 'order', 'x', '[1]', 1, 1)`,
      )
        .bind(crypto.randomUUID(), tenant.id, branchId)
        .run(),
    ).rejects.toThrow(/CHECK/);
  });
});
