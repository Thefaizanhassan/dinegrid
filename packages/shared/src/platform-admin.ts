import { z } from 'zod';
import { paginationQuerySchema } from './audit';
import { TENANT_STATUSES, type TenantStatus } from './platform';

export const listTenantsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(TENANT_STATUSES).optional(),
  /** Matches name, slug or owner email (case-insensitive, contains). */
  q: z.string().trim().max(40).optional(),
});

/** Why a restaurant is suspended. Recorded in the audit log. */
export const suspendTenantSchema = z.strictObject({
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});

export const tenantNoteSchema = z.strictObject({
  note: z.string().trim().max(500).optional(),
});

export type PlatformTenantDto = {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  ownerName: string | null;
  ownerEmail: string | null;
  /** The owner's mobile number (E.164), given at registration. */
  ownerPhone: string | null;
  createdAt: number;
  updatedAt: number;
};

export type PlatformTenantDetailDto = PlatformTenantDto & {
  memberCount: number;
  branchCount: number;
  /** Everyone on the team, owners first, for support (a password reset link, say). */
  members: {
    userId: string;
    displayName: string;
    email: string;
    role: string;
    status: string;
  }[];
};
