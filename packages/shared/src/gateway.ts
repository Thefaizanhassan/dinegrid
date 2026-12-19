import { z } from 'zod';
import type { BillDto } from './billing';

/**
 * Online payments through the restaurant's own payment gateway account (Task 4.5, D-016,
 * D-189, D-195). DineGrid never holds restaurant funds: each restaurant connects its own
 * Razorpay account by entering its API keys; money goes from the guest to that account.
 * No keys are shipped or assumed: until the owner enters them, guests are told to pay at
 * the table or the counter.
 */

export const PAYMENT_PROVIDERS = ['razorpay'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

/** `rzp_test_…` or `rzp_live_…`, as shown in the Razorpay Dashboard (API Keys). */
export const RAZORPAY_KEY_ID_PATTERN = /^rzp_(test|live)_[A-Za-z0-9]{8,32}$/;
export const GATEWAY_SECRET_MIN_LENGTH = 8;
export const GATEWAY_SECRET_MAX_LENGTH = 128;

const secretSchema = (what: string) =>
  z
    .string()
    .trim()
    .min(GATEWAY_SECRET_MIN_LENGTH, { error: `Paste the ${what}` })
    .max(GATEWAY_SECRET_MAX_LENGTH, { error: `That is too long for a ${what}` })
    .regex(/^[\x21-\x7e]+$/, { error: `A ${what} has no spaces or special characters` });

/**
 * Saves the restaurant's Razorpay keys. A secret left out keeps the one saved (secrets are
 * never sent back to the screen); the key secret is required the first time.
 */
export const savePaymentGatewaySchema = z.strictObject({
  /** The version read; null when nothing has been saved yet. */
  version: z.number().int().min(1).nullable(),
  keyId: z.string().trim().regex(RAZORPAY_KEY_ID_PATTERN, {
    error: 'Paste the Key Id from Razorpay: it starts with rzp_test_ or rzp_live_',
  }),
  keySecret: secretSchema('key secret').optional(),
  webhookSecret: secretSchema('webhook secret').optional(),
  /** Takes the saved webhook secret away (webhooks are then not accepted). */
  removeWebhookSecret: z.boolean().default(false),
  /** Off keeps the keys but stops offering online payment to guests. */
  enabled: z.boolean(),
});
export type SavePaymentGatewayInput = z.input<typeof savePaymentGatewaySchema>;
export type SavePaymentGateway = z.output<typeof savePaymentGatewaySchema>;

export type GatewayMode = 'test' | 'live';

export function razorpayMode(keyId: string): GatewayMode {
  return keyId.startsWith('rzp_live_') ? 'live' : 'test';
}

export type PaymentGatewayDto = {
  provider: PaymentProvider;
  keyId: string;
  mode: GatewayMode;
  /** "••••3xQz": the end of the saved key secret, to recognise it. Never the secret. */
  keySecretHint: string;
  webhookSecretSet: boolean;
  enabled: boolean;
  /** Where Razorpay sends webhooks for this restaurant (set it in the Razorpay Dashboard). */
  webhookUrl: string;
  version: number;
  updatedAt: number;
  updatedBy: { userId: string; displayName: string } | null;
  /** False when the saved secrets cannot be read (the server key changed): paste them again. */
  keysReadable: boolean;
};

export type PaymentGatewayViewDto = {
  gateway: PaymentGatewayDto | null;
  /**
   * False when the server has no key to encrypt payment keys with (the
   * `PAYMENT_CREDENTIALS_KEY` Workers secret): keys cannot be saved until it is set.
   */
  canStoreKeys: boolean;
  /**
   * Whether the restaurant's plan includes online payments (`online_payments`). When false
   * the keys cannot be saved or checked and guests are not offered online payment; saved
   * keys can still be removed.
   */
  inPlan: boolean;
};

/** The result of asking Razorpay whether the saved keys work. */
export type GatewayCheckDto = {
  result: 'ok' | 'rejected' | 'unreachable';
  message: string;
};

// ---------------------------------------------------------------- guests

/**
 * Whether a guest can pay a bill online: `available`, or why not. `not_set_up`: the
 * restaurant has not connected a gateway (or turned it off).
 */
export type OnlinePaymentAvailability = 'available' | 'not_set_up';

/** A guest's bills: those of their sitting, without staff names or payment references. */
export type GuestBillsDto = {
  bills: BillDto[];
  onlinePayment: OnlinePaymentAvailability;
};

/** What the guest's phone needs to open Razorpay Checkout for one attempt. */
export type OnlineCheckoutDto = {
  provider: PaymentProvider;
  /** Our id for this attempt; the phone sends it back to confirm. */
  attemptId: string;
  /** The restaurant's public Key Id (never the secret). */
  keyId: string;
  providerOrderId: string;
  amountMinor: number;
  currency: 'INR';
  restaurantName: string;
  description: string;
};

const PROVIDER_ID = /^[A-Za-z0-9_]{6,64}$/;

/**
 * What Razorpay Checkout hands the phone after a payment. Only a hint: the server checks
 * the signature with the restaurant's key secret and asks Razorpay for the payment itself
 * before anything is recorded (never trust the browser).
 */
export const confirmOnlinePaymentSchema = z.strictObject({
  providerPaymentId: z.string().regex(PROVIDER_ID, { error: 'Unknown payment' }),
  providerOrderId: z.string().regex(PROVIDER_ID, { error: 'Unknown payment' }),
  signature: z.string().regex(/^[a-f0-9]{64}$/, { error: 'Unknown payment' }),
});
export type ConfirmOnlinePaymentInput = z.infer<typeof confirmOnlinePaymentSchema>;

/** How long a started online payment holds the bill against payments taken by staff. */
export const ONLINE_PAYMENT_HOLD_MS = 15 * 60_000;

/** Removes the restaurant's keys (the version read must still be current). */
export const removePaymentGatewaySchema = z.strictObject({ version: z.number().int().min(1) });
