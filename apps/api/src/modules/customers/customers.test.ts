import { env } from 'cloudflare:workers';
import { OTP_MAX_ATTEMPTS, OTP_RESEND_AFTER_MS, OTP_TTL_MS } from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { customers, guestSessions, otpChallenges, outboxEvents, rateLimits } from '../../db/schema';
import { newId } from '../../lib/id';
import type { OtpMessage, OtpSender } from '../../lib/otp';
import { manualClock } from '../../../test/helpers/clock';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { tenantWithMember } from '../../../test/helpers/tenants';
import { OTP_SEND_GUEST_RULE, OTP_SEND_PHONE_RULE } from './service';

const db = createDb(env.DB);
const T = '/api/v1/tenant';
const G = '/api/v1/guest/session';
let seq = 0;
// The per-number send limit spans every restaurant, so each test gets its own number.
// All end in 3210, so the masked form is the same.
let PHONE = '';
let E164 = '';
beforeEach(() => {
  seq++;
  PHONE = `9${String(seq).padStart(5, '0')} 3210`;
  E164 = `+91${PHONE.replace(' ', '')}`;
});

/** A restaurant with one outlet and two tables; returns their QR tokens. */
async function restaurant(name = 'Spice Route') {
  const owner = await tenantWithMember({ tenant: { name } });
  const outlet = await owner.client.post(`${T}/branches`, {
    name: 'Main',
    code: `OTP-${newId().slice(0, 8).toUpperCase()}`,
    addressLine1: 'MG Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  });
  const branchId = outlet.body?.data.branch.id as string;
  const floor = await owner.client.post(`${T}/branches/${branchId}/floors`, { name: 'Main' });
  const floorId = floor.body?.data.floor.id as string;
  const tokens: string[] = [];
  for (const code of ['T1', 'T2']) {
    const t = await owner.client.post(`${T}/branches/${branchId}/tables`, {
      floorId,
      code,
      seats: 4,
    });
    tokens.push(t.body?.data.table.qr.token as string);
  }
  return { ...owner, owner: owner.client, branchId, tokens: tokens as [string, string] };
}

/** A sender that records what it would send. */
function recorder(): { sent: OtpMessage[]; sender: OtpSender } {
  const sent: OtpMessage[] = [];
  return {
    sent,
    sender: {
      name: 'test',
      send: async (message) => {
        sent.push(message);
        return {};
      },
    },
  };
}

/** A phone already at a table, with a recording sender and its own clock. */
async function seated(
  token: string,
  sender: OtpSender | null = recorder().sender,
  start = Date.now(),
) {
  const clock = manualClock(start);
  const phone = testClient({ clock, otpSender: sender });
  expect((await phone.post(G, { qrToken: token })).status).toBe(200);
  return { phone, clock };
}

const askCode = (phone: TestClient, number = PHONE) =>
  phone.post(`${G}/phone/code`, { phone: number });
const verify = (phone: TestClient, challengeId: string, code: string) =>
  phone.post(`${G}/phone/verify`, { challengeId, code });

async function guestRow(phone: TestClient) {
  const id = (await phone.get(G)).body?.data.session.id as string;
  return db.select().from(guestSessions).where(eq(guestSessions.id, id)).get();
}

describe('phone verification', () => {
  it('is not offered when no provider is configured', async () => {
    const { tokens } = await restaurant();
    const { phone } = await seated(tokens[0], null);
    expect((await phone.get(G)).body?.data.phoneVerification).toBe(false);
    const res = await askCode(phone);
    expect(res.status).toBe(503);
    expect(await db.select().from(otpChallenges).all()).not.toContainEqual(
      expect.objectContaining({ phone: E164 }),
    );
  });

  it('sends a code, accepts it once, and links the guest to a customer', async () => {
    const { tenant, owner, branchId, tokens } = await restaurant();
    const { sent, sender } = recorder();
    const { phone } = await seated(tokens[0], sender);
    expect((await phone.get(G)).body?.data.phoneVerification).toBe(true);

    const res = await askCode(phone);
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const challenge = res.body?.data;
    expect(challenge).toMatchObject({ phoneMasked: '+91 ••••••3210' });
    expect(challenge.devCode).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      phone: E164,
      restaurantName: 'Spice Route',
      expiresInMinutes: 5,
    });
    const code = sent[0]!.code;
    expect(code).toMatch(/^\d{6}$/);

    // Only a hash is stored.
    const row = await db
      .select()
      .from(otpChallenges)
      .where(eq(otpChallenges.id, challenge.challengeId))
      .get();
    expect(row).toMatchObject({ phone: E164, provider: 'test', attempts: 0, consumedAt: null });
    expect(row!.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(`"${code}"`);

    const wrong = code === '000000' ? '111111' : '000000';
    const bad = await verify(phone, challenge.challengeId, wrong);
    expect(bad.status).toBe(422);
    expect(bad.body?.error.details.fields).toEqual([
      { path: 'code', message: 'That code is not right. 4 tries left.' },
    ]);

    const good = await verify(phone, challenge.challengeId, code);
    expect(good.status).toBe(200);
    expect(good.body?.data.session.phone).toBe('+91 ••••••3210');
    const customer = await db
      .select()
      .from(customers)
      .where(eq(customers.tenantId, tenant.id))
      .get();
    expect(customer).toMatchObject({ phone: E164 });
    expect((await guestRow(phone))?.customerId).toBe(customer!.id);
    // Staff screens and the table hear about it (Task 3.1), without the number.
    const announced = await db
      .select()
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.entityId, (await guestRow(phone))!.id),
          eq(outboxEvents.type, 'dining.guest_updated'),
        ),
      )
      .all();
    expect(announced).toHaveLength(1);
    expect(announced[0]?.deliveredAt).not.toBeNull();
    expect(JSON.stringify(announced)).not.toContain(E164.slice(3));

    // Used up.
    expect((await verify(phone, challenge.challengeId, code)).status).toBe(409);

    // Staff see that the guest is verified, not the number.
    const list = await owner.get(`${T}/branches/${branchId}/dining-sessions`);
    expect(list.body?.data.sessions[0].guests[0]).toMatchObject({ verified: true });
    expect(JSON.stringify(list.body)).not.toContain(E164.slice(3));
  });

  it('keeps one customer per number in a restaurant, and none shared between restaurants', async () => {
    const a = await restaurant('A');
    const b = await restaurant('B');
    for (const token of [a.tokens[0], a.tokens[1], b.tokens[0]]) {
      const { sent, sender } = recorder();
      const { phone } = await seated(token, sender);
      const res = await askCode(phone);
      expect((await verify(phone, res.body?.data.challengeId, sent[0]!.code)).status).toBe(200);
    }
    const rows = await db.select().from(customers).where(eq(customers.phone, E164)).all();
    const mine = rows.filter((r) => r.tenantId === a.tenant.id || r.tenantId === b.tenant.id);
    expect(mine.map((r) => r.tenantId).sort()).toEqual([a.tenant.id, b.tenant.id].sort());
  });

  it(`allows ${OTP_MAX_ATTEMPTS} tries per code`, async () => {
    const { tokens } = await restaurant();
    const { sent, sender } = recorder();
    const { phone } = await seated(tokens[0], sender);
    const id = (await askCode(phone)).body?.data.challengeId as string;
    const code = sent[0]!.code;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 1; i <= OTP_MAX_ATTEMPTS; i++) {
      expect((await verify(phone, id, wrong)).status).toBe(422);
    }
    const locked = await verify(phone, id, code);
    expect(locked.status).toBe(409);
    expect(locked.body?.error.message).toMatch(/Too many wrong codes/);
  });

  it('concurrent tries cannot go past the limit', async () => {
    const { tokens } = await restaurant();
    const { sent, sender } = recorder();
    const { phone } = await seated(tokens[0], sender);
    const id = (await askCode(phone)).body?.data.challengeId as string;
    const wrong = sent[0]!.code === '000000' ? '111111' : '000000';
    const results = await Promise.all(Array.from({ length: 10 }, () => verify(phone, id, wrong)));
    expect(results.filter((r) => r.status === 422)).toHaveLength(OTP_MAX_ATTEMPTS);
    const row = await db.select().from(otpChallenges).where(eq(otpChallenges.id, id)).get();
    expect(row!.attempts).toBe(OTP_MAX_ATTEMPTS);
  });

  it('a code expires, and a new code ends the old one', async () => {
    const { tokens } = await restaurant();
    const { sent, sender } = recorder();
    const { phone, clock } = await seated(tokens[0], sender);
    const first = (await askCode(phone)).body?.data;
    expect(first.resendAfter).toBe(clock.now() + OTP_RESEND_AFTER_MS);

    const tooSoon = await askCode(phone);
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.res.headers.get('retry-after')).toBe('30');

    clock.advance(OTP_RESEND_AFTER_MS);
    const second = (await askCode(phone)).body?.data;
    const old = await verify(phone, first.challengeId, sent[0]!.code);
    expect(old.status).toBe(409);
    expect(old.body?.error.message).toMatch(/expired/);

    clock.advance(OTP_TTL_MS);
    expect((await verify(phone, second.challengeId, sent[1]!.code)).status).toBe(409);
  });

  it('limits codes per guest', async () => {
    const { tokens } = await restaurant();
    // Start at the top of the hour so the limit's window does not roll over mid-test.
    const hour = OTP_SEND_GUEST_RULE.windowMs;
    const { phone, clock } = await seated(
      tokens[0],
      undefined,
      Math.floor(Date.now() / hour) * hour,
    );
    for (let i = 0; i < OTP_SEND_GUEST_RULE.limit; i++) {
      // Different numbers, so only the per-guest limit applies.
      expect((await askCode(phone, `9${String(seq).padStart(5, '0')}000${i}`)).status).toBe(200);
      clock.advance(OTP_RESEND_AFTER_MS);
    }
    expect((await askCode(phone)).status).toBe(429);
  });

  it('limits codes per number across every restaurant, and per IP address', async () => {
    const { tokens } = await restaurant();
    const windowStart = (ms: number) => Math.floor(Date.now() / ms) * ms;
    const number = '9123456780';
    await db.insert(rateLimits).values({
      key: `otp-send:phone:+91${number}`,
      count: OTP_SEND_PHONE_RULE.limit,
      windowStart: windowStart(OTP_SEND_PHONE_RULE.windowMs),
    });
    const { phone } = await seated(tokens[0]);
    expect((await askCode(phone, number)).status).toBe(429);

    const ip = '10.66.0.1';
    await db.insert(rateLimits).values({
      key: `otp-send:ip:${ip}`,
      count: 30,
      windowStart: windowStart(60 * 60 * 1000),
    });
    const sameIp = testClient({ ip, otpSender: recorder().sender });
    await sameIp.post(G, { qrToken: tokens[0] });
    expect((await askCode(sameIp)).status).toBe(429);
  });

  it('needs a place at a table, and only the guest who asked can use the code', async () => {
    const { tokens } = await restaurant();
    const nobody = testClient({ otpSender: recorder().sender });
    expect((await askCode(nobody)).status).toBe(401);

    const { sent, sender } = recorder();
    const { phone } = await seated(tokens[0], sender);
    const id = (await askCode(phone)).body?.data.challengeId as string;
    const { phone: other } = await seated(tokens[0]);
    expect((await verify(other, id, sent[0]!.code)).status).toBe(404);
    expect((await verify(nobody, id, sent[0]!.code)).status).toBe(401);
  });

  it('checks the number and the code format', async () => {
    const { tokens } = await restaurant();
    const { phone } = await seated(tokens[0]);
    const bad = await askCode(phone, '12345');
    expect(bad.status).toBe(422);
    expect(bad.body?.error.details.fields[0].message).toBe('Enter a 10-digit Indian mobile number');
    expect((await verify(phone, newId(), '12ab56')).status).toBe(422);
  });

  it('a failed send leaves no usable code', async () => {
    const { tokens } = await restaurant();
    const sender: OtpSender = {
      name: 'broken',
      send: async () => {
        throw new Error('provider down');
      },
    };
    const { phone } = await seated(tokens[0], sender);
    const res = await askCode(phone);
    expect(res.status).toBe(503);
    const guest = await guestRow(phone);
    const rows = await db
      .select()
      .from(otpChallenges)
      .where(eq(otpChallenges.guestSessionId, guest!.id))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.expiresAt).toBeLessThanOrEqual(Date.now());
  });

  it('the dev provider returns the code only in local and test environments', async () => {
    const { tokens } = await restaurant();
    const dev = testClient({ env: { OTP_PROVIDER: 'dev' } });
    await dev.post(G, { qrToken: tokens[0] });
    expect((await dev.get(G)).body?.data.phoneVerification).toBe(true);
    const res = await askCode(dev);
    expect(res.body?.data.devCode).toMatch(/^\d{6}$/);
    expect((await verify(dev, res.body?.data.challengeId, res.body?.data.devCode)).status).toBe(
      200,
    );

    const prod = testClient({ env: { OTP_PROVIDER: 'dev', APP_ENV: 'production' } });
    await prod.post(G, { qrToken: tokens[1] });
    expect((await prod.get(G)).body?.data.phoneVerification).toBe(false);
    expect((await askCode(prod)).status).toBe(503);

    const typo = testClient({ env: { OTP_PROVIDER: 'msg91-typo' } });
    await typo.post(G, { qrToken: tokens[1] });
    expect((await typo.get(G)).body?.data.phoneVerification).toBe(false);
  });

  it('a guest can remove the number; it stays verified on moving tables in the restaurant', async () => {
    const { tokens } = await restaurant();
    const { sent, sender } = recorder();
    const { phone } = await seated(tokens[0], sender);
    const id = (await askCode(phone)).body?.data.challengeId as string;
    await verify(phone, id, sent[0]!.code);

    const moved = await phone.post(G, { qrToken: tokens[1] });
    expect(moved.body?.data.session.diningSession.table.code).toBe('T2');
    expect(moved.body?.data.session.phone).toBe('+91 ••••••3210');

    const removed = await phone.delete(`${G}/phone`);
    expect(removed.status).toBe(200);
    expect(removed.body?.data.session.phone).toBeNull();
    expect(await db.select().from(customers).where(eq(customers.phone, E164)).all()).not.toEqual(
      [],
    );

    // Leaving and joining again starts unverified.
    await verify(phone, id, sent[0]!.code);
    await phone.delete(G);
    const again = await phone.post(G, { qrToken: tokens[0] });
    expect(again.body?.data.session.phone).toBeNull();
  });

  it('the database keeps numbers in one form and one customer per number', async () => {
    const { tenant } = await restaurant();
    const row = { tenantId: tenant.id, createdAt: 1, lastVerifiedAt: 1 };
    await expect(
      db.insert(customers).values({ ...row, id: newId(), phone: '9876543210' }),
    ).rejects.toThrow();
    await db.insert(customers).values({ ...row, id: newId(), phone: '+919000000001' });
    await expect(
      db.insert(customers).values({ ...row, id: newId(), phone: '+919000000001' }),
    ).rejects.toThrow();
  });
});
