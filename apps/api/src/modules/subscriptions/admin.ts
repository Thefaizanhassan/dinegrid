import { desc, eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { planChangeRequests, subscriptionPlans, tenants, users } from '../../db/schema';

/** Super Admin: requests for a higher plan still waiting, across restaurants (D-217). */
export async function pendingPlanRequests(db: Database) {
  const rows = await db
    .select({
      id: planChangeRequests.id,
      tenantId: planChangeRequests.tenantId,
      tenantName: tenants.name,
      planCode: subscriptionPlans.code,
      planName: subscriptionPlans.name,
      billingPeriod: planChangeRequests.billingPeriod,
      note: planChangeRequests.note,
      requestedAt: planChangeRequests.requestedAt,
      requestedByName: users.displayName,
    })
    .from(planChangeRequests)
    .innerJoin(tenants, eq(tenants.id, planChangeRequests.tenantId))
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, planChangeRequests.planId))
    .leftJoin(users, eq(users.id, planChangeRequests.requestedByUserId))
    .where(eq(planChangeRequests.status, 'pending'))
    .orderBy(desc(planChangeRequests.requestedAt))
    .limit(100)
    .all();
  return rows;
}
