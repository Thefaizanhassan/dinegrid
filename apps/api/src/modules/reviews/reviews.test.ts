import type { GuestAfterServiceDto, ReviewSettingsDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { testClient, type TestClient } from '../../../test/helpers/http';
import {
  billSitting,
  G,
  guest,
  outlet,
  place,
  sampleOrder,
  setup,
  staff,
  T,
} from '../../../test/helpers/orders';
import { tenantWithMember } from '../../../test/helpers/tenants';

const S = `${T}/review-settings`;
const GOOGLE = 'https://g.page/r/spice-route/review';

const on = {
  version: null,
  enabled: true,
  googleReviewUrl: GOOGLE,
  instagramUrl: 'https://instagram.com/spiceroute',
  links: [{ label: 'Zomato', url: 'https://zomato.com/spice-route' }],
};

async function settings(client: TestClient) {
  return (await client.get(S)).body?.data.settings as ReviewSettingsDto;
}

async function after(phone: TestClient) {
  const res = await phone.get(`${G}/after-service`);
  expect(res.status).toBe(200);
  return res.body?.data as GuestAfterServiceDto;
}

async function sittingOf(owner: TestClient, branchId: string) {
  const res = await owner.get(`${T}/branches/${branchId}/dining-sessions`);
  return (res.body?.data.sessions[0]?.id ?? '') as string;
}

/** A restaurant with the section on, one guest at T1 with an order. */
async function servedTable() {
  const ctx = await setup();
  expect((await ctx.owner.put(S, on)).status).toBe(200);
  const phone = await guest(ctx.tokens[0], 'Asha');
  await place(phone, sampleOrder(ctx.menu));
  const sittingId = await sittingOf(ctx.owner, ctx.branchId);
  return { ...ctx, phone, sittingId };
}

describe('review settings (D-228)', () => {
  it('starts off, saves with versions and audits the change', async () => {
    const { owner } = await setup();
    expect(await settings(owner)).toMatchObject({ enabled: false, links: [], version: null });

    const saved = await owner.put(S, on);
    expect(saved.status).toBe(200);
    expect(saved.body?.data.settings).toMatchObject({ enabled: true, version: 1 });

    const stale = await owner.put(S, { ...on, enabled: false });
    expect(stale.status).toBe(409);
    const next = await owner.put(S, { ...on, version: 1, enabled: false });
    expect(next.body?.data.settings).toMatchObject({ enabled: false, version: 2 });

    const log = await owner.get(`${T}/audit-logs?action=reviews.settings_updated`);
    expect(log.body?.data.entries.length).toBeGreaterThanOrEqual(2);
  });

  it('accepts only https links, at most five, and at least one when on', async () => {
    const { owner } = await setup();
    for (const body of [
      { ...on, googleReviewUrl: 'http://g.page/x' },
      { ...on, instagramUrl: 'javascript:alert(1)' },
      { ...on, links: [{ label: '', url: 'https://a.example' }] },
      {
        ...on,
        links: Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, url: 'https://a.example' })),
      },
      { ...on, googleReviewUrl: null, instagramUrl: null, links: [] },
    ]) {
      expect((await owner.put(S, body)).status).toBe(422);
    }
    // Off with no links is fine.
    const off = { ...on, enabled: false, googleReviewUrl: null, instagramUrl: null, links: [] };
    expect((await owner.put(S, off)).status).toBe(200);
  });

  it('only those who manage the profile can change them', async () => {
    const { owner, tenant } = await setup();
    const waiter = await staff(tenant.id, 'waiter');
    expect((await waiter.client.put(S, on)).status).toBe(403);
    expect((await owner.put(S, on)).status).toBe(200);
  });
});

describe('after service for guests (D-228)', () => {
  it('shows the section only once the bill is issued, and takes one feedback', async () => {
    const { owner, phone, sittingId } = await servedTable();
    expect(await after(phone)).toEqual({ served: false, section: null, feedbackGiven: false });
    const early = await phone.post(`${G}/feedback`, { rating: 5, message: null });
    expect(early.status).toBe(409);

    await billSitting(owner, sittingId);
    const shown = await after(phone);
    expect(shown).toMatchObject({
      served: true,
      feedbackGiven: false,
      section: { googleReviewUrl: GOOGLE, links: on.links },
    });

    expect((await phone.post(`${G}/feedback`, { rating: null, message: '  ' })).status).toBe(422);
    expect((await phone.post(`${G}/feedback`, { rating: 6, message: null })).status).toBe(422);
    const sent = await phone.post(`${G}/feedback`, { rating: 4, message: 'Lovely tikka' });
    expect(sent.status).toBe(201);
    expect(sent.body?.data.feedbackGiven).toBe(true);
    expect((await phone.post(`${G}/feedback`, { rating: 5, message: null })).status).toBe(409);

    const list = await owner.get(`${T}/feedback`);
    expect(list.body?.data.feedback).toEqual([
      expect.objectContaining({
        rating: 4,
        message: 'Lovely tikka',
        guestName: 'Asha',
        table: { code: 'T1' },
      }),
    ]);
  });

  it('turned off: nothing is shown and feedback is refused', async () => {
    const { owner, phone, sittingId } = await servedTable();
    await billSitting(owner, sittingId);
    await owner.put(S, { ...on, version: 1, enabled: false });
    expect(await after(phone)).toMatchObject({ served: true, section: null });
    expect((await phone.post(`${G}/feedback`, { rating: 5, message: null })).status).toBe(403);
  });

  it('needs a guest at a table', async () => {
    const stranger = testClient();
    expect((await stranger.get(`${G}/after-service`)).status).toBe(401);
    expect((await stranger.post(`${G}/feedback`, { rating: 5, message: null })).status).toBe(401);
  });
});

describe('reading feedback (D-228)', () => {
  it('stays in the restaurant and in the member’s outlets', async () => {
    const { owner, phone, sittingId, tenant, branchId } = await servedTable();
    await billSitting(owner, sittingId);
    await phone.post(`${G}/feedback`, { rating: 5, message: null });

    const other = await tenantWithMember({ tenant: { name: 'Elsewhere' } });
    expect((await other.client.get(`${T}/feedback`)).body?.data.feedback).toEqual([]);

    const { branchId: secondBranch } = await outlet(owner);
    const here = await staff(tenant.id, 'branch_manager', [branchId]);
    const there = await staff(tenant.id, 'branch_manager', [secondBranch]);
    expect((await here.client.get(`${T}/feedback`)).body?.data.feedback).toHaveLength(1);
    expect((await there.client.get(`${T}/feedback`)).body?.data.feedback).toEqual([]);

    const waiter = await staff(tenant.id, 'waiter');
    expect((await waiter.client.get(`${T}/feedback`)).status).toBe(403);
  });
});
