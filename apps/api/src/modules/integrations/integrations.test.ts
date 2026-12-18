import { signedPayload } from '@dinegrid/shared';
import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import {
  auditLogs,
  integrationCallbacks,
  integrationDeliveries,
  kitchenItems,
  orders,
  tenantIntegrations,
} from '../../db/schema';
import { hmacSha256Hex } from '../../lib/crypto';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { key, setup, staff, T, type Menu } from '../../../test/helpers/orders';
import { signIn } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';
import { dispatchCallbacks, MAX_ATTEMPTS } from './callbacks';

/**
 * D-216: a restaurant asks for a Zomato or Swiggy connection for an outlet, the Super Admin
 * approves it, the restaurant connects it and gets a signing secret once, and an authorised
 * partner sends orders to a signed webhook. Every rule is enforced by the server: provider
 * switches, approval, suspension, revocation, signatures, replays, duplicates, and the
 * restaurant boundary. No real platform is called: deliveries are signed here.
 */

const db = createDb(env.DB);
const P = '/api/v1/platform';

async function superAdmin() {
  const user = await createUser({ platformRole: 'super_admin' });
  return signIn(user.email, user.password);
}

async function setProvider(admin: TestClient, code: string, enabled: boolean) {
  const res = await admin.put(`${P}/integration-providers/${code}`, { enabled, note: null });
  expect(res.status).toBe(200);
}

function partnerOrder(menu: Menu, externalOrderId = 'ZM-1001') {
  return {
    externalOrderId,
    fulfilment: 'delivery',
    customerName: 'Test Customer',
    lines: [
      {
        itemId: menu.lassi,
        variantId: menu.lassiRegular,
        name: 'Sweet Lassi',
        quantity: 2,
        unitPriceMinor: 9_900,
      },
      {
        platformItemRef: 'zm-item-77',
        name: 'Garlic Naan',
        foodType: 'veg',
        quantity: 1,
        unitPriceMinor: 7_000,
      },
    ],
    taxMinor: 1_340,
    packagingChargeMinor: 1_000,
    deliveryChargeMinor: 0,
    discountMinor: 0,
    // 19,800 + 7,000 + 1,340 + 1,000
    totalMinor: 29_140,
    paymentStatus: 'paid_online',
  };
}

type Connection = { id: string; token: string; secret: string };

/** Request, approve and connect a Zomato connection for the outlet. */
async function connected(
  owner: TestClient,
  admin: TestClient,
  branchId: string,
): Promise<Connection> {
  await setProvider(admin, 'zomato', true);
  const asked = await owner.post(`${T}/integrations`, {
    branchId,
    provider: 'zomato',
    externalStoreId: 'ZM-STORE-1',
    partnerName: 'Test Partner',
    note: null,
  });
  expect(asked.status).toBe(201);
  const id = asked.body?.data.integration.id as string;
  const approved = await admin.post(`${P}/integrations/${id}/decision`, {
    action: 'approve',
    note: null,
  });
  expect(approved.status).toBe(200);
  const conn = await owner.post(`${T}/integrations/${id}/connect`);
  expect(conn.status).toBe(200);
  const url = conn.body?.data.integration.webhookUrl as string;
  return {
    id,
    token: url.split('/').pop() as string,
    secret: conn.body?.data.signingSecret as string,
  };
}

async function deliver(
  c: Connection,
  payload: unknown,
  options: { deliveryId?: string; secret?: string; ts?: number; raw?: string } = {},
) {
  const body = options.raw ?? JSON.stringify(payload);
  const ts = String(options.ts ?? Math.floor(Date.now() / 1000));
  const signature = await hmacSha256Hex(options.secret ?? c.secret, signedPayload(ts, body));
  return testClient().request(
    'POST',
    `/api/v1/webhooks/orders/${c.token}`,
    new TextEncoder().encode(body),
    {
      'content-type': 'application/json',
      'x-dinegrid-timestamp': ts,
      'x-dinegrid-signature': `v1=${signature}`,
      'x-dinegrid-delivery': options.deliveryId ?? key(),
    },
  );
}

