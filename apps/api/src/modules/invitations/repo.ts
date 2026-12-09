// tenant-scope: platform — finds an invitation by its secret token, before any tenant context exists.
import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { invitations, tenants } from '../../db/schema';

export function findByTokenHash(db: Database, tokenHash: string) {
  return db
    .select({ invitation: invitations, tenant: tenants })
    .from(invitations)
    .innerJoin(tenants, eq(tenants.id, invitations.tenantId))
    .where(eq(invitations.tokenHash, tokenHash))
    .get();
}
