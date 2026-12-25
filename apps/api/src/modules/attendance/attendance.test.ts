import { env } from 'cloudflare:workers';
import { istDayKey, type MyShiftDto, type ShiftDto } from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, staffDuty, staffShifts } from '../../db/schema';
import type { TestClient } from '../../../test/helpers/http';
import { outlet, setup, staff, T } from '../../../test/helpers/orders';

/** Attendance (Phase 7, D-243). */

const db = createDb(env.DB);
const HOUR = 3_600_000;
const S = `${T}/shifts`;

const duty = (c: TestClient, branchId: string, membershipId: string, onDuty: boolean) =>
  c.put(`${T}/branches/${branchId}/duty`, { membershipId, onDuty });
const rowsOf = (membershipId: string) =>
  db.select().from(staffShifts).where(eq(staffShifts.membershipId, membershipId)).all();
const me = async (c: TestClient) => (await c.get(`${S}/me`)).body?.data.shift as MyShiftDto;
async function list(c: TestClient, query = '') {
  const from = istDayKey(Date.now() - 3 * 24 * HOUR);
  const res = await c.get(`${S}?from=${from}&to=${istDayKey(Date.now())}${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body?.data.shifts as ShiftDto[];
}

describe('shifts from duty', () => {
  it('start and end with it, once, and move on with duty in another outlet', async () => {
    const s = await setup();
    const second = await outlet(s.owner);
    const w = await staff(s.tenant.id, 'waiter');
    await Promise.all(
      Array.from({ length: 4 }, () => duty(w.client, s.branchId, w.membershipId, true)),
    );
    expect(await rowsOf(w.membershipId)).toMatchObject([
      { branchId: s.branchId, endedAt: null, viaDuty: true },
    ]);
    // On duty in a second outlet: still one shift.
    await duty(w.client, second.branchId, w.membershipId, true);
    expect(await rowsOf(w.membershipId)).toHaveLength(1);
    // Ending "my shift" would leave them being given tables.
    expect((await w.client.post(`${S}/me/end`)).status).toBe(409);

    await duty(w.client, s.branchId, w.membershipId, false);
    const rows = await rowsOf(w.membershipId);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.branchId === s.branchId)?.endedAt).not.toBeNull();
    expect(rows.find((r) => r.branchId === second.branchId)?.endedAt).toBeNull();
    await duty(w.client, second.branchId, w.membershipId, false);
    expect((await rowsOf(w.membershipId)).every((r) => r.endedAt !== null)).toBe(true);
    expect((await me(w.client)).open).toBeNull();
  });

  it('end when the person is disabled, who is then off duty too', async () => {
    const s = await setup();
    const w = await staff(s.tenant.id, 'waiter');
    await duty(w.client, s.branchId, w.membershipId, true);
    const off = await s.owner.post(`${T}/members/${w.membershipId}/disable`);
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect((await rowsOf(w.membershipId))[0]?.endedAt).not.toBeNull();
    const left = await db
      .select()
      .from(staffDuty)
      .where(eq(staffDuty.membershipId, w.membershipId))
      .all();
    expect(left).toEqual([]);
  });
});

describe('my shift', () => {
  it('is started and ended by anyone, in an outlet of theirs, for themselves only', async () => {
    const s = await setup();
    const second = await outlet(s.owner);
    const cook = await staff(s.tenant.id, 'kitchen_staff', [s.branchId]);
    const start = (branchId: string) => cook.client.post(`${S}/me/start`, { branchId });
    expect((await start(second.branchId)).status).toBe(404);
    const [a, b] = await Promise.all([start(s.branchId), start(s.branchId)]);
    expect([a?.status, b?.status]).toEqual([200, 200]);
    expect(await rowsOf(cook.membershipId)).toHaveLength(1);
    expect((await me(cook.client)).open).toMatchObject({ branchId: s.branchId, viaDuty: false });
    expect((await me(s.owner)).open).toBeNull();
    const ended = await cook.client.post(`${S}/me/end`);
    expect(ended.body?.data.shift.open).toBeNull();
    // Ending again changes nothing.
    const before = await rowsOf(cook.membershipId);
    expect((await cook.client.post(`${S}/me/end`)).status).toBe(200);
    expect(await rowsOf(cook.membershipId)).toEqual(before);
    expect((await cook.client.get(`${S}?from=2026-01-01&to=2026-01-02`)).status).toBe(403);
  });
});

describe('corrections', () => {
  it('add and fix shifts: no overlaps, nothing in the future, all logged', async () => {
    const s = await setup();
    const w = await staff(s.tenant.id, 'waiter', [s.branchId]);
    const now = Date.now();
    const shift = (startedAt: number, endedAt: number) => ({
      membershipId: w.membershipId,
      branchId: s.branchId,
      startedAt,
      endedAt,
    });
    const day = shift(now - 30 * HOUR, now - 22 * HOUR);
    // The same shift sent twice at once is stored once.
    const twice = await Promise.all([s.owner.post(S, day), s.owner.post(S, day)]);
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409]);
    const inside = shift(now - 25 * HOUR, now - 20 * HOUR);
    expect((await s.owner.post(S, inside)).status).toBe(409);
    expect((await s.owner.post(S, shift(now - HOUR, now + HOUR))).status).toBe(422);
    expect((await s.owner.post(S, shift(now - 50 * HOUR, now - 23 * HOUR))).status).toBe(422);
    expect((await s.owner.post(S, shift(now - 22 * HOUR, now - 20 * HOUR))).status).toBe(201);

    const [later, first] = await list(s.owner);
    expect(first).toMatchObject({ workedMs: 8 * HOUR, corrected: true, editable: true });
    const url = `${S}/${first?.id}`;
    const times = { startedAt: now - 31 * HOUR, endedAt: now - 23 * HOUR };
    expect((await s.owner.put(url, { ...times, version: 1 })).status).toBe(200);
    expect((await s.owner.put(url, { ...times, version: 1 })).status).toBe(409);
    const over = { startedAt: now - 31 * HOUR, endedAt: now - 21 * HOUR, version: 2 };
    expect((await s.owner.put(url, over)).body?.error?.message).toMatch(/already have a shift/);
    expect(later).toBeDefined();
    const log = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, w.membershipId))
      .all();
    expect(log.map((l) => l.action).sort()).toEqual([
      'shift.added',
      'shift.added',
      'shift.corrected',
    ]);
  });

  it('end a forgotten shift, once the person is off duty', async () => {
    const s = await setup();
    const w = await staff(s.tenant.id, 'waiter');
    await duty(w.client, s.branchId, w.membershipId, true);
    const began = Date.now() - 40 * HOUR;
    await db
      .update(staffShifts)
      .set({ startedAt: began })
      .where(eq(staffShifts.membershipId, w.membershipId));
    const [open] = await list(s.owner);
    expect(open).toMatchObject({ endedAt: null, check: true, workedMs: 16 * HOUR });
    const fix = { startedAt: began, endedAt: began + 9 * HOUR, version: open?.version };
    expect((await s.owner.put(`${S}/${open?.id}`, fix)).status).toBe(409);
    await duty(s.owner, s.branchId, w.membershipId, false);
    const fixed = await s.owner.put(`${S}/${open?.id}`, { ...fix, version: 2 });
    expect(fixed.body?.data.shift).toMatchObject({ workedMs: 9 * HOUR, corrected: true });
  });

  it('are for people one manages, in one’s outlets and restaurant', async () => {
    const s = await setup();
    const second = await outlet(s.owner);
    const manager = await staff(s.tenant.id, 'branch_manager', [s.branchId]);
    const w = await staff(s.tenant.id, 'waiter', [s.branchId]);
    const there = await staff(s.tenant.id, 'waiter', [second.branchId]);
    const now = Date.now();
    const shift = (membershipId: string, branchId: string) => ({
      membershipId,
      branchId,
      startedAt: now - 3 * HOUR,
      endedAt: now - HOUR,
    });
    const add = async (c: TestClient, membershipId: string, branchId: string) =>
      (await c.post(S, shift(membershipId, branchId))).status;
    expect(await add(manager.client, w.membershipId, s.branchId)).toBe(201);
    expect(await add(manager.client, there.membershipId, second.branchId)).toBe(404);
    expect(await add(manager.client, there.membershipId, s.branchId)).toBe(422);
    expect(await add(manager.client, manager.membershipId, s.branchId)).toBe(403);
    expect(await add(manager.client, s.membership.id, s.branchId)).toBe(403);
    expect(await add(w.client, w.membershipId, s.branchId)).toBe(403);
    expect(await add(s.owner, s.membership.id, s.branchId)).toBe(201);
    expect(await add(s.owner, there.membershipId, second.branchId)).toBe(201);

    // The manager sees their outlet's; the owner's own shift is not theirs to change.
    const seen = await list(manager.client);
    expect(seen.map((x) => [x.membershipId, x.editable]).sort()).toEqual(
      [
        [w.membershipId, true],
        [s.membership.id, false],
      ].sort(),
    );
    const elsewhere = (await list(s.owner, `&membershipId=${there.membershipId}`))[0];
    const fix = { startedAt: now - 4 * HOUR, endedAt: now - 2 * HOUR, version: 1 };
    const url = `${S}/${elsewhere?.id}`;
    const other = await setup();
    expect((await manager.client.put(url, fix)).status).toBe(404);
    expect((await other.owner.put(url, fix)).status).toBe(404);
    expect(await list(other.owner)).toEqual([]);
    expect(await add(other.owner, w.membershipId, other.branchId)).toBe(422);
  });
});
