import {
  TOO_FAR_MESSAGE,
  type ApiErrorDetails,
  type ErrorCode,
  type FieldIssue,
} from '@dinegrid/shared';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** HTTP status for each error code. One place, so codes and statuses never drift apart. */
export const STATUS_BY_CODE = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  SUBSCRIPTION_INACTIVE: 402,
  PLAN_LIMIT_REACHED: 403,
  FEATURE_NOT_IN_PLAN: 403,
  BILL_REQUIRED: 409,
  EMAIL_NOT_VERIFIED: 403,
  LOCATION_REQUIRED: 403,
  OUTSIDE_ORDER_AREA: 403,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
} as const satisfies Record<ErrorCode, ContentfulStatusCode>;

type AppErrorOptions = {
  details?: ApiErrorDetails;
  /** Extra response headers, e.g. `Retry-After`. */
  headers?: Record<string, string>;
  /** Internal cause: logged, never sent to the client. */
  cause?: unknown;
};

/**
 * An expected, client-facing failure. Its `code`, `message` and `details` are sent to the
 * client as-is, so they must never contain internal information (SQL, stack traces, other
 * tenants' data). Anything else thrown becomes a generic 500.
 */
export class AppError extends Error {
  override readonly name = 'AppError';
  readonly code: ErrorCode;
  readonly status: ContentfulStatusCode;
  readonly details: ApiErrorDetails | undefined;
  readonly headers: Record<string, string>;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = options.details;
    this.headers = options.headers ?? {};
  }
}

/** Constructors for the common cases, so call sites read as intent. */
export const errors = {
  badRequest: (message = 'Malformed request', details?: ApiErrorDetails) =>
    new AppError('BAD_REQUEST', message, details ? { details } : {}),

  validation: (fields: FieldIssue[], message = 'Request validation failed') =>
    new AppError('VALIDATION_FAILED', message, { details: { fields } }),

  locationRequired: () =>
    new AppError(
      'LOCATION_REQUIRED',
      'This outlet needs your location before you can order. Allow it, or order at the counter.',
    ),

  outsideOrderArea: (reason: 'outside' | 'unclear') =>
    new AppError(
      'OUTSIDE_ORDER_AREA',
      reason === 'outside'
        ? TOO_FAR_MESSAGE
        : 'Your phone’s location is not exact enough. Turn on precise location and try again, or place your order at the counter.',
      { details: { reason } },
    ),

  unauthenticated: (message = 'Authentication required') =>
    new AppError('UNAUTHENTICATED', message),

  forbidden: (message = 'You do not have permission to perform this action') =>
    new AppError('FORBIDDEN', message),

  /**
   * Also used when a resource exists but belongs to another tenant or branch the caller
   * cannot access, so responses never reveal whether another tenant's record exists.
   */
  notFound: (resource = 'Resource') => new AppError('NOT_FOUND', `${resource} not found`),

  conflict: (message: string, details?: ApiErrorDetails) =>
    new AppError('CONFLICT', message, details ? { details } : {}),

  /** The trial or subscription has ended (or the restaurant is suspended): no changes. */
  subscriptionInactive: (status: string) =>
    new AppError(
      'SUBSCRIPTION_INACTIVE',
      status === 'none'
        ? 'This restaurant has no subscription'
        : 'This restaurant’s subscription has ended. Renew it to make changes',
      { details: { status } },
    ),

  planLimitReached: (limit: string, max: number, used: number) =>
    new AppError('PLAN_LIMIT_REACHED', 'Your plan’s limit is reached. Upgrade to add more', {
      details: { limit, max, used },
    }),

  /** The restaurant's plan does not include `feature` (e.g. inventory on Starter). */
  featureNotInPlan: (feature: string) =>
    new AppError(
      'FEATURE_NOT_IN_PLAN',
      'Your plan does not include this. Move up a plan to use it',
      {
        details: { feature },
      },
    ),

  /** A table's sitting has orders waiting for staff or not on a bill (D-226). */
  billRequired: (waitingOrders: number[], unbilledOrders: number[]) =>
    new AppError(
      'BILL_REQUIRED',
      waitingOrders.length > 0
        ? 'This table has orders waiting for staff. Confirm or turn them down, then prepare the bill'
        : 'This table has orders without a bill. Prepare the bill before closing the table',
      { details: { waitingOrders, unbilledOrders } },
    ),

  /** The account's email address is not verified yet (D-227). */
  emailNotVerified: () =>
    new AppError(
      'EMAIL_NOT_VERIFIED',
      'Verify your email address to use DineGrid. Open the link we sent you, or send it again from Account',
    ),

  payloadTooLarge: (message = 'Request body is too large') =>
    new AppError('PAYLOAD_TOO_LARGE', message),

  rateLimited: (retryAfterSeconds?: number) =>
    new AppError(
      'RATE_LIMITED',
      'Too many requests, please try again later',
      retryAfterSeconds === undefined
        ? {}
        : { headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))) } },
    ),

  serviceUnavailable: (message = 'Service temporarily unavailable', cause?: unknown) =>
    new AppError('SERVICE_UNAVAILABLE', message, cause === undefined ? {} : { cause }),
};
