import { env } from 'cloudflare:workers';
import { createDb } from '../../src/db/client';
import type { PlanCode } from '@dinegrid/shared';
import { eq } from 'drizzle-orm';
import {
  memberships,
  subscriptionPlans,
  subscriptions,
  tenants,
  type NewMembership,
  type NewSubscription,
  type NewTenant,
} from '../../src/db/schema';
import { newId } from '../../src/lib/id';
import { tenantRow } from './factories';
import { testClient, type TestClient } from './http';
import { createUser } from './users';

const NOW = Date.UTC(2026, 0, 1);

/** Far enough ahead that no test clock reaches it. */
export const FAR_FUTURE = Date.UTC(2099, 0, 1);

export type SubscriptionOptions =
  null | ({ plan?: PlanCode } & Partial<Omit<NewSubscription, 'tenantId' | 'planId'>>);

/**
 * Inserts a restaurant. By default it has an active Enterprise subscription (no limits),
 * so tests not about plans are unaffected by them; pass `subscription` to choose, or
 * `null` for none.
 */
export async function createTenant(
  overrides: Partial<NewTenant> = {},
  subscription: SubscriptionOptions = {},
) {
  const row = tenantRow(overrides);
  const db = createDb(env.DB);
  await db.insert(tenants).values(row);
  if (subscription !== null) await setSubscription(row.id, subscription);
  return row;
}

export async function setSubscription(
  tenantId: string,
  options: Exclude<SubscriptionOptions, null> = {},
) {
  const db = createDb(env.DB);
  const { plan: code = 'enterprise', ...rest } = options;
  const plan = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, code))
    .get();
  if (!plan) throw new Error(`no plan ${code}`);
  const values = {
    planId: plan.id,
    status: 'active' as const,
    billingPeriod: 'yearly' as const,
    trialEndsAt: null,
    currentPeriodEnd: FAR_FUTURE,
    updatedAt: NOW,
    ...rest,
  };
  await db
    .insert(subscriptions)
    .values({ id: newId(), tenantId, createdAt: NOW, ...values })
    .onConflictDoUpdate({ target: subscriptions.tenantId, set: values });
  return plan;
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
  options: {
    tenant?: Partial<NewTenant>;
    membership?: Partial<NewMembership>;
    subscription?: SubscriptionOptions;
  } = {},
) {
  const tenant = await createTenant(options.tenant, options.subscription);
  const user = await createUser();
  const membership = await addMember(tenant.id, user.id, options.membership);
  const client = await signIn(user.email, user.password);
  return { tenant, user, membership, client };
}
