import { DEFAULT_BRANDING, QR_TOKEN_PATTERN, type PublicTableDto } from '@dinegrid/shared';
import type { Database } from '../../db/client';
import { HOUR_MS } from '../../lib/time';
import { errors } from '../../lib/errors';
import { mediaUrl } from '../profile/service';
import * as repo from './repo';

/**
 * QR look-ups per IP address. Generous: every guest in a restaurant can share one Wi-Fi
 * address, and each reload looks the table up again.
 */
export const QR_LOOKUP_IP_RULE = { limit: 1200, windowMs: HOUR_MS };

/** What a guest's phone shows after scanning a table's QR code. */
export async function resolveTable(db: Database, token: string): Promise<PublicTableDto> {
  const row = QR_TOKEN_PATTERN.test(token) ? await repo.findTableByToken(db, token) : undefined;
  if (!row) throw errors.notFound('Table');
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
    },
    branch: { id: row.branchId, name: row.branchName },
    table: { id: row.tableId, code: row.tableCode, floorName: row.floorName },
  };
}
