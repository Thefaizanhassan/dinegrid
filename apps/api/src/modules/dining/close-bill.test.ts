import { env } from 'cloudflare:workers';
import { DINING_IDLE_LIMIT_MS, type DiningSessionDto } from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { diningSessions } from '../../db/schema';
import type { TestClient } from '../../../test/helpers/http';
import { billSitting, guest, place, sampleOrder, setup, T } from '../../../test/helpers/orders';

const db = createDb(env.DB);

async function sittings(owner: TestClient, branchId: string) {
  const res = await owner.get(`${T}/branches/${branchId}/dining-sessions`);
  return (res.body?.data.sessions ?? []) as DiningSessionDto[];
}

const close = (owner: TestClient, id: string) => owner.post(`${T}/dining-sessions/${id}/close`);

describe('no table closes with orders not billed (D-226)', () => {
  it('refuses while an order waits or is not billed, and closes once the bill is issued', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    const order = (await place(phone, sampleOrder(menu))).body?.data.order;
    const [sitting] = await sittings(owner, branchId);
    const id = sitting?.id ?? '';

    const waiting = await close(owner, id);
    expect(waiting.status).toBe(409);
    expect(waiting.body?.error).toMatchObject({
      code: 'BILL_REQUIRED',
      details: { waitingOrders: [order.number], unbilledOrders: [] },
    });

    await owner.post(`${T}/orders/${order.id}/confirm`);
    const unbilled = await close(owner, id);
    expect(unbilled.status).toBe(409);
    expect(unbilled.body?.error).toMatchObject({
      code: 'BILL_REQUIRED',
      details: { waitingOrders: [], unbilledOrders: [order.number] },
    });
    // Still open, nothing lost.
    expect((await sittings(owner, branchId)).map((s) => s.id)).toContain(id);

    await billSitting(owner, id);
    expect((await close(owner, id)).status).toBe(200);
    // The bill still shows in Bills until it is paid.
    const bills = await owner.get(`${T}/dining-sessions/${id}/billing`);
    expect(bills.body?.data.bills).toHaveLength(1);
  });

  it('a sitting with no orders, or only orders turned down, closes', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    await guest(tokens[0]);
    const phone = await guest(tokens[1]);
    const order = (await place(phone, sampleOrder(menu))).body?.data.order;
    await owner.post(`${T}/orders/${order.id}/reject`, { reason: 'Kitchen closed' });
    for (const s of await sittings(owner, branchId)) {
      expect((await close(owner, s.id)).status).toBe(200);
    }
  });

  it('an idle sitting with an order not billed stays open for the next guest', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    await place(phone, sampleOrder(menu));
    const [old] = await sittings(owner, branchId);
    const longAgo = Date.now() - DINING_IDLE_LIMIT_MS - 60_000;
    await db
      .update(diningSessions)
      .set({ openedAt: longAgo, lastActivityAt: longAgo })
      .where(eq(diningSessions.id, old?.id ?? ''));
    await guest(tokens[0]);
    const now = await sittings(owner, branchId);
    expect(now).toHaveLength(1);
    expect(now[0]?.id).toBe(old?.id);
  });

  it('a table or an outlet is archived only once its orders are billed', async () => {
    const { owner, branchId, tokens, menu } = await setup();
    const phone = await guest(tokens[0]);
    await place(phone, sampleOrder(menu));
    const [sitting] = await sittings(owner, branchId);
    const tableId = sitting?.table.id ?? '';

    const table = await owner.post(`${T}/tables/${tableId}/archive`);
    expect(table.status).toBe(409);
    expect(table.body?.error.code).toBe('BILL_REQUIRED');
    const outlet = await owner.post(`${T}/branches/${branchId}/archive`);
    expect(outlet.status).toBe(409);
    expect(outlet.body?.error.code).toBe('BILL_REQUIRED');

    await billSitting(owner, sitting?.id ?? '');
    expect((await owner.post(`${T}/tables/${tableId}/archive`)).status).toBe(200);
  });
});
