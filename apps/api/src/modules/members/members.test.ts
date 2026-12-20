import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import { invitations, membershipBranches } from '../../db/schema';
import { sha256Hex } from '../../lib/crypto';
import { newId } from '../../lib/id';
import { DAY_MS } from '../../lib/time';
import { manualClock } from '../../../test/helpers/clock';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser, invitee, markEmailVerified } from '../../../test/helpers/users';

const db = createDb(env.DB);
const MEMBERS = '/api/v1/tenant/members';
const INVITES = `${MEMBERS}/invitations`;
const PASSWORD = 'a long enough password';

let seq = 0;
const email = () => `staff${++seq}-${Date.now()}@example.com`;

async function createBranch(owner: TestClient, name = `Branch ${++seq}`) {
  const res = await owner.post('/api/v1/tenant/branches', {
    name,
    code: `B-${seq}-${Math.floor(Math.random() * 1e6)}`,
    addressLine1: 'Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560001',
  });
  return res.body?.data.branch.id as string;
}

function tokenOf(res: Awaited<ReturnType<TestClient['post']>>) {
  return String(res.body?.data.acceptUrl).split('#token=')[1] ?? '';
}

/** Invites `to` and accepts as a brand-new account; returns the new member's client. */
async function inviteAndJoin(
  inviter: TestClient,
  body: Record<string, unknown>,
): Promise<{ client: TestClient; email: string }> {
  const to = (body.email as string | undefined) ?? email();
  const res = await inviter.post(INVITES, { ...invitee(), email: to, ...body });
  if (res.status !== 201) throw new Error(`invite failed: ${JSON.stringify(res.body)}`);
  const client = testClient();
  const accepted = await client.post('/api/v1/invitations/accept', {
    token: tokenOf(res),
    displayName: 'New Staff',
    password: PASSWORD,
  });
  if (accepted.status !== 200) throw new Error(`accept failed: ${JSON.stringify(accepted.body)}`);
  // A new account verifies its email before it can work (D-227).
  await markEmailVerified(to);
  return { client, email: to };
}

