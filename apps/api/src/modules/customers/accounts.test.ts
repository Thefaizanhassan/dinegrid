import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { customers } from '../../db/schema';
import type { OtpSender } from '../../lib/otp';
import { billSitting, G, place, sampleOrder, setup, T } from '../../../test/helpers/orders';
import { testClient, type TestClient } from '../../../test/helpers/http';

const db = createDb(env.DB);
let seq = 0;

/** A phone at the table whose codes are captured, so it can verify a number. */
async function phoneAt(token: string, displayName: string | null = null) {
  const codes: string[] = [];
  const sender: OtpSender = {
    name: 'test',
    send: async (m) => {
      codes.push(m.code);
      return {};
    },
  };
  const phone = testClient({ otpSender: sender, ip: `10.9.0.${++seq % 250}` });
  expect((await phone.post(`${G}/session`, { qrToken: token, displayName })).status).toBe(200);
  const verify = async (number: string) => {
    const asked = await phone.post(`${G}/session/phone/code`, { phone: number });
    expect(asked.status).toBe(200);
    const res = await phone.post(`${G}/session/phone/verify`, {
      challengeId: asked.body?.data.challengeId,
      code: codes.at(-1),
    });
    expect(res.status).toBe(200);
    return res.body?.data.session;
  };
  return { phone, verify };
}

const account = (phone: TestClient) => phone.get(`${G}/session/account`);

/** A different number for each test: the per-number send limit spans every restaurant. */
const number = () =>
  `97${String(Date.now() % 1e4).padStart(4, '0')}${String(++seq).padStart(4, '0')}`;

async function closeTable(owner: TestClient, branchId: string) {
  const list = await owner.get(`${T}/branches/${branchId}/dining-sessions`);
  for (const s of list.body?.data.sessions ?? []) {
    await billSitting(owner, s.id); // a table closes only once billed (D-226)
    expect((await owner.post(`${T}/dining-sessions/${s.id}/close`)).status).toBe(200);
  }
}

