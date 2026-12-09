import { env } from 'cloudflare:workers';
import {
  DINING_IDLE_LIMIT_MS,
  GUEST_ACTIVITY_INTERVAL_MS,
  GUESTS_PER_TABLE_MAX,
  type MembershipRole,
} from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import {
  auditLogs,
  diningSessions,
  guestSessions,
  membershipBranches,
  rateLimits,
} from '../../db/schema';
import { sha256Hex } from '../../lib/crypto';
import { manualClock } from '../../../test/helpers/clock';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';
import { GUEST_JOIN_IP_RULE } from './service';

const db = createDb(env.DB);
const T = '/api/v1/tenant';
const G = '/api/v1/guest/session';
let seq = 0;

async function createOutlet(client: TestClient) {
  seq++;
  const res = await client.post(`${T}/branches`, {
    name: `Outlet ${seq}`,
    code: `DIN-${seq}`,
    addressLine1: 'MG Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  });
  expect(res.status).toBe(201);
  const branchId = res.body?.data.branch.id as string;
  const floor = await client.post(`${T}/branches/${branchId}/floors`, { name: 'Main' });
  return { branchId, floorId: floor.body?.data.floor.id as string };
}

async function createTable(client: TestClient, branchId: string, floorId: string) {
  const res = await client.post(`${T}/branches/${branchId}/tables`, {
    floorId,
    code: `T${++seq}`,
    seats: 4,
  });
  expect(res.status).toBe(201);
  const table = res.body?.data.table;
  return {
    tableId: table.id as string,
    code: table.code as string,
    token: table.qr.token as string,
  };
}

async function staff(tenantId: string, role: MembershipRole, branchIds: string[] | 'all' = 'all') {
  const user = await createUser();
  const m = await addMember(tenantId, user.id, { role, allBranches: branchIds === 'all' });
  if (branchIds !== 'all') {
    for (const branchId of branchIds) {
      await db
        .insert(membershipBranches)
        .values({ membershipId: m.id, branchId, tenantId, createdAt: Date.now() });
    }
  }
  return { membershipId: m.id, userId: user.id, client: await signIn(user.email, user.password) };
}

/** A restaurant with one outlet and two tables. */
async function setup() {
  const owner = await tenantWithMember();
  const { branchId, floorId } = await createOutlet(owner.client);
  const t1 = await createTable(owner.client, branchId, floorId);
  const t2 = await createTable(owner.client, branchId, floorId);
  return { ...owner, owner: owner.client, branchId, floorId, t1, t2 };
}

/** A phone: its own client (cookie jar) and IP. */
const phone = (options: Parameters<typeof testClient>[0] = {}) => testClient(options);

const join = (client: TestClient, qrToken: string, displayName?: string | null) =>
  client.post(G, displayName === undefined ? { qrToken } : { qrToken, displayName });

async function sessionsOf(tableId: string) {
  return db.select().from(diningSessions).where(eq(diningSessions.tableId, tableId)).all();
}

async function guestsOf(diningSessionId: string) {
  return db
    .select()
    .from(guestSessions)
    .where(eq(guestSessions.diningSessionId, diningSessionId))
    .all();
}

describe('joining a table', () => {
  it('the first guest opens the sitting; the cookie is HttpOnly, Secure and SameSite', async () => {
    const { t1 } = await setup();
    const guest = phone();
    const res = await join(guest, t1.token);
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const cookie = res.setCookie ?? '';
    expect(cookie).toMatch(/^__Host-dg_guest=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=43200/);

    const state = res.body?.data;
    expect(state.ended).toBeNull();
    expect(state.session).toMatchObject({
      guestNumber: 1,
      displayName: null,
      diningSession: {
        table: { id: t1.tableId, code: t1.code, floorName: 'Main' },
        guests: [{ guestNumber: 1, displayName: null, isYou: true }],
      },
    });

    const [sitting] = await sessionsOf(t1.tableId);
    expect(sitting).toMatchObject({ status: 'open', waiterMembershipId: null });
    const [row] = await guestsOf(sitting!.id);
    // Only the hash of the secret is stored.
    const secret = cookie.split(';')[0]!.split('=')[1]!;
    expect(row!.tokenHash).toBe(await sha256Hex(secret));
    expect(JSON.stringify(row)).not.toContain(secret);
    // Nothing internal leaks to the phone.
    expect(JSON.stringify(state)).not.toContain(row!.tenantId);
  });

  it('later guests join the same sitting with the next number and see each other', async () => {
    const { t1 } = await setup();
    const a = phone();
    const b = phone();
    await join(a, t1.token, 'Asha');
    const res = await join(b, t1.token);
    expect(res.status).toBe(200);
    const s = res.body?.data.session;
    expect(s.guestNumber).toBe(2);
    expect(s.diningSession.guests).toEqual([
      { guestNumber: 1, displayName: 'Asha', isYou: false },
      { guestNumber: 2, displayName: null, isYou: true },
    ]);
    expect((await a.get(G)).body?.data.session.diningSession.guests).toEqual([
      { guestNumber: 1, displayName: 'Asha', isYou: true },
      { guestNumber: 2, displayName: null, isYou: false },
    ]);
    expect(await sessionsOf(t1.tableId)).toHaveLength(1);
  });

  it('a phone already at the table keeps its place (and can set its name)', async () => {
    const { t1 } = await setup();
    const a = phone();
    const first = await join(a, t1.token);
    const again = await join(a, t1.token, 'Ravi');
    expect(again.status).toBe(200);
    expect(again.body?.data.session.id).toBe(first.body?.data.session.id);
    expect(again.body?.data.session.displayName).toBe('Ravi');
    const [sitting] = await sessionsOf(t1.tableId);
    expect(await guestsOf(sitting!.id)).toHaveLength(1);
  });

  it('guests joining at the same moment share one sitting, with distinct numbers', async () => {
    const { t1 } = await setup();
    const phones = Array.from({ length: 6 }, () => phone());
    const results = await Promise.all(phones.map((p) => join(p, t1.token)));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(200));
    const sittings = await sessionsOf(t1.tableId);
    expect(sittings).toHaveLength(1);
    const numbers = (await guestsOf(sittings[0]!.id)).map((g) => g.guestNumber).sort();
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('a phone that joins another table leaves the first one', async () => {
    const { t1, t2 } = await setup();
    const a = phone();
    const b = phone();
    await join(a, t1.token);
    await join(b, t1.token);
    const moved = await join(a, t2.token);
    expect(moved.status).toBe(200);
    expect(moved.body?.data.session.diningSession.table.id).toBe(t2.tableId);
    const [first] = await sessionsOf(t1.tableId);
    const rows = await guestsOf(first!.id);
    expect(rows.find((g) => g.guestNumber === 1)).toMatchObject({ endReason: 'moved' });
    expect((await b.get(G)).body?.data.session.diningSession.guests).toHaveLength(1);
  });

  it('copies the table waiter into the sitting', async () => {
    const { tenant, owner, t1 } = await setup();
    const w = await staff(tenant.id, 'waiter');
    await owner.put(`${T}/tables/${t1.tableId}/assignment`, {
      waiterMembershipId: w.membershipId,
    });
    await join(phone(), t1.token);
    const [sitting] = await sessionsOf(t1.tableId);
    expect(sitting!.waiterMembershipId).toBe(w.membershipId);
  });

  it('refuses unknown, malformed and archived QR codes', async () => {
    const { owner, t1 } = await setup();
    expect((await join(phone(), 'x'.repeat(32))).status).toBe(404);
    const bad = await join(phone(), 'not a token');
    expect(bad.status).toBe(422);
    expect((await phone().post(G, { qrToken: t1.token, tenantId: 'x' })).status).toBe(422);
    await owner.post(`${T}/tables/${t1.tableId}/archive`);
    expect((await join(phone(), t1.token)).status).toBe(404);
  });

  it(`allows at most ${GUESTS_PER_TABLE_MAX} phones at one table`, async () => {
    const { t1 } = await setup();
    for (let i = 0; i < GUESTS_PER_TABLE_MAX; i++) {
      expect((await join(phone(), t1.token)).status).toBe(200);
    }
    const full = await join(phone(), t1.token);
    expect(full.status).toBe(409);
    expect(full.body?.error.message).toMatch(/already has 20 guests/);
    expect(full.setCookie).toBeNull();
  });

  it('is rate limited per IP address', async () => {
    const { t1 } = await setup();
    const ip = '10.7.7.7';
    await db.insert(rateLimits).values({
      key: `guest-join:ip:${ip}`,
      count: GUEST_JOIN_IP_RULE.limit,
      windowStart:
        Math.floor(Date.now() / GUEST_JOIN_IP_RULE.windowMs) * GUEST_JOIN_IP_RULE.windowMs,
    });
    expect((await join(phone({ ip }), t1.token)).status).toBe(429);
    expect(await sessionsOf(t1.tableId)).toHaveLength(0);
  });

  it('refuses a join sent from another site', async () => {
    const { t1 } = await setup();
    const res = await phone().request(
      'POST',
      G,
      { qrToken: t1.token },
      {
        origin: 'https://evil.example',
      },
    );
    expect(res.status).toBe(403);
  });
});

describe('a guest at the table', () => {
  it('reads nothing without a cookie, and a forged cookie is cleared', async () => {
    const none = await phone().get(G);
    expect(none.status).toBe(200);
    expect(none.body?.data).toEqual({ session: null, ended: null, phoneVerification: false });
    expect(none.setCookie).toBeNull();
    const forged = await phone().get(G, { cookie: `__Host-dg_guest=${'a'.repeat(43)}` });
    expect(forged.body?.data).toEqual({ session: null, ended: null, phoneVerification: false });
    expect(forged.setCookie).toMatch(/^__Host-dg_guest=;/);
  });

  it('sets and clears a first name; names are checked', async () => {
    const { t1 } = await setup();
    const a = phone();
    await join(a, t1.token);
    const named = await a.patch(G, { displayName: '  Zoë  ' });
    expect(named.status).toBe(200);
    expect(named.body?.data.session.displayName).toBe('Zoë');
    expect((await a.patch(G, { displayName: '<b>x</b>' })).status).toBe(422);
    expect((await a.patch(G, { displayName: 'x'.repeat(31) })).status).toBe(422);
    const cleared = await a.patch(G, { displayName: '' });
    expect(cleared.body?.data.session.displayName).toBeNull();
    expect((await phone().patch(G, { displayName: 'Nobody' })).status).toBe(401);
  });

  it('leaving ends only this phone; the sitting stays open', async () => {
    const { t1 } = await setup();
    const a = phone();
    const b = phone();
    await join(a, t1.token);
    await join(b, t1.token);
    const left = await a.delete(G);
    expect(left.status).toBe(200);
    expect(left.body?.data).toEqual({ session: null, ended: 'left', phoneVerification: false });
    expect(left.setCookie).toMatch(/^__Host-dg_guest=;/);
    expect((await a.get(G)).body?.data.session).toBeNull();
    const [sitting] = await sessionsOf(t1.tableId);
    expect(sitting!.status).toBe('open');
    expect((await b.get(G)).body?.data.session.diningSession.guests).toEqual([
      { guestNumber: 2, displayName: null, isYou: true },
    ]);
    // Leaving again is not an error.
    expect((await a.delete(G)).status).toBe(200);
  });

  it('reading counts as activity at most every few minutes, and renews the cookie', async () => {
    const { t1 } = await setup();
    const clock = manualClock(Date.now());
    const a = phone({ clock });
    await join(a, t1.token);
    const [before] = await sessionsOf(t1.tableId);
    clock.advance(60_000);
    const quiet = await a.get(G);
    expect(quiet.setCookie).toBeNull();
    clock.advance(GUEST_ACTIVITY_INTERVAL_MS);
    const renewed = await a.get(G);
    expect(renewed.setCookie).toMatch(/^__Host-dg_guest=[A-Za-z0-9_-]{43};.*Max-Age=43200/);
    const [after] = await sessionsOf(t1.tableId);
    expect(after!.lastActivityAt).toBe(clock.now());
    expect(after!.lastActivityAt).toBeGreaterThan(before!.lastActivityAt);
  });

  it('an idle sitting is over: phones see it expired, and the next guest starts afresh', async () => {
    const { owner, branchId, t1 } = await setup();
    const a = phone();
    await join(a, t1.token);
    const [old] = await sessionsOf(t1.tableId);
    const longAgo = Date.now() - DINING_IDLE_LIMIT_MS - 60_000;
    await db
      .update(diningSessions)
      .set({ openedAt: longAgo, lastActivityAt: longAgo })
      .where(eq(diningSessions.id, old!.id));

    const list = await owner.get(`${T}/branches/${branchId}/dining-sessions`);
    expect(list.body?.data.sessions[0]).toMatchObject({ id: old!.id, idle: true });

    const stale = await a.get(G);
    expect(stale.body?.data).toEqual({ session: null, ended: 'expired', phoneVerification: false });
    expect(stale.setCookie).toMatch(/^__Host-dg_guest=;/);

    const fresh = await join(phone(), t1.token);
    expect(fresh.body?.data.session.guestNumber).toBe(1);
    const sittings = await sessionsOf(t1.tableId);
    expect(sittings.find((s) => s.id === old!.id)).toMatchObject({
      status: 'closed',
      closeReason: 'expired',
      closedByUserId: null,
    });
    expect(sittings.filter((s) => s.status === 'open')).toHaveLength(1);
    expect((await guestsOf(old!.id))[0]).toMatchObject({ endReason: 'session_closed' });
  });
});

describe('staff and open tables', () => {
  it('lists the outlet’s open tables with their guests and waiter', async () => {
    const { tenant, owner, branchId, t1, t2 } = await setup();
    const w = await staff(tenant.id, 'waiter', [branchId]);
    await owner.put(`${T}/tables/${t2.tableId}/assignment`, {
      waiterMembershipId: w.membershipId,
    });
    await join(phone(), t1.token, 'Asha');
    await join(phone(), t1.token);
    await join(phone(), t2.token);
    const res = await w.client.get(`${T}/branches/${branchId}/dining-sessions`);
    expect(res.status).toBe(200);
    expect(res.res.headers.get('cache-control')).toBe('no-store');
    const sessions = res.body?.data.sessions;
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({
      table: { id: t1.tableId, code: t1.code, floorName: 'Main' },
      status: 'open',
      idle: false,
      waiter: null,
      guests: [
        { guestNumber: 1, displayName: 'Asha' },
        { guestNumber: 2, displayName: null },
      ],
    });
    expect(sessions[1].waiter).toMatchObject({ membershipId: w.membershipId });
    expect(JSON.stringify(sessions)).not.toContain('tokenHash');
  });

  it('a waiter closes a table: guests are told, it is audited, and the next scan starts anew', async () => {
    const { tenant, branchId, t1 } = await setup();
    const w = await staff(tenant.id, 'waiter', [branchId]);
    const a = phone();
    await join(a, t1.token);
    const [sitting] = await sessionsOf(t1.tableId);

    const res = await w.client.post(`${T}/dining-sessions/${sitting!.id}/close`);
    expect(res.status).toBe(200);
    expect(res.body?.data.session).toMatchObject({
      status: 'closed',
      closeReason: 'closed_by_staff',
      closedBy: { userId: w.userId },
      guests: [{ guestNumber: 1 }],
    });
    expect((await a.get(G)).body?.data).toEqual({
      session: null,
      ended: 'session_closed',
      phoneVerification: false,
    });

    const again = await w.client.post(`${T}/dining-sessions/${sitting!.id}/close`);
    expect(again.status).toBe(409);
    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.entityId, sitting!.id)))
      .all();
    expect(audit.map((l) => l.action)).toEqual(['dining_session.closed']);
    expect(audit[0]).toMatchObject({ actorUserId: w.userId, entityType: 'dining_session' });

    const next = await join(a, t1.token);
    expect(next.body?.data.session.guestNumber).toBe(1);
    expect(next.body?.data.session.diningSession.id).not.toBe(sitting!.id);
  });

  it('two staff closing at once give one close', async () => {
    const { tenant, owner, t1 } = await setup();
    const w = await staff(tenant.id, 'counter');
    await join(phone(), t1.token);
    const [sitting] = await sessionsOf(t1.tableId);
    const results = await Promise.all([
      owner.post(`${T}/dining-sessions/${sitting!.id}/close`),
      w.client.post(`${T}/dining-sessions/${sitting!.id}/close`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const audit = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, sitting!.id))
      .all();
    expect(audit).toHaveLength(1);
  });

  it('roles without the permission cannot close; other outlets and restaurants see nothing', async () => {
    const { tenant, owner, branchId, t1 } = await setup();
    await join(phone(), t1.token);
    const [sitting] = await sessionsOf(t1.tableId);
    const close = `${T}/dining-sessions/${sitting!.id}/close`;

    const kitchen = await staff(tenant.id, 'kitchen_staff');
    expect((await kitchen.client.get(`${T}/dining-sessions/${sitting!.id}`)).status).toBe(200);
    expect((await kitchen.client.post(close)).status).toBe(403);

    const other = await createOutlet(owner);
    const elsewhere = await staff(tenant.id, 'waiter', [other.branchId]);
    expect((await elsewhere.client.post(close)).status).toBe(404);
    expect((await elsewhere.client.get(`${T}/branches/${branchId}/dining-sessions`)).status).toBe(
      404,
    );

    const stranger = await tenantWithMember();
    expect((await stranger.client.post(close)).status).toBe(404);
    expect((await stranger.client.get(`${T}/dining-sessions/${sitting!.id}`)).status).toBe(404);
    expect((await stranger.client.get(`${T}/branches/${branchId}/dining-sessions`)).status).toBe(
      404,
    );
    expect((await sessionsOf(t1.tableId))[0]!.status).toBe('open');
  });

  it('archiving a table or an outlet ends its sittings', async () => {
    const { owner, branchId, t1, t2 } = await setup();
    const a = phone();
    const b = phone();
    await join(a, t1.token);
    await join(b, t2.token);

    expect((await owner.post(`${T}/tables/${t1.tableId}/archive`)).status).toBe(200);
    expect((await sessionsOf(t1.tableId))[0]).toMatchObject({
      status: 'closed',
      closeReason: 'table_archived',
      closedByUserId: null,
    });
    expect((await a.get(G)).body?.data.ended).toBe('session_closed');
    expect((await b.get(G)).body?.data.session).not.toBeNull();

    expect((await owner.post(`${T}/branches/${branchId}/archive`)).status).toBe(200);
    expect((await sessionsOf(t2.tableId))[0]).toMatchObject({ closeReason: 'table_archived' });
    expect((await b.get(G)).body?.data.ended).toBe('session_closed');
  });

  it('the database allows one open sitting per table', async () => {
    const { tenant, branchId, t1 } = await setup();
    const row = {
      tenantId: tenant.id,
      branchId,
      tableId: t1.tableId,
      status: 'open' as const,
      openedAt: 1,
      lastActivityAt: 1,
    };
    await db.insert(diningSessions).values({ ...row, id: crypto.randomUUID() });
    await expect(
      db.insert(diningSessions).values({ ...row, id: crypto.randomUUID() }),
    ).rejects.toThrow();
  });
});
