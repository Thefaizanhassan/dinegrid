import { env } from 'cloudflare:workers';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs, branches, users } from '../../db/schema';
import { testClient } from '../../../test/helpers/http';
import { tenantWithMember } from '../../../test/helpers/tenants';
import { createUser, invitee, markEmailVerified, TEST_PASSWORD } from '../../../test/helpers/users';
import { auditNames } from './repo';
import { mentionedIds } from './service';

const db = createDb(env.DB);
const PASSWORD = 'a long enough password';

function entries(where: { entityId?: string; actor?: string }) {
  const q = db.select().from(auditLogs);
  const filtered = where.entityId
    ? q.where(eq(auditLogs.entityId, where.entityId))
    : q.where(eq(auditLogs.actorUserId, where.actor!));
  return filtered.orderBy(asc(auditLogs.id)).all();
}

const outlet = (code: string) => ({
  name: `Outlet ${code}`,
  code,
  addressLine1: 'Road',
  city: 'Bengaluru',
  stateCode: '29',
  postalCode: '560001',
});

describe('audit entries for existing flows', () => {
  it('registration records tenant.registered by the new owner', async () => {
    const client = testClient({ ip: '10.9.0.1' });
    const email = `audit-reg-${Date.now()}@example.com`;
    const res = await client.post('/api/v1/registration', {
      restaurantName: 'Audit Cafe',
      slug: `audit-cafe-${Date.now()}`,
      ownerName: 'Asha',
      email,
      password: PASSWORD,
      phone: '+919876543210',
    });
    expect(res.status).toBe(201);
    const tenantId = res.body?.data.tenant.id as string;
    const [entry] = await entries({ entityId: tenantId });
    const owner = await db.select().from(users).where(eq(users.email, email)).get();
    expect(entry).toMatchObject({
      tenantId,
      action: 'tenant.registered',
      entityType: 'tenant',
      actorUserId: owner?.id,
      ip: '10.9.0.1',
    });
    expect(JSON.stringify(entry?.data)).not.toContain(PASSWORD);
  });

  it('sign-ins, failed sign-ins and password changes are recorded without secrets', async () => {
    const user = await createUser();
    const client = testClient();
    expect(
      (await client.post('/api/v1/auth/login', { email: user.email, password: 'nope nope' }))
        .status,
    ).toBe(401);
    await client.post('/api/v1/auth/login', { email: user.email, password: TEST_PASSWORD });
    await client.post('/api/v1/auth/change-password', {
      currentPassword: TEST_PASSWORD,
      newPassword: PASSWORD,
    });
    const log = await entries({ entityId: user.id });
    expect(log.map((e) => e.action)).toEqual([
      'auth.login_failed',
      'auth.login_succeeded',
      'auth.password_changed',
    ]);
    for (const e of log) {
      expect(e.tenantId).toBeNull();
      const text = JSON.stringify(e.data);
      expect(text).not.toContain(TEST_PASSWORD);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain('pbkdf2');
    }
  });

  it('outlet changes record what changed', async () => {
    const { tenant, user, client } = await tenantWithMember();
    const created = await client.post('/api/v1/tenant/branches', outlet('AUD-1'));
    const id = created.body?.data.branch.id as string;
    await client.patch(`/api/v1/tenant/branches/${id}`, { name: 'Renamed' });
    await client.patch(`/api/v1/tenant/branches/${id}`, { name: 'Renamed' }); // no change
    await client.post(`/api/v1/tenant/branches/${id}/archive`);
    await client.post(`/api/v1/tenant/branches/${id}/archive`); // already archived
    await client.post(`/api/v1/tenant/branches/${id}/restore`);

    const log = await entries({ entityId: id });
    expect(log.map((e) => e.action)).toEqual([
      'branch.created',
      'branch.updated',
      'branch.archived',
      'branch.restored',
    ]);
    expect(log[1]?.data).toEqual({ changes: { name: { from: 'Outlet AUD-1', to: 'Renamed' } } });
    for (const e of log) expect(e).toMatchObject({ tenantId: tenant.id, actorUserId: user.id });
  });

  it('the log names what its ids stand for, within the restaurant only', async () => {
    const { tenant, client } = await tenantWithMember();
    const created = await client.post('/api/v1/tenant/branches', outlet('AUD-N'));
    const id = created.body?.data.branch.id as string;
    const res = await client.get('/api/v1/tenant/audit-logs?action=branch.created');
    expect(res.status).toBe(200);
    expect(res.body?.data.names[id]).toBe('Outlet AUD-N');

    const other = await tenantWithMember();
    expect(await auditNames(db, [id], other.tenant.id)).toEqual({});
    expect(await auditNames(db, [id], tenant.id)).toEqual({ [id]: 'Outlet AUD-N' });
  });

  it('finds ids anywhere in an entry, changes included', () => {
    const a = '0190d7a4-0000-7000-8000-000000000001';
    const b = '0190d7a4-0000-7000-8000-000000000002';
    const c = '0190d7a4-0000-7000-8000-000000000003';
    const ids = mentionedIds([
      { entityId: a, data: { changes: { addonGroupIds: { from: [], to: [b] } }, tableCode: 'T1' } },
      { entityId: a, data: { waiterMembershipId: c } },
    ]);
    expect(ids.sort()).toEqual([a, b, c]);
  });

  it('a rejected change writes no entry', async () => {
    const { tenant, client } = await tenantWithMember();
    await client.post('/api/v1/tenant/branches', outlet('DUP-1'));
    const dup = await client.post('/api/v1/tenant/branches', outlet('DUP-1'));
    expect(dup.status).toBe(409);
    const rows = await db.select().from(branches).where(eq(branches.tenantId, tenant.id)).all();
    expect(rows).toHaveLength(1);
    const created = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, tenant.id))
      .all();
    expect(created.filter((e) => e.action === 'branch.created')).toHaveLength(1);
  });

  it('staff invitations, joining and member changes are recorded', async () => {
    const { tenant, user: owner, client } = await tenantWithMember();
    const invite = await client.post('/api/v1/tenant/members/invitations', {
      ...invitee(),
      email: `audit-staff-${Date.now()}@example.com`,
      role: 'restaurant_manager',
      allBranches: true,
    });
    expect(invite.status).toBe(201);
    const invitationId = invite.body?.data.invitation.id as string;
    const token = String(invite.body?.data.acceptUrl).split('#token=')[1];
    const staff = testClient();
    const accepted = await staff.post('/api/v1/invitations/accept', {
      token,
      displayName: 'New Manager',
      password: PASSWORD,
    });
    expect(accepted.status).toBe(200);
    await markEmailVerified(String(invite.body?.data.invitation.email));

    const inviteLog = await entries({ entityId: invitationId });
    expect(inviteLog.map((e) => e.action)).toEqual(['member.invited']);
    expect(JSON.stringify(inviteLog[0]?.data)).not.toContain(token);

    const members = await client.get('/api/v1/tenant/members');
    const member = (members.body?.data.members as { membershipId: string; role: string }[]).find(
      (m) => m.role === 'restaurant_manager',
    )!;
    const patched = await client.patch(`/api/v1/tenant/members/${member.membershipId}`, {
      role: 'branch_manager',
      allBranches: true,
      branchIds: [],
    });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    await client.post(`/api/v1/tenant/members/${member.membershipId}/disable`);
    await client.post(`/api/v1/tenant/members/${member.membershipId}/enable`);

    const memberLog = await entries({ entityId: member.membershipId });
    expect(memberLog.map((e) => e.action)).toEqual([
      'member.joined',
      'member.updated',
      'member.disabled',
      'member.enabled',
    ]);
    expect(memberLog[0]?.actorUserId).not.toBe(owner.id);
    for (const e of memberLog.slice(1)) expect(e.actorUserId).toBe(owner.id);
    for (const e of memberLog) expect(e.tenantId).toBe(tenant.id);

    const second = await client.post('/api/v1/tenant/members/invitations', {
      ...invitee(),
      email: `audit-revoke-${Date.now()}@example.com`,
      role: 'waiter',
      allBranches: true,
    });
    const secondId = second.body?.data.invitation.id as string;
    await client.post(`/api/v1/tenant/members/invitations/${secondId}/revoke`);
    expect((await entries({ entityId: secondId })).map((e) => e.action)).toEqual([
      'member.invited',
      'member.invitation_revoked',
    ]);
  });
});
