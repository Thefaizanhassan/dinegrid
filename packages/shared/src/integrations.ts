import { z } from 'zod';
import { platformOrderBodySchema, type PlatformOrderBody } from './channels';

/**
 * Order aggregator integrations (D-216). Zomato and Swiggy publish no open order API: a
 * restaurant receives their orders in a POS through an authorised integration partner.
 * DineGrid offers that partner (or the restaurant's own middleware) one signed webhook per
 * connection, carrying `platformOrderBodySchema`. Nothing here talks to Zomato or Swiggy.
 */

export const INTEGRATION_PROVIDERS = ['zomato', 'swiggy'] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export const INTEGRATION_PROVIDER_LABELS: Record<IntegrationProvider, string> = {
  zomato: 'Zomato',
  swiggy: 'Swiggy',
};

/**
 * Where a restaurant's connection stands with the Super Admin. `requested` → `approved` or
 * `rejected`; `approved` ⇄ `suspended`; any but `rejected` → `revoked`. A rejected or revoked
 * connection can be requested again.
 */
export const INTEGRATION_STATUSES = [
  'requested',
  'approved',
  'rejected',
  'suspended',
  'revoked',
] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export const INTEGRATION_STATUS_LABELS: Record<IntegrationStatus, string> = {
  requested: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Not approved',
  suspended: 'Suspended',
  revoked: 'Revoked',
};

export const INTEGRATION_ADMIN_ACTIONS = [
  'approve',
  'reject',
  'suspend',
  'resume',
  'revoke',
] as const;
export type IntegrationAdminAction = (typeof INTEGRATION_ADMIN_ACTIONS)[number];

/** What each Super Admin action needs and gives. */
export const INTEGRATION_TRANSITIONS: Record<
  IntegrationAdminAction,
  { from: readonly IntegrationStatus[]; to: IntegrationStatus }
> = {
  approve: { from: ['requested'], to: 'approved' },
  reject: { from: ['requested'], to: 'rejected' },
  suspend: { from: ['approved'], to: 'suspended' },
  resume: { from: ['suspended'], to: 'approved' },
  revoke: { from: ['requested', 'approved', 'suspended'], to: 'revoked' },
};

export const INTEGRATION_EVENT_KINDS = [
  'requested',
  'approved',
  'rejected',
  'suspended',
  'resumed',
  'revoked',
  'connected',
  'secret_rotated',
  'disconnected',
  'callback_set',
] as const;
export type IntegrationEventKind = (typeof INTEGRATION_EVENT_KINDS)[number];

export const DELIVERY_OUTCOMES = ['accepted', 'duplicate', 'rejected'] as const;
export type DeliveryOutcome = (typeof DELIVERY_OUTCOMES)[number];

export const CALLBACK_STATUSES = ['pending', 'sent', 'failed'] as const;
export type CallbackStatus = (typeof CALLBACK_STATUSES)[number];

/** Status changes DineGrid reports back to the partner (when a callback address is set). */
export const CALLBACK_ORDER_STATUSES = ['accepted', 'rejected', 'cancelled'] as const;
export type CallbackOrderStatus = (typeof CALLBACK_ORDER_STATUSES)[number];

export const STORE_ID_MAX_LENGTH = 64;
export const PARTNER_NAME_MAX_LENGTH = 60;
export const INTEGRATION_NOTE_MAX_LENGTH = 300;
export const CALLBACK_URL_MAX_LENGTH = 300;
export const DELIVERY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
/** Deliveries older than this (by their signed timestamp) are refused as replays. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;
/** At most this much of a delivery's body is kept for the record. */
export const DELIVERY_PAYLOAD_KEEP_BYTES = 16 * 1024;

const note = z.string().trim().max(INTEGRATION_NOTE_MAX_LENGTH);

export const requestIntegrationSchema = z
  .object({
    branchId: z.uuid(),
    provider: z.enum(INTEGRATION_PROVIDERS),
    /** The outlet's id on the platform or at the partner, as the partner names it. */
    externalStoreId: z
      .string()
      .trim()
      .min(1)
      .max(STORE_ID_MAX_LENGTH)
      .regex(/^[A-Za-z0-9][A-Za-z0-9_.:/-]*$/, 'Letters, numbers and - _ . : / only'),
    /** The authorised integration partner that will send the orders. */
    partnerName: z.string().trim().min(2).max(PARTNER_NAME_MAX_LENGTH),
    note: note.nullable().default(null),
  })
  .strict();
