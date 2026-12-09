import { env } from 'cloudflare:workers';
import { createDb } from '../../src/db/client';
import { memberships, tenants, type NewMembership, type NewTenant } from '../../src/db/schema';
import { newId } from '../../src/lib/id';
import { tenantRow } from './factories';
import { testClient, type TestClient } from './http';
import { createUser } from './users';

const NOW = Date.UTC(2026, 0, 1);

export async function createTenant(overrides: Partial<NewTenant> = {}) {
  const row = tenantRow(overrides);
  await createDb(env.DB).insert(tenants).values(row);
  return row;
}

export async function addMember(
  tenantId: string,
  userId: string,
  overrides: Partial<NewMembership> = {},
) {
  const row: NewMembership = {
    id: newId(),
    tenantId,
    userId,
    role: 'owner',
    allBranches: true,
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
  await createDb(env.DB).insert(memberships).values(row);
  return row;
}

/** Signs `email`/`password` in on a fresh client and returns it. */
export async function signIn(email: string, password: string, client: TestClient = testClient()) {
  const res = await client.post('/api/v1/auth/login', { email, password });
  if (res.status !== 200) throw new Error(`sign-in failed: ${res.status}`);
  return client;
}

/** A restaurant with one signed-in member (owner by default). */
export async function tenantWithMember(
  options: { tenant?: Partial<NewTenant>; membership?: Partial<NewMembership> } = {},
) {
  const tenant = await createTenant(options.tenant);
  const user = await createUser();
  const membership = await addMember(tenant.id, user.id, options.membership);
  const client = await signIn(user.email, user.password);
  return { tenant, user, membership, client };
}
