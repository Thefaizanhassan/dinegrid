import { env } from 'cloudflare:workers';
import { createBranchSchema, type MembershipRole } from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import { branches, membershipBranches, type NewBranch } from '../../db/schema';
import { newId } from '../../lib/id';
import { testClient } from '../../../test/helpers/http';
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

const db = createDb(env.DB);
const BASE = '/api/v1/tenant/branches';
const GSTIN_KA = '29AAGCB7383J1Z4';
const GSTIN_MH = '27AAPFU0939F1ZV';

let seq = 0;
function branchBody(overrides: Record<string, unknown> = {}) {
  seq++;
  return {
    name: `Branch ${seq}`,
    code: `BR-${seq}`,
    addressLine1: '80 Feet Road',
    city: 'Bengaluru',
    stateCode: '29',
    postalCode: '560034',
    ...overrides,
  };
}

async function rowById(id: string) {
  return db.select().from(branches).where(eq(branches.id, id)).get();
}

/** A member of the given role in an existing tenant, signed in. */
async function memberClient(tenantId: string, role: MembershipRole, allBranches = true) {
  const user = await createUser();
  await addMember(tenantId, user.id, { role, allBranches });
  return signIn(user.email, user.password);
}

describe('branches CRUD', () => {
  it('creates a branch in the session tenant', async () => {
    const { tenant, client } = await tenantWithMember();
    const res = await client.post(
      BASE,
      branchBody({ code: 'blr-01', gstin: GSTIN_KA, phone: '+918012345678' }),
    );

    expect(res.status).toBe(201);
    const branch = res.body?.data.branch;
    expect(branch).toMatchObject({
      code: 'BLR-01',
      gstin: GSTIN_KA,
      phone: '+918012345678',
      status: 'active',
      archivedAt: null,
    });
    expect(await rowById(branch.id)).toMatchObject({ tenantId: tenant.id, code: 'BLR-01' });
  });

  it('refuses a tenant id in the body', async () => {
    const { client } = await tenantWithMember();
    const res = await client.post(BASE, branchBody({ tenantId: newId() }));
    expect(res.status).toBe(422);
  });

  it('lists, reads and updates branches', async () => {
    const { client } = await tenantWithMember();
    const { body } = await client.post(BASE, branchBody({ name: 'Zeta', gstin: GSTIN_KA }));
    await client.post(BASE, branchBody({ name: 'Alpha' }));
    const id = body?.data.branch.id;

    const list = await client.get(BASE);
    expect(list.body?.data.branches.map((b: { name: string }) => b.name)).toEqual([
      'Alpha',
      'Zeta',
    ]);
    expect((await client.get(`${BASE}/${id}`)).body?.data.branch.name).toBe('Zeta');

    const updated = await client.patch(`${BASE}/${id}`, { name: 'Zeta Two', gstin: null });
    expect(updated.status).toBe(200);
    expect(updated.body?.data.branch).toMatchObject({ name: 'Zeta Two', gstin: null });
  });

  it('keeps branch codes unique per restaurant, not across restaurants', async () => {
    const a = await tenantWithMember();
    const b = await tenantWithMember();
    expect((await a.client.post(BASE, branchBody({ code: 'MAIN' }))).status).toBe(201);
    const dup = await a.client.post(BASE, branchBody({ code: 'main' }));
    expect(dup.status).toBe(409);
    expect(dup.body?.error.details.fields).toEqual([
      { path: 'code', message: 'Another branch already uses this code' },
    ]);
    expect((await b.client.post(BASE, branchBody({ code: 'MAIN' }))).status).toBe(201);

    // Renaming onto a taken code is refused too.
    const other = await a.client.post(BASE, branchBody({ code: 'SECOND' }));
    const rename = await a.client.patch(`${BASE}/${other.body?.data.branch.id}`, {
      code: 'MAIN',
    });
    expect(rename.status).toBe(409);
  });

  it('checks the GSTIN against the state after a partial update', async () => {
    const { client } = await tenantWithMember();
    const { body } = await client.post(BASE, branchBody({ gstin: GSTIN_KA }));
    const id = body?.data.branch.id;

    const moved = await client.patch(`${BASE}/${id}`, { stateCode: '27' });
    expect(moved.status).toBe(422);
    expect(moved.body?.error.details.fields).toEqual([
      { path: 'gstin', message: 'GSTIN does not belong to the selected state' },
    ]);
    const both = await client.patch(`${BASE}/${id}`, { stateCode: '27', gstin: GSTIN_MH });
    expect(both.status).toBe(200);
    expect(both.body?.data.branch).toMatchObject({ stateCode: '27', gstin: GSTIN_MH });
  });

  it('archives and restores branches, idempotently', async () => {
    const { client } = await tenantWithMember();
    const { body } = await client.post(BASE, branchBody());
    const id = body?.data.branch.id;

    const archived = await client.post(`${BASE}/${id}/archive`);
    expect(archived.body?.data.branch).toMatchObject({ status: 'archived' });
    expect(archived.body?.data.branch.archivedAt).toEqual(expect.any(Number));
    expect((await client.post(`${BASE}/${id}/archive`)).status).toBe(200);

    expect((await client.get(BASE)).body?.data.branches).toEqual([]);
    expect((await client.get(`${BASE}?status=archived`)).body?.data.branches).toHaveLength(1);
    expect((await client.get(`${BASE}?status=all`)).body?.data.branches).toHaveLength(1);

    const edit = await client.patch(`${BASE}/${id}`, { name: 'New name' });
    expect(edit.status).toBe(409);

    const restored = await client.post(`${BASE}/${id}/restore`);
    expect(restored.body?.data.branch).toMatchObject({ status: 'active', archivedAt: null });
  });

  it('answers 404 for unknown and malformed ids', async () => {
    const { client } = await tenantWithMember();
    expect((await client.get(`${BASE}/${newId()}`)).status).toBe(404);
    expect((await client.get(`${BASE}/not-a-uuid`)).status).toBe(404);
    expect((await client.patch(`${BASE}/${newId()}`, { name: 'x' })).status).toBe(404);
  });
});

