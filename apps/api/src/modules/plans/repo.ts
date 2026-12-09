// tenant-scope: platform — the plan catalogue is shared by all restaurants.
import { asc, eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { subscriptionPlans, type SubscriptionPlan } from '../../db/schema';

export function listPlans(db: Database, options: { publicOnly: boolean }) {
  return db
    .select()
    .from(subscriptionPlans)
    .where(options.publicOnly ? eq(subscriptionPlans.isPublic, true) : undefined)
    .orderBy(asc(subscriptionPlans.sortOrder), asc(subscriptionPlans.id))
    .all();
}

export function findPlan(db: Database, id: string) {
  return db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, id)).get();
}

export function findPlanByCode(db: Database, code: SubscriptionPlan['code']) {
  return db.select().from(subscriptionPlans).where(eq(subscriptionPlans.code, code)).get();
}

export function updatePlan(
  db: Database,
  id: string,
  patch: Partial<Omit<SubscriptionPlan, 'id' | 'code' | 'createdAt'>>,
) {
  return db.update(subscriptionPlans).set(patch).where(eq(subscriptionPlans.id, id));
}
