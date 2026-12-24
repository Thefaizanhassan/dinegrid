import type {
  FeedbackDto,
  FeedbackSummaryDto,
  GuestAfterServiceDto,
  ReviewSettingsDto,
} from '@dinegrid/shared';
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

describe('following feedback up (6.4, D-239)', () => {
  async function complaint() {
    const s = await servedTable();
    await billSitting(s.owner, s.sittingId);
    const sent = await s.phone.post(`${G}/feedback`, {
      rating: 2,
      food: 4,
      service: 1,
      ambience: null,
      kind: 'complaint',
      message: 'We waited an hour',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const [item] = (await s.owner.get(`${T}/feedback`)).body?.data.feedback as FeedbackDto[];
    if (!item) throw new Error('no feedback');
    return { ...s, item };
  }

  it('keeps the parts rated and the kind, and filters by them', async () => {
    const { owner, item, branchId } = await complaint();
    expect(item).toMatchObject({
      rating: 2,
      food: 4,
      service: 1,
      ambience: null,
      kind: 'complaint',
      status: 'new',
      note: null,
      handledBy: null,
    });
    const count = async (q: string) =>
      (await owner.get(`${T}/feedback?${q}`)).body?.data.feedback.length as number;
    expect(await count('kind=complaint&status=new')).toBe(1);
    expect(await count(`branchId=${branchId}`)).toBe(1);
    expect(await count('kind=compliment')).toBe(0);
    expect(await count('status=resolved')).toBe(0);
  });

  it('is resolved with a note once, by managers, in the activity log', async () => {
    const { owner, tenant, item, phone } = await complaint();
    const url = `${T}/feedback/${item.id}`;
    const body = { version: 1, status: 'resolved', note: 'Called, sorry, free dessert' };
    const { client } = await staff(tenant.id, 'accountant');
    expect((await client.patch(url, body)).status).toBe(403);
    const done = await owner.patch(url, body);
    expect(done.body?.data.feedback).toMatchObject({
      status: 'resolved',
      note: body.note,
      version: 2,
      handledBy: { displayName: expect.any(String) },
    });
    expect((await owner.patch(url, body)).status).toBe(409);
    const log = await owner.get(`${T}/audit-logs?action=feedback.updated`);
    expect(log.body?.data.entries).toHaveLength(1);
    // The note is for the restaurant only.
    expect(JSON.stringify(await after(phone))).not.toContain('dessert');
    const other = await tenantWithMember();
    expect((await other.client.patch(url, { ...body, version: 2 })).status).toBe(404);
  });

  it('sums up ratings and open complaints for the member’s outlets', async () => {
    const { owner, tenant, item } = await complaint();
    const summary = async (client: TestClient) =>
      (await client.get(`${T}/feedback/summary`)).body?.data.summary as FeedbackSummaryDto;
    const all = await summary(owner);
    expect(all).toMatchObject({
      last30: { count: 1, overall: 200, food: 400, service: 100, ambience: null },
      previous30: { count: 0, overall: null },
      stars: [0, 1, 0, 0, 0],
      openComplaints: 1,
    });
    expect(all.weeks).toHaveLength(8);
    expect(all.weeks.at(-1)).toMatchObject({ count: 1, averageCenti: 200 });
    const second = await outlet(owner);
    const { client } = await staff(tenant.id, 'branch_manager', [second.branchId]);
    expect(await summary(client)).toMatchObject({ last30: { count: 0 }, openComplaints: 0 });
    expect(
      (await client.get(`${T}/feedback?branchId=${item.branch.id}`)).body?.data.feedback,
    ).toEqual([]);
    await owner.patch(`${T}/feedback/${item.id}`, { version: 1, status: 'resolved', note: null });
    expect((await summary(owner)).openComplaints).toBe(0);
  });
});