describe('branch isolation between restaurants', () => {
  it('never shows, changes or archives another restaurant’s branch', async () => {
    const a = await tenantWithMember();
    const b = await tenantWithMember();
    const { body } = await b.client.post(BASE, branchBody({ name: 'B only' }));
    const bBranch = body?.data.branch.id;
    const before = await rowById(bBranch);

    expect((await a.client.get(BASE)).body?.data.branches).toEqual([]);
    const read = await a.client.get(`${BASE}/${bBranch}`);
    const unknown = await a.client.get(`${BASE}/${newId()}`);
    expect(read.status).toBe(404);
    expect(read.body?.error.message).toBe(unknown.body?.error.message);

    expect((await a.client.patch(`${BASE}/${bBranch}`, { name: 'Hijacked' })).status).toBe(404);
    expect((await a.client.post(`${BASE}/${bBranch}/archive`)).status).toBe(404);
    expect((await a.client.post(`${BASE}/${bBranch}/restore`)).status).toBe(404);
    expect(await rowById(bBranch)).toEqual(before);
  });
});

describe('branch permissions', () => {
  it('lets owners and restaurant managers manage branches', async () => {
    const { tenant } = await tenantWithMember();
    const manager = await memberClient(tenant.id, 'restaurant_manager');
    expect((await manager.post(BASE, branchBody())).status).toBe(201);
  });

  it.each<MembershipRole>([
    'branch_manager',
    'counter',
    'waiter',
    'kitchen_manager',
    'kitchen_staff',
    'accountant',
  ])('lets a tenant-wide %s view but not manage branches', async (role) => {
    const { tenant, client: owner } = await tenantWithMember();
    const { body } = await owner.post(BASE, branchBody());
    const id = body?.data.branch.id;
    const member = await memberClient(tenant.id, role);

    expect((await member.get(BASE)).body?.data.branches).toHaveLength(1);
    expect((await member.get(`${BASE}/${id}`)).status).toBe(200);
    expect((await member.post(BASE, branchBody())).status).toBe(403);
    expect((await member.patch(`${BASE}/${id}`, { name: 'x' })).status).toBe(403);
    expect((await member.post(`${BASE}/${id}/archive`)).status).toBe(403);
  });

  it('shows branch-limited members only their own branches', async () => {
    const { tenant, client: owner } = await tenantWithMember();
    const mine = (await owner.post(BASE, branchBody({ name: 'Mine' }))).body?.data.branch.id;
    const other = (await owner.post(BASE, branchBody({ name: 'Other' }))).body?.data.branch.id;

    const user = await createUser();
    const membership = await addMember(tenant.id, user.id, { role: 'waiter', allBranches: false });
    await db.insert(membershipBranches).values({
      tenantId: tenant.id,
      membershipId: membership.id,
      branchId: mine,
      createdAt: 1,
    });
    const waiter = await signIn(user.email, user.password);

    expect((await waiter.get(BASE)).body?.data.branches.map((b: { id: string }) => b.id)).toEqual([
      mine,
    ]);
    expect((await waiter.get(`${BASE}/${mine}`)).status).toBe(200);
    expect((await waiter.get(`${BASE}/${other}`)).status).toBe(404);
  });

  it('shows a branch-limited member without branches nothing', async () => {
    const { tenant, client: owner } = await tenantWithMember();
    await owner.post(BASE, branchBody());
    const waiter = await memberClient(tenant.id, 'waiter', false);
    expect((await waiter.get(BASE)).body?.data.branches).toEqual([]);
  });

  it('is closed to pending restaurants and anonymous callers', async () => {
    const { client } = await tenantWithMember({ tenant: { status: 'pending' } });
    const res = await client.get(BASE);
    expect(res.status).toBe(403);
    expect(res.body?.error.details).toEqual({ reason: 'tenant_pending' });
    expect((await testClient().get(BASE)).status).toBe(401);
  });
});