describe('customer accounts (D-211)', () => {
  it('a returning customer gets the same account, their name back and every past order', async () => {
    const { owner, branchId, tokens, menu, tenant } = await setup();
    const mobile = number();

    // First visit: Asha orders before verifying, then verifies; the order is hers.
    const first = await phoneAt(tokens[0], 'Asha');
    const placed = await place(first.phone, sampleOrder(menu));
    expect(placed.status).toBe(201);
    const session = await first.verify(mobile);
    expect(session.customer).toMatchObject({ name: 'Asha', returning: false });
    expect(typeof session.customer.since).toBe('number');

    const mine = await account(first.phone);
    expect(mine.status).toBe(200);
    expect(mine.res.headers.get('cache-control')).toBe('no-store');
    expect(mine.body?.data).toMatchObject({ name: 'Asha', visits: 1 });
    expect(mine.body?.data.phone).toMatch(/^\+91 •+\d{4}$/);
    expect(mine.body?.data.orders).toEqual([
      expect.objectContaining({
        id: placed.body?.data.order.id,
        tableCode: 'T1',
        itemCount: 3,
        totalMinor: placed.body?.data.order.totalMinor,
        thisVisit: true,
      }),
    ]);

    // The sitting ends. Next time, at another table, without giving a name.
    await closeTable(owner, branchId);
    const again = await phoneAt(tokens[1]);
    const second = await again.verify(mobile);
    expect(second.displayName).toBe('Asha');
    expect(second.customer).toMatchObject({ name: 'Asha', returning: true });
    const later = await place(again.phone, sampleOrder(menu));
    expect(later.status).toBe(201);

    const history = (await account(again.phone)).body?.data;
    expect(history.visits).toBe(2);
    expect(history.orders.map((o: { tableCode: string; thisVisit: boolean }) => o)).toEqual([
      expect.objectContaining({ tableCode: 'T2', thisVisit: true }),
      expect.objectContaining({ tableCode: 'T1', thisVisit: false }),
    ]);

    // Still one customer for the number.
    const rows = await db.select().from(customers).where(eq(customers.tenantId, tenant.id)).all();
    expect(rows.filter((r) => r.phone === `+91${mobile}`)).toHaveLength(1);
  });

  it('renaming while verified renames the account; clearing the name keeps it', async () => {
    const { tokens } = await setup();
    const { phone, verify } = await phoneAt(tokens[0]);
    const session = await verify(number());
    expect(session.customer).toMatchObject({ name: null, returning: false });

    expect((await phone.patch(`${G}/session`, { displayName: 'Ravi' })).status).toBe(200);
    expect((await account(phone)).body?.data.name).toBe('Ravi');
    const cleared = await phone.patch(`${G}/session`, { displayName: null });
    expect(cleared.body?.data.session.displayName).toBeNull();
    expect((await account(phone)).body?.data.name).toBe('Ravi');
  });

  it('only a verified guest at the table sees an account, and only their own', async () => {
    const { tokens, menu } = await setup();
    expect((await testClient().get(`${G}/session/account`)).status).toBe(401);

    const stranger = await phoneAt(tokens[0]);
    expect((await account(stranger.phone)).status).toBe(403);

    // Two guests at one table, two numbers: each sees only their own orders.
    const a = await phoneAt(tokens[1], 'A');
    const b = await phoneAt(tokens[1], 'B');
    await a.verify(number());
    await b.verify(number());
    const fromA = await place(a.phone, sampleOrder(menu));
    expect((await account(a.phone)).body?.data.orders).toHaveLength(1);
    expect((await account(b.phone)).body?.data.orders).toEqual([]);
    expect(JSON.stringify((await account(b.phone)).body)).not.toContain(fromA.body?.data.order.id);

    // Removing the number ends access to the account.
    expect((await a.phone.delete(`${G}/session/phone`)).status).toBe(200);
    expect((await account(a.phone)).status).toBe(403);
  });

  it('restaurants never share an account for the same number', async () => {
    const one = await setup();
    const two = await setup();
    const mobile = number();
    const x = await phoneAt(one.tokens[0], 'Neha');
    await x.verify(mobile);
    await place(x.phone, sampleOrder(one.menu));
    const y = await phoneAt(two.tokens[0]);
    const session = await y.verify(mobile);
    expect(session.customer).toMatchObject({ name: null, returning: false });
    expect(session.displayName).toBeNull();
    expect((await account(y.phone)).body?.data).toMatchObject({ visits: 1, orders: [] });
  });

  it('a verified customer keeps their veg preference and reads their own past orders in full (D-214)', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    const mobile = number();
    const first = await phoneAt(tokens[0], 'Ravi');
    const placed = await place(first.phone, sampleOrder(menu));
    const orderId = placed.body?.data.order.id as string;
    const session = await first.verify(mobile);
    expect(session.customer.prefersVeg).toBe(false);

    const saved = await first.phone.patch(`${G}/session/account`, { prefersVeg: true });
    expect(saved.status).toBe(200);
    expect(saved.res.headers.get('cache-control')).toBe('no-store');
    expect(saved.body?.data.prefersVeg).toBe(true);
    expect((await first.phone.patch(`${G}/session/account`, { prefersVeg: 'yes' })).status).toBe(
      422,
    );
    expect((await first.phone.patch(`${G}/session/account`, { phone: '1' })).status).toBe(422);

    const detail = await first.phone.get(`${G}/session/account/orders/${orderId}`);
    expect(detail.status).toBe(200);
    expect(detail.body?.data.order).toMatchObject({ id: orderId, isYours: true });
    expect(detail.body?.data.order.lines.length).toBeGreaterThan(0);
    expect(detail.body?.data.order).not.toHaveProperty('decidedBy');

    // Next visit: the preference comes back with the number, and so does the old order.
    await closeTable(owner, branchId);
    const again = await phoneAt(tokens[1]);
    const back = await again.verify(mobile);
    expect(back.customer.prefersVeg).toBe(true);
    expect((await again.phone.get(`${G}/session/account/orders/${orderId}`)).status).toBe(200);

    // Someone else at the table, verified or not, cannot read it or change the setting.
    const other = await phoneAt(tokens[1], 'Other');
    expect((await other.phone.get(`${G}/session/account/orders/${orderId}`)).status).toBe(403);
    expect((await other.phone.patch(`${G}/session/account`, { prefersVeg: false })).status).toBe(
      403,
    );
    await other.verify(number());
    expect((await other.phone.get(`${G}/session/account/orders/${orderId}`)).status).toBe(404);
    expect((await other.phone.get(`${G}/session/account/orders/not-an-id`)).status).toBe(404);
    // Without a place at a table there is no account at all.
    const stranger = testClient({});
    expect((await stranger.get(`${G}/session/account/orders/${orderId}`)).status).toBe(401);
  });
});
