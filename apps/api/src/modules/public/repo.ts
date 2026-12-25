// tenant-scope: platform — a guest's QR token is the only input; it identifies the tenant.
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../db/client';
import {
  branches,
  branchSettings,
  diningTables,
  floors,
  guestMenuDesigns,
  qrCodes,
  tenantProfiles,
  tenants,
} from '../../db/schema';

/**
 * The table behind a working QR code, only when the code, table, floor, outlet and
 * restaurant are all active. Anything else is "not found", without saying which part.
 */
export function findTableByToken(db: Database, token: string) {
  return db
    .select({
      tenantId: tenants.id,
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
      branchId: branches.id,
      branchName: branches.name,
      tableId: diningTables.id,
      tableCode: diningTables.code,
      floorName: floors.name,
      needsLocation: branchSettings.locationOrdering,
      profile: tenantProfiles,
      publishedDesign: guestMenuDesigns.publishedJson,
    })
    .from(qrCodes)
    .innerJoin(
      diningTables,
      and(eq(diningTables.id, qrCodes.tableId), eq(diningTables.tenantId, qrCodes.tenantId)),
    )
    .innerJoin(
      floors,
      and(eq(floors.id, diningTables.floorId), eq(floors.tenantId, diningTables.tenantId)),
    )
    .innerJoin(
      branches,
      and(eq(branches.id, diningTables.branchId), eq(branches.tenantId, diningTables.tenantId)),
    )
    .innerJoin(tenants, eq(tenants.id, qrCodes.tenantId))
    .leftJoin(tenantProfiles, eq(tenantProfiles.tenantId, tenants.id))
    .leftJoin(
      branchSettings,
      and(eq(branchSettings.branchId, branches.id), eq(branchSettings.tenantId, branches.tenantId)),
    )
    .leftJoin(guestMenuDesigns, eq(guestMenuDesigns.tenantId, tenants.id))
    .where(
      and(
        eq(qrCodes.token, token),
        isNull(qrCodes.revokedAt),
        eq(diningTables.status, 'active'),
        eq(floors.status, 'active'),
        eq(branches.status, 'active'),
        eq(tenants.status, 'active'),
      ),
    )
    .get();
}