describe('branches table constraints', () => {
  async function insert(overrides: Partial<NewBranch>) {
    const { tenant } = await tenantWithMember();
    const row: NewBranch = {
      id: newId(),
      tenantId: tenant.id,
      name: 'Main',
      code: 'MAIN',
      addressLine1: 'Road',
      city: 'Bengaluru',
      stateCode: '29',
      postalCode: '560034',
      status: 'active',
      createdAt: 1,
      updatedAt: 1,
      ...overrides,
    };
    return db.insert(branches).values(row);
  }

  it('accepts a valid row', async () => {
    await expect(insert({ gstin: GSTIN_KA })).resolves.toBeDefined();
  });

  it.each<[string, Partial<NewBranch>, string]>([
    ['lower-case code', { code: 'main' }, 'branches_code_check'],
    ['code with double hyphen', { code: 'A--B' }, 'branches_code_check'],
    ['retired state code', { stateCode: '28' }, 'branches_state_code_check'],
    ['PIN starting with 0', { postalCode: '060034' }, 'branches_postal_code_check'],
    ['GSTIN of another state', { gstin: GSTIN_MH }, 'branches_gstin_check'],
    ['malformed GSTIN', { gstin: '29AAGCB7383J1X4' }, 'branches_gstin_check'],
    ['archived without archived_at', { status: 'archived' }, 'branches_archived_check'],
    ['archived_at on an active branch', { archivedAt: 5 }, 'branches_archived_check'],
    ['empty address line 2', { addressLine2: '' }, 'branches_address_check'],
  ])('rejects %s', async (_name, overrides, constraint) => {
    const violation = await insert(overrides).then(
      () => null,
      (error: unknown) => constraintViolation(error),
    );
    expect(violation).toEqual({ kind: 'check', target: constraint });
  });

  it('accepts every branch the request schema accepts (schema/DB parity)', async () => {
    const samples = [
      branchBody({ code: 'a-1', addressLine2: 'Floor 2', phone: '+919876543210' }),
      branchBody({ code: 'Z9', stateCode: '27', gstin: GSTIN_MH.toLowerCase() }),
      branchBody({ code: 'X'.repeat(16), stateCode: '97', postalCode: '999999' }),
    ];
    const { tenant } = await tenantWithMember();
    for (const sample of samples) {
      const b = createBranchSchema.parse(sample);
      await db.insert(branches).values({
        id: newId(),
        tenantId: tenant.id,
        name: b.name,
        code: b.code,
        addressLine1: b.addressLine1,
        addressLine2: b.addressLine2 ?? null,
        city: b.city,
        stateCode: b.stateCode,
        postalCode: b.postalCode,
        phoneE164: b.phone ?? null,
        gstin: b.gstin ?? null,
        status: 'active',
        createdAt: 1,
        updatedAt: 1,
      });
    }
  });
});