describe('requesting and approving a connection', () => {
  it('follows request, approval, connection, suspension, resumption and revocation', async () => {
    const { owner, branchId } = await setup();
    const admin = await superAdmin();
    await setProvider(admin, 'swiggy', false);
    const refused = await owner.post(`${T}/integrations`, {
      branchId,
      provider: 'swiggy',
      externalStoreId: 'SW-1',
      partnerName: 'Test Partner',
      note: null,
    });
    expect(refused.status).toBe(409);

    await setProvider(admin, 'swiggy', true);
    const asked = await owner.post(`${T}/integrations`, {
      branchId,
      provider: 'swiggy',
      externalStoreId: 'SW-1',
      partnerName: 'Test Partner',
      note: 'Our Swiggy store',
    });
    expect(asked.status).toBe(201);
    const id = asked.body?.data.integration.id as string;
    expect(asked.body?.data.integration).toMatchObject({
      status: 'requested',
      connected: false,
      webhookUrl: null,
    });
    // Not before approval, and not twice.
    expect((await owner.post(`${T}/integrations/${id}/connect`)).status).toBe(409);
    expect(
      (
        await owner.post(`${T}/integrations`, {
          branchId,
          provider: 'swiggy',
          externalStoreId: 'SW-1',
          partnerName: 'Test Partner',
          note: null,
        })
      ).status,
    ).toBe(409);

    const listed = await admin.get(`${P}/integrations?status=requested`);
    expect(listed.body?.data.integrations.map((i: { id: string }) => i.id)).toContain(id);
    // A reason is needed to turn one down; approving does not need one.
    expect(
      (await admin.post(`${P}/integrations/${id}/decision`, { action: 'reject', note: null }))
        .status,
    ).toBe(422);
    expect(
      (await admin.post(`${P}/integrations/${id}/decision`, { action: 'resume', note: null }))
        .status,
    ).toBe(409);
    expect(
      (await admin.post(`${P}/integrations/${id}/decision`, { action: 'approve', note: null }))
        .status,
    ).toBe(200);

    const conn = await owner.post(`${T}/integrations/${id}/connect`);
    expect(conn.status).toBe(200);
    const secret = conn.body?.data.signingSecret as string;
    expect(secret).toMatch(/^dgs_[A-Za-z0-9_-]{43}$/);
    expect(conn.body?.data.integration).toMatchObject({
      connected: true,
      secretHint: `••••${secret.slice(-4)}`,
    });
    // The secret is never shown again, nor stored in the clear.
    const again = await owner.get(`${T}/integrations/${id}`);
    expect(JSON.stringify(again.body)).not.toContain(secret);
    const stored = await db
      .select()
      .from(tenantIntegrations)
      .where(eq(tenantIntegrations.id, id))
      .get();
    expect(stored?.secretEnc).toMatch(/^v1\./);
    expect(stored?.secretEnc).not.toContain(secret);

    expect(
      (
        await admin.post(`${P}/integrations/${id}/decision`, {
          action: 'suspend',
          note: 'Checking',
        })
      ).status,
    ).toBe(200);
    expect((await owner.get(`${T}/integrations/${id}`)).body?.data.integration.connected).toBe(
      false,
    );
    expect(
      (await admin.post(`${P}/integrations/${id}/decision`, { action: 'resume', note: null }))
        .status,
    ).toBe(200);
    expect((await owner.get(`${T}/integrations/${id}`)).body?.data.integration.connected).toBe(
      true,
    );
    expect(
      (
        await admin.post(`${P}/integrations/${id}/decision`, {
          action: 'revoke',
          note: 'Contract ended',
        })
      ).status,
    ).toBe(200);
    const revoked = (await owner.get(`${T}/integrations/${id}`)).body?.data.integration;
    expect(revoked).toMatchObject({
      status: 'revoked',
      connected: false,
      secretHint: null,
      decisionNote: 'Contract ended',
    });
    expect(revoked.history.map((h: { kind: string }) => h.kind)).toEqual([
      'revoked',
      'resumed',
      'suspended',
      'connected',
      'approved',
      'requested',
    ]);
    // Revoked: it can be asked for again, and starts over.
    const reasked = await owner.post(`${T}/integrations`, {
      branchId,
      provider: 'swiggy',
      externalStoreId: 'SW-2',
      partnerName: 'Test Partner',
      note: null,
    });
    expect(reasked.status).toBe(201);
    expect(reasked.body?.data.integration).toMatchObject({
      id,
      status: 'requested',
      externalStoreId: 'SW-2',
    });

    const audit = await db.select().from(auditLogs).where(eq(auditLogs.entityId, id)).all();
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'integration.requested',
        'integration.decided',
        'integration.connected',
      ]),
    );
  });

  it('is for owners and restaurant managers of that restaurant only', async () => {
    const { tenant, owner, branchId } = await setup();
    const admin = await superAdmin();
    const c = await connected(owner, admin, branchId);
    for (const role of [
      'branch_manager',
      'counter',
      'waiter',
      'kitchen_staff',
      'accountant',
    ] as const) {
      const { client: member } = await staff(tenant.id, role, [branchId]);
      expect((await member.get(`${T}/integrations`)).status).toBe(403);
      expect((await member.post(`${T}/integrations/${c.id}/rotate-secret`)).status).toBe(403);
    }
    const { client: manager } = await staff(tenant.id, 'restaurant_manager');
    expect((await manager.get(`${T}/integrations/${c.id}`)).status).toBe(200);
    // Another restaurant cannot see or touch it, and owners cannot decide.
    const other = await setup();
    expect((await other.owner.get(`${T}/integrations/${c.id}`)).status).toBe(404);
    expect((await other.owner.post(`${T}/integrations/${c.id}/disconnect`)).status).toBe(404);
    expect(
      (await owner.post(`${P}/integrations/${c.id}/decision`, { action: 'approve', note: null }))
        .status,
    ).toBe(403);
    expect(
      (await owner.put(`${P}/integration-providers/zomato`, { enabled: false, note: null })).status,
    ).toBe(403);
    // An outlet of another restaurant cannot be named.
    const foreign = await owner.post(`${T}/integrations`, {
      branchId: other.branchId,
      provider: 'zomato',
      externalStoreId: 'X',
      partnerName: 'Test Partner',
      note: null,
    });
    expect(foreign.status).toBe(404);
  });
});