describe('inviting staff', () => {
  it('creates an invitation whose link carries a one-time token', async () => {
    const { client: owner } = await tenantWithMember();
    const branch = await createBranch(owner);
    const to = email();
    const res = await owner.post(INVITES, {
      ...invitee(),
      email: to.toUpperCase(),
      role: 'waiter',
      allBranches: false,
      branchIds: [branch],
    });

    expect(res.status).toBe(201);
    expect(res.body?.data.invitation).toMatchObject({
      email: to,
      role: 'waiter',
      allBranches: false,
      branchIds: [branch],
      status: 'pending',
      expired: false,
    });
    expect(res.body?.data.acceptUrl).toMatch(/^http:\/\/dinegrid\.test\/accept-invite#token=/);
    expect(res.res.headers.get('cache-control')).toBe('no-store');

    // Only the hash is stored.
    const token = tokenOf(res);
    const row = await db
      .select()
      .from(invitations)
      .where(eq(invitations.id, res.body?.data.invitation.id))
      .get();
    expect(row?.tokenHash).toBe(await sha256Hex(token));
    expect(JSON.stringify(row)).not.toContain(token);

    const list = await owner.get(INVITES);
    expect(list.body?.data.invitations.map((i: { id: string }) => i.id)).toEqual([
      res.body?.data.invitation.id,
    ]);
  });

  it('uses the browser origin for the link (the console may be on another port in dev)', async () => {
    const { client: owner } = await tenantWithMember();
    const res = await owner.post(
      INVITES,
      { ...invitee(), email: email(), role: 'counter', allBranches: true },
      { origin: 'http://localhost:5173' },
    );
    expect(res.body?.data.acceptUrl).toMatch(/^http:\/\/localhost:5173\/accept-invite#token=/);
  });

  it('replaces an open invitation for the same email', async () => {
    const { client: owner } = await tenantWithMember();
    const to = email();
    const first = await owner.post(INVITES, {
      ...invitee(),
      email: to,
      role: 'counter',
      allBranches: true,
    });
    const second = await owner.post(INVITES, {
      ...invitee(),
      email: to,
      role: 'waiter',
      allBranches: true,
    });
    expect(second.status).toBe(201);

    const lookup = (token: string) => testClient().post('/api/v1/invitations/lookup', { token });
    expect((await lookup(tokenOf(first))).status).toBe(404);
    expect((await lookup(tokenOf(second))).body?.data.role).toBe('waiter');
    expect((await owner.get(INVITES)).body?.data.invitations).toHaveLength(1);
  });

  it('replaces an open invitation for the same mobile number', async () => {
    const { client: owner } = await tenantWithMember();
    const person = invitee();
    const first = await owner.post(INVITES, { ...person, role: 'counter', allBranches: true });
    const second = await owner.post(INVITES, { ...person, role: 'waiter', allBranches: true });
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(
      (await testClient().post('/api/v1/invitations/lookup', { token: tokenOf(first) })).status,
    ).toBe(404);
    expect((await owner.get(INVITES)).body?.data.invitations).toHaveLength(1);
  });

  it('needs a name and a mobile number; the email is optional (D-227)', async () => {
    const { client: owner } = await tenantWithMember();
    const missing = await owner.post(INVITES, { role: 'waiter', allBranches: true });
    expect(missing.status).toBe(422);
    expect(missing.body?.error.details.fields.map((f: { path: string }) => f.path).sort()).toEqual([
      'name',
      'phone',
    ]);

    const res = await owner.post(INVITES, {
      name: 'Rahul',
      phone: '98765 12345',
      email: '',
      role: 'waiter',
      allBranches: true,
    });
    expect(res.status).toBe(201);
    expect(res.body?.data).toMatchObject({
      invitation: { name: 'Rahul', phoneE164: '+919876512345', email: null },
      emailed: null,
    });
  });

  it('emails the invitation only when an address is given', async () => {
    const sent: { to: string; subject: string; text: string; html: string }[] = [];
    const EMAIL = { send: async (m: (typeof sent)[number]) => (sent.push(m), { messageId: 'x' }) };
    const { user } = await tenantWithMember({ tenant: { name: 'Masala House' } });
    const owner = await signIn(
      user.email,
      user.password,
      testClient({ env: { EMAIL: EMAIL as unknown as SendEmail } }),
    );

    const withEmail = await owner.post(INVITES, {
      name: 'Rahul',
      phone: invitee().phone,
      email: email(),
      role: 'waiter',
      allBranches: true,
    });
    expect(withEmail.body?.data.emailed).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toBe("You're invited to join Masala House on DineGrid");
    expect(sent[0]?.text).toContain(
      "You've been invited to join Masala House on DineGrid as a Waiter.",
    );
    expect(sent[0]?.text).toContain(String(withEmail.body?.data.acceptUrl));

    const withoutEmail = await owner.post(INVITES, {
      ...invitee(),
      role: 'waiter',
      allBranches: true,
    });
    expect(withoutEmail.body?.data.emailed).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it('reports a refused email without failing the invitation', async () => {
    const EMAIL = {
      send: async () => {
        throw Object.assign(new Error('domain not verified'), { code: 'E_SENDER_NOT_VERIFIED' });
      },
    };
    const { user } = await tenantWithMember();
    const owner = await signIn(
      user.email,
      user.password,
      testClient({ env: { EMAIL: EMAIL as unknown as SendEmail } }),
    );
    const res = await owner.post(INVITES, {
      ...invitee(),
      email: email(),
      role: 'waiter',
      allBranches: true,
    });
    expect(res.status).toBe(201);
    expect(res.body?.data.emailed).toBe('failed');
  });

  it('asks for the person’s email when the invitation has none', async () => {
    const { client: owner } = await tenantWithMember();
    const res = await owner.post(INVITES, { ...invitee(), role: 'counter', allBranches: true });
    const token = tokenOf(res);
    const lookup = await testClient().post('/api/v1/invitations/lookup', { token });
    expect(lookup.body?.data).toMatchObject({ email: null, accountExists: false });

    const client = testClient();
    const noEmail = await client.post('/api/v1/invitations/accept', {
      token,
      displayName: 'Rahul',
      password: PASSWORD,
    });
    expect(noEmail.status).toBe(422);
    expect(noEmail.body?.error.details.fields).toEqual([
      { path: 'email', message: 'Enter your email address' },
    ]);

    const to = email();
    const accepted = await client.post('/api/v1/invitations/accept', {
      token,
      displayName: 'Rahul',
      password: PASSWORD,
      email: to,
    });
    expect(accepted.status).toBe(200);
    const me = await client.get('/api/v1/auth/me');
    expect(me.body?.data.user).toMatchObject({ email: to, emailVerified: false });
    expect(me.body?.data.user.phoneE164).toMatch(/^\+919/);
  });

  it('refuses people who are already members', async () => {
    const { client: owner, user } = await tenantWithMember();
    const res = await owner.post(INVITES, {
      ...invitee(),
      email: user.email,
      role: 'waiter',
      allBranches: true,
    });
    expect(res.status).toBe(409);
  });

  it('refuses branches that are archived or belong to another restaurant', async () => {
    const { client: owner } = await tenantWithMember();
    const other = await tenantWithMember();
    const foreign = await createBranch(other.client);
    const archived = await createBranch(owner);
    await owner.post(`/api/v1/tenant/branches/${archived}/archive`);

    for (const branchId of [foreign, archived, newId()]) {
      const res = await owner.post(INVITES, {
        ...invitee(),
        email: email(),
        role: 'waiter',
        allBranches: false,
        branchIds: [branchId],
      });
      expect(res.status).toBe(422);
      expect(res.body?.error.details.fields).toEqual([
        { path: 'branchIds', message: 'Unknown or archived branch' },
      ]);
    }
  });

  it('can be revoked, after which the link no longer works', async () => {
    const { client: owner } = await tenantWithMember();
    const res = await owner.post(INVITES, {
      ...invitee(),
      email: email(),
      role: 'counter',
      allBranches: true,
    });
    const id = res.body?.data.invitation.id;
    expect((await owner.post(`${INVITES}/${id}/revoke`)).status).toBe(200);
    expect((await owner.post(`${INVITES}/${id}/revoke`)).status).toBe(409);
    expect((await owner.get(INVITES)).body?.data.invitations).toEqual([]);
    const lookup = await testClient().post('/api/v1/invitations/lookup', { token: tokenOf(res) });
    expect(lookup.status).toBe(404);
  });
});

describe('accepting an invitation', () => {
  it('creates the account, the membership with its branches, and signs the person in', async () => {
    const { tenant, client: owner } = await tenantWithMember();
    const b1 = await createBranch(owner);
    await createBranch(owner);
    const to = email();
    const invite = await owner.post(INVITES, {
      ...invitee(),
      email: to,
      role: 'waiter',
      allBranches: false,
      branchIds: [b1],
    });
    const token = tokenOf(invite);

    const lookup = await testClient().post('/api/v1/invitations/lookup', { token });
    expect(lookup.body?.data).toMatchObject({
      tenantName: tenant.name,
      email: to,
      role: 'waiter',
      accountExists: false,
    });

    const client = testClient();
    const missing = await client.post('/api/v1/invitations/accept', { token });
    expect(missing.status).toBe(422);

    const accepted = await client.post('/api/v1/invitations/accept', {
      token,
      displayName: 'Ravi',
      password: PASSWORD,
    });
    expect(accepted.status).toBe(200);
    expect(accepted.setCookie).toMatch(/^__Host-dg_session=/);
    expect(accepted.body?.data).toMatchObject({
      tenant: { id: tenant.id },
      membership: { role: 'waiter', allBranches: false },
      // No email service in tests: the dev link comes back instead (D-227).
      verification: { emailed: 'not_configured' },
    });

    // Signed in, but the new account verifies its email first (D-227).
    const frozen = await client.get('/api/v1/tenant');
    expect(frozen.status).toBe(403);
    expect(frozen.body?.error.code).toBe('EMAIL_NOT_VERIFIED');
    const devUrl = String(accepted.body?.data.verification.devUrl);
    expect(devUrl).toMatch(/^http:\/\/dinegrid\.test\/verify-email\?token=/);
    const verified = await testClient().post('/api/v1/auth/verify-email', {
      token: new URL(devUrl).searchParams.get('token'),
    });
    expect(verified.body?.data).toEqual({ verified: true, email: to });

    // Working in the restaurant, seeing only the assigned branch.
    expect((await client.get('/api/v1/tenant')).body?.data.membership).toMatchObject({
      role: 'waiter',
    });
    const branches = await client.get('/api/v1/tenant/branches');
    expect(branches.body?.data.branches.map((b: { id: string }) => b.id)).toEqual([b1]);

    // The link is used up; the password works for later sign-ins.
    const again = await testClient().post('/api/v1/invitations/accept', {
      token,
      displayName: 'Ravi',
      password: PASSWORD,
    });
    expect(again.status).toBe(404);
    expect((await owner.get(INVITES)).body?.data.invitations).toEqual([]);
    await signIn(to, PASSWORD);
  });

  it('requires an existing account to be signed in as the invited email', async () => {
    const { client: owner } = await tenantWithMember();
    const existing = await createUser();
    const invite = await owner.post(INVITES, {
      ...invitee(),
      email: existing.email,
      role: 'accountant',
      allBranches: true,
    });
    const token = tokenOf(invite);

    expect(
      (await testClient().post('/api/v1/invitations/lookup', { token })).body?.data.accountExists,
    ).toBe(true);
    const anonymous = await testClient().post('/api/v1/invitations/accept', {
      token,
      displayName: 'Someone',
      password: PASSWORD,
    });
    expect(anonymous.status).toBe(409);
    expect(anonymous.body?.error.details).toEqual({ reason: 'sign_in_required' });

    const someoneElse = await signIn((await createUser()).email, 'correct horse battery');
    expect((await someoneElse.post('/api/v1/invitations/accept', { token })).status).toBe(409);

    const member = await signIn(existing.email, existing.password);
    const accepted = await member.post('/api/v1/invitations/accept', { token });
    expect(accepted.status).toBe(200);
    expect(accepted.setCookie).toBeNull(); // same session, now pointed at the new restaurant
    expect((await member.get('/api/v1/tenant')).body?.data.membership.role).toBe('accountant');
  });

  it('expires after 7 days', async () => {
    const clock = manualClock(Date.UTC(2026, 5, 1));
    const { user } = await tenantWithMember();
    const owner = await signIn(user.email, user.password, testClient({ clock }));
    const invite = await owner.post(INVITES, {
      ...invitee(),
      email: email(),
      role: 'counter',
      allBranches: true,
    });
    const token = tokenOf(invite);

    clock.advance(7 * DAY_MS - 1);
    expect((await testClient({ clock }).post('/api/v1/invitations/lookup', { token })).status).toBe(
      200,
    );
    clock.advance(1);
    expect((await testClient({ clock }).post('/api/v1/invitations/lookup', { token })).status).toBe(
      404,
    );
    // (The owner's own session idled out meanwhile; sign in again to look.)
    const later = await signIn(user.email, user.password, testClient({ clock }));
    expect((await later.get(INVITES)).body?.data.invitations[0].expired).toBe(true);
  });

  it('answers 404 for unknown tokens', async () => {
    const res = await testClient().post('/api/v1/invitations/lookup', { token: 'x'.repeat(43) });
    expect(res.status).toBe(404);
    expect(res.body?.error.message).toBe('Invitation not found or expired');
  });
});

describe('role and branch rules', () => {
  it('lets owners invite any role except owner', async () => {
    const { client: owner } = await tenantWithMember();
    const asOwner = await owner.post(INVITES, {
      ...invitee(),
      email: email(),
      role: 'owner',
      allBranches: true,
    });
    expect(asOwner.status).toBe(422);
    const manager = await owner.post(INVITES, {
      ...invitee(),
      email: email(),
      role: 'restaurant_manager',
      allBranches: true,
    });
    expect(manager.status).toBe(201);
  });

  it('stops restaurant managers creating peers', async () => {
    const { client: owner } = await tenantWithMember();
    const { client: manager } = await inviteAndJoin(owner, {
      role: 'restaurant_manager',
      allBranches: true,
    });
    const peer = await manager.post(INVITES, {
      ...invitee(),
      email: email(),
      role: 'restaurant_manager',
      allBranches: true,
    });
    expect(peer.status).toBe(403);
    const below = await manager.post(INVITES, {
      ...invitee(),
      email: email(),
      role: 'branch_manager',
      allBranches: true,
    });
    expect(below.status).toBe(201);
  });

  it('keeps branch managers inside their own branches', async () => {
    const { client: owner } = await tenantWithMember();
    const b1 = await createBranch(owner);
    const b2 = await createBranch(owner);
    const { client: bm } = await inviteAndJoin(owner, {
      role: 'branch_manager',
      allBranches: false,
      branchIds: [b1],
    });

    const invite = (body: Record<string, unknown>) =>
      bm.post(INVITES, { ...invitee(), email: email(), ...body });
    expect((await invite({ role: 'waiter', allBranches: false, branchIds: [b1] })).status).toBe(
      201,
    );
    expect((await invite({ role: 'waiter', allBranches: false, branchIds: [b2] })).status).toBe(
      403,
    );
    expect((await invite({ role: 'waiter', allBranches: true })).status).toBe(403);
    expect((await invite({ role: 'accountant', allBranches: false, branchIds: [b1] })).status).toBe(
      403,
    );
  });

  it('gives roles without staff.manage no invitation rights', async () => {
    const { client: owner } = await tenantWithMember();
    const { client: waiter } = await inviteAndJoin(owner, { role: 'waiter', allBranches: true });
    expect(
      (
        await waiter.post(INVITES, {
          ...invitee(),
          email: email(),
          role: 'waiter',
          allBranches: true,
        })
      ).status,
    ).toBe(403);
    expect((await waiter.get(MEMBERS)).status).toBe(403);
  });
});

describe('managing members', () => {
  it('lists members with their branches; branch managers see only their branches', async () => {
    const { client: owner, user } = await tenantWithMember();
    const b1 = await createBranch(owner);
    const b2 = await createBranch(owner);
    const { client: bm } = await inviteAndJoin(owner, {
      role: 'branch_manager',
      allBranches: false,
      branchIds: [b1],
    });
    const w1 = await inviteAndJoin(owner, { role: 'waiter', allBranches: false, branchIds: [b1] });
    const w2 = await inviteAndJoin(owner, { role: 'waiter', allBranches: false, branchIds: [b2] });

    const all = (await owner.get(MEMBERS)).body?.data.members;
    expect(all.map((m: { email: string }) => m.email)).toEqual(
      expect.arrayContaining([user.email, w1.email, w2.email]),
    );
    expect(all.find((m: { email: string }) => m.email === w1.email).branchIds).toEqual([b1]);

    const visible = (await bm.get(MEMBERS)).body?.data.members.map(
      (m: { email: string }) => m.email,
    );
    expect(visible).toContain(w1.email);
    expect(visible).not.toContain(w2.email);
    expect(visible).not.toContain(user.email); // tenant-wide owner
  });

  it('changes role and branches, and the change applies to the member at once', async () => {
    const { client: owner } = await tenantWithMember();
    const b1 = await createBranch(owner);
    const b2 = await createBranch(owner);
    const w = await inviteAndJoin(owner, { role: 'waiter', allBranches: false, branchIds: [b1] });
    const id = (await owner.get(MEMBERS)).body?.data.members.find(
      (m: { email: string }) => m.email === w.email,
    ).membershipId;

    const moved = await owner.patch(`${MEMBERS}/${id}`, {
      role: 'counter',
      allBranches: false,
      branchIds: [b2],
    });
    expect(moved.status).toBe(200);
    expect(moved.body?.data.member).toMatchObject({ role: 'counter', branchIds: [b2] });
    expect(
      (await w.client.get('/api/v1/tenant/branches')).body?.data.branches.map(
        (b: { id: string }) => b.id,
      ),
    ).toEqual([b2]);

    const wide = await owner.patch(`${MEMBERS}/${id}`, { allBranches: true, branchIds: [] });
    expect(wide.body?.data.member).toMatchObject({ allBranches: true, branchIds: [] });
    const rows = await db
      .select()
      .from(membershipBranches)
      .where(eq(membershipBranches.membershipId, id))
      .all();
    expect(rows).toEqual([]);
  });

  it('disables and re-enables members; access stops immediately', async () => {
    const { client: owner } = await tenantWithMember();
    const w = await inviteAndJoin(owner, { role: 'waiter', allBranches: true });
    const id = (await owner.get(MEMBERS)).body?.data.members.find(
      (m: { email: string }) => m.email === w.email,
    ).membershipId;

    expect((await owner.post(`${MEMBERS}/${id}/disable`)).body?.data.member.status).toBe(
      'disabled',
    );
    expect((await w.client.get('/api/v1/tenant')).status).toBe(403);

    expect((await owner.post(`${MEMBERS}/${id}/enable`)).body?.data.member.status).toBe('active');
    await w.client.post('/api/v1/auth/switch-tenant', {
      tenantId: (await owner.get('/api/v1/tenant')).body?.data.tenant.id,
    });
    expect((await w.client.get('/api/v1/tenant')).status).toBe(200);
  });

  it('protects owners and the caller themselves', async () => {
    const { client: owner, membership } = await tenantWithMember();
    const { client: manager } = await inviteAndJoin(owner, {
      role: 'restaurant_manager',
      allBranches: true,
    });
    expect((await owner.patch(`${MEMBERS}/${membership.id}`, { role: 'waiter' })).status).toBe(403);
    expect((await owner.post(`${MEMBERS}/${membership.id}/disable`)).status).toBe(403);
    expect((await manager.post(`${MEMBERS}/${membership.id}/disable`)).status).toBe(403);
    expect((await manager.patch(`${MEMBERS}/${membership.id}`, { role: 'waiter' })).status).toBe(
      403,
    );
  });

  it('hides members outside a branch manager’s branches (404)', async () => {
    const { client: owner } = await tenantWithMember();
    const b1 = await createBranch(owner);
    const b2 = await createBranch(owner);
    const { client: bm } = await inviteAndJoin(owner, {
      role: 'branch_manager',
      allBranches: false,
      branchIds: [b1],
    });
    const w2 = await inviteAndJoin(owner, { role: 'waiter', allBranches: false, branchIds: [b2] });
    const id = (await owner.get(MEMBERS)).body?.data.members.find(
      (m: { email: string }) => m.email === w2.email,
    ).membershipId;
    expect((await bm.post(`${MEMBERS}/${id}/disable`)).status).toBe(404);
    expect(
      (await bm.patch(`${MEMBERS}/${id}`, { allBranches: false, branchIds: [b1] })).status,
    ).toBe(404);
  });
});

describe('member isolation between restaurants', () => {
  it('never exposes or changes another restaurant’s members or invitations', async () => {
    const a = await tenantWithMember();
    const b = await tenantWithMember();
    const invite = await b.client.post(INVITES, {
      ...invitee(),
      email: email(),
      role: 'waiter',
      allBranches: true,
    });
    const invitationId = invite.body?.data.invitation.id;

    expect(
      (await a.client.get(MEMBERS)).body?.data.members.map((m: { userId: string }) => m.userId),
    ).toEqual([a.user.id]);
    expect((await a.client.get(INVITES)).body?.data.invitations).toEqual([]);
    expect((await a.client.post(`${INVITES}/${invitationId}/revoke`)).status).toBe(404);
    expect((await a.client.patch(`${MEMBERS}/${b.membership.id}`, { role: 'waiter' })).status).toBe(
      404,
    );
    expect((await a.client.post(`${MEMBERS}/${b.membership.id}/disable`)).status).toBe(404);
    expect((await b.client.get('/api/v1/tenant')).status).toBe(200);
  });

  it('cannot link a member to another restaurant’s branch, even bypassing the API', async () => {
    const a = await tenantWithMember();
    const b = await tenantWithMember();
    const foreignBranch = await createBranch(b.client);
    const violation = await db
      .insert(membershipBranches)
      .values({
        tenantId: a.tenant.id,
        membershipId: a.membership.id,
        branchId: foreignBranch,
        createdAt: 1,
      })
      .then(
        () => null,
        (error: unknown) => constraintViolation(error),
      );
    expect(violation?.kind).toBe('foreign_key');
  });
});

describe('invitations table constraints', () => {
  async function insert(overrides: Partial<typeof invitations.$inferInsert>) {
    const { tenant, user } = await tenantWithMember();
    return db
      .insert(invitations)
      .values({
        id: newId(),
        tenantId: tenant.id,
        name: 'Rahul',
        phoneE164: invitee().phone,
        email: email(),
        role: 'waiter',
        allBranches: true,
        branchIds: [],
        tokenHash: newId(),
        invitedByUserId: user.id,
        status: 'pending',
        expiresAt: 10,
        createdAt: 1,
        updatedAt: 1,
        ...overrides,
      })
      .then(
        () => null,
        (error: unknown) => constraintViolation(error),
      );
  }

  it('accepts a valid row', async () => {
    expect(await insert({})).toBeNull();
  });

  it.each<[string, Partial<typeof invitations.$inferInsert>, string]>([
    ['the owner role', { role: 'owner' }, 'invitations_role_check'],
    ['a limited scope without branches', { allBranches: false }, 'invitations_scope_check'],
    ['all branches plus a list', { branchIds: [newId()] }, 'invitations_scope_check'],
    ['accepted without who/when', { status: 'accepted' }, 'invitations_accepted_check'],
    ['revoked without when', { status: 'revoked' }, 'invitations_revoked_check'],
    ['an upper-case email', { email: 'Someone@Example.com' }, 'invitations_email_check'],
    ['expiry before creation', { expiresAt: 1 }, 'invitations_expiry_check'],
    [
      'neither email nor mobile number',
      { email: null, phoneE164: null },
      'invitations_person_check',
    ],
    ['a mobile number not in E.164', { phoneE164: '98765 43210' }, 'invitations_person_check'],
    ['an empty name', { name: '' }, 'invitations_person_check'],
  ])('rejects %s', async (_name, overrides, constraint) => {
    expect(await insert(overrides)).toEqual({ kind: 'check', target: constraint });
  });

  it('allows only one open invitation per email per restaurant', async () => {
    const { tenant, user } = await tenantWithMember();
    const to = email();
    const row = (status: 'pending' | 'revoked') => ({
      id: newId(),
      tenantId: tenant.id,
      name: 'Rahul',
      phoneE164: null,
      email: to,
      role: 'waiter' as const,
      allBranches: true,
      branchIds: [],
      tokenHash: newId(),
      invitedByUserId: user.id,
      status,
      expiresAt: 10,
      revokedAt: status === 'revoked' ? 2 : null,
      createdAt: 1,
      updatedAt: 2,
    });
    await db.insert(invitations).values(row('revoked'));
    await db.insert(invitations).values(row('pending'));
    const second = await db
      .insert(invitations)
      .values(row('pending'))
      .then(
        () => null,
        (error: unknown) => constraintViolation(error),
      );
    expect(second?.kind).toBe('unique');
  });
});

describe('concurrent acceptance', () => {
  it('lets only one of two simultaneous acceptances of a link succeed', async () => {
    const { client: owner } = await tenantWithMember();
    const invite = await owner.post(INVITES, {
      ...invitee(),
      email: email(),
      role: 'counter',
      allBranches: true,
    });
    const token = tokenOf(invite);
    const body = { token, displayName: 'Racer', password: PASSWORD };
    const results = await Promise.all([
      testClient().post('/api/v1/invitations/accept', body),
      testClient().post('/api/v1/invitations/accept', body),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const members = (await owner.get(MEMBERS)).body?.data.members;
    expect(members.filter((m: { role: string }) => m.role === 'counter')).toHaveLength(1);
  });
});
