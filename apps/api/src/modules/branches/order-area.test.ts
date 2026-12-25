import { TOO_FAR_MESSAGE } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import {
  G,
  T,
  guest,
  key,
  outlet,
  place,
  sampleOrder,
  setup,
  staff,
} from '../../../test/helpers/orders';
import { testClient, type TestClient } from '../../../test/helpers/http';

const at = { latitude: 12.971599, longitude: 77.594566 };
/** A phone `m` metres north of the outlet. */
const phoneAt = (m: number, accuracyM = 10) => ({
  latitude: at.latitude + m / 111_195,
  longitude: at.longitude,
  accuracyM,
});
const path = (branchId: string) => `${T}/branches/${branchId}/settings`;
const join = (client: TestClient, qrToken: string, location?: object) =>
  client.post(`${G}/session`, { qrToken, displayName: null, ...(location ? { location } : {}) });

describe('ordering area', () => {
  it('is off until set; needs a position; takes the usual and any custom distance', async () => {
    const r = await setup();
    const before = await r.owner.get(path(r.branchId));
    expect(before.body?.data.settings).toMatchObject({
      locationOrdering: false,
      location: null,
      orderRadiusM: 200,
    });
    // Off: nothing is asked of guests, in the page or by the server.
    const scan = await testClient().get(`/api/v1/public/tables/${r.tokens[0]}`);
    expect(scan.body?.data.branch.needsLocation).toBe(false);
    const phone = await guest(r.tokens[0]);
    expect((await place(phone, sampleOrder(r.menu))).status).toBe(201);

    const early = await r.owner.put(path(r.branchId), { locationOrdering: true });
    expect(early.status).toBe(422);
    expect(early.body?.error.details.fields[0].path).toBe('location');
    for (const bad of [
      { location: { latitude: 95, longitude: 0 } },
      { location: { latitude: 12.9 } },
      { orderRadiusM: 5 },
      { orderRadiusM: 60_000 },
    ]) {
      expect((await r.owner.put(path(r.branchId), bad)).status).toBe(422);
    }
    for (const orderRadiusM of [100, 200, 300, 400, 500, 750]) {
      const res = await r.owner.put(path(r.branchId), {
        locationOrdering: true,
        location: at,
        orderRadiusM,
      });
      expect(res.body?.data.settings).toMatchObject({
        locationOrdering: true,
        location: at,
        orderRadiusM,
      });
    }
    // Other settings are left as they were, and the other way round.
    const upi = await r.owner.put(path(r.branchId), { upiQrOnBills: false });
    expect(upi.body?.data.settings).toMatchObject({ orderRadiusM: 750, location: at });
  });

  it('lets a phone join only near the outlet, and does not say how far it was', async () => {
    const r = await setup();
    await r.owner.put(path(r.branchId), {
      locationOrdering: true,
      location: at,
      orderRadiusM: 100,
    });
    const scan = await testClient().get(`/api/v1/public/tables/${r.tokens[0]}`);
    expect(scan.body?.data.branch).toMatchObject({ needsLocation: true });
    expect(JSON.stringify(scan.body)).not.toContain('12.97');

    const phone = testClient();
    const silent = await join(phone, r.tokens[0]);
    expect([silent.status, silent.body?.error.code]).toEqual([403, 'LOCATION_REQUIRED']);
    const far = await join(phone, r.tokens[0], phoneAt(400));
    expect([far.status, far.body?.error.code]).toEqual([403, 'OUTSIDE_ORDER_AREA']);
    expect(far.body?.error.message).toBe(TOO_FAR_MESSAGE);
    expect(far.body?.error.details).toEqual({ reason: 'outside' });
    const vague = await join(phone, r.tokens[0], phoneAt(400, 2000));
    expect(vague.body?.error.details).toEqual({ reason: 'unclear' });
    expect((await join(phone, r.tokens[0], { latitude: 'x' })).status).toBe(422);
    // None of these opened the table.
    const open = await r.owner.get(`${T}/branches/${r.branchId}/dining-sessions`);
    expect(open.body?.data.sessions).toEqual([]);

    expect((await join(phone, r.tokens[0], phoneAt(60))).status).toBe(200);
  });

  it('checks again when an order is placed; a repeated request stays one order', async () => {
    const r = await setup();
    const phone = await guest(r.tokens[0]);
    await r.owner.put(path(r.branchId), {
      locationOrdering: true,
      location: at,
      orderRadiusM: 200,
    });
    const order = sampleOrder(r.menu);
    const same = key();
    const send = (location?: object) =>
      place(phone, { ...order, ...(location ? { location } : {}) }, same);
    expect((await send()).body?.error.code).toBe('LOCATION_REQUIRED');
    expect((await send(phoneAt(5000))).body?.error.message).toBe(TOO_FAR_MESSAGE);
    const none = await phone.get(`${G}/orders`);
    expect(none.body?.data.orders).toEqual([]);

    const first = await send(phoneAt(20));
    expect(first.status).toBe(201);
    // The phone's position moved a little between two tries of the same order.
    const again = await send(phoneAt(25));
    expect(again.status).toBe(201);
    expect(again.body?.data.order.id).toBe(first.body?.data.order.id);

    // Off again: as before.
    await r.owner.put(path(r.branchId), { locationOrdering: false });
    expect((await place(phone, order)).status).toBe(201);
  });

  it('belongs to one outlet, and staff orders are not affected', async () => {
    const r = await setup();
    const second = await outlet(r.owner);
    await r.owner.put(path(r.branchId), { locationOrdering: true, location: at });
    expect((await join(testClient(), second.tokens[0])).status).toBe(200);
    expect((await join(testClient(), r.tokens[0])).status).toBe(403);
    const floor = await r.owner.get(`${T}/branches/${r.branchId}/tables`);
    const tableId = floor.body?.data.tables[0].id as string;
    const taken = await r.owner.request(
      'POST',
      `${T}/tables/${tableId}/orders`,
      sampleOrder(r.menu),
      { 'idempotency-key': key() },
    );
    expect(taken.status).toBe(201);
  });

  it('is changed by the owner and managers of that outlet only', async () => {
    const r = await setup();
    const second = await outlet(r.owner);
    const other = await setup();
    const change = { locationOrdering: true, location: at, orderRadiusM: 300 };
    const manager = await staff(r.tenant.id, 'branch_manager', [r.branchId]);
    expect((await manager.client.put(path(r.branchId), change)).status).toBe(200);
    expect((await manager.client.put(path(second.branchId), change)).status).toBe(404);
    const rm = await staff(r.tenant.id, 'restaurant_manager');
    expect((await rm.client.put(path(second.branchId), change)).status).toBe(200);
    for (const role of ['counter', 'waiter', 'kitchen_manager', 'accountant'] as const) {
      const member = await staff(r.tenant.id, role, [r.branchId]);
      expect((await member.client.put(path(r.branchId), { locationOrdering: false })).status).toBe(
        403,
      );
    }
    expect((await other.owner.put(path(r.branchId), change)).status).toBe(404);
    const log = await r.owner.get(`${T}/audit-logs`);
    expect(JSON.stringify(log.body)).toContain('12.971599, 77.594566');
  });
});