describe('orders sent by the partner', () => {
  it('records a signed order once, for staff to accept, and keeps the delivery', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const admin = await superAdmin();
    const c = await connected(owner, admin, branchId);

    const deliveryId = 'dl-0001';
    const first = await deliver(
      c,
      { event: 'order.created', order: partnerOrder(menu) },
      { deliveryId },
    );
    expect(first.status).toBe(201);
    expect(first.body?.data).toMatchObject({ outcome: 'accepted', replayed: false });
    const orderId = first.body?.data.orderId as string;

    // The same delivery again (a retry), and the same order in a new delivery: one order.
    const retry = await deliver(
      c,
      { event: 'order.created', order: partnerOrder(menu) },
      { deliveryId },
    );
    expect(retry.status).toBe(200);
    expect(retry.body?.data).toMatchObject({ orderId, replayed: true });
    const resent = await deliver(c, { event: 'order.created', order: partnerOrder(menu) });
    expect(resent.body?.data).toMatchObject({ outcome: 'duplicate', orderId });
    // Typing it in by hand as well is refused with the order's number.
    const typed = await owner.request(
      'POST',
      `${T}/orders/platform`,
      { ...partnerOrder(menu), branchId, source: 'zomato', staffNote: null },
      { 'idempotency-key': key() },
    );
    expect(typed.status).toBe(409);
    expect(typed.body?.error.details).toMatchObject({ orderId, duplicate: true });

    const order = (await owner.get(`${T}/orders/${orderId}`)).body?.data.order;
    expect(order).toMatchObject({
      status: 'placed',
      source: 'zomato',
      fulfilment: 'delivery',
      totalMinor: 29_140,
      platform: { name: 'Zomato', externalOrderId: 'ZM-1001', capture: 'integration' },
    });
    // Not in the kitchen until staff accept it; then once.
    const queued = () =>
      db.select().from(kitchenItems).where(eq(kitchenItems.orderId, orderId)).all();
    expect(await queued()).toHaveLength(0);
    expect((await owner.post(`${T}/orders/${orderId}/confirm`)).status).toBe(200);
    expect(await queued()).toHaveLength(2);

    const detail = (await owner.get(`${T}/integrations/${c.id}`)).body?.data.integration;
    expect(detail.usage).toMatchObject({ orders: 1, accepted: 1, duplicates: 1, rejected: 0 });
    expect(detail.lastOrderAt).not.toBeNull();
    expect(detail.deliveries[0]).toMatchObject({
      outcome: 'duplicate',
      externalOrderId: 'ZM-1001',
    });
    expect(detail.unmatched).toEqual([
      { platformItemRef: 'zm-item-77', name: 'Garlic Naan', times: 1 },
    ]);
    const kept = await db
      .select()
      .from(integrationDeliveries)
      .where(
        and(
          eq(integrationDeliveries.tenantId, tenant.id),
          eq(integrationDeliveries.deliveryId, deliveryId),
        ),
      )
      .get();
    expect(JSON.parse(kept?.payload ?? '{}')).toMatchObject({
      order: { externalOrderId: 'ZM-1001' },
    });
    expect(kept?.attempts).toBe(1);
  });

  it('refuses bad signatures, old timestamps, unknown addresses and wrong shapes', async () => {
    const { owner, branchId, menu } = await setup();
    const admin = await superAdmin();
    const c = await connected(owner, admin, branchId);
    const payload = { event: 'order.created', order: partnerOrder(menu, 'ZM-2') };

    expect((await deliver(c, payload, { secret: 'dgs_wrong' })).status).toBe(401);
    expect((await deliver(c, payload, { ts: Math.floor(Date.now() / 1000) - 3_600 })).status).toBe(
      401,
    );
    expect((await deliver({ ...c, token: 'x'.repeat(40) }, payload)).status).toBe(404);
    expect((await deliver(c, payload, { deliveryId: 'bad id!' })).status).toBe(400);
    const wrongTotal = await deliver(c, {
      event: 'order.created',
      order: { ...partnerOrder(menu, 'ZM-3'), totalMinor: 1 },
    });
    expect(wrongTotal.status).toBe(422);
    const shape = await deliver(c, { event: 'order.created', order: { externalOrderId: 'ZM-4' } });
    expect(shape.status).toBe(422);
    expect((await deliver(c, null, { raw: 'not json' })).status).toBe(400);

    const detail = (await owner.get(`${T}/integrations/${c.id}`)).body?.data.integration;
    // Unsigned requests leave no record; signed but refused ones do, with why.
    expect(detail.usage).toMatchObject({ orders: 0, accepted: 0, rejected: 3 });
    expect(detail.lastError).toMatch(/not JSON/);
    expect(detail.deliveries.map((d: { error: string }) => d.error).join(' ')).toMatch(
      /totalMinor/,
    );
  });

  it('stops taking orders when suspended, disconnected or the provider is turned off', async () => {
    const { owner, branchId, menu } = await setup();
    const admin = await superAdmin();
    const c = await connected(owner, admin, branchId);
    const send = (id: string) =>
      deliver(c, { event: 'order.created', order: partnerOrder(menu, id) });

    await admin.post(`${P}/integrations/${c.id}/decision`, { action: 'suspend', note: 'Paused' });
    expect((await send('ZM-10')).status).toBe(403);
    await admin.post(`${P}/integrations/${c.id}/decision`, { action: 'resume', note: null });
    await setProvider(admin, 'zomato', false);
    expect((await send('ZM-11')).status).toBe(403);
    await setProvider(admin, 'zomato', true);
    expect((await send('ZM-12')).status).toBe(201);

    // A new secret: the old one stops working at once.
    const rotated = await owner.post(`${T}/integrations/${c.id}/rotate-secret`);
    const fresh = rotated.body?.data.signingSecret as string;
    expect(fresh).not.toBe(c.secret);
    expect((await send('ZM-13')).status).toBe(401);
    expect(
      (
        await deliver(
          { ...c, secret: fresh },
          { event: 'order.created', order: partnerOrder(menu, 'ZM-13') },
        )
      ).status,
    ).toBe(201);

    expect((await owner.post(`${T}/integrations/${c.id}/disconnect`)).status).toBe(200);
    expect(
      (
        await deliver(
          { ...c, secret: fresh },
          { event: 'order.created', order: partnerOrder(menu, 'ZM-14') },
        )
      ).status,
    ).toBe(403);
    const placed = await db.select().from(orders).where(eq(orders.integrationId, c.id)).all();
    expect(placed.map((o) => o.externalOrderId).sort()).toEqual(['ZM-12', 'ZM-13']);
  });

  it('uses the restaurant’s item mappings for later orders and cancels when the platform does', async () => {
    const { owner, branchId, menu } = await setup();
    const admin = await superAdmin();
    const c = await connected(owner, admin, branchId);
    const mapped = await owner.put(`${T}/integrations/${c.id}/mappings`, {
      platformItemRef: 'zm-item-77',
      itemId: menu.tikka,
      variantId: menu.full,
    });
    expect(mapped.status).toBe(200);
    expect(mapped.body?.data.integration.mappings[0]).toMatchObject({
      platformItemRef: 'zm-item-77',
    });
    // A dish of another restaurant cannot be mapped.
    const other = await setup();
    const foreign = await owner.put(`${T}/integrations/${c.id}/mappings`, {
      platformItemRef: 'zm-item-78',
      itemId: other.menu.tikka,
      variantId: other.menu.full,
    });
    expect(foreign.status).toBe(422);

    const sent = await deliver(c, { event: 'order.created', order: partnerOrder(menu, 'ZM-20') });
    const orderId = sent.body?.data.orderId as string;
    const order = (await owner.get(`${T}/orders/${orderId}`)).body?.data.order;
    // Kept under the platform's name, now matched to the dish.
    expect(order.lines[1]).toMatchObject({ itemId: menu.tikka, itemName: 'Garlic Naan' });

    const cancel = await deliver(c, {
      event: 'order.cancelled',
      externalOrderId: 'ZM-20',
      reason: 'Customer cancelled',
    });
    expect(cancel.status).toBe(201);
    expect((await owner.get(`${T}/orders/${orderId}`)).body?.data.order).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Customer cancelled',
    });
    const twice = await deliver(c, {
      event: 'order.cancelled',
      externalOrderId: 'ZM-20',
      reason: 'Again',
    });
    expect(twice.body?.data.outcome).toBe('duplicate');
    expect(
      (await deliver(c, { event: 'order.cancelled', externalOrderId: 'ZM-404', reason: 'x' }))
        .status,
    ).toBe(404);
  });
});

