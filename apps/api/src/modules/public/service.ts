import {
  DEFAULT_BRANDING,
  QR_TOKEN_PATTERN,
  type OutletMenuDto,
  type PublicTableDto,
  normaliseDesign,
} from '@dinegrid/shared';
import type { Database } from '../../db/client';
import { TenantDb } from '../../db/tenant';
import { HOUR_MS } from '../../lib/time';
import { errors } from '../../lib/errors';
import { buildOutletMenu } from '../menu/service';
import { mediaUrl } from '../profile/service';
import * as repo from './repo';

/**
 * QR look-ups per IP address. Generous: every guest in a restaurant can share one Wi-Fi
 * address, and each visit looks up the table and its menu, again on every reload.
 */
export const QR_LOOKUP_IP_RULE = { limit: 3000, windowMs: HOUR_MS };

async function tableByToken(db: Database, token: string) {
  const row = QR_TOKEN_PATTERN.test(token) ? await repo.findTableByToken(db, token) : undefined;
  if (!row) throw errors.notFound('Table');
  return row;
}

/** What a guest's phone shows after scanning a table's QR code. */
export async function resolveTable(db: Database, token: string): Promise<PublicTableDto> {
  const row = await tableByToken(db, token);
  const p = row.profile;
  return {
    restaurant: {
      name: row.tenantName,
      slug: row.tenantSlug,
      logoUrl: p?.logoMediaId ? mediaUrl(p.logoMediaId) : null,
      bannerUrl: p?.bannerMediaId ? mediaUrl(p.bannerMediaId) : null,
      primaryColor: p?.primaryColor ?? DEFAULT_BRANDING.primaryColor,
      accentColor: p?.accentColor ?? DEFAULT_BRANDING.accentColor,
      fontFamily: p?.fontFamily ?? DEFAULT_BRANDING.fontFamily,
      themeMode: p?.themeMode ?? DEFAULT_BRANDING.themeMode,
      promoMessage: p?.promoMessage ?? null,
      design: row.publishedDesign ? normaliseDesign(JSON.parse(row.publishedDesign)) : null,
    },
    branch: { id: row.branchId, name: row.branchName, needsLocation: row.needsLocation === true },
    table: { id: row.tableId, code: row.tableCode, floorName: row.floorName },
  };
}

/**
 * The menu of the table's outlet, as staff see it for that outlet (Task 2.6): the same
 * function that will price orders (D-100). The restaurant and outlet come from the QR
 * token, looked up here; nothing the browser sends names them.
 */
export async function tableMenu(db: Database, token: string): Promise<OutletMenuDto> {
  const row = await tableByToken(db, token);
  return buildOutletMenu(new TenantDb(db, row.tenantId), row.branchId);
}