export type RequestIntegration = z.infer<typeof requestIntegrationSchema>;

export const integrationDecisionSchema = z
  .object({
    action: z.enum(INTEGRATION_ADMIN_ACTIONS),
    note: note.nullable().default(null),
  })
  .strict()
  .refine((v) => v.action === 'approve' || v.action === 'resume' || (v.note ?? '').length > 0, {
    message: 'Give a reason',
    path: ['note'],
  });
export type IntegrationDecision = z.infer<typeof integrationDecisionSchema>;

export const setProviderSchema = z
  .object({ enabled: z.boolean(), note: note.nullable().default(null) })
  .strict();

export const callbackUrlSchema = z
  .object({
    callbackUrl: z
      .url({ protocol: /^https$/, hostname: z.regexes.domain })
      .max(CALLBACK_URL_MAX_LENGTH)
      .nullable(),
  })
  .strict();

export const itemMappingSchema = z
  .object({
    platformItemRef: z.string().trim().min(1).max(64),
    itemId: z.uuid(),
    variantId: z.uuid(),
  })
  .strict();
export type ItemMappingInput = z.infer<typeof itemMappingSchema>;

/** What the partner sends to the connection's webhook. */
export const integrationWebhookSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('order.created'), order: platformOrderBodySchema }).strict(),
  z
    .object({
      event: z.literal('order.cancelled'),
      externalOrderId: z.string().trim().min(1).max(64),
      reason: z.string().trim().min(1).max(200),
    })
    .strict(),
]);
export type IntegrationWebhook = z.infer<typeof integrationWebhookSchema>;
export type { PlatformOrderBody };

export type IntegrationEventDto = {
  kind: IntegrationEventKind;
  note: string | null;
  by: string | null;
  at: number;
};

export type DeliveryDto = {
  id: string;
  deliveryId: string;
  event: string | null;
  externalOrderId: string | null;
  outcome: DeliveryOutcome;
  error: string | null;
  orderId: string | null;
  orderNumber: number | null;
  attempts: number;
  receivedAt: number;
};

export type ItemMappingDto = {
  platformItemRef: string;
  itemId: string;
  variantId: string;
  itemName: string;
  variantName: string;
};

export type UnmatchedItemDto = { platformItemRef: string; name: string; times: number };

export type IntegrationUsageDto = {
  orders: number;
  accepted: number;
  duplicates: number;
  rejected: number;
  callbacksPending: number;
  callbacksFailed: number;
};

export type IntegrationDto = {
  id: string;
  provider: IntegrationProvider;
  branch: { id: string; name: string };
  externalStoreId: string;
  partnerName: string;
  status: IntegrationStatus;
  /** Approved and a signing secret issued: orders are accepted. */
  connected: boolean;
  /** The provider is turned on platform-wide. */
  providerEnabled: boolean;
  /** Set only while connected. */
  webhookUrl: string | null;
  secretHint: string | null;
  callbackUrl: string | null;
  requestNote: string | null;
  decisionNote: string | null;
  requestedAt: number;
  decidedAt: number | null;
  connectedAt: number | null;
  lastEventAt: number | null;
  lastOrderAt: number | null;
  lastErrorAt: number | null;
  lastError: string | null;
  usage: IntegrationUsageDto;
  version: number;
};

export type IntegrationDetailDto = IntegrationDto & {
  history: IntegrationEventDto[];
  deliveries: DeliveryDto[];
  mappings: ItemMappingDto[];
  unmatched: UnmatchedItemDto[];
};

export type AdminIntegrationDto = IntegrationDto & {
  tenant: { id: string; name: string; status: string };
};

export type ProviderDto = {
  code: IntegrationProvider;
  name: string;
  enabled: boolean;
  note: string | null;
  updatedAt: number;
};

/** Shown once, when the restaurant connects or rotates the secret. */
export type IntegrationSecretDto = { integration: IntegrationDetailDto; signingSecret: string };

/** The string the partner signs: `<timestamp>.<raw body>`. */
export function signedPayload(timestamp: string, body: string): string {
  return `${timestamp}.${body}`;
}

export function canRequestAgain(status: IntegrationStatus): boolean {
  return status === 'rejected' || status === 'revoked';
}