describe('status reports back to the partner', () => {
  it('queues accepted, turned down and cancelled orders, signs them and retries', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const admin = await superAdmin();
    const c = await connected(owner, admin, branchId);
    expect(
      (
        await owner.put(`${T}/integrations/${c.id}/callback`, {
          callbackUrl: 'http://insecure.example',
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await owner.put(`${T}/integrations/${c.id}/callback`, {
          callbackUrl: 'https://partner.example/dinegrid',
        })
      ).status,
    ).toBe(200);

    const a = (await deliver(c, { event: 'order.created', order: partnerOrder(menu, 'ZM-30') }))
      .body?.data.orderId;
    const b = (await deliver(c, { event: 'order.created', order: partnerOrder(menu, 'ZM-31') }))
      .body?.data.orderId;
    const d = (await deliver(c, { event: 'order.created', order: partnerOrder(menu, 'ZM-32') }))
      .body?.data.orderId;
    await owner.post(`${T}/orders/${a}/confirm`);
    await owner.post(`${T}/orders/${b}/reject`, { reason: 'Out of stock' });
    await owner.post(`${T}/orders/${d}/cancel`, { reason: 'Rider never came' });

    const queued = await db
      .select()
      .from(integrationCallbacks)
      .where(eq(integrationCallbacks.tenantId, tenant.id))
      .all();
    expect(queued.map((q) => q.orderStatus).sort()).toEqual(['accepted', 'cancelled', 'rejected']);

    const calls: { url: string; headers: Headers; body: string }[] = [];
    const now = Date.now() + 1_000;
    const failing = await dispatchCallbacks(
      db,
      env,
      now,
      async () => new Response('busy', { status: 503 }),
    );
    expect(failing.retrying).toBeGreaterThanOrEqual(3);
    // Not due again yet.
    expect((await dispatchCallbacks(db, env, now + 1, async () => new Response(null))).sent).toBe(
      0,
    );
    const later = now + 3 * 60_000;
    const ok = await dispatchCallbacks(db, env, later, async (url, init) => {
      calls.push({ url, headers: new Headers(init.headers), body: String(init.body) });
      return new Response(null, { status: 204 });
    });
    expect(ok.sent).toBeGreaterThanOrEqual(3);
    const mine = calls.filter((call) => JSON.parse(call.body).externalOrderId?.startsWith('ZM-3'));
    expect(mine).toHaveLength(3);
    for (const call of mine) {
      expect(call.url).toBe('https://partner.example/dinegrid');
      const ts = call.headers.get('x-dinegrid-timestamp') as string;
      const expected = await hmacSha256Hex(c.secret, signedPayload(ts, call.body));
      expect(call.headers.get('x-dinegrid-signature')).toBe(`v1=${expected}`);
    }
    expect(
      mine.map((call) => JSON.parse(call.body)).find((b) => b.status === 'rejected'),
    ).toMatchObject({
      reason: 'Out of stock',
    });
    // Sent once only.
    expect(
      (await dispatchCallbacks(db, env, later + 3_600_000, async () => new Response(null))).sent,
    ).toBe(0);
  });

  it('gives up after repeated failures and shows it on the connection', async () => {
    const { tenant, owner, branchId, menu } = await setup();
    const admin = await superAdmin();
    const c = await connected(owner, admin, branchId);
    await owner.put(`${T}/integrations/${c.id}/callback`, {
      callbackUrl: 'https://partner.example/down',
    });
    const id = (await deliver(c, { event: 'order.created', order: partnerOrder(menu, 'ZM-40') }))
      .body?.data.orderId;
    await owner.post(`${T}/orders/${id}/confirm`);
    let at = Date.now();
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      at += 3_600_000;
      await dispatchCallbacks(db, env, at, async () => {
        throw new Error('down');
      });
    }
    const row = await db
      .select()
      .from(integrationCallbacks)
      .where(
        and(eq(integrationCallbacks.tenantId, tenant.id), eq(integrationCallbacks.orderId, id)),
      )
      .get();
    expect(row).toMatchObject({ state: 'failed', attempts: MAX_ATTEMPTS });
    const detail = (await owner.get(`${T}/integrations/${c.id}`)).body?.data.integration;
    expect(detail.lastError).toMatch(/could not be reached/);
    expect(detail.usage.callbacksFailed).toBe(1);
  });
});
